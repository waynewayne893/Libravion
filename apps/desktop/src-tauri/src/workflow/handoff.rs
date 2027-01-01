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
struct File {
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
        use sha2::{Digest, Sha256};
        for file in &self.material.files {
            let bytes = file.excerpt.as_deref().unwrap_or_default().as_bytes();
            if bytes.len() as u64 != file.bytes {
                continue;
            }
            let digest: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
            if digest != file.sha256 {
                return Err("文件完整摘录与所附校验值不一致。请重新选择原件核对。".into());
            }
        }
        Ok(())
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
        if data.files.len() > 4 {
            return Err(BAD_FILE.into());
        }
        let mut names = HashSet::new();
        for f in &data.files {
            text(&f.name, 120, false)?;
            if f.name.trim() != f.name || f.name.starts_with('.') || f.name.ends_with('.')
                || !f.name.chars().all(|c| c.is_alphanumeric() || " ._-()".contains(c))
                || !names.insert(f.name.to_lowercase())
                || f.bytes > 16 * 1024 * 1024
                || f.sha256.len() != 64
                || !f.sha256.bytes().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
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
