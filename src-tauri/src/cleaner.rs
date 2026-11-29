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

#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct CleanupSummary { pub files: usize, pub bytes: u64, pub skipped: usize }

// Only fixed, user-profile-relative directories, never paths supplied by the UI.
fn safe_metadata(path: &std::path::Path) -> Result<Option<fs::Metadata>,String> {
    let meta=match fs::symlink_metadata(path) { Ok(meta)=>meta, Err(e) if e.kind()==std::io::ErrorKind::NotFound => return Ok(None), Err(e)=>return Err(e.to_string()) };
    if meta.file_type().is_symlink() { return Err("Обнаружена ссылка в пути очистки.".into()); }
    #[cfg(windows)] { use std::os::windows::fs::MetadataExt; if meta.file_attributes() & 0x400 != 0 { return Err("Обнаружена точка повторной обработки в пути очистки.".into()); } }
    Ok(Some(meta))
}
fn cleanup_root(home: &std::path::Path, components: &[&str]) -> Result<Option<PathBuf>,String> {
    let mut current=home.to_path_buf();
    if !safe_metadata(&current)?.is_some_and(|m|m.is_dir()) { return Ok(None); }
    for component in components {
        current.push(component);
        if !safe_metadata(&current)?.is_some_and(|m|m.is_dir()) { return Ok(None); }
    }
    Ok(Some(current))
}
fn visit_old_files(dir: &std::path::Path, depth: usize, now: SystemTime, out: &mut Vec<(PathBuf,u64)>, skipped: &mut usize) {
    if depth>4 || out.len()>=10000 { *skipped+=1; return; }
    let entries=match fs::read_dir(dir) { Ok(entries)=>entries, Err(_)=>{*skipped+=1; return;} };
    for entry in entries {
        if out.len()>=10000 { *skipped+=1; break; }
        let entry=match entry { Ok(entry)=>entry, Err(_)=>{*skipped+=1;continue;} };
        let path=entry.path();
        let meta=match safe_metadata(&path) { Ok(Some(meta))=>meta, _=>{*skipped+=1;continue;} };
        if meta.is_dir() { visit_old_files(&path,depth+1,now,out,skipped); }
        else if meta.is_file() && meta.modified().ok().and_then(|m|now.duration_since(m).ok()).is_some_and(|age|age>=Duration::from_secs(7*24*60*60)) { out.push((path,meta.len())); }
    }
}
fn collect_cleanup(home: &std::path::Path, now: SystemTime) -> (Vec<(PathBuf,u64)>,usize) {
    let mut out=Vec::new();let mut skipped=0;
    for parts in [
        &["AppData","Local","D3DSCache"][..],
        &["AppData","Local","NVIDIA","DXCache"][..],
        &["AppData","Local","AMD","DxCache"][..],
        &["AppData","Local","Temp"][..],
    ] {
        match cleanup_root(home,parts) { Ok(Some(dir))=>visit_old_files(&dir,0,now,&mut out,&mut skipped),Ok(None)=>{},Err(_)=>skipped+=1 }
    }
    match candidate_at(home.to_path_buf(),now) { Ok(Some(file))=>out.push(file),Ok(None)=>{},Err(_)=>skipped+=1 }
    (out,skipped)
}
fn safe_parents(home: &std::path::Path, path: &std::path::Path) -> bool {
    let relative=match path.strip_prefix(home) { Ok(relative)=>relative,Err(_)=>return false };
    let mut current=home.to_path_buf();
    if !safe_metadata(&current).ok().flatten().is_some_and(|m|m.is_dir()) { return false; }
    let Some(parent)=relative.parent() else { return false; };
    for component in parent.components() {
        if !matches!(component,std::path::Component::Normal(_)) { return false; }
        current.push(component.as_os_str());
        if !safe_metadata(&current).ok().flatten().is_some_and(|m|m.is_dir()) { return false; }
    }
    true
}
pub(crate) fn cleanup_all(delete:bool) -> Result<CleanupSummary,String> {
    if delete && steam_locator::is_rust_running() { return Err("Закройте Rust перед очисткой.".into()); }
    let home=PathBuf::from(std::env::var_os("USERPROFILE").ok_or("Папка пользователя недоступна.")?);
    let (files,mut skipped)=collect_cleanup(&home,SystemTime::now());
    let mut report=CleanupSummary { files:0,bytes:0,skipped:0 };
    for (path,size) in files {
        if delete {
            // Recheck file type and age immediately before unlinking. Locks and access failures are reported.
            let eligible=safe_parents(&home,&path) && safe_metadata(&path).ok().flatten().is_some_and(|m|m.is_file() && m.modified().ok().and_then(|t|SystemTime::now().duration_since(t).ok()).is_some_and(|age|age>=Duration::from_secs(7*24*60*60)));
            if !eligible || fs::remove_file(&path).is_err() { skipped+=1;continue; }
        }
        report.files+=1;report.bytes+=size;
    }
    report.skipped=skipped;Ok(report)
}
#[tauri::command]
pub fn desktop_scan_caches() -> Result<CleanupSummary,String> { cleanup_all(false) }
#[tauri::command]
pub fn desktop_clean_caches() -> Result<CleanupSummary,String> { cleanup_all(true) }

#[cfg(test)]
mod cache_tests {
    use super::*;
    use std::fs::{File,FileTimes};
    #[test]
    fn cleanup_only_finds_old_files_in_allowlisted_roots() -> Result<(),String> {
        let home=std::env::temp_dir().join(format!("shift-cache-test-{}",std::process::id()));
        let _=fs::remove_dir_all(&home);
        let dir=home.join("AppData/Local/D3DSCache");
        fs::create_dir_all(&dir).map_err(|e|e.to_string())?;
        let old=dir.join("old.bin");let new=dir.join("new.bin");
        fs::write(&old,b"old").map_err(|e|e.to_string())?;fs::write(&new,b"new").map_err(|e|e.to_string())?;
        let time=SystemTime::now().checked_sub(Duration::from_secs(8*24*60*60)).ok_or("invalid time")?;
        File::options().write(true).open(&old).and_then(|f|f.set_times(FileTimes::new().set_modified(time))).map_err(|e|e.to_string())?;
        let (files,_)=collect_cleanup(&home,SystemTime::now());
        assert_eq!(files.len(),1);assert_eq!(files[0].0,old);
        let _=fs::remove_dir_all(home);Ok(())
    }
}
