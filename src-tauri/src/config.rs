//! User-reviewed Rust presets. Unknown commands can be ignored by the game;
//! a successful write is not proof that a particular game version supports them.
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

// Round installed RAM to GiB: >=32 GiB -> 4096 MiB; >=16 -> 2048;
// 12-15 -> 1024 and smaller systems -> 256 MiB.
fn gc_for_ram(bytes: u64) -> &'static str {
    let gib = bytes.saturating_add(536_870_912) / 1_073_741_824;
    if gib >= 32 { "4096" } else if gib >= 16 { "2048" } else if gib >= 12 { "1024" } else { "256" }
}

fn profile_for_ram(id: &str, ram: u64) -> Result<Vec<CfgKeyValue>, String> {
    let values: Vec<(&str,&str)> = match id {
        "potato" => vec![
            ("graphics.quality","0"),("graphics.shadowquality","0"),("graphics.shadowlights","1"),
            ("decor.quality","0"),("grass.quality","0"),("terrain.quality","25"),("tree.meshes","10"),
            ("tree.quality","25"),("mesh.quality","25"),("particle.quality","0"),("graphics.lodbias","0.5"),
            ("graphics.drawdistance","1000"),("graphics.parallax","0"),
            ("water.quality","0"),("water.reflections","0"),("grass.displacement","0"),("gc.buffer",gc_for_ram(ram)),
        ],
        "combat" => vec![
            ("fps.limit","0"),("fps.limitinmenu","0"),("fps.limitinbackground","0"),("graphics.vsync","0"),("graphics.drawdistance","1500"),
            ("water.reflections","0"),("water.quality","0"),("grass.displacement","1"),
            ("graphicssettings.billboardsfacecameraposition","0"),("graphics.texturequality","1"),
            ("graphicssettings.globaltexturemipmaplimit","1"),("graphicssettings.anisotropicfiltering","1"),
            ("graphics.af","8"),("graphics.parallax","0"),("graphics.shadowquality","0"),("graphics.shadowlights","1"),
            ("decor.quality","25"),("grass.quality","0"),("terrain.quality","25"),("tree.meshes","25"),
            ("tree.quality","100"),("mesh.quality","50"),("graphics.lodbias","1.0"),("particle.quality","25"),
        ],
        _ => return Err("Неизвестный профиль.".into()),
    };
    Ok(values.into_iter().map(|(key,value)| CfgKeyValue { key:key.into(), value:value.into() }).collect())
}

#[tauri::command]
pub fn desktop_profile(id: String) -> Result<Vec<CfgKeyValue>, String> {
    let mut system = sysinfo::System::new();
    system.refresh_memory();
    let ram=system.total_memory();
    if id == "potato" && ram == 0 { return Err("Не удалось определить объём памяти для gc.buffer.".into()); }
    profile_for_ram(&id, ram)
}

fn valid_entry(entry: &CfgKeyValue) -> bool {
    let value: f64 = match entry.value.parse() { Ok(value) => value, Err(_) => return false };
    if !value.is_finite() { return false; }
    match entry.key.as_str() {
        "gc.buffer" => [256.0,1024.0,2048.0,4096.0].contains(&value),
        "graphics.lodbias" => (0.0..=5.0).contains(&value),
        "fps.limit" => value.fract()==0.0 && (0.0..=1000.0).contains(&value),
        "graphics.drawdistance" => value.fract()==0.0 && (100.0..=2500.0).contains(&value),
        "graphics.quality" => value.fract()==0.0 && (0.0..=6.0).contains(&value),
        "graphics.shadowquality" | "water.quality" | "water.reflections" | "graphics.parallax" => value.fract()==0.0 && (0.0..=2.0).contains(&value),
        "graphics.shadowlights" => value.fract()==0.0 && (0.0..=16.0).contains(&value),
        "graphics.af" => [0.0,1.0,2.0,4.0,8.0,16.0].contains(&value),
        "graphics.texturequality" | "graphicssettings.globaltexturemipmaplimit" => value.fract()==0.0 && (0.0..=3.0).contains(&value),
        "graphicssettings.anisotropicfiltering" => value.fract()==0.0 && (0.0..=2.0).contains(&value),
        "fps.limitinmenu" | "fps.limitinbackground" | "graphics.vsync" | "grass.displacement" | "graphicssettings.billboardsfacecameraposition" => [0.0,1.0].contains(&value),
        "decor.quality" | "grass.quality" | "terrain.quality" | "tree.meshes" | "tree.quality" | "mesh.quality" | "particle.quality" => value.fract()==0.0 && (0.0..=200.0).contains(&value),
        _ => false,
    }
}

