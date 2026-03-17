#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod models;
mod storage;

use models::{Config, LlmConfigFile, Note, NoteInput};
use storage::{default_storage_path, load_config, load_llm_config, load_notes, save_config, save_llm_config, save_notes};

use std::fs::OpenOptions;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use std::{fs};

use tauri::{AppHandle, GlobalShortcutManager, Manager, State, WindowBuilder, WindowEvent, WindowUrl};
use uuid::Uuid;
use base64::Engine;
use serde_json::json;
use time::{OffsetDateTime, UtcOffset};
use time::format_description::well_known::Rfc3339;
use std::collections::HashSet;
#[cfg(target_os = "windows")]
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE};
#[cfg(target_os = "windows")]
use windows_sys::Win32::System::Threading::CreateMutexW;

struct AppState {
  notes: Mutex<Vec<Note>>,
  config: Mutex<Config>,
  notes_path: Mutex<PathBuf>,
  config_path: PathBuf,
  llm_config_path: PathBuf,
  llm_cooldown_until_ms: Mutex<i64>,
  last_reminder: Mutex<Option<Note>>,
  hotkeys: Mutex<HotkeyInfo>
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
struct SmartParseFields {
  title: String,
  content: String,
  due_date: String,
  due_time: String,
  priority: String,
  #[serde(default)]
  tags: Vec<String>,
  repeat_enabled: Option<bool>,
  repeat_interval_hours: Option<i64>
}

#[derive(Debug, Clone, serde::Serialize)]
struct SmartParseResponse {
  ok: bool,
  source: String,
  message: String,
  fields: SmartParseFields
}

#[derive(Debug, Default, serde::Deserialize)]
struct SmartParseLlmRaw {
  title: Option<String>,
  content: Option<String>,
  due_date: Option<String>,
  due_time: Option<String>,
  priority: Option<String>,
  tags: Option<Vec<String>>,
  repeat_enabled: Option<bool>,
  repeat_interval_hours: Option<i64>,
  explanation: Option<String>
}

#[derive(Debug, serde::Deserialize)]
struct SiliconFlowChatResponse {
  choices: Vec<SiliconFlowChoice>
}

#[derive(Debug, serde::Deserialize)]
struct SiliconFlowChoice {
  finish_reason: Option<String>,
  message: SiliconFlowMessage
}

#[derive(Debug, serde::Deserialize)]
struct SiliconFlowMessage {
  content: String,
  reasoning_content: Option<String>
}

#[cfg(target_os = "windows")]
struct SingleInstanceGuard {
  handle: HANDLE
}

#[cfg(target_os = "windows")]
impl Drop for SingleInstanceGuard {
  fn drop(&mut self) {
    if !self.handle.is_null() {
      // SAFETY: handle comes from CreateMutexW and is owned by this guard.
      unsafe {
        let _ = CloseHandle(self.handle);
      }
    }
  }
}

#[cfg(target_os = "windows")]
fn acquire_single_instance_guard() -> Result<SingleInstanceGuard, String> {
  let name: Vec<u16> = "Local\\NotebookLite.SingleInstance"
    .encode_utf16()
    .chain(std::iter::once(0))
    .collect();

  // SAFETY: `name` is null-terminated and lives across the FFI call.
  let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
  if handle.is_null() {
    return Err("无法创建单实例互斥锁".to_string());
  }

  // SAFETY: called immediately after CreateMutexW on the same thread.
  let last_error = unsafe { GetLastError() };
  if last_error == ERROR_ALREADY_EXISTS {
    // SAFETY: `handle` is valid and must be released before returning.
    unsafe {
      let _ = CloseHandle(handle);
    }
    return Err("NotebookLite 已在运行，请先切回已打开的窗口。".to_string());
  }

  Ok(SingleInstanceGuard { handle })
}

#[cfg(not(target_os = "windows"))]
struct SingleInstanceGuard;

#[cfg(not(target_os = "windows"))]
fn acquire_single_instance_guard() -> Result<SingleInstanceGuard, String> {
  Ok(SingleInstanceGuard)
}

fn now_ms() -> i64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .unwrap()
    .as_millis() as i64
}

const HOTKEY_TOGGLE_MAIN: &str = "Ctrl+Alt+N";
const HOTKEY_OPEN_ADD: &str = "Ctrl+Alt+A";
const HOTKEY_TOGGLE_TODAY: &str = "Ctrl+Alt+T";
const LLM_FAILURE_COOLDOWN_MS: i64 = 60_000;

#[derive(Debug, Clone, serde::Serialize)]
struct HotkeyInfo {
  toggle_main: String,
  open_add: String,
  toggle_today: String,
  warning: String
}

impl Default for HotkeyInfo {
  fn default() -> Self {
    Self {
      toggle_main: HOTKEY_TOGGLE_MAIN.to_string(),
      open_add: HOTKEY_OPEN_ADD.to_string(),
      toggle_today: HOTKEY_TOGGLE_TODAY.to_string(),
      warning: String::new()
    }
  }
}

fn resolve_notes_path(config_path: &Path, config: &mut Config) -> PathBuf {
  if config.storage_path.trim().is_empty() {
    let mut path = default_storage_path();
    if path.is_relative() {
      if let Some(parent) = config_path.parent() {
        path = parent.join(path);
      }
    }
    config.storage_path = path.to_string_lossy().to_string();
  }
  PathBuf::from(&config.storage_path)
}

