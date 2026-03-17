use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Note {
  pub id: String,
  pub title: String,
  pub content: String,
  pub created_at_ms: i64,
  pub due_at_ms: i64,
  pub repeat_enabled: bool,
  pub repeat_interval_hours: i64,
  pub status: String,
  pub priority: String,
  pub tags: Vec<String>,
  #[serde(default)]
  pub images: Vec<String>,
  pub snooze_until_ms: Option<i64>,
  pub last_reminded_at_ms: Option<i64>,
  pub completed_at_ms: Option<i64>
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteInput {
  pub title: String,
  pub content: String,
  pub due_at_ms: i64,
  pub repeat_enabled: bool,
  pub repeat_interval_hours: i64,
  pub priority: String,
  pub tags: Vec<String>,
  #[serde(default)]
  pub images: Vec<String>
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
  pub storage_path: String,
  pub global_repeat_enabled: bool,
  pub default_repeat_interval_hours: i64,
  pub completed_hide_after_hours: i64,
  pub feishu_push_enabled: bool,
  pub feishu_webhook_url: String,
  pub siliconflow_enabled: bool,
  pub siliconflow_api_key: String,
  pub siliconflow_base_url: String,
  pub siliconflow_model: String,
  #[serde(default)]
  pub title_presets: Vec<String>,
  pub default_title: String
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct LlmConfigFile {
  pub siliconflow_enabled: bool,
  pub siliconflow_api_key: String,
  pub siliconflow_base_url: String,
  pub siliconflow_model: String
}

impl Default for Config {
  fn default() -> Self {
    Self {
      storage_path: String::new(),
      global_repeat_enabled: true,
      default_repeat_interval_hours: 5,
      completed_hide_after_hours: 72,
      feishu_push_enabled: false,
      feishu_webhook_url: String::new(),
      siliconflow_enabled: false,
      siliconflow_api_key: String::new(),
      siliconflow_base_url: "https://api.siliconflow.cn/v1".to_string(),
      siliconflow_model: "Qwen/Qwen3.5-4B".to_string(),
      title_presets: Vec::new(),
      default_title: String::new()
    }
  }
}

impl Default for LlmConfigFile {
  fn default() -> Self {
    Self {
      siliconflow_enabled: false,
      siliconflow_api_key: String::new(),
      siliconflow_base_url: "https://api.siliconflow.cn/v1".to_string(),
      siliconflow_model: "Qwen/Qwen3.5-4B".to_string()
    }
  }
}
