//! Local repository inspection: a bounded walk that lists what could be shared with an agent, and a
//! guarded read of single files. Nothing here leaves the machine; the page decides what is sent.
//! Both commands apply the same skip rules (dependencies, build output, secrets, binaries, big files).

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

const MAX_DEPTH: usize = 8;
const MAX_ENTRIES: usize = 5000;
const MAX_FILE_BYTES: u64 = 512 * 1024;
const MAX_READ_BYTES: usize = 64 * 1024;

/// Folders that hold installed packages or caches of them.
const DEPENDENCY_DIRS: &[&str] = &["node_modules", "vendor", ".venv", "venv", "__pycache__", "target"];
/// Folders that hold build output, tool state or history.
const GENERATED_DIRS: &[&str] = &[
    ".git", "dist", "build", "out", ".next", ".nuxt", "coverage", ".turbo", ".cache", "test-results",
];
const BINARY_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "bmp", "ico", "webp", "tif", "tiff", "heic", "avif", "psd", "mp3", "mp4", "mov", "avi",
    "mkv", "wav", "flac", "ogg", "webm", "zip", "gz", "tgz", "bz2", "xz", "7z", "rar", "tar", "pdf", "exe", "dll", "so",
    "dylib", "bin", "o", "obj", "a", "lib", "class", "jar", "wasm", "ttf", "otf", "woff", "woff2", "eot", "sqlite",
    "db", "lock", "pyc", "iso", "dmg", "msi", "pdb", "rlib",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Skip {
    Dependencies,
    Generated,
    Secrets,
    Binary,
    Large,
}

#[derive(Serialize, Debug, Default, Clone, PartialEq, Eq)]
pub struct SkippedCounts {
    pub dependencies: usize,
    pub generated: usize,
    pub secrets: usize,
    pub binary: usize,
    pub large: usize,
}

impl SkippedCounts {
    fn add(&mut self, s: Skip) {
        match s {
            Skip::Dependencies => self.dependencies += 1,
            Skip::Generated => self.generated += 1,
            Skip::Secrets => self.secrets += 1,
            Skip::Binary => self.binary += 1,
            Skip::Large => self.large += 1,
        }
    }
}

#[derive(Serialize, Debug, Clone)]
pub struct RepoFile {
    pub path: String,
    pub size: u64,
}

#[derive(Serialize, Debug, Clone)]
pub struct LangCount {
    pub ext: String,
    pub files: usize,
}

#[derive(Serialize, Debug, Clone)]
pub struct Conventions {
    pub package_scripts: Vec<String>,
    pub has_readme: bool,
    pub has_tests: bool,
    pub languages: Vec<LangCount>,
}

#[derive(Serialize, Debug, Clone)]
pub struct RepoInfo {
    pub root: String,
    pub revision: Option<String>,
    pub branch: Option<String>,
    pub files: Vec<RepoFile>,
    pub skipped_counts: SkippedCounts,
    pub conventions: Conventions,
    /// True when the walk stopped at the entry limit, so the list is partial.
    pub truncated: bool,
}

/// Simple names and folders from a top-level .gitignore. Patterns with wildcards or inner slashes are left alone.
fn gitignore_names(root: &Path) -> HashSet<String> {
    let mut set = HashSet::new();
    let Ok(text) = fs::read_to_string(root.join(".gitignore")) else { return set };
    for line in text.lines() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('#') || l.starts_with('!') {
            continue;
        }
        let l = l.trim_start_matches('/').trim_end_matches('/');
        if l.is_empty() || l.contains(['*', '?', '[', '/', '\\']) {
            continue;
        }
        set.insert(l.to_string());
    }
    set
}

