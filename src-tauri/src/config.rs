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

#[tauri::command]
pub fn desktop_apply_config(entries: Vec<CfgKeyValue>) -> Result<CommandOutcome, String> {
    if entries.is_empty() || entries.len()>32 { return Err("Недопустимое количество параметров.".into()); }
    let mut keys=HashSet::new();
    for entry in &entries {
        if !valid_entry(entry) || !keys.insert(entry.key.clone()) { return Err(format!("Недопустимое или повторное значение: {}.",entry.key)); }
    }
    CommandExecutor::new()?.apply_desktop_entries(entries)
}

#[cfg(test)]
mod tests {
    use super::*;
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
