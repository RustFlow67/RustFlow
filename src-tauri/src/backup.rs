//! Desktop snapshots; legacy RustFlow backups remain visible and restorable.
use crate::{backup_manager::{BackupManager, BackupSummary, RestoreReport}, command_executor::CommandExecutor};
use std::{fs,path::PathBuf};

fn legacy() -> Option<BackupManager> {
    std::env::var_os("APPDATA").map(|p| BackupManager::with_base_dir(PathBuf::from(p).join("RustFlow").join("backups")))
}
fn manager_for(id: &str) -> Result<BackupManager,String> {
    let current=BackupManager::new()?;
    if current.session_dir(id)?.join("manifest.json").is_file() { return Ok(current); }
    if let Some(old)=legacy() { if old.session_dir(id)?.join("manifest.json").is_file() { return Ok(old); } }
    Err("Резервная копия не найдена.".into())
}
#[tauri::command]
pub fn desktop_list_backups() -> Result<Vec<BackupSummary>, String> {
    let mut list=BackupManager::new()?.list_backups()?;
    if let Some(old)=legacy() { list.extend(old.list_backups()?); }
    list.sort_by(|a,b|b.created_at_unix.cmp(&a.created_at_unix));
    Ok(list)
}
#[tauri::command]
pub fn desktop_create_backup() -> Result<String, String> { CommandExecutor::new()?.backup_game_configs(None) }
#[tauri::command]
pub fn desktop_restore_backup(id: String) -> Result<RestoreReport, String> {
    let manager=manager_for(&id)?;
    let manifest=manager.load_manifest(&id)?;
    let system=manifest.power_plan_backup.is_some() || !manifest.registry_backups.is_empty();
    if system && (manifest.label != "desktop-optimization" || manifest.registry_backups.iter().any(|snap| {
        snap.hive != crate::backup_manager::RegistryHive::Hkcu || !snap.subkey.eq_ignore_ascii_case(r"Software\Microsoft\GameBar") ||
        !(snap.value_name.eq_ignore_ascii_case("AutoGameModeEnabled") || snap.value_name.eq_ignore_ascii_case("AllowAutoGameMode"))
    })) { return Err("Этот снимок содержит неподдерживаемые системные изменения.".into()); }
    manager.restore_backup(Some(&id))
}
#[tauri::command]
pub fn desktop_delete_backup(id: String) -> Result<String,String> {
    let manager=manager_for(&id)?;
    let dir=manager.session_dir(&id)?;
    let metadata=fs::symlink_metadata(&dir).map_err(|e|e.to_string())?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() { return Err("Недопустимая папка резервной копии.".into()); }
    #[cfg(windows)] { use std::os::windows::fs::MetadataExt; if metadata.file_attributes() & 0x400 != 0 { return Err("Папка является точкой повторной обработки.".into()); } }
    manager.load_manifest(&id)?;
    fs::remove_dir_all(dir).map_err(|e|format!("Не удалось удалить копию: {e}"))?;
    Ok(format!("Копия {id} удалена."))
}
