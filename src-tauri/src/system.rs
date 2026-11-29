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

// Read-only ICMP to a public reference. It is not the game-server RTT.
#[derive(Default)]
pub struct PingHistory { last_probe: Option<Instant>, samples: std::collections::VecDeque<Option<u32>> }
pub struct PingState(pub std::sync::Arc<Mutex<PingHistory>>);
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct PingReport { pub rtt_ms: Option<u32>, pub jitter_ms: Option<f64>, pub loss_percent: f64, pub median_ms: Option<u32>, pub p95_ms: Option<u32>, pub samples: Vec<Option<u32>>, pub error: Option<String> }

fn ping_report(samples: &std::collections::VecDeque<Option<u32>>, error: Option<String>) -> PingReport {
    let mut sorted: Vec<u32> = samples.iter().flatten().copied().collect();
    sorted.sort_unstable();
    let median = sorted.get(sorted.len()/2).copied();
    let percentile_index = sorted.len().saturating_mul(95).div_ceil(100).saturating_sub(1);
    let p95=sorted.get(percentile_index).copied();
    let mut difference=0u64;let mut pairs=0usize;
    for (left,right) in samples.iter().zip(samples.iter().skip(1)) {
        if let (Some(a),Some(b))=(left,right) {difference+=u64::from(a.abs_diff(*b));pairs+=1;}
    }
    let jitter=if pairs==0 {None} else {Some(difference as f64/pairs as f64)};
    let loss=if samples.is_empty(){0.0}else{(samples.len()-sorted.len()) as f64 * 100.0 / samples.len() as f64};
    PingReport { rtt_ms:samples.back().copied().flatten(),jitter_ms:jitter,loss_percent:loss,median_ms:median,p95_ms:p95,samples:samples.iter().copied().collect(),error }
}

#[cfg(windows)]
fn probe_icmp() -> Result<u32,String> {
    use windows_sys::Win32::{Foundation::{GetLastError,INVALID_HANDLE_VALUE},NetworkManagement::IpHelper::{IcmpCloseHandle,IcmpCreateFile,IcmpSendEcho,ICMP_ECHO_REPLY}};
    struct IcmpHandle(windows_sys::Win32::Foundation::HANDLE);
    impl Drop for IcmpHandle { fn drop(&mut self) { unsafe { IcmpCloseHandle(self.0); } } }
    let raw=unsafe{IcmpCreateFile()};
    if raw==INVALID_HANDLE_VALUE || raw.is_null() { return Err(format!("ICMP недоступен (Windows {}).",unsafe{GetLastError()})); }
    let handle=IcmpHandle(raw);
    let data=b"SHIFT";
    // u64 storage gives the reply structure adequate alignment on x64.
    let byte_count=std::mem::size_of::<ICMP_ECHO_REPLY>()+data.len()+8;
    let mut response=vec![0u64;byte_count.div_ceil(std::mem::size_of::<u64>())];
    let reply_bytes=u32::try_from(response.len()*std::mem::size_of::<u64>()).map_err(|e|e.to_string())?;
    let dest=u32::from_ne_bytes([1,1,1,1]);
    let count=unsafe { IcmpSendEcho(handle.0,dest,data.as_ptr().cast(),u16::try_from(data.len()).map_err(|e|e.to_string())?,std::ptr::null(),response.as_mut_ptr().cast(),reply_bytes,800) };
    if count==0 { let error=unsafe{GetLastError()};return Err(format!("Нет ICMP-ответа от 1.1.1.1 (Windows {error}); пакеты могут фильтроваться.")); }
    let reply=unsafe{&*(response.as_ptr().cast::<ICMP_ECHO_REPLY>())};
    if reply.Status!=0 { return Err(format!("ICMP-ответ: код {}.",reply.Status)); }
    Ok(reply.RoundTripTime)
}
#[cfg(not(windows))]
fn probe_icmp() -> Result<u32,String> { Err("ICMP-измерение доступно только в Windows.".into()) }

#[tauri::command]
pub async fn desktop_ping(state:tauri::State<'_,PingState>) -> Result<PingReport,String> {
    let shared=std::sync::Arc::clone(&state.0);
    tauri::async_runtime::spawn_blocking(move || {
        let mut state=shared.try_lock().map_err(|_|"Предыдущий ICMP-запрос ещё выполняется.")?;
        let now=Instant::now();
        if state.last_probe.is_some_and(|time|now.duration_since(time)<std::time::Duration::from_millis(1000)) {return Err("ICMP-измерение ограничено одним запросом в секунду.".into());}
        state.last_probe=Some(now);
        let outcome=probe_icmp();let error=outcome.as_ref().err().cloned();
        state.samples.push_back(outcome.ok());
        if state.samples.len()>60 {state.samples.pop_front();}
        Ok(ping_report(&state.samples,error))
    }).await.map_err(|e|e.to_string())?
}

#[cfg(test)]
mod ping_tests {
    use super::*;
    #[test]
    fn metrics_preserve_lost_samples() {
        let samples=std::collections::VecDeque::from([Some(10),Some(20),None,Some(30)]);
        let report=ping_report(&samples,None);
        assert_eq!(report.rtt_ms,Some(30));assert_eq!(report.jitter_ms,Some(10.0));assert_eq!(report.loss_percent,25.0);assert_eq!(report.median_ms,Some(20));assert_eq!(report.p95_ms,Some(30));
    }
}
