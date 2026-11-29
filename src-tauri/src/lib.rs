//! Корневой модуль нативного бэкенда RustFlow для Windows 10/11 (Tauri v2).
//!
//! Объединяет модули поиска Steam/Rust, чтения характеристик ПК через WMI/WinAPI,
//! резервного копирования в `%AppData%/SHIFT/backups/<timestamp>` и диспетчер
//! паттерна «Команда» для безопасного применения и отката оптимизаций.

pub mod backup;
pub mod cleaner;
pub mod config;
pub mod network;
pub mod system;
pub mod optimization;
pub mod drivers;
pub mod backup_manager;
pub mod command_executor;
pub mod hardware_info;
pub mod steam_locator;

use backup_manager::{BackupManager, BackupSummary, RestoreReport};
use command_executor::{
    BatchExecutionReport, CommandExecutor, CommandOutcome, DetectedInstaller, DriverActionCommand,
    TweakCommand, TweakExecutionPlan,
};
use hardware_info::WindowsHardwareInfo;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use sysinfo::{Disks, System};
use steam_locator::RustInstallPaths;

/// Shared sampler: CPU load needs two readings separated in time.
struct TelemetrySampler {
    system: System,
    previous: Option<Instant>,
    disks: Disks,
    previous_disk: Option<(u64, u64, Instant)>,
    gpu_cache: Option<f32>,
    last_gpu: Option<Instant>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TelemetrySample {
    cpu_load: Option<f32>,
    #[serde(rename = "cpuMHz")]
    cpu_m_hz: Option<u64>,
    #[serde(rename = "ramUsedGB")]
    ram_used_g_b: Option<f64>,
    #[serde(rename = "ramTotalGB")]
    ram_total_g_b: Option<f64>,
    disk_used_percent: Option<f32>,
    disk_total_gb: Option<f64>,
    disk_free_gb: Option<f64>,
    disk_read_bps: Option<f64>,
    disk_write_bps: Option<f64>,
    gpu_load_percent: Option<f32>,
}

/// Занятость системного диска и скорость чтения/записи между опросами.
/// Скорость — разность накопительных счётчиков sysinfo за интервал, а не оценка.
fn disk_sample(sampler: &mut TelemetrySampler, now: Instant) -> (Option<f32>, Option<f64>, Option<f64>, Option<f64>, Option<f64>) {
    let system_drive = std::env::var("SystemDrive").unwrap_or_default().to_ascii_uppercase();
    let sample = {
        let disks = sampler.disks.list();
        let disk = disks
            .iter()
            .find(|disk| !system_drive.is_empty() && disk.mount_point().to_string_lossy().to_ascii_uppercase().starts_with(&system_drive))
            .or_else(|| disks.iter().max_by_key(|disk| disk.total_space()));
        disk.map(|disk| (disk.total_space(), disk.available_space(), disk.usage()))
    };
    let Some((total, available, usage)) = sample else {
        return (None, None, None, None, None);
    };
    let used_percent = if total > 0 {
        Some(((total - available.min(total)) as f64 * 100.0 / total as f64) as f32)
    } else {
        None
    };
    let (read_bps, write_bps) = match sampler.previous_disk {
        Some((read, written, previous)) => {
            let secs = now.duration_since(previous).as_secs_f64();
            if secs >= 0.2 {
                (
                    Some(usage.total_read_bytes.saturating_sub(read) as f64 / secs),
                    Some(usage.total_written_bytes.saturating_sub(written) as f64 / secs),
                )
            } else {
                (None, None)
            }
        }
        None => (None, None),
    };
    sampler.previous_disk = Some((usage.total_read_bytes, usage.total_written_bytes, now));
    (
        used_percent,
        if total > 0 { Some(total as f64 / 1_073_741_824.0) } else { None },
        Some(available as f64 / 1_073_741_824.0),
        read_bps,
        write_bps,
    )
}

/// Пиковая загрузка движков GPU через WMI (`Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine`).
/// Если класс недоступен, возвращается `None` — значение не выдумывается.
fn query_gpu_load() -> Option<f32> {
    #[cfg(windows)]
    {
        use serde::Deserialize;
        use wmi::WMIConnection;
        #[derive(Deserialize)]
        #[serde(rename_all = "PascalCase")]
        struct GpuEngine {
            utilization_percentage: Option<u32>,
        }
        let con = WMIConnection::new().ok()?;
        let rows: Vec<GpuEngine> = con
            .raw_query("SELECT UtilizationPercentage FROM Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine")
            .ok()?;
        rows.iter()
            .filter_map(|row| row.utilization_percentage)
            .max()
            .map(|value| value.min(100) as f32)
    }
    #[cfg(not(windows))]
    {
        None
    }
}

#[tauri::command]
fn read_telemetry(state: tauri::State<'_, Mutex<TelemetrySampler>>) -> Result<TelemetrySample, String> {
    let mut sampler = state.lock().map_err(|_| "Датчик системы недоступен".to_string())?;
    let now = Instant::now();
    let valid_cpu = sampler.previous.map(|t| now.duration_since(t) >= Duration::from_millis(200)).unwrap_or(false);
    sampler.system.refresh_cpu_all();
    sampler.system.refresh_memory();
    sampler.disks.refresh();
    sampler.previous = Some(now);
    let (disk_used_percent, disk_total_gb, disk_free_gb, disk_read_bps, disk_write_bps) = disk_sample(&mut sampler, now);
    let gpu_due = sampler.last_gpu.map(|t| now.duration_since(t) >= Duration::from_millis(3000)).unwrap_or(true);
    if gpu_due {
        sampler.gpu_cache = query_gpu_load();
        sampler.last_gpu = Some(now);
    }
    let system = &sampler.system;
    let total = system.total_memory();
    Ok(TelemetrySample {
        cpu_load: if valid_cpu && !system.cpus().is_empty() { Some(system.global_cpu_usage()) } else { None },
        cpu_m_hz: system.cpus().first().map(|cpu| cpu.frequency()).filter(|value| *value > 0),
        ram_used_g_b: if total > 0 { Some(system.used_memory() as f64 / 1_073_741_824.0) } else { None },
        ram_total_g_b: if total > 0 { Some(total as f64 / 1_073_741_824.0) } else { None },
        disk_used_percent,
        disk_total_gb,
        disk_free_gb,
        disk_read_bps,
        disk_write_bps,
        gpu_load_percent: sampler.gpu_cache,
    })
}

/// Сведения о созданном снимке конфигурации.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupCreated {
    pub backup_id: String,
    pub folder_path: String,
}

