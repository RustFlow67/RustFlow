//! Read-only operating system and Rust installation queries.
use crate::{hardware_info::{read_windows_hardware, WindowsHardwareInfo}, steam_locator::{self, RustInstallPaths}};

#[tauri::command]
pub fn desktop_hardware() -> Result<WindowsHardwareInfo, String> { read_windows_hardware() }

#[tauri::command]
pub fn desktop_find_rust() -> Result<RustInstallPaths, String> { steam_locator::locate_rust_installation(None) }

#[tauri::command]
pub fn desktop_game_running() -> Result<bool, String> { Ok(steam_locator::is_rust_running()) }