fn resolve_llm_config_path(config_dir: &Path) -> PathBuf {
  if let Ok(env_path) = std::env::var("NOTEBOOK_LLM_CONFIG") {
    let trimmed = env_path.trim();
    if !trimmed.is_empty() {
      return PathBuf::from(trimmed);
    }
  }
  config_dir.join("llm.local.json")
}

fn apply_llm_config_to_runtime(config: &mut Config, llm: &LlmConfigFile) {
  config.siliconflow_enabled = llm.siliconflow_enabled;
  config.siliconflow_api_key = llm.siliconflow_api_key.clone();
  config.siliconflow_base_url = llm.siliconflow_base_url.clone();
  config.siliconflow_model = llm.siliconflow_model.clone();
}

fn is_writable_file_path(path: &Path) -> bool {
  if let Some(parent) = path.parent() {
    if let Err(_) = std::fs::create_dir_all(parent) {
      return false;
    }
  }

  match OpenOptions::new().create(true).append(true).open(path) {
    Ok(_) => true,
    Err(_) => false
  }
}

#[tauri::command]
fn get_config(state: State<AppState>) -> Config {
  state.config.lock().unwrap().clone()
}

#[tauri::command]
fn get_hotkeys(state: State<AppState>) -> HotkeyInfo {
  state.hotkeys.lock().unwrap().clone()
}

#[tauri::command]
fn get_notes(state: State<AppState>) -> Vec<Note> {
  let cfg = state.config.lock().unwrap().clone();
  let hide_hours = cfg.completed_hide_after_hours;
  let hide_ms = if hide_hours <= 0 { 0 } else { hide_hours * 3600_000 };
  let now = now_ms();

  state
    .notes
    .lock()
    .unwrap()
    .iter()
    .cloned()
    .filter(|n| {
      if n.status != "completed" {
        return true;
      }
      if hide_ms <= 0 {
        return true;
      }
      match n.completed_at_ms {
        None => true,
        Some(t) => now.saturating_sub(t) <= hide_ms
      }
    })
    .collect()
}

#[tauri::command]
fn get_last_reminder(state: State<AppState>) -> Option<Note> {
  state.last_reminder.lock().unwrap().clone()
}

#[tauri::command]
fn get_notes_dir(state: State<AppState>) -> String {
  let notes_path = state.notes_path.lock().unwrap().clone();
  notes_path
    .parent()
    .unwrap_or_else(|| Path::new("."))
    .to_string_lossy()
    .to_string()
}

#[tauri::command]
fn import_images(paths: Vec<String>, state: State<AppState>) -> Result<Vec<String>, String> {
  if paths.is_empty() {
    return Ok(Vec::new());
  }

  let notes_path = state.notes_path.lock().unwrap().clone();
  let notes_dir = notes_path
    .parent()
    .ok_or_else(|| "无法解析存储目录".to_string())?;

  let images_dir = notes_dir.join("images");
  fs::create_dir_all(&images_dir).map_err(|e| e.to_string())?;

  let mut out: Vec<String> = Vec::new();
  for p in paths {
    let src = PathBuf::from(p);
    if !src.exists() {
      continue;
    }

    let ext = src
      .extension()
      .and_then(|s| s.to_str())
      .unwrap_or("png");

    let name = format!("{}.{}", Uuid::new_v4(), ext);
    let dst_abs = images_dir.join(&name);
    fs::copy(&src, &dst_abs).map_err(|e| e.to_string())?;

    // Store as relative path so "notes.json + images/" can be moved together.
    out.push(format!("images/{}", name));
  }

  Ok(out)
}

#[tauri::command]
fn get_llm_config_path(state: State<AppState>) -> String {
  state.llm_config_path.to_string_lossy().to_string()
}

#[derive(serde::Serialize)]
struct ImageDataUrl {
  path: String,
  data_url: String
}

fn mime_for_path(path: &Path) -> &'static str {
  match path.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase().as_str() {
    "jpg" | "jpeg" => "image/jpeg",
    "png" => "image/png",
    "gif" => "image/gif",
    "webp" => "image/webp",
    "bmp" => "image/bmp",
    "ico" => "image/x-icon",
    "svg" => "image/svg+xml",
    _ => "application/octet-stream"
  }
}

fn is_abs_windows_path(p: &str) -> bool {
  let b = p.as_bytes();
  b.len() >= 3 && ((b[0] as char).is_ascii_alphabetic()) && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')
}

#[tauri::command]
fn read_images_data_urls(paths: Vec<String>, state: State<AppState>) -> Result<Vec<ImageDataUrl>, String> {
  if paths.is_empty() {
    return Ok(Vec::new());
  }
  let notes_path = state.notes_path.lock().unwrap().clone();
  let notes_dir = notes_path
    .parent()
    .ok_or_else(|| "无法解析存储目录".to_string())?
    .to_path_buf();

  let engine = base64::engine::general_purpose::STANDARD;
  let mut out: Vec<ImageDataUrl> = Vec::new();
  for p in paths {
    let abs = if is_abs_windows_path(&p) || p.starts_with("\\\\") {
      PathBuf::from(&p)
    } else {
      notes_dir.join(p.replace('/', "\\"))
    };

    if !abs.exists() {
      continue;
    }
    let bytes = match fs::read(&abs) {
      Ok(b) => b,
      Err(_) => continue
    };
    let mime = mime_for_path(&abs);
    let b64 = engine.encode(bytes);
    out.push(ImageDataUrl {
      path: p,
      data_url: format!("data:{};base64,{}", mime, b64)
    });
  }
  Ok(out)
}

