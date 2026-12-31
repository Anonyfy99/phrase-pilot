use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use tauri::menu::{AboutMetadata, HELP_SUBMENU_ID, Menu, MenuItem, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID};
use tauri::{AppHandle, Emitter, Manager, State, Wry};
use tauri_plugin_opener::OpenerExt;

/// The program that does the work on songs, and the script to give it, if it needs one.
struct Backend {
    program: PathBuf,
    script: Option<PathBuf>,
}
static BACKEND: OnceLock<Backend> = OnceLock::new();

/// A release build carries its own copy of the Python side (see backend.spec). A debug build runs the project's.
fn find_backend(app: &AppHandle) -> tauri::Result<Backend> {
    if cfg!(debug_assertions) {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        return Ok(Backend { program: root.join(".venv/bin/python"), script: Some(root.join("bridge.py")) });
    }
    Ok(Backend { program: app.path().resource_dir()?.join("backend/phrase-pilot-backend"), script: None })
}

/// The licences of everything inside the app, next to the app's own files.
fn licenses(app: &AppHandle) -> tauri::Result<PathBuf> {
    let folder = if cfg!(debug_assertions) { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..") } else { app.path().resource_dir()? };
    Ok(folder.join("THIRD_PARTY_LICENSES.txt"))
}

/// Runs one bridge.py command off the UI thread and returns its JSON output.
async fn bridge(args: Vec<String>) -> Result<serde_json::Value, String> {
    bridge_with(args, String::new()).await
}

/// The same, with `input` on stdin: for a key, which must not appear on a command line, and for long text.
async fn bridge_with(args: Vec<String>, input: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let backend = BACKEND.get().ok_or("Phrase Pilot is still starting.")?;
        let mut child = Command::new(&backend.program)
            .args(&backend.script)
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Phrase Pilot couldn’t start its song reader: {e}"))?;
        // Commands that take no input may exit without reading it, so a failed write is not an error.
        let _ = child.stdin.take().map(|mut pipe| pipe.write_all(input.as_bytes()));
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        serde_json::from_slice(&out.stdout).map_err(|e| format!("Unexpected answer from the song reader: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn library(app: AppHandle) -> Result<serde_json::Value, String> {
    let found = bridge(vec!["library".into()]).await?;
    // The window may play the songs in the library, and no other file.
    let scope = app.asset_protocol_scope();
    for path in found["tracks"].as_array().into_iter().flatten().filter_map(|t| t["path"].as_str()) {
        let _ = scope.allow_file(path);
    }
    Ok(found)
}

#[tauri::command]
async fn scan() -> Result<serde_json::Value, String> {
    bridge(vec!["scan".into()]).await
}

#[tauri::command]
async fn detail(path: String) -> Result<serde_json::Value, String> {
    bridge(vec!["detail".into(), path]).await
}

#[tauri::command]
async fn media(path: String) -> Result<serde_json::Value, String> {
    bridge(vec!["media".into(), path]).await
}

#[tauri::command]
async fn write_cues(path: String, cues: Vec<(String, u32)>) -> Result<serde_json::Value, String> {
    let cues = serde_json::to_string(&cues).map_err(|e| e.to_string())?;
    bridge(vec!["write".into(), path, cues]).await
}

#[tauri::command]
async fn undo_cues(path: String) -> Result<serde_json::Value, String> {
    bridge(vec!["undo".into(), path]).await
}

#[tauri::command]
async fn cue_state(ask: serde_json::Value) -> Result<serde_json::Value, String> {
    bridge_with(vec!["cue-state".into()], ask.to_string()).await
}

#[tauri::command]
async fn analyze_many(ask: serde_json::Value) -> Result<serde_json::Value, String> {
    bridge_with(vec!["analyze-many".into()], ask.to_string()).await
}

#[tauri::command]
async fn write_many(ask: serde_json::Value) -> Result<serde_json::Value, String> {
    bridge_with(vec!["write-many".into()], ask.to_string()).await
}

#[tauri::command]
async fn undo_many(ask: serde_json::Value) -> Result<serde_json::Value, String> {
    bridge_with(vec!["undo-many".into()], ask.to_string()).await
}

#[tauri::command]
async fn now_playing() -> Result<serde_json::Value, String> {
    bridge(vec!["now".into()]).await
}

#[tauri::command]
async fn live_matches() -> Result<serde_json::Value, String> {
    bridge(vec!["live".into()]).await
}

#[tauri::command]
async fn belongs(name: String) -> Result<serde_json::Value, String> {
    bridge(vec!["belongs".into(), name]).await
}

#[tauri::command]
async fn mark(ask: serde_json::Value) -> Result<serde_json::Value, String> {
    bridge_with(vec!["mark".into()], ask.to_string()).await
}

#[tauri::command]
async fn sets() -> Result<serde_json::Value, String> {
    bridge(vec!["sets".into()]).await
}

#[tauri::command]
async fn save_set(set: serde_json::Value) -> Result<serde_json::Value, String> {
    bridge_with(vec!["save-set".into()], set.to_string()).await
}

#[tauri::command]
async fn delete_set(id: String) -> Result<serde_json::Value, String> {
    bridge(vec!["delete-set".into(), id]).await
}

#[tauri::command]
async fn export_set(id: String) -> Result<serde_json::Value, String> {
    bridge(vec!["export-set".into(), id]).await
}

#[tauri::command]
async fn draft_set(ask: serde_json::Value) -> Result<serde_json::Value, String> {
    bridge_with(vec!["draft-set".into()], ask.to_string()).await
}

#[tauri::command]
async fn ai() -> Result<serde_json::Value, String> {
    bridge(vec!["ai".into()]).await
}

#[tauri::command]
async fn check_key(ask: serde_json::Value) -> Result<serde_json::Value, String> {
    bridge_with(vec!["check-key".into()], ask.to_string()).await
}

#[tauri::command]
async fn save_key(ask: serde_json::Value) -> Result<serde_json::Value, String> {
    bridge_with(vec!["save-key".into()], ask.to_string()).await
}

#[tauri::command]
async fn remove_key() -> Result<serde_json::Value, String> {
    bridge(vec!["remove-key".into()]).await
}

#[tauri::command]
async fn backups() -> Result<serde_json::Value, String> {
    bridge(vec!["backups".into()]).await
}

#[tauri::command]
async fn tidy_backups() -> Result<serde_json::Value, String> {
    bridge(vec!["tidy-backups".into()]).await
}

#[tauri::command]
async fn analyze(path: String) -> Result<serde_json::Value, String> {
    bridge(vec!["analyze".into(), path]).await
}

/// Menu items that only work when a set is there to act on.
struct SetItems {
    duplicate: MenuItem<Wry>,
    undo: MenuItem<Wry>,
}

#[tauri::command]
fn menu_state(items: State<SetItems>, set: bool, undo: bool) -> Result<(), String> {
    items.duplicate.set_enabled(set).map_err(|e| e.to_string())?;
    items.undo.set_enabled(undo).map_err(|e| e.to_string())
}

/// The Mac menu bar. Our own items send their id to the window, which does the work (`command` in App.tsx).
fn menus(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let own = |id: &str, text: &str, keys: Option<&str>| MenuItem::with_id(app, id, text, true, keys);
    let line = || PredefinedMenuItem::separator(app);
    let info = app.package_info();
    let about = AboutMetadata { name: Some("Phrase Pilot".into()), version: Some(info.version.to_string()), ..Default::default() };
    let duplicate = MenuItem::with_id(app, "duplicate-set", "Duplicate Set", false, Some("Cmd+D"))?;
    let undo = MenuItem::with_id(app, "undo-set", "Undo Last Set Change", false, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                "Phrase Pilot",
                true,
                &[
                    &PredefinedMenuItem::about(app, None, Some(about))?,
                    &line()?,
                    &own("settings", "Settings…", Some("Cmd+,"))?,
                    &line()?,
                    &PredefinedMenuItem::services(app, None)?,
                    &line()?,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::show_all(app, None)?,
                    &line()?,
                    &PredefinedMenuItem::quit(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "File",
                true,
                &[
                    &own("new-set", "New Set", Some("Cmd+N"))?,
                    &duplicate,
                    &undo,
                    &line()?,
                    &own("reload", "Read Library Again", Some("Cmd+R"))?,
                    &line()?,
                    &PredefinedMenuItem::close_window(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &line()?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                    &line()?,
                    &own("find", "Search Songs", Some("Cmd+F"))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "View",
                true,
                &[
                    &own("songs", "All Songs", Some("Cmd+1"))?,
                    &own("live", "Live in Serato", Some("Cmd+2"))?,
                    &own("palette", "Go To…", Some("Cmd+K"))?,
                    &line()?,
                    &own("sidebar", "Show or Hide Sidebar", Some("Cmd+B"))?,
                    &own("inspector", "Show or Hide Song Panel", Some("Cmd+I"))?,
                    &line()?,
                    &PredefinedMenuItem::fullscreen(app, None)?,
                ],
            )?,
            &Submenu::with_id_and_items(
                app,
                WINDOW_SUBMENU_ID,
                "Window",
                true,
                &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?],
            )?,
            &Submenu::with_id_and_items(app, HELP_SUBMENU_ID, "Help", true, &[&own("keys", "Keyboard Shortcuts", None)?, &own("licenses", "Licences", None)?])?,
        ],
    )?;
    app.manage(SetItems { duplicate, undo });
    Ok(menu)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().build()) // reopens where it was left
        .setup(|app| {
            let _ = BACKEND.set(find_backend(app.handle())?);
            Ok(())
        })
        .menu(menus)
        .on_menu_event(|app, event| {
            if event.id().as_ref() == "licenses" {
                if let Ok(file) = licenses(app) {
                    let _ = app.opener().open_path(file.to_string_lossy(), None::<&str>);
                }
                return;
            }
            let _ = app.emit("menu", event.id().as_ref());
        })
        .invoke_handler(tauri::generate_handler![
            library,
            scan,
            detail,
            media,
            analyze,
            write_cues,
            undo_cues,
            cue_state,
            analyze_many,
            write_many,
            undo_many,
            now_playing,
            live_matches,
            sets,
            save_set,
            delete_set,
            export_set,
            mark,
            belongs,
            draft_set,
            ai,
            check_key,
            save_key,
            remove_key,
            backups,
            tidy_backups,
            menu_state
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
