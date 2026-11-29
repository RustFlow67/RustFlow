//! Driver information and explicit, user-supervised vendor installer launch.
use crate::command_executor::{CommandOutcome,DriverActionCommand,RegistryCommand,RestorePointCommand,TweakCommand};
use serde::Serialize;
use std::sync::Arc;

#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct VideoDriver { name:String, version:Option<String>, vendor:String }
#[tauri::command]
pub fn desktop_video_drivers() -> Result<Vec<VideoDriver>,String> {
    #[cfg(windows)] {
        use serde::Deserialize;
        use wmi::WMIConnection;
        #[derive(Deserialize)]
        #[serde(rename_all="PascalCase")]
        struct Video { name:Option<String>, driver_version:Option<String> }
        let con=WMIConnection::new().map_err(|e|format!("WMI: {e}"))?;
        let rows:Vec<Video>=con.raw_query("SELECT Name, DriverVersion FROM Win32_VideoController").map_err(|e|format!("WMI: {e}"))?;
        Ok(rows.into_iter().filter_map(|v|v.name.map(|name| {let n=name.to_ascii_lowercase();let vendor=if n.contains("nvidia") || n.contains("geforce") {"nvidia"} else if n.contains("amd")||n.contains("radeon") {"amd"} else if n.contains("intel") {"intel"} else {"unknown"};VideoDriver {name,version:v.driver_version,vendor:vendor.into()}})).collect())
    }
    #[cfg(not(windows))] { Err("Доступно только в Windows.".into()) }
}

#[tauri::command]
pub async fn desktop_launch_driver(path:String, vendor:String) -> Result<String,String> {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)] {
            use std::os::windows::process::CommandExt;
            let canonical=crate::command_executor::validate_installer_path(&path)?;
            if !canonical.extension().and_then(|e|e.to_str()).is_some_and(|s|s.eq_ignore_ascii_case("exe")) { return Err("Выберите EXE установщик производителя.".into()); }
            if vendor!="nvidia" && vendor!="amd" { return Err("Поддерживаются только NVIDIA и AMD.".into()); }
            let check=std::process::Command::new("powershell.exe").env("SHIFT_INSTALLER",&canonical).env("SHIFT_VENDOR",&vendor).args(["-NoProfile","-NonInteractive","-Command",r#"$s=Get-AuthenticodeSignature -LiteralPath $env:SHIFT_INSTALLER; if ($s.Status -ne 'Valid') { exit 1 }; $p=$s.SignerCertificate.Subject; if ($env:SHIFT_VENDOR -eq 'nvidia' -and $p -notmatch 'NVIDIA') { exit 2 }; if ($env:SHIFT_VENDOR -eq 'amd' -and $p -notmatch 'Advanced Micro Devices|AMD') { exit 2 }; exit 0"#]).creation_flags(0x08000000).status().map_err(|e|e.to_string())?;
            if !check.success() { return Err("Не удалось подтвердить действительную подпись производителя. Загрузите официальный установщик.".into()); }
            RestorePointCommand::new("SHIFT before driver installation").apply()?;
            DriverActionCommand::launch_installer(&canonical.to_string_lossy())?.apply()?;
            Ok("Установщик запущен. Выберите чистую установку в мастере производителя; завершение SHIFT не проверяет.".into())
        }
        #[cfg(not(windows))] { let _=(path,vendor);Err("Доступно только в Windows.".into()) }
    }).await.map_err(|e|e.to_string())?
}

/// Читает текущее состояние аппаратного планирования GPU (HAGS): `Some(true)` — включено,
/// `Some(false)` — выключено, `None` — параметр отсутствует или не распознан.
#[tauri::command]
pub fn desktop_hags_state() -> Result<Option<bool>,String> {
    #[cfg(windows)] {
        use winreg::enums::{HKEY_LOCAL_MACHINE,KEY_READ};
        use winreg::RegKey;
        let key=RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey_with_flags(r"SYSTEM\CurrentControlSet\Control\GraphicsDrivers",KEY_READ)
            .map_err(|e|format!("Не удалось открыть ветку GraphicsDrivers: {e}"))?;
        match key.get_value::<u32,_>("HwSchMode") {
            Ok(2)=>Ok(Some(true)),
            Ok(1)=>Ok(Some(false)),
            Ok(_)=>Ok(None),
            Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(None),
            Err(e)=>Err(format!("Не удалось прочитать HwSchMode: {e}")),
        }
    }
    #[cfg(not(windows))] { Err("Доступно только в Windows.".into()) }
}

/// Включает или отключает HAGS через `RegistryCommand` со снимком и повышением прав для HKLM.
/// Требуется перезагрузка Windows; SHIFT не перезагружает компьютер сам.
#[tauri::command]
pub fn desktop_set_hags(enabled:bool) -> Result<CommandOutcome,String> {
    let manager=Arc::new(crate::backup_manager::BackupManager::new()?);
    let id=manager.create_session("desktop-hags")?;
    let slug=if enabled {"hags"} else {"hags-off"};
    let cmd=RegistryCommand::from_tweak_slug(slug,None,id,Arc::clone(&manager))
        .ok_or("Не удалось подготовить изменение HAGS.")?;
    cmd.apply()
}