#[tauri::command]
fn set_storage_path(path: String, state: State<AppState>) -> Result<Config, String> {
  if path.trim().is_empty() {
    return Err("路径不能为空".into());
  }

  let old_notes_path = state.notes_path.lock().unwrap().clone();
  let new_notes_path = PathBuf::from(path.trim());

  // 1) Save notes to the new location first.
  let notes = state.notes.lock().unwrap().clone();
  save_notes(&new_notes_path, &notes)?;

  // 2) Move/copy images folder if exists.
  fn copy_dir_all(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.exists() {
      return Ok(());
    }
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
      let entry = entry.map_err(|e| e.to_string())?;
      let ty = entry.file_type().map_err(|e| e.to_string())?;
      let from = entry.path();
      let to = dst.join(entry.file_name());
      if ty.is_dir() {
        copy_dir_all(&from, &to)?;
      } else {
        fs::copy(&from, &to).map_err(|e| e.to_string())?;
      }
    }
    Ok(())
  }

  let mut migrated_images = false;
  if let (Some(old_dir), Some(new_dir)) = (old_notes_path.parent(), new_notes_path.parent()) {
    if old_dir != new_dir {
      let old_images = old_dir.join("images");
      let new_images = new_dir.join("images");
      if old_images.exists() {
        copy_dir_all(&old_images, &new_images)?;
        migrated_images = true;
      }
    }
  }

  // 3) Update config and in-memory path.
  let mut config = state.config.lock().unwrap();
  config.storage_path = new_notes_path.to_string_lossy().to_string();
  save_config(&state.config_path, &config)?;
  *state.notes_path.lock().unwrap() = new_notes_path.clone();

  // 4) Best-effort cleanup old location (only after new save succeeded).
  if old_notes_path != new_notes_path {
    let _ = fs::remove_file(&old_notes_path);
    if migrated_images {
      if let Some(old_dir) = old_notes_path.parent() {
        let _ = fs::remove_dir_all(old_dir.join("images"));
      }
    }
  }

  Ok(config.clone())
}

#[tauri::command]
fn set_global_repeat(enabled: bool, state: State<AppState>) -> Result<Config, String> {
  let mut config = state.config.lock().unwrap();
  config.global_repeat_enabled = enabled;
  save_config(&state.config_path, &config)?;
  Ok(config.clone())
}

#[tauri::command]
fn set_completed_hide_after_hours(hours: i64, state: State<AppState>) -> Result<Config, String> {
  let mut config = state.config.lock().unwrap();
  config.completed_hide_after_hours = if hours < 0 { 0 } else { hours };
  save_config(&state.config_path, &config)?;
  Ok(config.clone())
}

#[tauri::command]
fn set_feishu_push(enabled: bool, webhook_url: String, state: State<AppState>) -> Result<Config, String> {
  let mut config = state.config.lock().unwrap();
  config.feishu_push_enabled = enabled;
  config.feishu_webhook_url = webhook_url.trim().to_string();
  save_config(&state.config_path, &config)?;
  Ok(config.clone())
}

#[tauri::command]
fn set_siliconflow_config(
  enabled: bool,
  api_key: String,
  base_url: String,
  model: String,
  state: State<AppState>
) -> Result<Config, String> {
  let mut config = state.config.lock().unwrap();
  let llm_cfg = LlmConfigFile {
    siliconflow_enabled: enabled,
    siliconflow_api_key: api_key.trim().to_string(),
    siliconflow_base_url: if base_url.trim().is_empty() {
      "https://api.siliconflow.cn/v1".to_string()
    } else {
      base_url.trim().to_string()
    },
    siliconflow_model: model.trim().to_string()
  };
  let llm_path = state.llm_config_path.clone();
  save_llm_config(&llm_path, &llm_cfg)?;
  apply_llm_config_to_runtime(&mut config, &llm_cfg);
  Ok(config.clone())
}

#[tauri::command]
fn smart_parse_text(text: String, state: State<AppState>) -> Result<SmartParseResponse, String> {
  let input = text.trim();
  if input.is_empty() {
    return Err("请输入要解析的内容".to_string());
  }
  let now = now_ms();
  let cooldown_left = {
    let until = *state.llm_cooldown_until_ms.lock().unwrap();
    until.saturating_sub(now)
  };
  if cooldown_left > 0 {
    let secs = ((cooldown_left + 999) / 1000).max(1);
    return Err(format!("硅基流动最近连接失败，已临时跳过远程请求（约 {} 秒后再重试）", secs));
  }
  let config = state.config.lock().unwrap().clone();
  call_siliconflow_smart_parse(&config, input, &state.llm_cooldown_until_ms)
}

#[tauri::command]
fn test_siliconflow_connection(state: State<AppState>) -> Result<String, String> {
  let config = state.config.lock().unwrap().clone();
  if !config.siliconflow_enabled {
    return Err("请先在设置中启用硅基流动智能解析。".to_string());
  }
  if config.siliconflow_api_key.trim().is_empty() {
    return Err("请先填写硅基流动 API Key。".to_string());
  }
  if config.siliconflow_model.trim().is_empty() {
    return Err("请先填写硅基流动模型名。".to_string());
  }

  let payload = json!({
    "model": config.siliconflow_model.trim(),
    "temperature": 0.0,
    "max_tokens": 8,
    "enable_thinking": false,
    "messages": [
      { "role": "system", "content": "You are a connectivity test. Reply with OK." },
      { "role": "user", "content": "OK" }
    ]
  });

  let _ = siliconflow_post_json(&config, payload, 15)?;
  Ok(format!(
    "连接测试成功：当前 API Key、Base URL 和模型 {} 都可用于聊天接口。",
    config.siliconflow_model.trim()
  ))
}

