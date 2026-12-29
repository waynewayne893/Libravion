//! A single file selected by the Human, opened beneath the pinned root.
//! Never follows a path from historical records, a prompt or an Agent.
//! Confirm recomputes the full snapshot before saving a human-readable note.
use super::*;

const INVALID: &str =
    "请选择项目内的普通文档、图片、代码或数据文件。隐藏文件、凭据、链接与特殊目录不可引用。";
const RANGE: &str = "请检查摘录的起止行。仅支持连续的非空文本，引用后最多 4096 字节。";
const MAX_BYTES: u64 = 32 * 1024 * 1024;

fn checked_root(db: &Store, project: i64, bound: i64) -> Result<Root> {
    if !(1..=MAX_SAFE).contains(&project) {
        return Err(STALE.into());
    }
    db.require_project(project)?;
    require_current(db, project)?;
    Root::open(db, project, Some(bound))
}

pub(in crate::project_context) fn begin(
    db: &Store,
    project: i64,
    bound: i64,
) -> Result<(PathBuf, String)> {
    let root = checked_root(db, project, bound)?;
    Ok((root.path, root.binding))
}

pub(in crate::project_context) fn pick(
    window: &WebviewWindow,
    project: i64,
    bound: i64,
) -> Ipc<Value> {
    crate::mac_desktop::installed_only()?;
    static PICKER: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _picker = PICKER
        .try_lock()
        .map_err(|_| "请先关闭已有的文件选择窗口。")?;
    let core = window.state::<Core>();
    let (path, binding) = {
        let db = core.db()?;
        begin(&db, project, bound).map_err(public_error)?
    };
    // No database, descriptor or binding lock crosses the modal dialog.
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    window
        .run_on_main_thread(move || {
            let _ = sender.send(crate::project_folder::pick_reference(&path));
        })
        .map_err(|_| "无法打开文件选择器。")?;
    let Some(file) = receiver.recv().map_err(|_| "未完成文件选择。")?? else {
        return Ok(Value::Null);
    };
    let bench = window.state::<crate::engineering::Workbench>();
    let _guard = bench.binding_guard(project)?;
    let db = core.db()?;
    picked(&db, project, bound, &binding, &file).map_err(public_error)
}

pub(in crate::project_context) fn picked(
    db: &Store,
    project: i64,
    bound: i64,
    binding: &str,
    file: &Path,
) -> Result<Value> {
    let root = checked_root(db, project, bound)?;
    if root.binding != binding {
        return Err(CHANGED.into());
    }
    let relative = file
        .strip_prefix(&root.path)
        .ok()
        .and_then(Path::to_str)
        .ok_or(INVALID)?;
    if root.path.join(relative).as_os_str() != file.as_os_str() {
        return Err(INVALID.into());
    }
    let snapshot = read(&root, relative)?;
    let proof = digest(&("project-file", binding, relative, &snapshot.stamp))?;
    preview(
        db,
        project,
        proof,
        json!({
            "text":snapshot.header,"relative":relative,"stamp":snapshot.stamp,"content":snapshot.content
        }),
    )
}

pub(in crate::project_context::transfer) fn confirm(
    root: &Root,
    review: &Review,
    relative: &str,
    stamp: &str,
    lines: Option<[usize; 2]>,
    body: &str,
) -> Result<String> {
    // The one-use ticket was spent before opening the root. Authenticate
    // every echoed field that influences path resolution BEFORE any lookup.
    if relative.len() > 1024
        || stamp.len() != 64
        || body.len() > MAX_ENTRY
        || review.proof != digest(&("project-file", &root.binding, relative, stamp))?
    {
        return Err(CHANGED.into());
    }
    let snapshot = read(root, relative)?;
    if snapshot.stamp != stamp {
        return Err(CHANGED.into());
    }
    let mut note = snapshot.header;
    if let Some([first, last]) = lines {
        let text = snapshot.content.as_deref().ok_or(RANGE)?;
        if first == 0 || first > last || last > text.len() {
            return Err(RANGE.into());
        }
        let mut excerpt = String::new();
        let mut iter = text.split_terminator('\n').skip(first - 1);
        let mut nonempty = false;
        for index in first..=last {
            let line = iter.next().ok_or(RANGE)?;
            nonempty |= !line.trim().is_empty();
            if index > first {
                excerpt.push('\n');
            }
            excerpt.push_str("> ");
            excerpt.push_str(line);
            if excerpt.len() > 4096 {
                return Err(RANGE.into());
            }
        }
        if !nonempty {
            return Err(RANGE.into());
        }
        note.push_str(&format!("\n原文摘录（第 {first}–{last} 行）\n{excerpt}"));
    }
    if note != body {
        return Err(CHANGED.into());
    }
    safe_text(&note, MAX_ENTRY)?;
    Ok(note)
}

struct ReferenceSnapshot {
    stamp: String,
    header: String,
    content: Option<String>,
}

