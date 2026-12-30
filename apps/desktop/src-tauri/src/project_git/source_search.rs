//! Human-initiated literal search, using only the tracked working copies already
//! present in the disposable Git snapshot. The query is never a path, pattern,
//! Git argument, persistent index, context entry or message to an Agent.
use super::{
    repository::{trusted_dir, trusted_owner, visible},
    shadow::Snapshot,
    Fault, Local,
};
use crate::{project_context::safe_text, project_folder_git::mac::entry};
use grep_regex::RegexMatcherBuilder;
use grep_searcher::{BinaryDetection, SearcherBuilder, Sink, SinkMatch};
use serde_json::{json, Value};
use std::{fs::File, io::Read};

const FILE_LIMIT: usize = 256 * 1024;
const TOTAL_LIMIT: usize = 16 * 1024 * 1024;
const MAX_HITS: usize = 40;
const MAX_LINE: usize = 512;

fn source(path: &str) -> bool {
    if !visible(path)
        || path.split('/').any(|name| name.starts_with('.'))
        || safe_text(path, 1024).is_err()
    {
        return false;
    }
    let Some((_, ext)) = path.rsplit_once('.') else {
        return false;
    };
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "rs" | "ts"
            | "tsx"
            | "js"
            | "jsx"
            | "mjs"
            | "cjs"
            | "vue"
            | "svelte"
            | "css"
            | "scss"
            | "html"
            | "swift"
            | "m"
            | "mm"
            | "py"
            | "go"
            | "java"
            | "kt"
            | "c"
            | "cc"
            | "cpp"
            | "h"
            | "hpp"
            | "cs"
            | "rb"
            | "php"
            | "sh"
            | "ps1"
            | "md"
    )
}

// Use the same component-by-component, no-follow opens as the Git reader.
// Missing tracked files are deletions, never a reason to open the real tree.
fn tracked_copy(tree: &File, path: &str) -> Local<Option<File>> {
    let mut parent = tree.try_clone()?;
    let mut parts = path.split('/').peekable();
    while let Some(name) = parts.next() {
        let directory = parts.peek().is_some();
        let Some(next) = entry(&parent, name, directory)? else {
            return Ok(None);
        };
        trusted_owner(&next)?;
        parent = next;
    }
    Ok(Some(parent))
}

#[derive(serde::Serialize)]
struct Hit {
    path: String,
    first: usize,
    line: usize,
    lines: Vec<String>,
}

pub(super) fn search(snapshot: &Snapshot, needle: &str) -> Local<Value> {
    let (hits, limited) = collect(snapshot, needle)?;
    Ok(json!({"snapshot":snapshot.report.snapshot,"hits":hits,"limited":limited}))
}

// Only an explicit preview followed by confirmation in project_context may
// persist an excerpt. Recompute against the complete tracked snapshot on both
// calls, so neither a new index ordering nor an edit can retarget the choice.
pub(super) fn excerpt(snapshot: &Snapshot, choice: &super::SourceSelection) -> Local<String> {
    let report = &snapshot.report;
    if choice.hit >= MAX_HITS
        || report.snapshot != choice.snapshot
        || report.operation
        || report.partial
    {
        return Err(Fault::Stale);
    }
    let (hits, _) = collect(snapshot, &choice.needle)?;
    let hit = hits.get(choice.hit).ok_or(Fault::Stale)?;
    let end = hit.first + hit.lines.len() - 1;
    let text = format!(
        "工作树摘录 · {} · 第 {}–{} 行\n快照 {}\n{}",
        hit.path,
        hit.first,
        end,
        report.snapshot,
        hit.lines.join("\n")
    );
    safe_text(&text, 4096).map_err(|_| Fault::Protected)?;
    Ok(text)
}