#[tauri::command]
fn set_title_presets(presets: Vec<String>, default_title: String, state: State<AppState>) -> Result<Config, String> {
  let mut config = state.config.lock().unwrap();
  let mut out: Vec<String> = Vec::new();
  let mut seen: HashSet<String> = HashSet::new();
  for p in presets {
    let t = p.trim();
    if t.is_empty() {
      continue;
    }
    if seen.insert(t.to_string()) {
      out.push(t.to_string());
    }
  }
  config.title_presets = out;
  config.default_title = default_title.trim().to_string();
  save_config(&state.config_path, &config)?;
  Ok(config.clone())
}

#[tauri::command]
fn add_note(input: NoteInput, state: State<AppState>) -> Result<Note, String> {
  let repeat_hours = if input.repeat_interval_hours <= 0 {
    state.config.lock().unwrap().default_repeat_interval_hours
  } else {
    input.repeat_interval_hours
  };

  let note = Note {
    id: Uuid::new_v4().to_string(),
    title: input.title,
    content: input.content,
    created_at_ms: now_ms(),
    due_at_ms: input.due_at_ms,
    repeat_enabled: input.repeat_enabled,
    repeat_interval_hours: repeat_hours,
    status: "pending".to_string(),
    priority: input.priority,
    tags: input.tags,
    images: input.images,
    snooze_until_ms: None,
    last_reminded_at_ms: None,
    completed_at_ms: None
  };

  let mut notes = state.notes.lock().unwrap();
  notes.insert(0, note.clone());
  let snapshot = notes.clone();
  drop(notes);

  let notes_path = state.notes_path.lock().unwrap().clone();
  save_notes(&notes_path, &snapshot)?;

  Ok(note)
}

#[tauri::command]
fn update_note(id: String, input: NoteInput, state: State<AppState>) -> Result<Note, String> {
  let repeat_hours = if input.repeat_interval_hours <= 0 {
    state.config.lock().unwrap().default_repeat_interval_hours
  } else {
    input.repeat_interval_hours
  };

  let now = now_ms();
  let mut notes = state.notes.lock().unwrap();
  let mut updated: Option<Note> = None;

  for note in notes.iter_mut() {
    if note.id == id {
      note.title = input.title;
      note.content = input.content;
      note.due_at_ms = input.due_at_ms;
      note.repeat_enabled = input.repeat_enabled;
      note.repeat_interval_hours = repeat_hours;
      note.priority = input.priority;
      note.tags = input.tags;
      note.images = input.images;

      // Editing should reset reminder bookkeeping to avoid stale repeat schedules.
      note.snooze_until_ms = None;
      note.last_reminded_at_ms = None;

      // If it was completed without a timestamp (legacy), fill it.
      if note.status == "completed" && note.completed_at_ms.is_none() {
        note.completed_at_ms = Some(now);
      }

      updated = Some(note.clone());
      break;
    }
  }

  let snapshot = notes.clone();
  drop(notes);

  let updated = updated.ok_or_else(|| "未找到该记录".to_string())?;
  let notes_path = state.notes_path.lock().unwrap().clone();
  save_notes(&notes_path, &snapshot)?;
  Ok(updated)
}

#[tauri::command]
fn complete_note(id: String, app: AppHandle, state: State<AppState>) -> Result<(), String> {
  let mut notes = state.notes.lock().unwrap();
  let mut changed = false;
  for note in notes.iter_mut() {
    if note.id == id {
      note.status = "completed".into();
      note.completed_at_ms = Some(now_ms());
      changed = true;
      break;
    }
  }
  let snapshot = notes.clone();
  drop(notes);

  if changed {
    let notes_path = state.notes_path.lock().unwrap().clone();
    save_notes(&notes_path, &snapshot)?;
    let _ = app.emit_all("notes_changed", ());
  }
  Ok(())
}

#[tauri::command]
fn snooze_note(id: String, hours: i64, app: AppHandle, state: State<AppState>) -> Result<(), String> {
  let mut notes = state.notes.lock().unwrap();
  let mut changed = false;
  let now = now_ms();
  let snooze_ms = if hours <= 0 { 1 } else { hours } * 3600_000;

  for note in notes.iter_mut() {
    if note.id == id {
      // Make snooze cumulative: each click pushes the *current effective due* forward.
      // Also update due_at_ms so UI shows the new due time (instead of only using snooze_until_ms).
      let base = note.snooze_until_ms.unwrap_or(note.due_at_ms).max(now);
      let new_due = base.saturating_add(snooze_ms);
      note.due_at_ms = new_due;
      note.snooze_until_ms = None;

      // Prevent immediate re-fire after snoozing.
      note.last_reminded_at_ms = Some(now);
      note.status = "pending".into();
      changed = true;
      break;
    }
  }
  let snapshot = notes.clone();
  drop(notes);

  if changed {
    let notes_path = state.notes_path.lock().unwrap().clone();
    save_notes(&notes_path, &snapshot)?;
    let _ = app.emit_all("notes_changed", ());
  }
  Ok(())
}

fn show_reminder_window(app: &AppHandle, note: &Note) {
  if let Some(win) = app.get_window("reminder") {
    let _ = win.show();
    let _ = win.set_always_on_top(true);
    let _ = win.set_focus();
    let _ = win.emit("reminder", note.clone());
    return;
  }

  let window = WindowBuilder::new(app, "reminder", WindowUrl::App("reminder.html".into()))
    .title("提醒")
    .always_on_top(true)
    .resizable(false)
    .inner_size(360.0, 260.0)
    .build();

  if let Ok(win) = window {
    let _ = win.emit("reminder", note.clone());
  }
}