fn is_secret_name(name: &str) -> bool {
    let n = name.to_lowercase();
    n.starts_with(".env")
        || n.ends_with(".pem")
        || n.ends_with(".key")
        || n.ends_with(".p12")
        || n.ends_with(".pfx")
        || n.starts_with("id_rsa")
        || n.starts_with("id_ed25519")
        || n.starts_with("id_ecdsa")
        || n.starts_with("id_dsa")
        || n.ends_with(".jks")
        || n.ends_with(".keystore")
        || n.ends_with(".kdbx")
        || n == ".netrc"
        || n == ".htpasswd"
        || n.contains("credentials")
        || n.contains("secret")
        || n == ".npmrc"
        || n == ".pypirc"
}

/// Why one path component is skipped, if it is. Size is checked separately, for files.
fn classify(name: &str, is_dir: bool, ignored: &HashSet<String>) -> Option<Skip> {
    if is_dir {
        if DEPENDENCY_DIRS.contains(&name) {
            return Some(Skip::Dependencies);
        }
        if GENERATED_DIRS.contains(&name) {
            return Some(Skip::Generated);
        }
    }
    if is_secret_name(name) {
        return Some(Skip::Secrets);
    }
    if ignored.contains(name) {
        return Some(Skip::Generated);
    }
    if !is_dir
        && let Some(ext) = Path::new(name).extension().and_then(|e| e.to_str())
        && BINARY_EXTS.contains(&ext.to_lowercase().as_str())
    {
        return Some(Skip::Binary);
    }
    None
}

/// The shared rule for both commands: every folder on the way, then the file itself, then its size.
fn skip_reason(rel: &Path, size: Option<u64>, ignored: &HashSet<String>) -> Option<Skip> {
    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| if let Component::Normal(s) = c { Some(s.to_string_lossy().to_string()) } else { None })
        .collect();
    for (i, p) in parts.iter().enumerate() {
        if let Some(s) = classify(p, i + 1 < parts.len(), ignored) {
            return Some(s);
        }
    }
    if let Some(s) = parts.last().and_then(|p| classify(p, false, ignored)) {
        return Some(s);
    }
    match size {
        Some(n) if n > MAX_FILE_BYTES => Some(Skip::Large),
        _ => None,
    }
}

fn display_path(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\").map(|x| x.to_string()).unwrap_or(s)
}

fn canonical_dir(path: &str) -> Result<PathBuf, String> {
    let p = fs::canonicalize(path).map_err(|e| format!("Can't open that folder: {e}"))?;
    if !p.is_dir() {
        return Err("That path is not a folder.".into());
    }
    Ok(p)
}

fn read_git(root: &Path) -> (Option<String>, Option<String>) {
    let git = root.join(".git");
    let Ok(head) = fs::read_to_string(git.join("HEAD")) else { return (None, None) };
    let head = head.trim();
    let Some(reference) = head.strip_prefix("ref:") else {
        return (Some(head.to_string()).filter(|h| !h.is_empty()), None);
    };
    let reference = reference.trim();
    let branch = reference.strip_prefix("refs/heads/").map(|b| b.to_string());
    let loose = fs::read_to_string(git.join(reference)).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let revision = loose.or_else(|| {
        let packed = fs::read_to_string(git.join("packed-refs")).ok()?;
        packed.lines().find_map(|l| {
            let (hash, name) = l.split_once(' ')?;
            (name.trim() == reference && !l.starts_with('#')).then(|| hash.to_string())
        })
    });
    (revision, branch)
}

fn walk(root: &Path) -> RepoInfo {
    let ignored = gitignore_names(root);
    let mut files: Vec<RepoFile> = Vec::new();
    let mut counts = SkippedCounts::default();
    let mut seen = 0usize;
    let mut truncated = false;
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];
    'outer: while let Some((dir, depth)) = stack.pop() {
        let Ok(read) = fs::read_dir(&dir) else { continue };
        let mut entries: Vec<_> = read.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            seen += 1;
            if seen > MAX_ENTRIES {
                truncated = true;
                break 'outer;
            }
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if ft.is_dir() {
                if let Some(s) = classify(&name, true, &ignored) {
                    counts.add(s);
                } else if depth + 1 < MAX_DEPTH {
                    stack.push((entry.path(), depth + 1));
                }
            } else if ft.is_file() {
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                let rel = entry.path().strip_prefix(root).map(|p| p.to_path_buf()).unwrap_or_default();
                if let Some(s) = skip_reason(&rel, Some(size), &ignored) {
                    counts.add(s);
                } else {
                    let path = rel.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/");
                    files.push(RepoFile { path, size });
                }
            }
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    let conventions = conventions_of(root, &files);
    let (revision, branch) = read_git(root);
    RepoInfo { root: display_path(root), revision, branch, files, skipped_counts: counts, conventions, truncated }
}

