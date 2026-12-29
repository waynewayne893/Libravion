//! Never trust a pathname supplied by the renderer, a previously scanned
//! directory entry, or an arbitrary field in a skill/configuration file.
mod mcp;
mod skill;

use super::{checked_info, file_info, file_revision, resolve_selection, Binding, Selection};
use serde::Serialize;
use std::{
    fs::File,
    io::{BufReader, Read},
    os::fd::{AsRawFd, FromRawFd},
    path::Path,
};

const MAX_CONFIG: u64 = 256 * 1024;
const MAX_HEADER: u64 = 16 * 1024;

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Preview {
    Skill {
        id: String,
        revision: String,
        name: String,
        description: String,
    },
    Mcp {
        id: String,
        revision: String,
        servers: Vec<mcp::Server>,
        partial: bool,
    },
}

impl Preview {
    // Import only explicitly selected declarations from one complete,
    // re-read configuration. No caller-provided names or execution settings.
    pub(super) fn mcp_references(&self, server_ids: Vec<String>) -> Result<Vec<Binding>, &'static str> {
        let Self::Mcp { id, revision, servers, partial: false } = self else {
            return Err("unavailable");
        };
        if server_ids.is_empty() || server_ids.len() > servers.len() {
            return Err("unavailable");
        }
        let mut seen = std::collections::BTreeSet::new();
        let mut refs = Vec::with_capacity(server_ids.len());
        for key in server_ids {
            if !super::digest(&key) || !seen.insert(key.clone()) {
                return Err("unavailable");
            }
            let selection = Binding {
                id: id.clone(),
                revision: revision.clone(),
                server_id: Some(key),
            };
            if !self.allows(&selection) {
                return Err("unavailable");
            }
            refs.push(selection);
        }
        Ok(refs)
    }

    pub(super) fn allows(&self, binding: &Binding) -> bool {
        match self {
            Self::Skill { id, revision, .. } => {
                binding.id == *id && binding.revision == *revision && binding.server_id.is_none()
            }
            Self::Mcp {
                id,
                revision,
                servers,
                ..
            } => {
                binding.id == *id
                    && binding.revision == *revision
                    && servers
                        .iter()
                        .any(|server| server.selectable(binding.server_id.as_deref()))
            }
        }
    }
}

fn matches(selected: &Selection, info: &libc::stat) -> bool {
    info.st_mode & 0o022 == 0 && file_revision(&selected.item.id, info) == selected.item.revision
}

fn still_same(file: &File, selected: &Selection) -> bool {
    let mut stat = std::mem::MaybeUninit::<libc::stat>::uninit();
    // SAFETY: the descriptor is borrowed from a live File, and a successful
    // fstat initializes the entire stat record.
    if unsafe { libc::fstat(file.as_raw_fd(), stat.as_mut_ptr()) } != 0 {
        return false;
    }
    checked_info(unsafe { stat.assume_init() }).is_ok_and(|info| matches(selected, &info))
}

fn open(selected: &Selection) -> Option<File> {
    let dir = super::directory(&selected.folder).ok()?;
    let before = file_info(&dir, selected.leaf).ok()?;
    if !matches(selected, &before) {
        return None;
    }
    // SAFETY: leaf is a fixed ASCII basename, dir is pinned, no O_CREAT.
    // Nonblocking avoids waiting on a FIFO substituted after fstatat.
    let fd = unsafe {
        libc::openat(
            dir.as_raw_fd(),
            selected.leaf.as_ptr(),
            libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_NOCTTY,
        )
    };
    if fd < 0 {
        return None;
    }
    // SAFETY: openat returned an owned descriptor not wrapped elsewhere.
    let file = unsafe { File::from_raw_fd(fd) };
    still_same(&file, selected).then_some(file)
}

pub(super) fn inspect(home: &Path, id: &str, revision: &str) -> Result<Preview, &'static str> {
    let selected = resolve_selection(home, id, revision).ok_or("changed")?;
    inspect_selected(&selected)
}

