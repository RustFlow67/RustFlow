//! Сеть: чтение адаптеров и DNS (WMI), смена DNS и сброс Winsock с повышением прав.
//!
//! Все изменения сети выполняются только через повышенный PowerShell (`Start-Process -Verb RunAs`,
//! тот же приём, что и у точки восстановления) и только для адаптера, выбранного из списка WMI.
//! Перед сменой DNS предыдущие серверы записываются в снимок `desktop-dns` (`dns.json`).
use crate::backup_manager::BackupManager;
use serde::{Deserialize, Serialize};

/// Сводка сетевого адаптера для интерфейса: индекс, описание, DHCP и текущие DNS.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdapterInfo {
    pub index: u32,
    pub name: String,
    pub dhcp: bool,
    pub dns_servers: Vec<String>,
    pub ip_addresses: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsChangeReport {
    pub message: String,
    pub backup_id: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct DnsSnapshot {
    interface_index: u32,
    previous_servers: Vec<String>,
}

/// Возвращает включённые сетевые адаптеры с их DNS-серверами (только чтение, без прав администратора).
#[tauri::command]
pub fn desktop_network_adapters() -> Result<Vec<AdapterInfo>, String> {
    #[cfg(windows)]
    {
        use serde::Deserialize;
        use wmi::WMIConnection;
        #[derive(Deserialize)]
        #[serde(rename_all = "PascalCase")]
        struct AdapterRow {
            index: Option<u32>,
            description: Option<String>,
            dhcp_enabled: Option<bool>,
            dns_server_search_order: Option<Vec<String>>,
            ip_address: Option<Vec<String>>,
        }
        let con = WMIConnection::new().map_err(|e| format!("WMI: {e}"))?;
        let rows: Vec<AdapterRow> = con
            .raw_query("SELECT Index, Description, DHCPEnabled, DNSServerSearchOrder, IPAddress FROM Win32_NetworkAdapterConfiguration WHERE IPEnabled = True")
            .map_err(|e| format!("WMI: {e}"))?;
        Ok(rows
            .into_iter()
            .filter_map(|row| {
                let index = row.index?;
                Some(AdapterInfo {
                    index,
                    name: row.description.unwrap_or_default(),
                    dhcp: row.dhcp_enabled.unwrap_or(false),
                    dns_servers: row.dns_server_search_order.unwrap_or_default(),
                    ip_addresses: row.ip_address.unwrap_or_default(),
                })
            })
            .collect())
    }
    #[cfg(not(windows))]
    {
        Err("Доступно только в Windows.".into())
    }
}

/// Кодирует текст в Base64(UTF-16LE) для `powershell -EncodedCommand` (без внешних зависимостей).
fn base64_utf16le(text: &str) -> String {
    const ALPHABET: &[u8; 64] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bytes: Vec<u8> = text.encode_utf16().flat_map(|unit| unit.to_le_bytes()).collect();
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = ((chunk[0] as u32) << 16)
            | ((*chunk.get(1).unwrap_or(&0) as u32) << 8)
            | (*chunk.get(2).unwrap_or(&0) as u32);
        out.push(ALPHABET[(n >> 18) as usize & 63] as char);
        out.push(ALPHABET[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            ALPHABET[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            ALPHABET[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

/// Запускает внутренний PowerShell-скрипт с повышением прав (UAC). Переменные окружения
/// `SHIFT_IFACE` / `SHIFT_DNS` наследуются повышенным процессом.
#[cfg(windows)]
fn run_elevated(script: &str, iface: Option<u32>, dns: Option<&str>) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let encoded = base64_utf16le(script);
    let outer = format!(
        "$p = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','{encoded}') -Verb RunAs -Wait -WindowStyle Hidden -PassThru; exit $p.ExitCode"
    );
    let mut command = std::process::Command::new("powershell.exe");
    if let Some(index) = iface {
        command.env("SHIFT_IFACE", index.to_string());
    }
    if let Some(servers) = dns {
        command.env("SHIFT_DNS", servers);
    }
    let output = command
        .args(["-NoProfile", "-NonInteractive", "-Command"])
        .arg(&outer)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Не удалось запустить повышение прав UAC: {e}"))?;
    if !output.status.success() {
        return Err("Операция отменена в окне UAC или завершилась ошибкой.".into());
    }
    Ok(())
}

/// Проверяет без повышения прав, что первый DNS-сервер виден в настройках адаптера.
#[cfg(windows)]
fn verify_dns(index: u32, server: &str) -> bool {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let script = format!(
        "Get-DnsClientServerAddress -InterfaceIndex {index} | ForEach-Object {{ $_.ServerAddresses }}"
    );
    let output = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command"])
        .arg(script)
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    match output {
        Ok(out) => String::from_utf8_lossy(&out.stdout).contains(server),
        Err(_) => false,
    }
}

/// Устанавливает DNS-серверы для адаптера (например, Cloudflare 1.1.1.1 / 1.0.0.1).
/// Предыдущие серверы сохраняются в снимке; требуется подтверждение UAC.
#[tauri::command]
pub async fn desktop_set_dns(index: u32, servers: Vec<String>) -> Result<DnsChangeReport, String> {
    tauri::async_runtime::spawn_blocking(move || set_dns_blocking(index, servers))
        .await
        .map_err(|e| e.to_string())?
}

fn set_dns_blocking(index: u32, servers: Vec<String>) -> Result<DnsChangeReport, String> {
    #[cfg(windows)]
    {
        if servers.is_empty() || servers.len() > 4 {
            return Err("Укажите от 1 до 4 DNS-серверов.".into());
        }
        for server in &servers {
            server
                .parse::<std::net::IpAddr>()
                .map_err(|_| format!("Некорректный IP DNS-сервера: {server}"))?;
        }
        let adapters = desktop_network_adapters()?;
        let adapter = adapters
            .iter()
            .find(|item| item.index == index)
            .ok_or("Адаптер не найден в списке активных адаптеров.")?;
        let previous = adapter.dns_servers.clone();
        let manager = BackupManager::new()?;
        let id = manager.create_session("desktop-dns")?;
        let dir = manager.session_dir(&id)?;
        let record = serde_json::to_vec(&DnsSnapshot { interface_index: index, previous_servers: previous })
            .map_err(|e| format!("Не удалось подготовить снимок DNS: {e}"))?;
        std::fs::write(dir.join("dns.json"), record).map_err(|e| e.to_string())?;
        run_elevated(
            "$ErrorActionPreference='Stop'; try { Set-DnsClientServerAddress -InterfaceIndex ([int]$env:SHIFT_IFACE) -ServerAddresses ($env:SHIFT_DNS -split ','); ipconfig /flushdns | Out-Null; exit 0 } catch { exit 1 }",
            Some(index),
            Some(&servers.join(",")),
        )?;
        if !verify_dns(index, &servers[0]) {
            return Err(format!(
                "Не удалось подтвердить установку DNS для «{}». Проверьте настройки вручную в параметрах Windows.",
                adapter.name
            ));
        }
        Ok(DnsChangeReport {
            message: format!(
                "DNS для «{}» установлен: {}. Кэш DNS очищен. Предыдущие серверы сохранены в снимке {id}.",
                adapter.name,
                servers.join(", ")
            ),
            backup_id: id,
        })
    }
    #[cfg(not(windows))]
    {
        let _ = (index, servers);
        Err("Доступно только в Windows.".into())
    }
}

/// Восстанавливает DNS-адреса адаптера из снимка, который создала смена DNS.
#[tauri::command]
pub async fn desktop_restore_dns(backup_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || restore_dns_blocking(backup_id))
        .await
        .map_err(|e| e.to_string())?
}

fn restore_dns_blocking(backup_id: String) -> Result<String, String> {
    #[cfg(windows)]
    {
        let manager = BackupManager::new()?;
        let session = manager.session_dir(&backup_id)?;
        let path = session.join("dns.json");
        let metadata = std::fs::symlink_metadata(&path).map_err(|e| format!("Снимок DNS не найден: {e}"))?;
        if !metadata.is_file() || metadata.file_type().is_symlink() {
            return Err("Файл снимка DNS недопустим.".into());
        }
        #[cfg(windows)] {
            use std::os::windows::fs::MetadataExt;
            if metadata.file_attributes() & 0x400 != 0 { return Err("Файл снимка DNS является точкой повторной обработки.".into()); }
        }
        let snapshot: DnsSnapshot = serde_json::from_slice(&std::fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|e| format!("Снимок DNS повреждён: {e}"))?;
        for server in &snapshot.previous_servers {
            server.parse::<std::net::IpAddr>().map_err(|_| "Снимок содержит некорректный DNS-адрес.")?;
        }
        let adapter = desktop_network_adapters()?.into_iter()
            .find(|item| item.index == snapshot.interface_index)
            .ok_or("Адаптер из снимка больше не активен; DNS не изменён.")?;
        if snapshot.previous_servers.is_empty() {
            run_elevated(
                "$ErrorActionPreference='Stop'; try { Set-DnsClientServerAddress -InterfaceIndex ([int]$env:SHIFT_IFACE) -ResetServerAddresses; ipconfig /flushdns | Out-Null; exit 0 } catch { exit 1 }",
                Some(snapshot.interface_index), None,
            )?;
            return Ok(format!("DNS для «{}» возвращён на автоматическое получение.", adapter.name));
        }
        run_elevated(
            "$ErrorActionPreference='Stop'; try { Set-DnsClientServerAddress -InterfaceIndex ([int]$env:SHIFT_IFACE) -ServerAddresses ($env:SHIFT_DNS -split ','); ipconfig /flushdns | Out-Null; exit 0 } catch { exit 1 }",
            Some(snapshot.interface_index), Some(&snapshot.previous_servers.join(",")),
        )?;
        if !verify_dns(snapshot.interface_index, &snapshot.previous_servers[0]) {
            return Err("Не удалось подтвердить восстановление DNS; проверьте настройки адаптера вручную.".into());
        }
        Ok(format!("Предыдущие DNS-серверы адаптера «{}» восстановлены: {}.", adapter.name, snapshot.previous_servers.join(", ")))
    }
    #[cfg(not(windows))]
    { let _ = backup_id; Err("Доступно только в Windows.".into()) }
}

/// Возвращает адаптер на автоматическое получение DNS (DHCP) и очищает кэш DNS.
#[tauri::command]
pub async fn desktop_reset_dns(index: u32) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || reset_dns_blocking(index))
        .await
        .map_err(|e| e.to_string())?
}

fn reset_dns_blocking(index: u32) -> Result<String, String> {
    #[cfg(windows)]
    {
        let adapters = desktop_network_adapters()?;
        let adapter = adapters
            .iter()
            .find(|item| item.index == index)
            .ok_or("Адаптер не найден в списке активных адаптеров.")?;
        run_elevated(
            "$ErrorActionPreference='Stop'; try { Set-DnsClientServerAddress -InterfaceIndex ([int]$env:SHIFT_IFACE) -ResetServerAddresses; ipconfig /flushdns | Out-Null; exit 0 } catch { exit 1 }",
            Some(index),
            None,
        )?;
        Ok(format!(
            "DNS для «{}» возвращён на автоматическое получение (DHCP). Кэш DNS очищен.",
            adapter.name
        ))
    }
    #[cfg(not(windows))]
    {
        let _ = index;
        Err("Доступно только в Windows.".into())
    }
}

/// Сбрасывает стек Winsock (`netsh winsock reset`). Требуется перезагрузка Windows.
#[tauri::command]
pub async fn desktop_reset_winsock() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(windows)]
        {
            run_elevated(
                "$ErrorActionPreference='Stop'; try { netsh winsock reset | Out-Null; exit 0 } catch { exit 1 }",
                None,
                None,
            )?;
            Ok("Стек Winsock сброшен. Перезагрузите Windows, чтобы изменения вступили в силу.".to_string())
        }
        #[cfg(not(windows))]
        {
            Err("Доступно только в Windows.".into())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_utf16le_matches_known_vector() {
        // "A" в UTF-16LE — байты [0x41, 0x00] → Base64 "QQA=".
        assert_eq!(base64_utf16le("A"), "QQA=");
        assert_eq!(base64_utf16le(""), "");
    }
}
