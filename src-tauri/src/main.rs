#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod models;
mod storage;

use models::{Config, Note, NoteInput};
use storage::{default_storage_path, load_config, load_notes, save_config, save_notes};

use std::fs::OpenOptions;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, GlobalShortcutManager, Manager, State, WindowBuilder, WindowUrl};
use uuid::Uuid;

struct AppState {
  notes: Mutex<Vec<Note>>,
  config: Mutex<Config>,
  notes_path: Mutex<PathBuf>,
  config_path: PathBuf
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
fn set_storage_path(path: String, state: State<AppState>) -> Result<Config, String> {
  if path.trim().is_empty() {
    return Err("路径不能为空".into());
  }
  let mut config = state.config.lock().unwrap();
  config.storage_path = path;
  let notes_path = PathBuf::from(&config.storage_path);
  *state.notes_path.lock().unwrap() = notes_path.clone();

  let notes = state.notes.lock().unwrap().clone();
  save_notes(&notes_path, &notes)?;
  save_config(&state.config_path, &config)?;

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
fn complete_note(id: String, state: State<AppState>) -> Result<(), String> {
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
  }
  Ok(())
}

#[tauri::command]
fn snooze_note(id: String, hours: i64, state: State<AppState>) -> Result<(), String> {
  let mut notes = state.notes.lock().unwrap();
  let mut changed = false;
  let now = now_ms();
  let snooze_ms = if hours <= 0 { 1 } else { hours } * 3600_000;

  for note in notes.iter_mut() {
    if note.id == id {
      note.snooze_until_ms = Some(now + snooze_ms);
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
    show_reminder_window(app, &note);
    let _ = app.emit_all("reminder", note);
  }
}

fn spawn_scheduler(app: AppHandle) {
  std::thread::spawn(move || loop {
    check_and_remind(&app);
    std::thread::sleep(std::time::Duration::from_secs(60));
  });
}

fn main() {
  tauri::Builder::default()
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
        config_path
      });

      let app_handle = app.handle();
      spawn_scheduler(app_handle);

      // Global shortcuts:
      // - Ctrl+Alt+N: toggle main window show/hide
      // - Ctrl+Alt+A: show main window and open "add note" UI
      // - Ctrl+Alt+T: show main window and toggle "today view"
      let app_handle = app.handle();
      let mut shortcuts = app.global_shortcut_manager();

      let toggle_handle = app_handle.clone();
      shortcuts
        .register(HOTKEY_TOGGLE_MAIN, move || {
          if let Some(win) = toggle_handle.get_window("main") {
            let visible = win.is_visible().unwrap_or(true);
            if visible {
              let _ = win.hide();
            } else {
              let _ = win.show();
              let _ = win.set_focus();
            }
          }
        })
        .map_err(|e| e.to_string())?;

      let add_handle = app_handle.clone();
      shortcuts
        .register(HOTKEY_OPEN_ADD, move || {
          if let Some(win) = add_handle.get_window("main") {
            let _ = win.show();
            let _ = win.set_focus();
          }
          let _ = add_handle.emit_all("open_add", ());
        })
        .map_err(|e| e.to_string())?;

      let today_handle = app_handle.clone();
      shortcuts
        .register(HOTKEY_TOGGLE_TODAY, move || {
          if let Some(win) = today_handle.get_window("main") {
            let _ = win.show();
            let _ = win.set_focus();
          }
          let _ = today_handle.emit_all("toggle_today", ());
        })
        .map_err(|e| e.to_string())?;

      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      get_config,
      get_notes,
      set_storage_path,
      set_global_repeat,
      set_completed_hide_after_hours,
      add_note,
      update_note,
      complete_note,
      snooze_note
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