/// Читает реальные характеристики ПК (CPU, GPU, RAM, NVMe/SATA/HDD, Windows 10/11).
#[tauri::command]
fn read_windows_info() -> Result<WindowsHardwareInfo, String> {
    hardware_info::read_windows_hardware()
}

/// Находит папку установки игры Rust через реестр Steam и `libraryfolders.vdf`.
#[tauri::command]
fn find_rust_directory(custom_dir: Option<String>) -> Result<String, String> {
    let info = steam_locator::locate_rust_installation(custom_dir.as_deref())?;
    Ok(info.rust_dir)
}

/// Возвращает подробные пути к Steam, Rust, `client.cfg` и `keys.cfg` + статус процесса игры.
#[tauri::command]
fn locate_steam_rust(custom_dir: Option<String>) -> Result<RustInstallPaths, String> {
    steam_locator::locate_rust_installation(custom_dir.as_deref())
}

/// Создаёт обязательный снимок `client.cfg` (и `keys.cfg` при наличии) в `%AppData%/RustFlow/backups/<timestamp>`.
#[tauri::command]
fn backup_client_cfg(custom_dir: Option<String>) -> Result<BackupCreated, String> {
    let executor = CommandExecutor::new()?;
    let backup_id = executor.backup_game_configs(custom_dir.as_deref())?;
    let folder = executor.backup_manager().session_dir(&backup_id)?;
    Ok(BackupCreated {
        backup_id,
        folder_path: folder.to_string_lossy().into_owned(),
    })
}

/// Безопасно обновляет `Rust/cfg/client.cfg` через `ClientCfgCommand` с предварительным снимком.
#[tauri::command]
fn apply_client_cfg(cfg: String, custom_dir: Option<String>) -> Result<CommandOutcome, String> {
    let executor = CommandExecutor::new()?;
    executor.apply_client_cfg_only(&cfg, custom_dir.as_deref())
}

/// Обратно совместимая обёртка над `apply_client_cfg` для старых вызовов `write_client_cfg`.
#[tauri::command]
fn write_client_cfg(cfg: String) -> Result<(), String> {
    let executor = CommandExecutor::new()?;
    executor.apply_client_cfg_only(&cfg, None)?;
    Ok(())
}

/// Восстанавливает последний снимок конфигурации игры и изменений реестра.
#[tauri::command]
fn restore_client_cfg() -> Result<RestoreReport, String> {
    let executor = CommandExecutor::new()?;
    executor.rollback_changes(None)
}

