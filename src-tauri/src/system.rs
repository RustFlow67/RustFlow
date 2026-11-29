//! Read-only operating system and Rust installation queries.
use crate::{hardware_info::{read_windows_hardware, WindowsHardwareInfo}, steam_locator::{self, RustInstallPaths}};

#[tauri::command]
pub fn desktop_hardware() -> Result<WindowsHardwareInfo, String> { read_windows_hardware() }

#[tauri::command]
pub fn desktop_find_rust() -> Result<RustInstallPaths, String> { steam_locator::locate_rust_installation(None) }

#[tauri::command]
pub fn desktop_game_running() -> Result<bool, String> {
    let mut system = sysinfo::System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    if system.processes().is_empty() { return Err("Не удалось получить список процессов Windows; фон приостановлен.".into()); }
    Ok(system.processes().values().any(|p| p.name().to_string_lossy().eq_ignore_ascii_case("RustClient.exe")))
}

#[derive(Clone,serde::Serialize)]
#[serde(rename_all="camelCase")]
pub struct GameStatus { pub running: Option<bool>, pub error: Option<String> }
pub fn game_status() -> GameStatus {
    match desktop_game_running() {
        Ok(running) => GameStatus { running: Some(running), error: None },
        Err(error) => GameStatus { running: None, error: Some(error) },
    }
}

use serde::Serialize;
use std::{sync::Mutex, time::Instant};
use sysinfo::{Networks, ProcessesToUpdate, System};

pub struct Monitor { system: System, networks: Networks, previous: Option<Instant> }
impl Monitor {
    pub fn new() -> Self { Self { system:System::new(), networks:Networks::new_with_refreshed_list(), previous:None } }
}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct ProcessRow { pid: u32, name: String, cpu: f32, memory: u64, io_per_sec: Option<f64> }
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct MonitorSnapshot { processes: Vec<ProcessRow>, received_per_sec: Option<f64>, transmitted_per_sec: Option<f64> }

#[tauri::command]
pub fn desktop_monitor(state: tauri::State<'_, Mutex<Monitor>>) -> Result<MonitorSnapshot,String> {
    let mut monitor=state.lock().map_err(|_| "Мониторинг недоступен.")?;
    let now=Instant::now();
    let elapsed=monitor.previous.map(|before| now.duration_since(before).as_secs_f64()).filter(|secs| *secs >= 0.2);
    monitor.system.refresh_processes(ProcessesToUpdate::All,true);
    monitor.networks.refresh();
    let mut processes: Vec<_>=monitor.system.processes().iter().map(|(pid,process)| {
        let io=process.disk_usage();
        ProcessRow { pid:pid.as_u32(), name:process.name().to_string_lossy().into_owned(), cpu:process.cpu_usage(), memory:process.memory(), io_per_sec:elapsed.map(|secs| (io.read_bytes+io.written_bytes) as f64 / secs) }
    }).collect();
    processes.sort_by(|a,b| b.cpu.total_cmp(&a.cpu).then_with(|| b.memory.cmp(&a.memory)));
    let received=monitor.networks.values().map(|n| n.received()).sum::<u64>();
    let transmitted=monitor.networks.values().map(|n| n.transmitted()).sum::<u64>();
    monitor.previous=Some(now);
    Ok(MonitorSnapshot { processes, received_per_sec:elapsed.map(|secs|received as f64/secs), transmitted_per_sec:elapsed.map(|secs|transmitted as f64/secs) })
}

// TCP connection latency to a public DNS endpoint, not latency to a Rust server.
#[tauri::command]
pub async fn desktop_ping() -> Result<u128,String> {
    tauri::async_runtime::spawn_blocking(|| {
        let addr=std::net::SocketAddr::from(([1,1,1,1],443));
        let start=Instant::now();
        std::net::TcpStream::connect_timeout(&addr, std::time::Duration::from_secs(2)).map_err(|e|format!("Нет ответа: {e}"))?;
        Ok(start.elapsed().as_millis())
    }).await.map_err(|e|e.to_string())?
}