fn conventions_of(root: &Path, files: &[RepoFile]) -> Conventions {
    let package_scripts = fs::read_to_string(root.join("package.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v.get("scripts").and_then(|s| s.as_object()).map(|o| o.keys().cloned().collect::<Vec<_>>()))
        .unwrap_or_default();
    let has_readme = files.iter().any(|f| !f.path.contains('/') && f.path.to_lowercase().starts_with("readme"));
    let has_tests = files.iter().any(|f| {
        let p = f.path.to_lowercase();
        p.contains("test") || p.contains("spec")
    });
    let mut by_ext: HashMap<String, usize> = HashMap::new();
    for f in files {
        if let Some(ext) = Path::new(&f.path).extension().and_then(|e| e.to_str()) {
            *by_ext.entry(ext.to_lowercase()).or_default() += 1;
        }
    }
    let mut languages: Vec<LangCount> = by_ext.into_iter().map(|(ext, files)| LangCount { ext, files }).collect();
    languages.sort_by(|a, b| b.files.cmp(&a.files).then(a.ext.cmp(&b.ext)));
    languages.truncate(5);
    Conventions { package_scripts, has_readme, has_tests, languages }
}

fn read_checked(root: &str, rel: &str, max_bytes: u32) -> Result<String, String> {
    let root = canonical_dir(root)?;
    let relp = Path::new(rel);
    if relp.is_absolute() || relp.components().any(|c| !matches!(c, Component::Normal(_) | Component::CurDir)) {
        return Err("That path is outside the repository.".into());
    }
    let full = fs::canonicalize(root.join(relp)).map_err(|e| format!("Can't open that file: {e}"))?;
    let inside = full.strip_prefix(&root).map_err(|_| "That path is outside the repository.".to_string())?.to_path_buf();
    if !full.is_file() {
        return Err("That is not a file.".into());
    }
    let size = fs::metadata(&full).map(|m| m.len()).map_err(|e| e.to_string())?;
    if let Some(s) = skip_reason(&inside, Some(size), &gitignore_names(&root)) {
        let why = match s {
            Skip::Dependencies => "a dependency folder",
            Skip::Generated => "build output or ignored",
            Skip::Secrets => "it looks like a secret",
            Skip::Binary => "it is a binary file",
            Skip::Large => "it is over 512 KB",
        };
        return Err(format!("Daiku does not read that file: {why}."));
    }
    let cap = (max_bytes as usize).min(MAX_READ_BYTES);
    let mut buf = Vec::new();
    fs::File::open(&full).and_then(|f| f.take(cap as u64).read_to_end(&mut buf)).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

#[tauri::command]
pub async fn repo_inspect(path: String) -> Result<RepoInfo, String> {
    let root = canonical_dir(&path)?;
    Ok(walk(&root))
}

#[tauri::command]
pub async fn repo_read(root: String, rel: String, max_bytes: u32) -> Result<String, String> {
    read_checked(&root, &rel, max_bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static N: AtomicUsize = AtomicUsize::new(0);

    fn temp() -> PathBuf {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("daiku-repo-test-{}-{}-{}", std::process::id(), nanos, N.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn put(root: &Path, rel: &str, body: &[u8]) {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, body).unwrap();
    }

    #[test]
    fn walk_applies_the_skip_rules() {
        let d = temp();
        put(&d, "src/main.ts", b"export {}");
        put(&d, "src/app.test.ts", b"test");
        put(&d, "README.md", b"hi");
        put(&d, "package.json", br#"{"scripts":{"build":"x","test":"y"}}"#);
        put(&d, "node_modules/a/index.js", b"x");
        put(&d, "dist/out.js", b"x");
        put(&d, ".env", b"KEY=1");
        put(&d, "keys/server.pem", b"x");
        put(&d, "release.jks", b"x");
        put(&d, "logo.png", b"x");
        put(&d, "big.txt", &vec![b'a'; 600 * 1024]);
        put(&d, ".gitignore", b"# c\nscratch\n*.log\nsrc/deep\n");
        put(&d, "scratch/a.txt", b"x");
        put(&d, ".git/HEAD", b"ref: refs/heads/main\n");
        put(&d, ".git/refs/heads/main", b"abc123\n");
        let info = walk(&fs::canonicalize(&d).unwrap());
        let paths: Vec<&str> = info.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, vec![".gitignore", "README.md", "package.json", "src/app.test.ts", "src/main.ts"]);
        assert_eq!(info.skipped_counts, SkippedCounts { dependencies: 1, generated: 3, secrets: 3, binary: 1, large: 1 });
        assert_eq!(info.revision.as_deref(), Some("abc123"));
        assert_eq!(info.branch.as_deref(), Some("main"));
        assert_eq!(info.conventions.package_scripts, vec!["build".to_string(), "test".to_string()]);
        assert!(info.conventions.has_readme && info.conventions.has_tests);
        assert_eq!(info.conventions.languages[0].ext, "ts");
        fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn revision_from_packed_refs_and_none_without_git() {
        let d = temp();
        assert_eq!(read_git(&d), (None, None));
        put(&d, ".git/HEAD", b"ref: refs/heads/dev\n");
        put(&d, ".git/packed-refs", b"# pack-refs\nfff111 refs/heads/dev\n");
        assert_eq!(read_git(&d), (Some("fff111".into()), Some("dev".into())));
        fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn depth_is_limited() {
        let d = temp();
        put(&d, "a/b/c/d/e/f/g/h/i/deep.txt", b"x");
        put(&d, "a/b/c/d/e/f/g/ok.txt", b"x");
        let info = walk(&fs::canonicalize(&d).unwrap());
        let paths: Vec<&str> = info.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, vec!["a/b/c/d/e/f/g/ok.txt"]);
        fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn read_refuses_escapes_and_skipped_files() {
        let d = temp();
        let root = d.join("repo");
        put(&root, "src/a.ts", b"hello world");
        put(&root, ".env", b"SECRET=1");
        put(&root, "node_modules/x/i.js", b"x");
        put(&d, "outside.txt", b"nope");
        let r = root.to_string_lossy().to_string();
        assert_eq!(read_checked(&r, "src/a.ts", 5).unwrap(), "hello");
        assert_eq!(read_checked(&r, "src/a.ts", 1_000_000).unwrap(), "hello world");
        assert!(read_checked(&r, "../outside.txt", 100).is_err());
        assert!(read_checked(&r, "src/../../outside.txt", 100).is_err());
        let abs = d.join("outside.txt").to_string_lossy().to_string();
        assert!(read_checked(&r, &abs, 100).is_err());
        assert!(read_checked(&r, ".env", 100).is_err());
        assert!(read_checked(&r, "node_modules/x/i.js", 100).is_err());
        assert!(read_checked(&r, "src", 100).is_err());
        assert!(read_checked(&d.join("missing").to_string_lossy(), "a", 1).is_err());
        fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn inspect_needs_a_directory() {
        let d = temp();
        put(&d, "f.txt", b"x");
        assert!(canonical_dir(&d.join("f.txt").to_string_lossy()).is_err());
        assert!(canonical_dir(&d.to_string_lossy()).is_ok());
        fs::remove_dir_all(&d).ok();
    }
}