fn build_feishu_text(note: &Note) -> String {
  let mut lines: Vec<String> = Vec::new();
  lines.push("NotebookLite 提醒".to_string());
  lines.push(format!("标题：{}", if note.title.trim().is_empty() { "（无）" } else { &note.title }));
  if !note.content.trim().is_empty() {
    lines.push(format!("内容：{}", note.content.trim()));
  }
  lines.push(format!("到期：{}", format_due_local(note.due_at_ms)));
  if note.priority == "high" {
    lines.push("重要：高".to_string());
  } else if note.priority == "low" {
    lines.push("重要：低".to_string());
  } else {
    lines.push("重要：中".to_string());
  }
  if !note.tags.is_empty() {
    lines.push(format!("标签：{}", note.tags.join(",")));
  }
  lines.push(format!("ID：{}", note.id));
  lines.join("\n")
}

fn format_due_local(ms: i64) -> String {
  let nanos: i128 = (ms as i128).saturating_mul(1_000_000);
  let utc = match OffsetDateTime::from_unix_timestamp_nanos(nanos) {
    Ok(t) => t,
    Err(_) => return ms.to_string()
  };

  // Best-effort local time; fall back to UTC if local offset can't be determined.
  let local = match UtcOffset::current_local_offset() {
    Ok(off) => utc.to_offset(off),
    Err(_) => utc
  };

  // RFC3339 is readable and stable (e.g., 2026-03-15T17:00:00+08:00).
  local.format(&Rfc3339).unwrap_or_else(|_| ms.to_string())
}

fn normalize_priority_text(value: &str) -> String {
  let v = value.trim().to_lowercase();
  if v.is_empty() {
    return String::new();
  }
  if v == "high" || v == "高" || v.contains("高优先") || v.contains("优先度高") || v.contains("紧急") || v.contains("重要") {
    return "high".to_string();
  }
  if v == "low" || v == "低" || v.contains("低优先") || v.contains("优先度低") || v.contains("不急") {
    return "low".to_string();
  }
  if v == "medium" || v == "中" || v.contains("中优先") {
    return "medium".to_string();
  }
  String::new()
}

fn normalize_date_text(value: &str) -> String {
  let s = value.trim();
  let parts: Vec<&str> = s.split('-').collect();
  if parts.len() != 3 {
    return String::new();
  }
  let year = match parts[0].parse::<i32>() {
    Ok(v) if (2000..=2100).contains(&v) => v,
    _ => return String::new()
  };
  let month = match parts[1].parse::<u32>() {
    Ok(v) if (1..=12).contains(&v) => v,
    _ => return String::new()
  };
  let day = match parts[2].parse::<u32>() {
    Ok(v) if (1..=31).contains(&v) => v,
    _ => return String::new()
  };
  format!("{:04}-{:02}-{:02}", year, month, day)
}

fn normalize_time_text(value: &str) -> String {
  let s = value.trim().replace('：', ":");
  let parts: Vec<&str> = s.split(':').collect();
  if parts.len() != 2 {
    return String::new();
  }
  let hour = match parts[0].parse::<u32>() {
    Ok(v) if v <= 23 => v,
    _ => return String::new()
  };
  let minute = match parts[1].parse::<u32>() {
    Ok(v) if v <= 59 => v,
    _ => return String::new()
  };
  format!("{:02}:{:02}", hour, minute)
}

fn normalize_tags(tags: Vec<String>) -> Vec<String> {
  let mut seen: HashSet<String> = HashSet::new();
  let mut out: Vec<String> = Vec::new();
  for tag in tags {
    let t = tag.trim().trim_start_matches('#').trim();
    if t.is_empty() {
      continue;
    }
    if seen.insert(t.to_string()) {
      out.push(t.to_string());
    }
  }
  out
}

fn normalize_smart_fields(raw: SmartParseLlmRaw) -> SmartParseFields {
  SmartParseFields {
    title: raw.title.unwrap_or_default().trim().to_string(),
    content: raw.content.unwrap_or_default().trim().to_string(),
    due_date: normalize_date_text(&raw.due_date.unwrap_or_default()),
    due_time: normalize_time_text(&raw.due_time.unwrap_or_default()),
    priority: normalize_priority_text(&raw.priority.unwrap_or_default()),
    tags: normalize_tags(raw.tags.unwrap_or_default()),
    repeat_enabled: raw.repeat_enabled,
    repeat_interval_hours: raw.repeat_interval_hours.map(|v| v.max(1))
  }
}

fn build_smart_parse_message(fields: &SmartParseFields, explanation: &str, source: &str) -> String {
  let mut parts: Vec<String> = Vec::new();
  if !explanation.trim().is_empty() {
    parts.push(explanation.trim().to_string());
  }
  if !fields.title.is_empty() {
    parts.push(format!("标题：{}", fields.title));
  }
  if !fields.due_date.is_empty() && !fields.due_time.is_empty() {
    parts.push(format!("时间：{} {}", fields.due_date, fields.due_time));
  }
  if !fields.priority.is_empty() {
    let label = match fields.priority.as_str() {
      "high" => "高",
      "low" => "低",
      _ => "中"
    };
    parts.push(format!("优先级：{}", label));
  }
  if !fields.tags.is_empty() {
    parts.push(format!("标签：{}", fields.tags.join("、")));
  }
  if let Some(false) = fields.repeat_enabled {
    parts.push("重复提醒：关闭".to_string());
  } else if let Some(hours) = fields.repeat_interval_hours {
    parts.push(format!("重复提醒：每{}小时", hours));
  }
  if parts.is_empty() {
    return format!("已使用{}智能解析，但没有识别到明确字段。", source);
  }
  format!("已使用{}智能解析：{}", source, parts.join("；"))
}