/// Выполняет пакетный план шагов из `src/lib/tweaks/` через диспетчер Command Pattern.
#[tauri::command]
fn execute_tweak_plan(plan: TweakExecutionPlan) -> Result<BatchExecutionReport, String> {
    let executor = CommandExecutor::new()?;
    executor.execute_tweak_plan(&plan)
}

/// Откатывает изменения по идентификатору снимка (или последний активный снимок).
#[tauri::command]
fn rollback_changes(backup_id: Option<String>) -> Result<RestoreReport, String> {
    let executor = CommandExecutor::new()?;
    executor.rollback_changes(backup_id.as_deref())
}

/// Возвращает список всех доступных резервных копий из `%AppData%/RustFlow/backups`.
#[tauri::command]
fn list_backups() -> Result<Vec<BackupSummary>, String> {
    let manager = BackupManager::new()?;
    manager.list_backups()
}

/// Открывает официальную страницу производителя драйвера / DDU через `DriverActionCommand`.
#[tauri::command]
fn open_official_support(kind: String) -> Result<CommandOutcome, String> {
    let cmd = DriverActionCommand::open_support(&kind)?;
    cmd.apply()
}

/// Выполняет действие с драйвером: запускает скачанный установщик с UAC либо открывает официальную загрузку.
#[tauri::command]
fn run_driver_action(
    family: String,
    installer_path: Option<String>,
) -> Result<CommandOutcome, String> {
    let cmd = match installer_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(path) => DriverActionCommand::launch_installer(path)?,
        None => DriverActionCommand::open_support(&family)?,
    };
    cmd.apply()
}

/// Ищет уже скачанные установщики драйверов и DDU в папке `%USERPROFILE%\Downloads`.
#[tauri::command]
fn find_driver_installers(family: Option<String>) -> Result<Vec<DetectedInstaller>, String> {
    command_executor::find_downloaded_installers(family.as_deref())
}

/// Файл внутри экспортируемого пакета `SHIFT-Pack`.
#[derive(Deserialize)]
struct PackFile {
    name: String,
    data: Vec<u8>,
}

/// Результат экспорта пакета на рабочий стол.
#[derive(Serialize)]
struct SavedPack {
    opened: bool,
}

/// Строгая валидация файлов экспортируемого пакета твиков против path traversal и опасных расширений.
fn validate_pack(files: &[PackFile]) -> Result<(), String> {
    if files.is_empty() || files.len() > 512 {
        return Err("Некорректное количество файлов в пакете.".into());
    }
    let mut names = HashSet::new();
    let mut total = 0usize;
    for file in files {
        total = total
            .checked_add(file.data.len())
            .ok_or("Размер пакета превышает допустимый лимит.")?;
        if file.data.len() > 2 * 1024 * 1024 || total > 16 * 1024 * 1024 {
            return Err("Размер пакета превышает допустимый лимит.".into());
        }
        let parts: Vec<_> = file.name.split('/').collect();
        if parts.len() < 2
            || parts.len() > 4
            || parts[0] != "SHIFT-Pack"
            || file.name.len() > 200
        {
            return Err("Недопустимый путь внутри пакета.".into());
        }
        for part in &parts {
            if part.is_empty()
                || part.ends_with('.')
                || !part
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
            {
                return Err("Недопустимое имя файла внутри пакета.".into());
            }
            let stem = part.split('.').next().unwrap_or("").to_ascii_uppercase();
            if [
                "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7",
                "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8",
                "LPT9",
            ]
            .contains(&stem.as_str())
            {
                return Err("Зарезервированное системное имя файла.".into());
            }
        }
        let lower = file.name.to_ascii_lowercase();
        if !(lower.ends_with(".txt")
            || lower.ends_with(".reg")
            || lower.ends_with(".bat")
            || lower.ends_with(".cfg"))
            || !names.insert(lower)
        {
            return Err("Неразрешённое расширение или дубликат файла в пакете.".into());
        }
    }
    Ok(())
}

