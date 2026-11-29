//! Explicit, rollback-backed operations. No injection or background service disabling.
use crate::{backup_manager::BackupManager, command_executor::{ClientCfgCommand, RegistryCommand, RestorePointCommand, TweakCommand}, config, steam_locator};
use serde::{Deserialize,Serialize};
use std::{path::Path,sync::{Arc,Mutex}};
use tauri::Emitter;

#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
pub struct Options { pub power: bool, pub game_mode: bool, pub profile: Option<String> }
#[derive(Clone,Serialize)]
#[serde(rename_all="camelCase")]
struct Progress { stage: &'static str, percent: u8 }
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct ResultReport { pub backup_id:String, pub message:String }
pub struct OperationLock(pub Arc<Mutex<()>>);

fn report(app:&tauri::AppHandle,stage:&'static str,percent:u8) { let _=app.emit("desktop-optimization",Progress{stage,percent}); }

fn execute(app:&tauri::AppHandle, options:Options) -> Result<ResultReport,String> {
    if !options.power && !options.game_mode && options.profile.is_none() { return Err("Выберите хотя бы одно действие.".into()); }
    if let Some(ref profile)=options.profile { if profile!="potato" && profile!="combat" { return Err("Неизвестный профиль.".into()); } }
    if options.profile.is_some() && steam_locator::is_rust_running() { return Err("Закройте Rust перед изменением конфигурации.".into()); }
    let entries=options.profile.map(config::desktop_profile).transpose()?;
    report(app,"restore",1);
    if options.power || options.game_mode { RestorePointCommand::new("SHIFT before optimization").apply()?; }
    let manager=Arc::new(BackupManager::new()?);
    let id=manager.create_session("desktop-optimization")?;
    let apply = || -> Result<(),String> {
        if entries.is_some() {
            let install=steam_locator::locate_rust_installation(None)?;
            manager.snapshot_cfg_file(&id,Path::new(&install.client_cfg_path))?;
            manager.snapshot_cfg_file(&id,Path::new(&install.keys_cfg_path))?;
        }
        report(app,"power",16);
        if options.power { activate_high_performance(&manager,&id)?; }
        report(app,"game",40);
        if options.game_mode {
            let cmd=RegistryCommand::from_tweak_slug("desktop-game-mode",None,id.clone(),Arc::clone(&manager)).ok_or("Не удалось подготовить Game Mode")?;
            cmd.apply()?;
        }
        report(app,"profile",70);
        if let Some(entries)=entries { ClientCfgCommand::new_desktop(entries,id.clone(),Arc::clone(&manager))?.apply()?; }
        report(app,"verify",91);
        manager.load_manifest(&id)?;
        Ok(())
    };
    if let Err(error)=apply() {
        let rollback=manager.restore_backup(Some(&id));
        return match rollback { Ok(_)=>Err(format!("Ошибка: {error}. Изменения из снимка {id} откачены.")),Err(e)=>Err(format!("Ошибка: {error}. Откат не завершён: {e}. Снимок: {id}.")) };
    }
    report(app,"done",100);
    Ok(ResultReport { backup_id:id, message:"Выбранные изменения применены. Проверьте настройки Rust в игре.".into() })
}
fn activate_high_performance(manager:&BackupManager,id:&str) -> Result<(),String> {
    #[cfg(windows)] {
        use std::os::windows::process::CommandExt;
        let current=std::process::Command::new("powercfg.exe").arg("/getactivescheme").creation_flags(0x08000000).output().map_err(|e|e.to_string())?;
        if !current.status.success() { return Err("Не удалось определить схему питания.".into()); }
        let original=crate::command_executor::extract_guid(&String::from_utf8_lossy(&current.stdout)).ok_or("Не удалось прочитать GUID схемы питания.")?;
        manager.record_power_plan_backup(id,&original,None)?;
        let status=std::process::Command::new("powercfg.exe").args(["/setactive","8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c"]).creation_flags(0x08000000).status().map_err(|e|e.to_string())?;
        if !status.success() { return Err("Схема высокой производительности недоступна или недостаточно прав.".into()); }
        manager.append_applied_command(id,"desktop-high-performance")?;
        Ok(())
    }
    #[cfg(not(windows))] { let _=(manager,id);Err("Доступно только в Windows.".into()) }
}
#[tauri::command]
pub async fn desktop_optimize(app:tauri::AppHandle,state:tauri::State<'_,OperationLock>,options:Options) -> Result<ResultReport,String> {
    let lock=Arc::clone(&state.0);
    tauri::async_runtime::spawn_blocking(move || { let _guard=lock.try_lock().map_err(|_|"Другая операция уже выполняется.")?; execute(&app,options) }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
pub async fn desktop_flush_dns() -> Result<String,String> {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(windows)] {
            use std::os::windows::process::CommandExt;
            let result=std::process::Command::new("ipconfig.exe").arg("/flushdns").creation_flags(0x08000000).output().map_err(|e|e.to_string())?;
            if !result.status.success() { return Err("Очистка DNS не выполнена. Проверьте права Windows.".into()); }
            Ok("Кэш DNS очищен. Это действие не отменяется и может временно замедлить первые запросы.".into())
        }
        #[cfg(not(windows))] { Err("Команда доступна только в Windows.".into()) }
    }).await.map_err(|e|e.to_string())?
}
