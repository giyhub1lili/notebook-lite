use std::fs;
use std::path::{Path, PathBuf};

use crate::models::{Config, LlmConfigFile, Note};

pub fn default_storage_path() -> PathBuf {
  if Path::new("E:\\\\").exists() {
    return PathBuf::from("E:\\\\NotebookLite\\\\notes.json");
  }
  PathBuf::from("notes.json")
}

pub fn load_config(path: &Path) -> Config {
  if let Ok(text) = fs::read_to_string(path) {
    if let Ok(cfg) = serde_json::from_str::<Config>(&text) {
      return cfg;
    }
  }
  Config::default()
}

pub fn save_config(path: &Path, config: &Config) -> Result<(), String> {
  if let Some(parent) = path.parent() {
    if !parent.exists() {
      fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
  }
  let mut value = serde_json::to_value(config).map_err(|e| e.to_string())?;
  if let Some(obj) = value.as_object_mut() {
    obj.remove("siliconflow_enabled");
    obj.remove("siliconflow_api_key");
    obj.remove("siliconflow_base_url");
    obj.remove("siliconflow_model");
  }
  let text = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
  fs::write(path, text).map_err(|e| e.to_string())
}

pub fn load_llm_config(path: &Path) -> LlmConfigFile {
  if let Ok(text) = fs::read_to_string(path) {
    if let Ok(cfg) = serde_json::from_str::<LlmConfigFile>(&text) {
      return cfg;
    }
  }
  LlmConfigFile::default()
}

pub fn save_llm_config(path: &Path, config: &LlmConfigFile) -> Result<(), String> {
  if let Some(parent) = path.parent() {
    if !parent.exists() {
      fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
  }
  let text = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
  fs::write(path, text).map_err(|e| e.to_string())
}

pub fn load_notes(path: &Path) -> Vec<Note> {
  if let Ok(text) = fs::read_to_string(path) {
    if let Ok(notes) = serde_json::from_str::<Vec<Note>>(&text) {
      return notes;
    }
  }
  Vec::new()
}

pub fn save_notes(path: &Path, notes: &Vec<Note>) -> Result<(), String> {
  if let Some(parent) = path.parent() {
    if !parent.exists() {
      fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
  }
  let text = serde_json::to_string_pretty(notes).map_err(|e| e.to_string())?;
  fs::write(path, text).map_err(|e| e.to_string())
}