/// Сохраняет пакет `SHIFT-Pack` (включая `README.txt` и `Otkat/`) на рабочий стол без автозапуска.
#[tauri::command]
fn save_tweak_pack(app: tauri::AppHandle, files: Vec<PackFile>) -> Result<SavedPack, String> {
    validate_pack(&files)?;
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        Err("Экспорт пакета на рабочий стол доступен только в Windows.".into())
    }
    #[cfg(target_os = "windows")]
    {
        use std::io::Write;
        use tauri::Manager;

        let display_desktop = app.path().desktop_dir().map_err(|e| e.to_string())?;
        let desktop = std::fs::canonicalize(&display_desktop).map_err(|e| e.to_string())?;
        let root = desktop.join("SHIFT_Tweaks");
        std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let root = std::fs::canonicalize(&root).map_err(|e| e.to_string())?;
        if root.parent() != Some(desktop.as_path()) {
            return Err("Некорректная папка рабочего стола.".into());
        }

        let timestamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_nanos();
        let directory_name = format!("pack-{}-{}", timestamp, std::process::id());
        let output = root.join(&directory_name);
        std::fs::create_dir(&output).map_err(|e| e.to_string())?;

        for file in files {
            let path = file
                .name
                .split('/')
                .fold(output.clone(), |p, part| p.join(part));
            let parent = path.parent().ok_or("Некорректный путь.")?;
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            let mut dest = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(path)
                .map_err(|e| e.to_string())?;
            dest.write_all(&file.data)
                .and_then(|_| dest.sync_all())
                .map_err(|e| e.to_string())?;
        }

        let readme = display_desktop
            .join("SHIFT_Tweaks")
            .join(directory_name)
            .join("SHIFT-Pack")
            .join("README.txt");
        let opened = readme.is_file()
            && std::process::Command::new("explorer.exe")
                .arg("/select,")
                .arg(readme)
                .spawn()
                .is_ok();
        Ok(SavedPack { opened })
    }
}

/// Запускает Tauri-приложение RustFlow с регистрацией всех системных команд.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Err(error) = tauri::Builder::default()
        .manage(Mutex::new(TelemetrySampler { system: System::new(), previous: None, disks: Disks::new_with_refreshed_list(), previous_disk: None, gpu_cache: None, last_gpu: None }))
        .manage(Mutex::new(system::Monitor::new()))
        .manage(system::PingState(std::sync::Arc::new(Mutex::new(system::PingHistory::default()))))
        .manage(optimization::OperationLock(std::sync::Arc::new(Mutex::new(()))))
        .setup(|app| {
            use tauri::Emitter;
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                let status = system::game_status();
                let _ = handle.emit("desktop-rust-status", status);
                std::thread::sleep(std::time::Duration::from_secs(2));
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            system::desktop_hardware,
            system::desktop_find_rust,
            system::desktop_game_running,
            system::desktop_monitor,
            system::desktop_ping,
            config::desktop_read_config,
            config::desktop_profile,
            backup::desktop_list_backups,
            backup::desktop_create_backup,
            backup::desktop_restore_backup,
            backup::desktop_delete_backup,
            optimization::desktop_run_plan,
            optimization::desktop_optimize,
            optimization::desktop_flush_dns,
            drivers::desktop_video_drivers,
            drivers::desktop_launch_driver,
            drivers::desktop_hags_state,
            drivers::desktop_set_hags,
            network::desktop_network_adapters,
            network::desktop_set_dns,
            network::desktop_restore_dns,
            network::desktop_reset_dns,
            network::desktop_reset_winsock,
            cleaner::desktop_scan_cleanup,
            cleaner::desktop_clean_logs,
            cleaner::desktop_scan_caches,
            cleaner::desktop_clean_caches,
            config::desktop_apply_config,
            read_windows_info,
            read_telemetry,
            find_rust_directory,
            locate_steam_rust,
            list_backups,
            open_official_support,
            find_driver_installers,
        ])
        .run(tauri::generate_context!()) {
        eprintln!("Не удалось запустить SHIFT: {error}");
    }
}

#[cfg(test)]
mod pack_tests {
    use super::*;

    fn file(name: &str) -> PackFile {
        PackFile {
            name: name.into(),
            data: vec![1],
        }
    }

    #[test]
    fn accepts_pack_and_rejects_unsafe_paths() {
        assert!(validate_pack(&[
            file("SHIFT-Pack/README.txt"),
            file("SHIFT-Pack/Otkat/test.bat"),
        ])
        .is_ok());

        for path in [
            "../evil.bat",
            "SHIFT-Pack/../evil.reg",
            "SHIFT-Pack/C:/evil.bat",
            "SHIFT-Pack/evil.exe",
            "SHIFT-Pack/NUL.txt",
            "SHIFT-Pack/a\\evil.reg",
        ] {
            assert!(validate_pack(&[file(path)]).is_err(), "{path}");
        }

        assert!(validate_pack(&[
            file("SHIFT-Pack/a.txt"),
            file("SHIFT-Pack/A.TXT"),
        ])
        .is_err());
    }
}
