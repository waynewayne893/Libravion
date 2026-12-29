//! Local opinions on a single displayed diff. Nothing in the engineering or
//! Git write path consumes these records. Do not store paths, patches or prompts.
use super::{journal::Scope, shadow::Report, Action, Fault, Local, Verdict};
use crate::Store;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const TABLE: &str = "project_git_review_v1";
const MAX_REVISION: i64 = 9_007_199_254_740_991;
const INIT: &str = "CREATE TABLE IF NOT EXISTS project_git_review_v1 (
    project INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    binding INTEGER NOT NULL,
    stamp TEXT NOT NULL CHECK(length(stamp)=64),
    revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
    verdict TEXT NOT NULL CHECK(verdict IN ('accepted','changes')),
    PRIMARY KEY (project, binding, stamp)
) STRICT";

pub(super) fn response(
    db: &Store,
    scope: Scope<'_>,
    report: &Report,
    change: usize,
    text: &str,
    action: Action,
) -> Local<Value> {
    let file = report.changes.get(change).ok_or(Fault::Stale)?;
    let project = scope.project;
    let bound = scope.bound;
    // The native host has just regenerated both the shadow and the complete
    // safe patch. Include its actual bytes even for an untracked file.
    let mut digest = Sha256::new();
    digest.update(b"libravion.local-review.v1\0");
    digest.update(project.to_be_bytes());
    digest.update(bound.to_be_bytes());
    digest.update(report.snapshot.as_bytes());
    digest.update((change as u64).to_be_bytes());
    digest.update(file.path.as_bytes());
    digest.update([0]);
    digest.update(text.as_bytes());
    let stamp: String = digest
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let mut result = json!({"snapshot": report.snapshot, "change": change});
    let available = !report.operation && !report.truncated && !report.partial && report.hidden == 0;
    let (revision, verdict) = match action {
        Action::Diff {
            snapshot,
            change: index,
        } if snapshot == report.snapshot && index == change => {
            result["patch"] = json!(text);
            if !available {
                return Ok(result);
            }
            if db.0.table_exists(None, TABLE).map_err(|_| Fault::Busy)? {
                db.0.query_row(
                    "SELECT revision, verdict FROM project_git_review_v1
                     WHERE project=?1 AND binding=?2 AND stamp=?3",
                    params![project, bound, stamp],
                    |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
                )
                .optional()
                .map_err(|_| Fault::Busy)?
                .map(|(n, v)| match (n, v.as_str()) {
                    (1..=MAX_REVISION, "accepted") => Ok((n, Some("accepted"))),
                    (1..=MAX_REVISION, "changes") => Ok((n, Some("changes"))),
                    _ => Err(Fault::Stale),
                })
                .transpose()?
                .unwrap_or((0, None))
            } else {
                (0, None)
            }
        }
        Action::Review {
            snapshot,
            change: index,
            stamp: expected,
            verdict,
            revision,
        } if available
            && snapshot == report.snapshot
            && change == index
            && stamp == expected
            && (0..MAX_REVISION).contains(&revision) =>
        {
            let verdict = match verdict {
                Verdict::Accepted => "accepted",
                Verdict::Changes => "changes",
            };
            let tx = db.0.unchecked_transaction().map_err(|_| Fault::Busy)?;
            tx.execute_batch(INIT).map_err(|_| Fault::Busy)?;
            let valid = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM selection s JOIN project_folders f ON f.project_id=s.project
                 WHERE s.id=1 AND s.project=?1 AND f.bound_at_ms=?2)",
                params![project, bound], |r| r.get::<_, bool>(0),
            ).map_err(|_| Fault::Busy)?;
            if !valid {
                return Err(Fault::Stale);
            }
            let rows = if revision == 0 {
                tx.execute(
                    "INSERT INTO project_git_review_v1 VALUES (?1,?2,?3,1,?4)
                     ON CONFLICT(project,binding,stamp) DO NOTHING",
                    params![project, bound, stamp, verdict],
                )
            } else {
                tx.execute(
                    "UPDATE project_git_review_v1 SET revision=revision+1, verdict=?4
                     WHERE project=?1 AND binding=?2 AND stamp=?3 AND revision=?5 AND verdict<>?4",
                    params![project, bound, stamp, verdict, revision],
                )
            }
            .map_err(|_| Fault::Busy)?;
            if rows != 1 {
                return Err(Fault::Stale);
            }
            tx.commit().map_err(|_| Fault::Busy)?;
            (revision + 1, Some(verdict))
        }
        _ => return Err(Fault::Stale),
    };
    result["review"] = json!({"stamp": stamp, "revision": revision, "verdict": verdict});
    Ok(result)
}
