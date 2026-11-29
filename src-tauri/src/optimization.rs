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
pub struct ResultReport { pub backup_id:String, pub message:String, pub skipped:Vec<String> }
pub struct OperationLock(pub Arc<Mutex<()>>);

fn report(app:&tauri::AppHandle,stage:&'static str,percent:u8) { let _=app.emit("desktop-optimization",Progress{stage,percent}); }

fn execute(app:&tauri::AppHandle, options:Options) -> Result<ResultReport,String> {
    if !options.power && !options.game_mode && options.profile.is_none() { return Err("Выберите хотя бы одно действие.".into()); }
    if let Some(ref profile)=options.profile { if profile!="potato" && profile!="combat" { return Err("Неизвестный профиль.".into()); } }
    if options.profile.is_some() && steam_locator::is_rust_running() { return Err("Закройте Rust перед изменением конфигурации.".into()); }
    let (entries,skipped) = match options.profile.map(config::desktop_profile).transpose()? {
        Some(entries) => { let (selected,skipped)=config::filter_installed_config(entries)?; if selected.is_empty() { return Err(format!("Ни один ключ профиля не найден в client.cfg. Пропущены: {}",skipped.join(", "))); } (Some(selected),skipped) },
        None => (None,Vec::new()),
    };
    report(app,"restore",1);
    let manager=Arc::new(BackupManager::new()?);
    let id=manager.create_session("desktop-optimization")?;
    if entries.is_some() {
        let install=steam_locator::locate_rust_installation(None)?;
        manager.snapshot_cfg_file(&id,Path::new(&install.client_cfg_path))?;
        manager.snapshot_cfg_file(&id,Path::new(&install.keys_cfg_path))?;
    }
    if options.power { snapshot_power(&manager,&id)?; }
    if options.game_mode {
        use crate::backup_manager::{RegistryHive,RegistryTarget};
        let targets=["AutoGameModeEnabled","AllowAutoGameMode"].into_iter().map(|value|RegistryTarget { hive:RegistryHive::Hkcu,subkey:r"Software\Microsoft\GameBar".into(),value_name:value.into() }).collect::<Vec<_>>();
        manager.snapshot_registry_targets(&id,&targets)?;
    }
    if options.power || options.game_mode { RestorePointCommand::new("SHIFT before optimization").apply()?; }
    let apply = || -> Result<(),String> {
        if options.power { report(app,"power",16); activate_high_performance(&manager,&id)?; }
        if options.game_mode {
            report(app,"game",40);
            let cmd=RegistryCommand::from_tweak_slug("desktop-game-mode",None,id.clone(),Arc::clone(&manager)).ok_or("Не удалось подготовить Game Mode")?;
            cmd.apply()?;
        }
        if let Some(entries)=entries { report(app,"profile",70); ClientCfgCommand::new_desktop(entries,id.clone(),Arc::clone(&manager))?.apply()?; }
        report(app,"verify",91);
        manager.load_manifest(&id)?;
        Ok(())
    };
    if let Err(error)=apply() {
        let rollback=manager.restore_backup(Some(&id));
        return match rollback { Ok(_)=>Err(format!("Ошибка: {error}. Изменения из снимка {id} откачены.")),Err(e)=>Err(format!("Ошибка: {error}. Откат не завершён: {e}. Снимок: {id}.")) };
    }
    report(app,"done",100);
    Ok(ResultReport { backup_id:id, message:"Выбранные изменения применены. Проверьте настройки Rust в игре.".into(), skipped })
}
fn snapshot_power(manager:&BackupManager,id:&str) -> Result<(),String> {
    #[cfg(windows)] {
        use std::os::windows::process::CommandExt;
        let current=std::process::Command::new("powercfg.exe").arg("/getactivescheme").creation_flags(0x08000000).output().map_err(|e|e.to_string())?;
        if !current.status.success() { return Err("Не удалось определить схему питания.".into()); }
        let original=crate::command_executor::extract_guid(&String::from_utf8_lossy(&current.stdout)).ok_or("Не удалось прочитать GUID схемы питания.")?;
        manager.record_power_plan_backup(id,&original,None)
    }
    #[cfg(not(windows))] { let _=(manager,id);Err("Доступно только в Windows.".into()) }
}
fn activate_high_performance(manager:&BackupManager,id:&str) -> Result<(),String> {
    #[cfg(windows)] {
        use std::os::windows::process::CommandExt;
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

#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
pub struct PlanOptions { pub windows:bool, pub gpu:bool, pub network_cleanup:bool, pub profile:Option<String> }
#[derive(Clone,Serialize)]
#[serde(rename_all="camelCase")]
pub struct PlanStage { stage:&'static str, percent:u8 }
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct PlanEntry { stage:String, success:bool, message:String, backup_id:Option<String>, skipped:Vec<String> }
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct PlanResult { entries:Vec<PlanEntry> }
fn plan_event(app:&tauri::AppHandle,stage:&'static str,percent:u8){ let _=app.emit("desktop-plan-progress",PlanStage {stage,percent}); }
fn plan_run(app:&tauri::AppHandle,options:PlanOptions) -> Result<PlanResult,String> {
    if !options.windows && !options.gpu && !options.network_cleanup && options.profile.is_none(){ return Err("Выберите хотя бы один пункт.".into()); }
    if let Some(profile)=&options.profile { if profile!="potato" && profile!="combat" { return Err("Неизвестный профиль Rust.".into()); } }
    let mut entries=Vec::new();
    plan_event(app,"backup",1);
    if options.windows {
        plan_event(app,"windows",16);
        match execute(app,Options { power:true,game_mode:true,profile:None }) {
            Ok(result)=>entries.push(PlanEntry{stage:"Windows".into(),success:true,message:result.message,backup_id:Some(result.backup_id),skipped:result.skipped}),
            Err(error)=>entries.push(PlanEntry{stage:"Windows".into(),success:false,message:error,backup_id:None,skipped:Vec::new()}),
        }
    }
    if options.gpu {
        plan_event(app,"gpu",48);
        entries.push(PlanEntry {stage:"GPU".into(),success:false,message:"Профиль драйвера не изменён: поддерживаемый универсальный способ для NVIDIA/AMD ещё не подтверждён.".into(),backup_id:None,skipped:Vec::new()});
    }
    if let Some(profile)=options.profile {
        plan_event(app,"profile",62);
        match execute(app,Options { power:false,game_mode:false,profile:Some(profile) }) {
            Ok(result)=>entries.push(PlanEntry{stage:"Rust".into(),success:true,message:result.message,backup_id:Some(result.backup_id),skipped:result.skipped}),
            Err(error)=>entries.push(PlanEntry{stage:"Rust".into(),success:false,message:error,backup_id:None,skipped:Vec::new()}),
        }
    }
    if options.network_cleanup {
        plan_event(app,"cleanup",83);
        entries.push(PlanEntry {stage:"Network / cleanup".into(),success:false,message:"Очистка DNS, standby RAM и файлов не выполнена: их исходное содержимое нельзя полностью восстановить; обратимые TCP/IP параметры не подтверждены.".into(),backup_id:None,skipped:Vec::new()});
    }
    plan_event(app,"verify",95);plan_event(app,"done",100);
    Ok(PlanResult {entries})
}
#[tauri::command]
pub async fn desktop_run_plan(app:tauri::AppHandle,state:tauri::State<'_,OperationLock>,options:PlanOptions) -> Result<PlanResult,String> {
    let lock=Arc::clone(&state.0);
    tauri::async_runtime::spawn_blocking(move || {let _guard=lock.try_lock().map_err(|_|"Другая операция уже выполняется.")?;plan_run(&app,options)}).await.map_err(|e|e.to_string())?
}
