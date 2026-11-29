//! One-click план: реальные, обратимые шаги со снимками и точкой восстановления.
//!
//! Каждый выбранный шаг выполняется отдельно и получает собственный результат в отчёте:
//! успех, понятная причина отказа или список пропущенных ключей. Системные шаги
//! (схема питания, реестр) не применяются, если не удалось создать точку восстановления.
//! Очистка временных файлов необратима и честно помечается в отчёте.
use crate::{backup_manager::BackupManager, cleaner, command_executor::{ClientCfgCommand, RegistryCommand, RestorePointCommand, TweakCommand}, config, steam_locator};
use serde::{Deserialize,Serialize};
use std::{path::Path,sync::{Arc,Mutex}};
use tauri::Emitter;

pub struct OperationLock(pub Arc<Mutex<()>>);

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
pub struct PlanOptions {
    #[serde(default)] pub power:bool,
    #[serde(default)] pub game_mode:bool,
    #[serde(default)] pub telemetry:bool,
    #[serde(default)] pub temp_cleanup:bool,
    #[serde(default)] pub profile:Option<String>,
}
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

fn entry(stage:&str, outcome:Result<String,String>, backup_id:Option<String>, skipped:Vec<String>) -> PlanEntry {
    match outcome {
        Ok(message)=>PlanEntry { stage:stage.into(),success:true,message,backup_id,skipped },
        Err(message)=>PlanEntry { stage:stage.into(),success:false,message,backup_id:None,skipped },
    }
}

fn plan_run(app:&tauri::AppHandle,options:PlanOptions) -> Result<PlanResult,String> {
    let system_selected=options.power||options.game_mode||options.telemetry;
    if !system_selected && !options.temp_cleanup && options.profile.is_none(){ return Err("Выберите хотя бы одно действие.".into()); }
    if let Some(profile)=&options.profile { if profile!="potato" && profile!="combat" { return Err("Неизвестный профиль Rust.".into()); } }
    let total=((options.power as usize)+(options.game_mode as usize)+(options.telemetry as usize)+(options.temp_cleanup as usize)+(options.profile.is_some() as usize)+1).max(1);
    let mut done=0usize;
    let mut tick=|app:&tauri::AppHandle,stage:&'static str| {
        done+=1;
        plan_event(app,stage,((done as f64/total as f64)*100.0) as u8);
    };
    let mut entries=Vec::new();
    let manager=Arc::new(BackupManager::new()?);
    plan_event(app,"backup",1);

    // Системные шаги требуют точку восстановления; без неё они не применяются.
    let mut system_blocked:Option<String>=None;
    let mut system_id:Option<String>=None;
    if system_selected {
        match manager.create_session("desktop-optimization-system") {
            Ok(id)=>system_id=Some(id),
            Err(error)=>system_blocked=Some(format!("Не удалось создать снимок: {error}")),
        }
        if system_blocked.is_none() {
            tick(app,"restore-point");
            match RestorePointCommand::new("SHIFT before optimization").apply() {
                Ok(outcome)=>entries.push(entry("Защита",Ok(outcome.message),None,Vec::new())),
                Err(error)=>{ system_blocked=Some(format!("Точка восстановления не создана: {error}")); entries.push(entry("Защита",Err(system_blocked.clone().unwrap()),None,Vec::new())); }
            }
        }
    }
    let system_guard=|blocked:&Option<String>| -> Result<(),String> {
        match blocked { Some(reason)=>Err(reason.clone()), None=>Ok(()) }
    };

    if options.power {
        tick(app,"power");
        let outcome=(|| -> Result<String,String> {
            system_guard(&system_blocked)?;
            let id=system_id.as_deref().ok_or("Снимок системы не создан.")?;
            snapshot_power(&manager,id)?;
            activate_high_performance(&manager,id)?;
            Ok("Схема питания переключена на «Высокая производительность». Исходная схема сохранена в снимке.".into())
        })();
        entries.push(entry("Схема питания",outcome,system_id.clone(),Vec::new()));
    }
    if options.game_mode {
        tick(app,"game-mode");
        let outcome=(|| -> Result<String,String> {
            system_guard(&system_blocked)?;
            let id=system_id.clone().ok_or("Снимок системы не создан.")?;
            let cmd=RegistryCommand::from_tweak_slug("desktop-game-mode",None,id,Arc::clone(&manager)).ok_or("Не удалось подготовить Игровой режим.")?;
            Ok(cmd.apply()?.message)
        })();
        entries.push(entry("Игровой режим",outcome,system_id.clone(),Vec::new()));
    }
    if options.telemetry {
        tick(app,"telemetry");
        let outcome=(|| -> Result<String,String> {
            system_guard(&system_blocked)?;
            let id=system_id.clone().ok_or("Снимок системы не создан.")?;
            let cmd=RegistryCommand::from_tweak_slug("desktop-telemetry-off",None,id,Arc::clone(&manager)).ok_or("Не удалось подготовить отключение телеметрии.")?;
            Ok(cmd.apply()?.message)
        })();
        entries.push(entry("Телеметрия",outcome,system_id.clone(),Vec::new()));
    }
    if let Some(profile)=options.profile {
        tick(app,"profile");
        let outcome=(|| -> Result<(String,Vec<String>,String),String> {
            if steam_locator::is_rust_running() { return Err("Закройте Rust перед изменением конфигурации.".into()); }
            let raw=config::desktop_profile(profile)?;
            let (selected,skipped)=config::filter_installed_config(raw)?;
            if selected.is_empty() { return Err(format!("Ни один ключ профиля не найден в установленном client.cfg. Пропущены: {}",skipped.join(", "))); }
            let id=manager.create_session("desktop-optimization-cfg")?;
            let install=steam_locator::locate_rust_installation(None)?;
            manager.snapshot_cfg_file(&id,Path::new(&install.client_cfg_path))?;
            manager.snapshot_cfg_file(&id,Path::new(&install.keys_cfg_path))?;
            let outcome=ClientCfgCommand::new_desktop(selected,id.clone(),Arc::clone(&manager))?.apply()?;
            Ok((format!("{} Снимок: {id}.",outcome.message),skipped,id))
        })();
        match outcome {
            Ok((message,skipped,id))=>entries.push(PlanEntry { stage:"Профиль Rust".into(),success:true,message,backup_id:Some(id),skipped }),
            Err(message)=>entries.push(PlanEntry { stage:"Профиль Rust".into(),success:false,message,backup_id:None,skipped:Vec::new() }),
        }
    }
    if options.temp_cleanup {
        tick(app,"cleanup");
        let outcome=cleaner::cleanup_all(true).map(|report|format!("Удалено файлов: {}, освобождено: {} байт. Пропущено (заняты или недоступны): {}. Действие необратимо.",report.files,report.bytes,report.skipped));
        entries.push(entry("Очистка",outcome,None,Vec::new()));
    }
    plan_event(app,"verify",95);
    plan_event(app,"done",100);
    Ok(PlanResult {entries})
}
#[tauri::command]
pub async fn desktop_run_plan(app:tauri::AppHandle,state:tauri::State<'_,OperationLock>,options:PlanOptions) -> Result<PlanResult,String> {
    let lock=Arc::clone(&state.0);
    tauri::async_runtime::spawn_blocking(move || {let _guard=lock.try_lock().map_err(|_|"Другая операция уже выполняется.")?;plan_run(&app,options)}).await.map_err(|e|e.to_string())?
}