fn strip_markdown_fence(text: &str) -> String {
  let trimmed = text.trim();
  if !trimmed.starts_with("```") {
    return trimmed.to_string();
  }
  let mut lines = trimmed.lines();
  let _ = lines.next();
  let mut body: Vec<&str> = lines.collect();
  if body.last().map(|s| s.trim_start().starts_with("```")).unwrap_or(false) {
    let _ = body.pop();
  }
  body.join("\n").trim().to_string()
}

fn extract_json_object(text: &str) -> Option<String> {
  let plain = strip_markdown_fence(text);
  let start = plain.find('{')?;
  let end = plain.rfind('}')?;
  if end < start {
    return None;
  }
  Some(plain[start..=end].to_string())
}

fn siliconflow_chat_url(base_url: &str) -> String {
  let trimmed = base_url.trim().trim_end_matches('/');
  if trimmed.ends_with("/chat/completions") {
    return trimmed.to_string();
  }
  format!("{}/chat/completions", trimmed)
}

fn describe_reqwest_error(err: &reqwest::Error) -> String {
  if err.is_timeout() {
    return "连接硅基流动超时，请检查网络、代理或防火墙设置。".to_string();
  }
  if err.is_connect() {
    return format!("无法连接到硅基流动服务：{}", err);
  }
  format!("请求硅基流动失败：{}", err)
}

fn siliconflow_post_json(config: &Config, payload: serde_json::Value, timeout_secs: u64) -> Result<String, String> {
  let url = siliconflow_chat_url(&config.siliconflow_base_url);
  let client = reqwest::blocking::Client::builder()
    .connect_timeout(std::time::Duration::from_secs(3))
    .timeout(std::time::Duration::from_secs(timeout_secs))
    .build()
    .map_err(|e| format!("创建硅基流动客户端失败：{}", e))?;

  let response = client
    .post(&url)
    .bearer_auth(config.siliconflow_api_key.trim())
    .json(&payload)
    .send();

  let response = match response {
    Ok(resp) => resp,
    Err(err) => return Err(describe_reqwest_error(&err))
  };

  if !response.status().is_success() {
    let status = response.status();
    let body = response.text().unwrap_or_else(|_| "请求失败".to_string());
    return Err(format!("硅基流动返回错误（{}）：{}", status, body));
  }

  response.text().map_err(|e| e.to_string())
}

fn call_siliconflow_smart_parse(config: &Config, text: &str, cooldown_until_ms: &Mutex<i64>) -> Result<SmartParseResponse, String> {
  if !config.siliconflow_enabled {
    return Err("未开启硅基流动智能解析，请先在设置中启用。".to_string());
  }
  if config.siliconflow_api_key.trim().is_empty() {
    return Err("未配置硅基流动 API Key，请先在设置中填写。".to_string());
  }
  if config.siliconflow_model.trim().is_empty() {
    return Err("未配置硅基流动模型，请先在设置中填写。".to_string());
  }

  let now_text = format_due_local(now_ms());
  let system_prompt = format!(
    concat!(
      "你是一个中文桌面待办应用的结构化解析器。当前本地时间是：{}。\n",
      "请把用户输入解析成 JSON，且只能输出 JSON，不要输出 markdown、解释或额外文字。\n",
      "JSON 字段固定为：title, content, due_date, due_time, priority, tags, repeat_enabled, repeat_interval_hours, explanation。\n",
      "要求：\n",
      "1. title 必须是精炼任务名，不要把整句原样照抄进去。\n",
      "2. content 只保留补充信息；如果没有补充信息，返回空字符串。\n",
      "3. due_date 使用 YYYY-MM-DD；due_time 使用 HH:MM；无法判断时返回空字符串。\n",
      "4. priority 只能返回 high、medium、low 或空字符串。\n",
      "5. tags 返回字符串数组，去掉 #。\n",
      "6. repeat_enabled 返回 true/false/null；repeat_interval_hours 返回整数或 null。\n",
      "7. 对自然时间做合理补全：明天下午=次日15:00，今晚=20:00，明早=09:00；只给日期时默认 09:00。\n",
      "8. 像“优先度设为高”“优先级高”“很重要”都应识别为 high。\n",
      "9. explanation 用一句中文短句说明你的解析结果。"
    ),
    now_text
  );

  let payload = json!({
    "model": config.siliconflow_model.trim(),
    "temperature": 0.1,
    "max_tokens": 220,
    "enable_thinking": false,
    "messages": [
      { "role": "system", "content": system_prompt },
      { "role": "user", "content": text.trim() }
    ]
  });
  let body = match siliconflow_post_json(config, payload, 20) {
    Ok(text) => {
      *cooldown_until_ms.lock().unwrap() = 0;
      text
    }
    Err(err) => {
      *cooldown_until_ms.lock().unwrap() = now_ms().saturating_add(LLM_FAILURE_COOLDOWN_MS);
      return Err(err);
    }
  };

  let parsed: SiliconFlowChatResponse = serde_json::from_str(&body).map_err(|e| format!("解析硅基流动响应失败：{}", e))?;
  let choice = parsed
    .choices
    .first()
    .ok_or_else(|| "硅基流动没有返回 choices".to_string())?;
  let content = choice.message.content.trim().to_string();
  if content.is_empty() {
    let finish_reason = choice.finish_reason.clone().unwrap_or_default();
    let reasoning = choice.message.reasoning_content.clone().unwrap_or_default();
    if !reasoning.trim().is_empty() {
      return Err(format!(
        "模型只返回了 reasoning_content，没有最终 content。finish_reason={}。请确认已关闭 thinking，或更换更适合结构化输出的模型。",
        if finish_reason.is_empty() { "unknown" } else { &finish_reason }
      ));
    }
    return Err("硅基流动没有返回可用 content".to_string());
  }

  let json_text = extract_json_object(&content).ok_or_else(|| "硅基流动返回内容不是 JSON".to_string())?;
  let raw: SmartParseLlmRaw = serde_json::from_str(&json_text).map_err(|e| format!("解析结构化 JSON 失败：{}", e))?;
  let explanation = raw.explanation.clone().unwrap_or_default();
  let fields = normalize_smart_fields(raw);

  Ok(SmartParseResponse {
    ok: true,
    source: "siliconflow".to_string(),
    message: build_smart_parse_message(&fields, &explanation, "硅基流动"),
    fields
  })
}

