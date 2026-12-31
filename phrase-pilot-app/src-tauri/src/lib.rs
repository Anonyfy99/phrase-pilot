use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

/// The Phrase-Pilot folder (two levels above src-tauri), fixed at compile time.
/// This is a development setup: a distributable build would need Python bundled.
fn project_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Runs one bridge.py command off the UI thread and returns its JSON output.
async fn bridge(args: Vec<String>) -> Result<serde_json::Value, String> {
    bridge_with(args, String::new()).await
}

/// The same, with `input` on stdin: for a key, which must not appear on a command line, and for long text.
async fn bridge_with(args: Vec<String>, input: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = project_root();
        let mut child = Command::new(root.join(".venv/bin/python"))
            .arg(root.join("bridge.py"))
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Could not start Python: {e}"))?;
        // Commands that take no input may exit without reading it, so a failed write is not an error.
        let _ = child.stdin.take().map(|mut pipe| pipe.write_all(input.as_bytes()));
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        serde_json::from_slice(&out.stdout).map_err(|e| format!("Unexpected Python output: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn library() -> Result<serde_json::Value, String> {
    bridge(vec!["library".into()]).await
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().build()) // reopens where it was left
        .invoke_handler(tauri::generate_handler![
            library, scan, detail, media, analyze, write_cues, undo_cues, cue_state, analyze_many, write_many, undo_many, now_playing, live_matches,
            sets, save_set, delete_set, export_set,
            draft_set, ai, check_key, save_key, remove_key, backups, tidy_backups
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