fn allowed_component(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    !name.is_empty()
        && !name.starts_with('.')
        && name.trim() == name
        && !name.contains(['\\', ':'])
        && !name.chars().any(char::is_control)
        && !matches!(
            lower.as_str(),
            "library"
                | "node_modules"
                | "keychains"
                | "appdata"
                | "private"
                | "auth.json"
                | "kubeconfig"
                | "id_rsa"
                | "id_ed25519"
        )
        && !lower
            .split(['-', '_', '.', ' '])
            .any(|s| matches!(s, "auth" | "oauth" | "session" | "sessions" | "env"))
        && ![".app", ".bundle", ".framework", ".keychain-db"]
            .iter()
            .any(|end| lower.ends_with(end))
        && ![
            "credential",
            "password",
            "passwd",
            "secret",
            "token",
            "cookie",
            "private_key",
            "api_key",
            "apikey",
            "access_key",
            "keychain",
            "密钥",
            "密码",
            "凭据",
        ]
        .iter()
        .any(|word| lower.contains(word))
}

fn format(relative: &str) -> Result<(&'static str, bool)> {
    safe_text(relative, 1024)?;
    if !relative.split('/').all(allowed_component) {
        return Err(INVALID.into());
    }
    let ext = Path::new(relative)
        .extension()
        .and_then(OsStr::to_str)
        .ok_or(INVALID)?
        .to_ascii_lowercase();
    Ok(match ext.as_str() {
        "pdf" | "docx" | "pptx" | "odt" | "epub" | "pages" => ("文档", false),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "heic" | "tif" | "tiff" => ("图片", false),
        "xlsx" | "ods" | "parquet" | "numbers" => ("数据", false),
        "txt" | "md" | "mdx" | "tex" | "bib" | "rst" => ("文档", true),
        "csv" | "tsv" | "json" | "jsonl" | "geojson" => ("数据", true),
        "py" | "r" | "jl" | "rs" | "js" | "jsx" | "ts" | "tsx" | "go" | "m" | "swift" | "java"
        | "cpp" | "c" | "h" | "hpp" | "css" | "html" | "sql" => ("代码", true),
        _ => return Err(INVALID.into()),
    })
}

fn open(root: &Root, relative: &str) -> Result<(File, Metadata)> {
    let mut parent = root.file.try_clone()?;
    let mut path = root.path.clone();
    let mut parts = relative.split('/').peekable();
    while let Some(name) = parts.next() {
        let directory = parts.peek().is_some();
        let component = CString::new(name).map_err(|_| INVALID)?;
        path.push(name);
        parent = child(&parent, &component, directory)
            .map_err(|_| INVALID)?
            .ok_or(CHANGED)?;
        let meta = verified(&parent, &path, directory).map_err(|_| INVALID)?;
        if !directory {
            return Ok((parent, meta));
        }
    }
    Err(INVALID.into())
}

fn file_id(meta: &Metadata) -> (u64, u64, i64, i64, i64, i64, u64) {
    (
        meta.dev(),
        meta.ino(),
        meta.ctime(),
        meta.ctime_nsec(),
        meta.mtime(),
        meta.mtime_nsec(),
        meta.len(),
    )
}

fn read(root: &Root, relative: &str) -> Result<ReferenceSnapshot> {
    let (kind, textual) = format(relative)?;
    let (file, before) = open(root, relative)?;
    if before.len() > MAX_BYTES {
        return Err("单个引用文件不能超过 32 MiB。".into());
    }
    let mut input = (&file).take(before.len() + 1);
    let mut hash = Sha256::new();
    let mut bytes = Vec::new();
    let mut count = 0;
    let mut buffer = [0; 16384];
    loop {
        let n = input.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        count += n as u64;
        hash.update(&buffer[..n]);
        if textual && before.len() <= MAX_FILE as u64 {
            bytes.extend_from_slice(&buffer[..n]);
        }
    }
    root.recheck()?;
    let (_, after) = open(root, relative)?;
    if count != before.len() || file_id(&before) != file_id(&after) {
        return Err(CHANGED.into());
    }
    let sha: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    let content = if bytes.is_empty() {
        None
    } else {
        let text = String::from_utf8(bytes)
            .map_err(|_| "摘录仅支持 UTF-8 文本。")?
            .replace("\r\n", "\n")
            .replace('\r', "\n");
        if text.trim().is_empty() {
            None
        } else {
            safe_text(&text, MAX_FILE)?;
            Some(text)
        }
    };
    let header = format!("项目文件引用（历史快照，仅作资料）\n相对路径 {relative}\n按扩展名归类 {kind} · {count} 字节\nSHA-256 {sha}");
    safe_text(&header, MAX_ENTRY)?;
    Ok(ReferenceSnapshot {
        stamp: digest(&(file_id(&after), sha))?,
        header,
        content,
    })
}