fn collect(snapshot: &Snapshot, needle: &str) -> Local<(Vec<Hit>, bool)> {
    if needle.trim() != needle
        || needle.chars().count() < 2
        || needle.chars().any(char::is_control)
        || safe_text(needle, 128).is_err()
    {
        return Err(Fault::Protected);
    }
    let base = File::open("/private/tmp")?;
    let name = snapshot
        .scratch
        .base
        .path()
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or(Fault::Layout)?;
    let private = trusted_dir(&base, name)?;
    let tree = trusted_dir(&private, "checkout")?;
    let matcher = RegexMatcherBuilder::new()
        .fixed_strings(true)
        .case_insensitive(false)
        .build(needle)
        .map_err(|_| Fault::Protected)?;
    let mut searcher = SearcherBuilder::new()
        .binary_detection(BinaryDetection::quit(b'\x00'))
        .line_number(true)
        .build();
    let mut remaining = TOTAL_LIMIT;
    let mut hits = Vec::new();
    let mut limited = false;
    'files: for path in snapshot.index.files.keys() {
        snapshot.scratch.check_time()?;
        if !source(path) {
            continue;
        }
        let Some(file) = tracked_copy(&tree, path)? else {
            continue;
        };
        let size = file.metadata()?.len() as usize;
        if size == 0 {
            continue;
        }
        if size > FILE_LIMIT || size > remaining {
            limited = true;
            continue;
        }
        remaining -= size;
        let mut bytes = Vec::with_capacity(size);
        file.take(size as u64 + 1).read_to_end(&mut bytes)?;
        if bytes.len() != size {
            return Err(Fault::Stale);
        }
        let Ok(text) = std::str::from_utf8(&bytes) else {
            continue;
        };
        // Screen the entire file, not just the matching line. Do not report
        // which screened files contain the term or count protected matches.
        if safe_text(text, FILE_LIMIT).is_err() {
            continue;
        }
        let matched_lines = ripgrep_matching_lines(&mut searcher, &matcher, &bytes);
        if matched_lines.is_empty() {
            continue;
        }
        let lines: Vec<_> = text.lines().collect();
        // Match the viewer's line/control rules so one ambiguous file cannot
        // invalidate otherwise safe hits. str::lines has consumed CRLF pairs.
        if lines
            .iter()
            .any(|line| line.contains(['\r', '\u{200c}', '\u{200d}']))
        {
            continue;
        }
        for line_no in matched_lines {
            let Some(index) = line_no.checked_sub(1) else {
                continue;
            };
            let Some(line) = lines.get(index) else {
                continue;
            };
            if hits.len() == MAX_HITS {
                limited = true;
                break 'files;
            }
            if line.len() > MAX_LINE {
                limited = true;
                continue;
            }
            let first = if index > 0 && lines[index - 1].len() <= MAX_LINE {
                index - 1
            } else {
                index
            };
            let end = if lines
                .get(index + 1)
                .is_some_and(|next| next.len() <= MAX_LINE)
            {
                index + 2
            } else {
                index + 1
            };
            let excerpt = &lines[first..end];
            if safe_text(&excerpt.join("\n"), 3 * (MAX_LINE + 1)).is_err() {
                continue;
            }
            hits.push(Hit {
                path: path.clone(),
                first: first + 1,
                line: index + 1,
                lines: excerpt.iter().map(|line| (*line).to_owned()).collect(),
            });
        }
    }
    snapshot.scratch.check_time()?;
    Ok((hits, limited))
}

struct LineCollector {
    lines: Vec<usize>,
}

impl Sink for LineCollector {
    type Error = std::io::Error;

    fn matched(
        &mut self,
        _searcher: &grep_searcher::Searcher,
        mat: &SinkMatch<'_>,
    ) -> Result<bool, Self::Error> {
        if let Some(num) = mat.line_number() {
            if let Ok(line_no) = usize::try_from(num) {
                self.lines.push(line_no);
            }
        }
        Ok(self.lines.len() <= MAX_HITS)
    }
}

/// Run BurntSushi/ripgrep's fixed-string literal searcher over already-screened
/// in-memory bytes so regex metacharacters can never cause ReDoS and NUL bytes
/// abort as binary automatically.
fn ripgrep_matching_lines(
    searcher: &mut grep_searcher::Searcher,
    matcher: &grep_regex::RegexMatcher,
    bytes: &[u8],
) -> Vec<usize> {
    let mut collector = LineCollector { lines: Vec::new() };
    let _ = searcher.search_slice(matcher, bytes, &mut collector);
    collector.lines
}

#[cfg(test)]
mod ripgrep_tests {
    use super::*;

    #[test]
    fn ripgrep_treats_regex_metacharacters_as_literals_and_skips_binary() {
        let needle = "(a+)+$";
        let matcher = RegexMatcherBuilder::new()
            .fixed_strings(true)
            .case_insensitive(false)
            .build(needle)
            .unwrap();
        let mut searcher = SearcherBuilder::new()
            .binary_detection(BinaryDetection::quit(b'\x00'))
            .line_number(true)
            .build();
        let text = "line one\nliteral (a+)+$ here\n中文第三行\n".as_bytes();
        assert_eq!(ripgrep_matching_lines(&mut searcher, &matcher, text), vec![2]);

        let binary = b"head\x00literal (a+)+$ hidden\n";
        assert!(ripgrep_matching_lines(&mut searcher, &matcher, binary).is_empty());
    }

    #[test]
    fn ripgrep_matches_multibyte_cjk_literals_with_exact_line_numbers() {
        let matcher = RegexMatcherBuilder::new()
            .fixed_strings(true)
            .case_insensitive(false)
            .build("工作树摘录")
            .unwrap();
        let mut searcher = SearcherBuilder::new()
            .binary_detection(BinaryDetection::quit(b'\x00'))
            .line_number(true)
            .build();
        let text = "第一行\n第二行\n保存工作树摘录记录\n".as_bytes();
        assert_eq!(ripgrep_matching_lines(&mut searcher, &matcher, text), vec![3]);
    }
}
