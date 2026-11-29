//! Restrict cleanup to a single old Rust log; do not follow links or accept paths from the UI.
use crate::steam_locator;
use serde::Serialize;
use std::{fs, path::PathBuf, time::{Duration, SystemTime}};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupReport { pub bytes: u64, pub files: usize }

fn candidate() -> Result<Option<(PathBuf, u64)>, String> {
    let home = std::env::var_os("USERPROFILE").ok_or("Папка пользователя недоступна.")?;
    candidate_at(PathBuf::from(home), SystemTime::now())
}

fn candidate_at(home: PathBuf, now: SystemTime) -> Result<Option<(PathBuf, u64)>, String> {
    let mut current = home;
    for part in ["AppData", "LocalLow", "Facepunch Studios LTD", "Rust", "Player-prev.log"] {
        current.push(part);
        let meta = match fs::symlink_metadata(&current) {
            Ok(meta) => meta,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("Не удалось проверить файл: {e}")),
        };
        if meta.file_type().is_symlink() { return Err("Ссылки в пути к журналу не поддерживаются.".into()); }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 { return Err("Точки повторной обработки в пути не поддерживаются.".into()); }
        }
        if part == "Player-prev.log" {
            let age = now.duration_since(meta.modified().map_err(|e| e.to_string())?).unwrap_or(Duration::ZERO);
            if meta.is_file() && age >= Duration::from_secs(7 * 24 * 60 * 60) { return Ok(Some((current, meta.len()))); }
        } else if !meta.is_dir() { return Err("Некорректный путь к журналу.".into()); }
    }
    Ok(None)
}

#[tauri::command]
pub fn desktop_scan_cleanup() -> Result<CleanupReport, String> {
    let found = candidate()?;
    Ok(CleanupReport { bytes: found.as_ref().map_or(0, |(_, size)| *size), files: usize::from(found.is_some()) })
}

#[tauri::command]
pub fn desktop_clean_logs() -> Result<CleanupReport, String> {
    if steam_locator::is_rust_running() { return Err("Закройте Rust перед очисткой.".into()); }
    match candidate()? {
        Some((path, size)) => {
            fs::remove_file(&path).map_err(|e| format!("Не удалось удалить старый журнал: {e}"))?;
            Ok(CleanupReport { bytes: size, files: 1 })
        }
        None => Ok(CleanupReport { bytes: 0, files: 0 }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{File, FileTimes};

    #[test]
    fn only_old_previous_log_is_eligible() -> Result<(), String> {
        let root = std::env::temp_dir().join(format!("shift-cleaner-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let dir = root.join("AppData/LocalLow/Facepunch Studios LTD/Rust");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let path = dir.join("Player-prev.log");
        fs::write(&path, b"old log").map_err(|e| e.to_string())?;
        fs::write(dir.join("Player.log"), b"active log").map_err(|e| e.to_string())?;
        assert!(candidate_at(root.clone(), SystemTime::now())?.is_none());
        let old = SystemTime::now().checked_sub(Duration::from_secs(8 * 24 * 60 * 60)).ok_or("Invalid time")?;
        File::options().write(true).open(&path).and_then(|f| f.set_times(FileTimes::new().set_modified(old))).map_err(|e| e.to_string())?;
        let found = candidate_at(root.clone(), SystemTime::now())?.ok_or("Old log not found")?;
        assert_eq!(found.0, path);
        assert_eq!(found.1, 7);
        assert!(dir.join("Player.log").exists());
        let _ = fs::remove_dir_all(root);
        Ok(())
    }
}
