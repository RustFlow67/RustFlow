//! Operations reuse the existing snapshot manager; backup is always mandatory.
use crate::{backup_manager::{BackupManager, BackupSummary, RestoreReport}, command_executor::CommandExecutor};

#[tauri::command]
pub fn desktop_list_backups() -> Result<Vec<BackupSummary>, String> { BackupManager::new()?.list_backups() }

#[tauri::command]
pub fn desktop_create_backup() -> Result<String, String> { CommandExecutor::new()?.backup_game_configs(None) }

#[tauri::command]
pub fn desktop_restore_backup(id: String) -> Result<RestoreReport, String> {
    let manager = BackupManager::new()?;
    let manifest = manager.load_manifest(&id)?;
    if manifest.cfg_backups.is_empty() || !manifest.registry_backups.is_empty() || manifest.power_plan_backup.is_some() {
        return Err("Доступны только снимки конфигурации без изменений системы.".into());
    }
    manager.restore_backup(Some(&id))
}
