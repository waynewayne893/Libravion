//! An ephemeral revision for the wire projection. The ledger still holds the
//! exact v1/v2 JSON array. Clones share a revision until their first mutable
//! borrow, including an in-place recovery, rollback or quarantine transition.
use super::{SessionRecord, TurnRecord};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::ops::{Deref, DerefMut};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

fn revision() -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(transparent)]
pub(super) struct History {
    rows: Vec<TurnRecord>,
    #[serde(skip, default = "revision")]
    revision: u64,
}

impl From<Vec<TurnRecord>> for History {
    fn from(rows: Vec<TurnRecord>) -> Self {
        Self {
            rows,
            revision: revision(),
        }
    }
}

impl PartialEq for History {
    fn eq(&self, other: &Self) -> bool {
        self.rows == other.rows
    }
}

impl Eq for History {}

impl Deref for History {
    type Target = Vec<TurnRecord>;
    fn deref(&self) -> &Self::Target {
        &self.rows
    }
}

impl DerefMut for History {
    fn deref_mut(&mut self) -> &mut Self::Target {
        self.revision = revision();
        &mut self.rows
    }
}

fn hex_tag(digest: [u8; 32]) -> String {
    const HEX: &[u8] = b"0123456789abcdef";
    let mut tag = String::with_capacity(64);
    for byte in digest {
        tag.push(HEX[(byte >> 4) as usize] as char);
        tag.push(HEX[(byte & 15) as usize] as char);
    }
    tag
}

impl SessionRecord {
    /// No prompt, reply, on-disk stamp or hidden outcome enters the tag.
    /// Bind every input to visible_outcome, plus local identity and ownership.
    pub(super) fn history_tag(&self) -> Option<String> {
        static EPOCH: OnceLock<u128> = OnceLock::new();
        let epoch = EPOCH.get_or_init(|| {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        });
        let binding = (
            std::process::id(),
            epoch,
            self.turns.revision,
            &self.agent,
            &self.id,
            &self.native_session_id,
            self.project_id,
            self.lifecycle().revision,
        );
        let digest = Sha256::digest(serde_json::to_vec(&binding).ok()?);
        Some(hex_tag(digest.into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tag_encoding_preserves_two_lowercase_digits_for_every_byte() {
        for start in (0..=224).step_by(32) {
            let digest = std::array::from_fn(|i| (start + i) as u8);
            let expected: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
            assert_eq!(hex_tag(digest), expected);
        }
    }

    #[test]
    fn revision_is_transient_and_mutable_borrows_only_invalidate_their_own_clone() {
        let wire = r#"[{"request":"r","prompt":"old","state":"notSent","outcome":null,"cancelRegistered":false,"reconciled":false}]"#;
        let original: History = serde_json::from_str(wire).unwrap();
        let mut copy = original.clone();
        assert_eq!(copy.revision, original.revision);
        assert_eq!(serde_json::to_string(&copy).unwrap(), wire);
        copy[0].prompt = "new".into();
        assert_ne!(copy.revision, original.revision);
        assert_eq!(serde_json::to_string(&original).unwrap(), wire);
        let reopened: History = serde_json::from_str(wire).unwrap();
        assert_eq!(reopened, original);
        assert_ne!(reopened.revision, original.revision);
    }
}