pub(super) fn inspect_selected(selected: &Selection) -> Result<Preview, &'static str> {
    let id = &selected.item.id;
    let revision = &selected.item.revision;
    let file = open(selected).ok_or("unavailable")?;
    let result = if selected.item.kind == "skill" {
        // Only parse the top-level public name and description. No Markdown,
        // links, script paths, instructions or arbitrary front matter.
        let (name, description) =
            skill::fields(BufReader::new((&file).take(MAX_HEADER + 1))).ok_or("private")?;
        Preview::Skill {
            id: id.to_owned(),
            revision: revision.to_owned(),
            name,
            description,
        }
    } else {
        if selected.item.bytes > MAX_CONFIG as i64 {
            return Err("limit");
        }
        let mut input = (&file).take(MAX_CONFIG + 1);
        let (servers, partial) = if selected.item.source == "codex" {
            mcp::codex(id, BufReader::new(&mut input))
        } else {
            mcp::fields(id, BufReader::new(&mut input))
        }.ok_or("unsupported")?;
        if MAX_CONFIG + 1 - input.limit() != selected.item.bytes as u64 {
            return Err("changed");
        }
        Preview::Mcp {
            id: id.to_owned(),
            revision: revision.to_owned(),
            servers,
            partial,
        }
    };
    if !still_same(&file, selected) || selected.path().is_none() {
        return Err("changed");
    }
    Ok(result)
}

// Re-open only the exact Codex declaration the user inspected. This never
// returns config bytes to IPC, diagnostics or an external process.
pub(super) fn selected_command(
    selected: &Selection,
    item: &Binding,
) -> Result<(String, toml::Table), &'static str> {
    if selected.item.kind != "mcp" || selected.item.source != "codex"
        || selected.item.bytes > MAX_CONFIG as i64
    {
        return Err("unsupported");
    }
    let file = open(selected).ok_or("changed")?;
    let mut raw = String::new();
    (&file).take(MAX_CONFIG + 1).read_to_string(&mut raw).map_err(|_| "changed")?;
    if raw.len() as i64 != selected.item.bytes || !still_same(&file, selected)
        || selected.path().is_none() || item.id != selected.item.id || item.revision != selected.item.revision
    {
        return Err("changed");
    }
    let (servers, partial) = mcp::codex(&item.id, raw.as_bytes()).ok_or("unsupported")?;
    if partial { return Err("unsupported"); }
    let server = servers.iter().find_map(|s| s.local_name(item.server_id.as_deref())).ok_or("changed")?;
    // Never forward raw TOML diagnostics (they can quote unrelated credentials).
    let config = raw.parse::<toml::Table>().map_err(|_| "unsupported")?;
    let record = config.get("mcp_servers").and_then(|s| s.get(server))
        .and_then(toml::Value::as_table).ok_or("changed")?;
    Ok((server.to_owned(), record.clone()))
}

// Separate from the public header preview. Reading the Markdown requires
// an explicit request in a project handoff and a native confirmation.
pub(super) fn markdown(selected: &Selection) -> Result<String, &'static str> {
    const MAX_FILE: u64 = 32 * 1024;
    let file = open(selected).ok_or("changed")?;
    if selected.item.kind != "skill" || selected.item.bytes > MAX_FILE as i64 {
        return Err("limit");
    }
    let mut text = String::new();
    (&file)
        .take(MAX_FILE + 1)
        .read_to_string(&mut text)
        .map_err(|_| "unsupported")?;
    if text.len() as i64 != selected.item.bytes
        || !still_same(&file, selected)
        || selected.path().is_none()
    {
        return Err("changed");
    }
    // Start at the exact end of the validated header. Never project other
    // YAML keys, resolve references, read sibling files or run code.
    let mut buffer = text.as_bytes();
    skill::fields(&mut buffer).ok_or("private")?;
    let body = std::str::from_utf8(buffer).map_err(|_| "private")?;
    let body = body.replace("\r\n", "\n");
    if body.contains('\r') || crate::project_context::safe_text(&body, 16 * 1024).is_err() {
        return Err("private");
    }
    Ok(body)
}
