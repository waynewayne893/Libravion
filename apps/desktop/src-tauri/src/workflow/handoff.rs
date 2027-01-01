//! Only explicit selections may cross a review boundary. A file descriptor
//! is a human-supplied reference. It never causes a path lookup or a tool call.
use super::{model::*, validation::text};
use crate::Result;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

const MISMATCH: &str = "请重新核对上游成果、交接差异和本次验收条件。";
const BAD_FILE: &str = "请使用不带路径的文件名与有效的校验信息。每次至多选择 4 个不同文件。";

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct File {
    name: String,
    bytes: u64,
    sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    excerpt: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Material {
    files: Vec<File>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    diff: Option<String>,
    acceptance: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Selection {
    source_id: String,
    source_attempt: u8,
    material: Material,
}

// A human can cite several accepted direct inputs alongside their own
// conclusion. Never infer or expand a quote from a source identifier.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Citation {
    source_id: String,
    source_attempt: u8,
    excerpt: String,
}

const BAD_CITATION: &str = "请从每份直接上游的已验收回复中各选一段连续原文，并核对来源与尝试。";

pub(super) fn check_citations(items: &[Citation]) -> Result<()> {
    // Four itemized producers plus one reviewer. The human's conclusion
    // and references remain separate fields with their original limits.
    if items.len() > 5 {
        return Err(BAD_CITATION.into());
    }
    let mut sources = HashSet::new();
    let mut total = 0;
    for item in items {
        text(&item.source_id, 40, false)?;
        text(&item.excerpt, 1000, false)?;
        total += item.excerpt.chars().count();
        if !(1..=4).contains(&item.source_attempt)
            || !sources.insert(&item.source_id)
            || item.excerpt.trim() != item.excerpt
            || total > 4000
        {
            return Err(BAD_CITATION.into());
        }
    }
    Ok(())
}

impl Flow {
    pub(super) fn check_citation_sources(&self, i: usize, items: &[Citation]) -> Result<()> {
        check_citations(items)?;
        let spec = &self.data.definition.nodes[i];
        if spec.kind != Kind::Human || self.data.nodes[i].handoff.is_some() {
            return Err(BAD_CITATION.into());
        }
        for item in items {
            let j = self.index(&item.source_id)?;
            let source = &self.data.nodes[j];
            // Revocation replaces the source result with a reason. A stopped
            // record stays readable and cannot be dispatched.
            if !spec.depends_on.contains(&item.source_id)
                || self.data.definition.nodes[j].kind != Kind::Agent
                || item.source_attempt != source.attempt
                || (!self.data.stop_requested
                    && (source.state != State::Done || !source.result.contains(&item.excerpt)))
            {
                return Err(BAD_CITATION.into());
            }
        }
        Ok(())
    }
}

fn validate_files(files: &[File]) -> Result<()> {
    if files.len() > 4 {
        return Err(BAD_FILE.into());
    }
    let mut names = HashSet::new();
    for f in files {
        text(&f.name, 120, false)?;
        if f.name.trim() != f.name
            || f.name.starts_with('.')
            || f.name.ends_with('.')
            || !f
                .name
                .chars()
                .all(|c| c.is_alphanumeric() || " ._-()".contains(c))
            || !names.insert(f.name.to_lowercase())
            || f.bytes > 16 * 1024 * 1024
            || f.sha256.len() != 64
            || !f
                .sha256
                .bytes()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        {
            return Err(BAD_FILE.into());
        }
        if let Some(excerpt) = &f.excerpt {
            text(excerpt, 1000, false)?;
            if excerpt.len() as u64 > f.bytes {
                return Err(BAD_FILE.into());
            }
        }
    }
    Ok(())
}

fn check_complete(files: &[File]) -> Result<()> {
    use sha2::{Digest, Sha256};
    for file in files {
        let bytes = file.excerpt.as_deref().unwrap_or_default().as_bytes();
        if bytes.len() as u64 != file.bytes {
            continue;
        }
        let digest: String = Sha256::digest(bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        if digest != file.sha256 {
            return Err("文件完整摘录与所附校验值不一致。请重新选择原件核对。".into());
        }
    }
    Ok(())
}

// Local verification records are not handoffs. Their descriptors can be
// checked in this project, never cited as file contents or sent by dispatch.
pub(super) fn check_local_files(files: &[File]) -> Result<()> {
    if files.iter().any(|file| file.excerpt.is_some()) {
        return Err("本地交付物只保留名称、字节数与摘要，不附带摘录。".into());
    }
    validate_files(files)?;
    check_complete(files)
}

impl Selection {
    pub(super) fn new(parent: &Node, material: Material) -> Result<Self> {
        let selected = Self {
            source_id: parent.id.clone(),
            source_attempt: parent.attempt,
            material,
        };
        selected.validate_record()?;
        selected.check_complete_files()?;
        selected.check_diff(&parent.result)?;
        Ok(selected)
    }

    // A partial excerpt cannot attest to the rest of a file. For a complete
    // file (including the empty file) we can reject contradictory evidence
    // without fetching any bytes or changing the readability of old ledgers.
    pub(super) fn check_complete_files(&self) -> Result<()> {
        check_complete(&self.material.files)
    }

    fn check_diff(&self, result: &str) -> Result<()> {
        if let Some(diff) = &self.material.diff {
            if !result.contains(diff) {
                return Err(MISMATCH.into());
            }
        }
        Ok(())
    }

    pub(super) fn validate_record(&self) -> Result<()> {
        text(&self.source_id, 40, false)?;
        let data = &self.material;
        text(&data.acceptance, 1000, false)?;
        if self.source_attempt == 0 || data.acceptance.trim() != data.acceptance {
            return Err(MISMATCH.into());
        }
        if let Some(diff) = &data.diff {
            text(diff, 4000, false)?;
            if !diff.lines().any(|l| l.starts_with("@@ ") || l.starts_with("diff --git ")) {
                return Err(MISMATCH.into());
            }
        }
        validate_files(&data.files)
    }

    pub(super) fn validate(&self, flow: &Flow, i: usize) -> Result<()> {
        self.validate_record()?;
        let spec = &flow.data.definition.nodes[i];
        let n = &flow.data.nodes[i];
        let j = flow.index(&self.source_id)?;
        let parent = &flow.data.nodes[j];
        if spec.kind != Kind::Human || spec.depends_on != [self.source_id.as_str()]
            || flow.data.definition.nodes[j].kind != Kind::Agent
            || self.source_attempt != parent.attempt
            || !matches!(n.state, State::Done | State::Stopped)
        {
            return Err(MISMATCH.into());
        }
        // Revocation may replace the parent's current result with a reason.
        // The stopped ledger must remain readable, but cannot send.
        if !flow.data.stop_requested {
            if parent.state != State::Done || !parent.result.contains(&n.result) {
                return Err(MISMATCH.into());
            }
            self.check_diff(&parent.result)?;
        }
        Ok(())
    }
}