fn maybe_push_feishu(config: &Config, note: &Note) {
  if !config.feishu_push_enabled {
    return;
  }
  let webhook = config.feishu_webhook_url.trim();
  if webhook.is_empty() {
    return;
  }

  let text = build_feishu_text(note);
  let webhook = webhook.to_string();
  std::thread::spawn(move || {
    let payload = json!({
      "msg_type": "text",
      "content": { "text": text }
    });

    // Don't block reminder loop for long.
    let agent = ureq::AgentBuilder::new()
      .timeout_connect(std::time::Duration::from_secs(3))
      .timeout_read(std::time::Duration::from_secs(6))
      .timeout_write(std::time::Duration::from_secs(6))
      .build();

    let resp = agent
      .post(&webhook)
      .set("Content-Type", "application/json")
      .send_json(payload);

    if let Err(err) = resp {
      eprintln!("feishu push failed: {}", err);
    }
  });
}

fn check_and_remind(app: &AppHandle) {
  let state: State<AppState> = app.state();
  let config = state.config.lock().unwrap().clone();
  let notes_path = state.notes_path.lock().unwrap().clone();

  let now = now_ms();
  let mut to_remind: Vec<Note> = Vec::new();
  let mut changed = false;

  let snapshot = {
    let mut notes = state.notes.lock().unwrap();
    for note in notes.iter_mut() {
      if note.status != "pending" {
        continue;
      }
      let due = note.snooze_until_ms.unwrap_or(note.due_at_ms);
      if now < due {
        continue;
      }

      let repeat_enabled = config.global_repeat_enabled && note.repeat_enabled;
      let should_fire = match note.last_reminded_at_ms {
        None => true,
        // If the current due time was moved later (for example after snoozing),
        // the first reminder at the new due time must still fire immediately.
        Some(last) if last < due => true,
        Some(last) => repeat_enabled && (now - last >= note.repeat_interval_hours * 3600_000)
      };

      if should_fire {
        note.last_reminded_at_ms = Some(now);
        to_remind.push(note.clone());
        changed = true;
      }
    }
    notes.clone()
  };

  if changed {
    let _ = save_notes(&notes_path, &snapshot);
  }

  for note in to_remind {
    *state.last_reminder.lock().unwrap() = Some(note.clone());
    show_reminder_window(app, &note);
    let _ = app.emit_all("reminder", note.clone());
    maybe_push_feishu(&config, &note);
  }
}

fn spawn_scheduler(app: AppHandle) {
  std::thread::spawn(move || loop {
    check_and_remind(&app);
    std::thread::sleep(std::time::Duration::from_secs(60));
  });
}