/// Profiles only alter keys already present in this installation's client.cfg.
pub(crate) fn filter_existing_entries(raw: &str, entries: Vec<CfgKeyValue>) -> Result<(Vec<CfgKeyValue>,Vec<String>),String> {
    let present: HashSet<String> = parse_cfg_entries(raw.trim_start_matches('\u{feff}'))?.into_iter().map(|item|item.key.to_ascii_lowercase()).collect();
    let (accepted,skipped): (Vec<_>,Vec<_>)=entries.into_iter().partition(|item|present.contains(&item.key.to_ascii_lowercase()));
    Ok((accepted,skipped.into_iter().map(|item|item.key).collect()))
}
pub(crate) fn filter_installed_config(entries: Vec<CfgKeyValue>) -> Result<(Vec<CfgKeyValue>,Vec<String>),String> {
    if steam_locator::is_rust_running() { return Err("Закройте Rust перед изменением конфигурации.".into()); }
    let install=steam_locator::locate_rust_installation(None)?;
    let raw=fs::read_to_string(&install.client_cfg_path).map_err(|e|format!("Не удалось прочитать существующий client.cfg: {e}"))?;
    filter_existing_entries(&raw,entries)
}

#[tauri::command]
pub fn desktop_apply_config(entries: Vec<CfgKeyValue>) -> Result<CommandOutcome, String> {
    if entries.is_empty() || entries.len()>32 { return Err("Недопустимое количество параметров.".into()); }
    let mut keys=HashSet::new();
    for entry in &entries {
        if !valid_entry(entry) || !keys.insert(entry.key.clone()) { return Err(format!("Недопустимое или повторное значение: {}.",entry.key)); }
    }
    let (entries,skipped)=filter_installed_config(entries)?;
    if entries.is_empty() { return Err(format!("Ни один ключ не найден в client.cfg. Пропущено: {}",skipped.join(", "))); }
    let mut outcome=CommandExecutor::new()?.apply_desktop_entries(entries)?;
    if !skipped.is_empty() { outcome.message.push_str(&format!(" Пропущены отсутствующие ключи: {}.",skipped.join(", "))); }
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_existing_keys_are_selected() -> Result<(),String> {
        let entries=vec![CfgKeyValue{key:"graphics.quality".into(),value:"0".into()},CfgKeyValue{key:"gc.buffer".into(),value:"2048".into()}];
        let (selected,skipped)=filter_existing_entries("\u{feff}graphics.quality \"2\"\r\n// gc.buffer \"1\"",entries)?;
        assert_eq!(selected.len(),1); assert_eq!(selected.first().map(|e|e.key.as_str()),Some("graphics.quality"));
        assert_eq!(skipped,vec!["gc.buffer"]); Ok(())
    }
    #[test]
    fn profiles_are_bounded_and_gc_depends_on_ram() -> Result<(),String> {
        for id in ["potato","combat"] {
            let entries=profile_for_ram(id,16*1_073_741_824)?;
            assert!(entries.iter().all(|entry| valid_entry(entry) && crate::command_executor::is_desktop_cfg_key(&entry.key)));
        }
        assert_eq!(gc_for_ram(16*1_073_741_824),"2048");
        assert_eq!(gc_for_ram(32*1_073_741_824),"4096");
        assert!(profile_for_ram("balanced",0).is_err());
        assert!(!valid_entry(&CfgKeyValue { key:"gc.buffer".into(), value:"999999".into() }));
        Ok(())
    }
}
