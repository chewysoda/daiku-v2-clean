//! Microsoft's MarkItDown command line, if the person has installed it (`pip install 'markitdown[all]'`).
//! Optional: Daiku reads most files itself, and only asks this for formats it can't read (epub, msg, rtf, odt...).
//! It is run directly, never through a shell, only on files inside the library's `assets` folder, and always
//! with a time limit.

use std::{
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use tauri::State;

use crate::library::LibraryState;

const VERSION_LIMIT: Duration = Duration::from_secs(10);
const CONVERT_LIMIT: Duration = Duration::from_secs(60);
const MAX_OUTPUT_BYTES: u64 = 16 * 1024 * 1024;

fn read_limited<R: Read + Send + 'static>(mut from: R) -> std::thread::JoinHandle<Vec<u8>> {
    std::thread::spawn(move || {
        let mut out = Vec::new();
        let _ = (&mut from).take(MAX_OUTPUT_BYTES).read_to_end(&mut out);
        // Keep draining so the process never blocks on a full pipe.
        let _ = std::io::copy(&mut from, &mut std::io::sink());
        out
    })
}

/// Runs a command to the end, or kills it at the limit. Returns (stdout, stderr, success).
fn run_limited(mut command: Command, limit: Duration) -> Result<(String, String, bool), String> {
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    let out = read_limited(child.stdout.take().ok_or("no stdout")?);
    let err = read_limited(child.stderr.take().ok_or("no stderr")?);
    let started = Instant::now();
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status,
            None if started.elapsed() >= limit => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("MarkItDown took longer than {} seconds", limit.as_secs()));
            }
            None => std::thread::sleep(Duration::from_millis(25)),
        }
    };
    let text = |h: std::thread::JoinHandle<Vec<u8>>| String::from_utf8_lossy(&h.join().unwrap_or_default()).into_owned();
    Ok((text(out), text(err), status.success()))
}

/// The first non-empty line of `markitdown --version`, e.g. "markitdown 0.1.2".
fn version_line(stdout: &str, stderr: &str) -> Option<String> {
    stdout
        .lines()
        .chain(stderr.lines())
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(str::to_string)
}

/// The version if MarkItDown is installed and runs, otherwise None.
#[tauri::command]
pub async fn markitdown_available() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut command = Command::new("markitdown");
        command.arg("--version");
        match run_limited(command, VERSION_LIMIT) {
            Ok((out, err, true)) => version_line(&out, &err),
            _ => None,
        }
    })
    .await
    .ok()
    .flatten()
}

/// True when `path` is a file directly inside `assets` (both resolved, so `..` and links can't escape).
fn is_in_assets(assets: &Path, path: &Path) -> bool {
    match (assets.canonicalize(), path.canonicalize()) {
        (Ok(dir), Ok(file)) => file.is_file() && file.parent() == Some(dir.as_path()),
        _ => false,
    }
}

#[tauri::command]
pub async fn markitdown_convert(state: State<'_, LibraryState>, path: String) -> Result<String, String> {
    let assets: PathBuf = crate::library::assets_dir(&state)?;
    let file = PathBuf::from(&path);
    if !is_in_assets(&assets, &file) {
        return Err("That file isn't in the library".into());
    }
    let file = file.canonicalize().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut command = Command::new("markitdown");
        command.arg(&file);
        let (out, err, ok) = run_limited(command, CONVERT_LIMIT)?;
        if !ok {
            return Err(format!("MarkItDown couldn't read it: {}", err.trim().chars().take(300).collect::<String>()));
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_first_version_line() {
        assert_eq!(version_line("\nmarkitdown 0.1.2\n", ""), Some("markitdown 0.1.2".into()));
        assert_eq!(version_line("", "markitdown 0.1.2"), Some("markitdown 0.1.2".into()));
        assert_eq!(version_line("  \n", ""), None);
    }

    #[test]
    fn only_files_directly_in_assets_are_allowed() {
        let root = std::env::temp_dir().join(format!("daiku-md-{}", std::process::id()));
        let assets = root.join("assets");
        std::fs::create_dir_all(&assets).unwrap();
        let inside = assets.join("a.docx");
        std::fs::write(&inside, b"x").unwrap();
        let outside = root.join("b.docx");
        std::fs::write(&outside, b"x").unwrap();
        assert!(is_in_assets(&assets, &inside));
        assert!(!is_in_assets(&assets, &outside));
        assert!(!is_in_assets(&assets, &assets.join("..").join("b.docx")));
        assert!(!is_in_assets(&assets, &assets.join("missing.docx")));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_missing_program_is_an_error_not_a_hang() {
        let command = Command::new("daiku-no-such-program-xyz");
        assert!(run_limited(command, Duration::from_secs(1)).is_err());
    }

    #[test]
    fn a_slow_program_is_stopped_at_the_limit() {
        #[cfg(windows)]
        let command = {
            let mut c = Command::new("ping");
            c.args(["-n", "10", "127.0.0.1"]);
            c
        };
        #[cfg(not(windows))]
        let command = {
            let mut c = Command::new("sleep");
            c.arg("10");
            c
        };
        let started = Instant::now();
        let result = run_limited(command, Duration::from_millis(300));
        assert!(result.is_err());
        assert!(started.elapsed() < Duration::from_secs(5));
    }
}
