//! Restricted client.cfg previews and updates. No commands execute in the game.
use crate::{command_executor::{parse_cfg_entries, CfgKeyValue, CommandExecutor, CommandOutcome}, steam_locator};
use serde::Serialize;
use std::{collections::HashSet, fs};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigPreview { pub entries: Vec<CfgKeyValue>, pub path: String }

#[tauri::command]
pub fn desktop_read_config() -> Result<ConfigPreview, String> {
    let install = steam_locator::locate_rust_installation(None)?;
    let contents = fs::read_to_string(&install.client_cfg_path).map_err(|e| format!("Не удалось прочитать client.cfg: {e}"))?;
    Ok(ConfigPreview { entries: parse_cfg_entries(&contents)?, path: install.client_cfg_path })
}

#[tauri::command]
pub fn desktop_profile(id: String) -> Result<Vec<CfgKeyValue>, String> {
    let values: [(&str, &str); 3] = match id.as_str() {
        "balanced" => [("graphics.quality", "3"), ("graphics.shadowquality", "1"), ("graphics.drawdistance", "1500")],
        "fps" => [("graphics.quality", "1"), ("graphics.shadowquality", "0"), ("graphics.drawdistance", "1000")],
        "quality" => [("graphics.quality", "5"), ("graphics.shadowquality", "2"), ("graphics.drawdistance", "2000")],
        "raid" => [("graphics.quality", "2"), ("graphics.shadowquality", "0"), ("graphics.drawdistance", "1200")],
        _ => return Err("Неизвестный профиль.".into()),
    };
    Ok(values.iter().map(|(key,value)| CfgKeyValue { key: (*key).into(), value: (*value).into() }).collect())
}

#[tauri::command]
pub fn desktop_apply_config(entries: Vec<CfgKeyValue>) -> Result<CommandOutcome, String> {
    if entries.is_empty() || entries.len() > 3 { return Err("Выберите от одного до трёх параметров.".into()); }
    let mut keys = HashSet::new();
    let mut cfg = String::new();
    for entry in entries {
        let range = match entry.key.as_str() {
            "graphics.quality" => 0..=6,
            "graphics.shadowquality" => 0..=2,
            "graphics.drawdistance" => 100..=2500,
            _ => return Err(format!("Параметр {} пока не поддерживается.", entry.key)),
        };
        let value: i32 = entry.value.parse().map_err(|_| "Ожидалось целое значение.".to_string())?;
        if !range.contains(&value) || !keys.insert(entry.key.clone()) { return Err("Недопустимое или повторное значение параметра.".into()); }
        cfg.push_str(&format!("{} \"{}\"\n", entry.key, value));
    }
    CommandExecutor::new()?.apply_client_cfg_only(&cfg, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profiles_only_contain_restricted_graphics_keys() -> Result<(), String> {
        for id in ["balanced", "fps", "quality", "raid"] {
            let entries = desktop_profile(id.into())?;
            assert_eq!(entries.len(), 3);
            assert!(entries.iter().all(|entry| crate::command_executor::is_graphics_cfg_key(&entry.key)));
        }
        assert!(desktop_profile("unknown".into()).is_err());
        Ok(())
    }

    #[test]
    fn rejects_unapproved_and_out_of_range_changes_before_io() {
        assert!(desktop_apply_config(vec![CfgKeyValue { key: "gc.buffer".into(), value: "2048".into() }]).is_err());
        assert!(desktop_apply_config(vec![CfgKeyValue { key: "graphics.quality".into(), value: "999".into() }]).is_err());
    }
}