fn main() {
  let _single_instance_guard = match acquire_single_instance_guard() {
    Ok(guard) => guard,
    Err(err) => {
      eprintln!("{}", err);
      return;
    }
  };

  tauri::Builder::default()
    .on_window_event(|event| {
      if event.window().label() != "main" {
        return;
      }

      if let WindowEvent::CloseRequested { api, .. } = event.event() {
        // Closing the main window should fully exit the app instead of leaving
        // hidden reminder windows/background reminder threads alive.
        api.prevent_close();
        event.window().app_handle().exit(0);
      }
    })
    .setup(|app| {
      let config_dir = app
        .path_resolver()
        .app_config_dir()
        .ok_or_else(|| "无法解析配置目录".to_string())?;

      if !config_dir.exists() {
        std::fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;
      }

      let config_path = config_dir.join("settings.json");
      let mut config = load_config(&config_path);
      let llm_config_path = resolve_llm_config_path(&config_dir);
      let llm_config = load_llm_config(&llm_config_path);
      apply_llm_config_to_runtime(&mut config, &llm_config);
      let mut notes_path = resolve_notes_path(&config_path, &mut config);
      if !is_writable_file_path(&notes_path) {
        // E 盘存在但不可写（或路径无权限）时，自动回退到应用配置目录
        notes_path = config_dir.join("notes.json");
        config.storage_path = notes_path.to_string_lossy().to_string();
        let _ = is_writable_file_path(&notes_path);
      }

      let notes = load_notes(&notes_path);
      let _ = save_config(&config_path, &config);

      app.manage(AppState {
        notes: Mutex::new(notes),
        config: Mutex::new(config),
        notes_path: Mutex::new(notes_path),
        config_path,
        llm_config_path,
        llm_cooldown_until_ms: Mutex::new(0),
        last_reminder: Mutex::new(None),
        hotkeys: Mutex::new(HotkeyInfo::default())
      });

      let app_handle = app.handle();
      spawn_scheduler(app_handle);

      // Reminder window fallback: some environments may have partial JS APIs.
      // Let reminder.html emit `note_action` instead of invoking commands directly.
      let action_handle = app.handle();
      let action_app = action_handle.clone();
      action_handle.listen_global("note_action", move |event| {
        #[derive(serde::Deserialize)]
        struct Action {
          kind: String,
          id: String,
          hours: Option<i64>
        }

        let payload = match event.payload() {
          None => return,
          Some(p) => p
        };
        let action: Action = match serde_json::from_str(payload) {
          Ok(a) => a,
          Err(_) => return
        };

        let state: State<AppState> = action_app.state();
        let notes_path = state.notes_path.lock().unwrap().clone();
        let mut notes = state.notes.lock().unwrap();
        let mut changed = false;
        let now = now_ms();

        if action.kind == "complete" {
          for note in notes.iter_mut() {
            if note.id == action.id {
              note.status = "completed".into();
              note.completed_at_ms = Some(now);
              changed = true;
              break;
            }
          }
        } else if action.kind == "snooze" {
          let snooze_ms = action.hours.unwrap_or(1).max(1) * 3600_000;
          for note in notes.iter_mut() {
            if note.id == action.id {
              let base = note.snooze_until_ms.unwrap_or(note.due_at_ms).max(now);
              let new_due = base.saturating_add(snooze_ms);
              note.due_at_ms = new_due;
              note.snooze_until_ms = None;
              note.last_reminded_at_ms = Some(now);
              note.status = "pending".into();
              changed = true;
              break;
            }
          }
        }

        if changed {
          let snapshot = notes.clone();
          drop(notes);
          let _ = save_notes(&notes_path, &snapshot);
          let _ = action_app.emit_all("notes_changed", ());
        }
      });

      // Global shortcuts:
      // - Ctrl+Alt+N: toggle main window show/hide
      // - Ctrl+Alt+A: show main window and open "add note" UI
      // - Ctrl+Alt+T: show main window and toggle "today view"
      let app_handle = app.handle();
      let mut shortcuts = app.global_shortcut_manager();

      let mut hotkey_info = HotkeyInfo::default();
      let mut warnings: Vec<String> = Vec::new();

      // Helper: RegisterHotKey can fail if another app already owns the combination.
      // We fall back to Ctrl+Alt+Shift+* instead of aborting startup.
      {
        let candidates = [HOTKEY_TOGGLE_MAIN, "Ctrl+Alt+Shift+N"];
        let mut ok = false;
        for (i, key) in candidates.iter().enumerate() {
          let handle = app_handle.clone();
          let res = shortcuts.register(key, move || {
            if let Some(win) = handle.get_window("main") {
              let visible = win.is_visible().unwrap_or(true);
              if visible {
                let _ = win.hide();
              } else {
                let _ = win.show();
                let _ = win.set_focus();
              }
            }
          });
          match res {
            Ok(_) => {
              hotkey_info.toggle_main = key.to_string();
              ok = true;
              break;
            }
            Err(e) => {
              if i == candidates.len() - 1 {
                warnings.push(format!("{} 注册失败：{}", key, e));
              }
            }
          }
        }
        if !ok {
          // keep default
        }
      }

      {
        let candidates = [HOTKEY_OPEN_ADD, "Ctrl+Alt+Shift+A"];
        for (i, key) in candidates.iter().enumerate() {
          let handle = app_handle.clone();
          let res = shortcuts.register(key, move || {
            if let Some(win) = handle.get_window("main") {
              let _ = win.show();
              let _ = win.set_focus();
            }
            let _ = handle.emit_all("open_add", ());
          });
          match res {
            Ok(_) => {
              hotkey_info.open_add = key.to_string();
              break;
            }
            Err(e) => {
              if i == candidates.len() - 1 {
                warnings.push(format!("{} 注册失败：{}", key, e));
              }
            }
          }
        }
      }

      {
        let candidates = [HOTKEY_TOGGLE_TODAY, "Ctrl+Alt+Shift+T"];
        for (i, key) in candidates.iter().enumerate() {
          let handle = app_handle.clone();
          let res = shortcuts.register(key, move || {
            if let Some(win) = handle.get_window("main") {
              let _ = win.show();
              let _ = win.set_focus();
            }
            let _ = handle.emit_all("toggle_today", ());
          });
          match res {
            Ok(_) => {
              hotkey_info.toggle_today = key.to_string();
              break;
            }
            Err(e) => {
              if i == candidates.len() - 1 {
                warnings.push(format!("{} 注册失败：{}", key, e));
              }
            }
          }
        }
      }

      if !warnings.is_empty() {
        hotkey_info.warning = format!("快捷键注册部分失败（可能被其他软件占用）：{}", warnings.join("；"));
      }

      // Store for UI to show.
      {
        let state: State<AppState> = app_handle.state();
        *state.hotkeys.lock().unwrap() = hotkey_info.clone();
      }
      let _ = app_handle.emit_all("hotkey_info", hotkey_info);

      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      get_config,
      get_hotkeys,
      get_notes,
      get_last_reminder,
      get_notes_dir,
      get_llm_config_path,
      set_storage_path,
      set_global_repeat,
      set_completed_hide_after_hours,
      set_feishu_push,
      set_siliconflow_config,
      set_title_presets,
      import_images,
      read_images_data_urls,
      smart_parse_text,
      test_siliconflow_connection,
      add_note,
      update_note,
      complete_note,
      snooze_note
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
