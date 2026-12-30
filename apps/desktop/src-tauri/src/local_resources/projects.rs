//! Project-local preferences. Neither the workspace's free-form resources nor
//! its context, prompts or server configuration are a source of permission.
use super::digest;
use crate::{Result, Store};
use rusqlite::params;
use serde::{Deserialize, Serialize};

const LIMIT: usize = 768;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Binding {
    pub(super) id: String,
    pub(super) revision: String,
    pub(super) server_id: Option<String>,
}

impl Binding {
    fn valid(&self) -> bool {
        digest(&self.id) && digest(&self.revision) && self.server_id.as_deref().is_none_or(digest)
    }
}

pub(super) enum Change {
    Select(Binding),
    Update {
        item: Binding,
        expected_revision: String,
    },
    Remove(Binding),
}

pub(super) fn apply(
    store: &mut Store,
    project: i64,
    changes: impl IntoIterator<Item = Change>,
) -> Result<Vec<Binding>> {
    if !(1..=9_007_199_254_740_991).contains(&project) {
        return Err("project".into());
    }
    store.require_project(project)?;
    let tx = store.0.transaction()?;
    // Import is one transaction. An overlapping bookmark or invalid
    // revision rolls back every earlier row in this batch.
    for change in changes {
        // A preference can only move from the revision reviewed by the
        // caller. Never delete and reinsert or silently follow a new file.
        let item = match &change {
            Change::Select(item) | Change::Update { item, .. } | Change::Remove(item) => item,
        };
        if !item.valid() {
            return Err("changed".into());
        }
        let server = item.server_id.as_deref().unwrap_or_default();
        let values = params![project, item.id, item.revision, server];
        let modified = match &change {
            Change::Select(_) => tx.execute(
                "INSERT INTO project_local_resources(project_id,resource_id,revision,server_id)
                 VALUES (?1,?2,?3,?4)",
                values,
            )?,
            Change::Remove(_) => tx.execute(
                "DELETE FROM project_local_resources WHERE project_id=?1
                 AND resource_id=?2 AND revision=?3 AND server_id=?4",
                values,
            )?,
            Change::Update {
                expected_revision, ..
            } => {
                if !digest(expected_revision) || expected_revision == &item.revision {
                    return Err("changed".into());
                }
                tx.execute(
                    "UPDATE project_local_resources SET revision=?3 WHERE project_id=?1
                     AND resource_id=?2 AND server_id=?4 AND revision=?5",
                    params![project, item.id, item.revision, server, expected_revision],
                )?
            }
        };
        if modified != 1 {
            return Err("changed".into());
        }
    }
    let items = {
        let mut query = tx.prepare(
            "SELECT resource_id,revision,server_id FROM project_local_resources
             WHERE project_id=?1 ORDER BY resource_id,server_id LIMIT ?2",
        )?;
        let rows = query.query_map(params![project, LIMIT + 1], |r| {
            let server: String = r.get(2)?;
            Ok(Binding {
                id: r.get(0)?,
                revision: r.get(1)?,
                server_id: (!server.is_empty()).then_some(server),
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    if items.len() > LIMIT || !items.iter().all(Binding::valid) {
        return Err("inventory".into());
    }
    tx.commit()?;
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Edit;
    use std::path::Path;

    fn mark(id: &str, server: Option<&str>) -> Binding {
        Binding {
            id: id.repeat(64),
            revision: "d".repeat(64),
            server_id: server.map(|value| value.repeat(64)),
        }
    }

    #[test]
    fn project_choices_survive_reopen_with_only_ids_and_never_join_chat_or_context() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let db = dir.path().join("synthetic.sqlite");
        let skill = mark("a", None);
        let mcp = mark("b", Some("e"));
        let other = mark("b", Some("f"));
        {
            let mut store = Store::open(&db)?;
            store.edit(Edit::Project {
                name: "synthetic-one".into(),
            })?;
            store.edit(Edit::Project {
                name: "synthetic-two".into(),
            })?;
            for item in [&skill, &mcp, &other] {
                apply(&mut store, 1, Some(Change::Select(item.clone())))?;
            }
            assert!(apply(&mut store, 2, None)?.is_empty());
            let snapshot = store.edit(Edit::Select {
                project: Some(1),
                session: None,
            })?;
            assert!(!snapshot.to_string().contains(&skill.id));
            for collection in ["resources", "turns"] {
                assert_eq!(snapshot[collection], serde_json::json!([]));
            }
            let records: i64 =
                store
                    .0
                    .query_row("SELECT count(*) FROM project_context_revisions", [], |r| {
                        r.get(0)
                    })?;
            assert_eq!(records, 0);
        }
        let mut store = Store::open(&db)?;
        assert_eq!(
            apply(&mut store, 1, None)?,
            [skill.clone(), mcp.clone(), other.clone()]
        );
        assert!(apply(&mut store, 2, Some(Change::Remove(skill.clone()))).is_err());
        assert_eq!(
            apply(&mut store, 1, Some(Change::Remove(mcp)))?,
            [skill, other]
        );
        Ok(())
    }

    #[test]
    fn update_requires_the_exact_previous_choice_and_never_overwrites_siblings() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let db = dir.path().join("choices.sqlite");
        let mut store = Store::open(&db)?;
        let skill = mark("a", None);
        let server = mark("b", Some("e"));
        let sibling = mark("b", Some("f"));
        let next = |item: &Binding| Binding {
            revision: "c".repeat(64),
            ..item.clone()
        };
        let update = |item: &Binding, old: &str| {
            Some(Change::Update {
                item: item.clone(),
                expected_revision: old.to_owned(),
            })
        };
        for name in ["first", "other"] {
            store.edit(Edit::Project { name: name.into() })?;
        }
        for project in [1, 2] {
            for item in [&skill, &server, &sibling] {
                apply(&mut store, project, Some(Change::Select(item.clone())))?;
            }
        }
        for original in [&skill, &server] {
            let new = next(original);
            for bad in ["", "bogus", &new.revision, &"9".repeat(64)] {
                assert!(apply(&mut store, 1, update(&new, bad)).is_err());
            }
            assert!(apply(&mut store, 1, update(original, &original.revision)).is_err());
            assert!(apply(&mut store, 1, update(&mark("9", None), &original.revision)).is_err());
            apply(&mut store, 1, update(&new, &original.revision))?;
            let racing = Binding {
                revision: "8".repeat(64),
                ..original.clone()
            };
            assert!(apply(&mut store, 1, update(&racing, &original.revision)).is_err());
            assert!(apply(&mut store, 1, Some(Change::Remove(original.clone()))).is_err());
        }
        drop(store);
        let mut reopened = Store::open(&db)?;
        assert_eq!(
            apply(&mut reopened, 1, None)?,
            [next(&skill), next(&server), sibling.clone()]
        );
        assert_eq!(apply(&mut reopened, 2, None)?, [skill, server, sibling]);
        Ok(())
    }

    #[test]
    fn stale_or_forged_selections_cannot_overwrite_or_delete_the_current_choice() -> Result<()> {
        let mut store = Store::open(Path::new(":memory:"))?;
        store.edit(Edit::Project {
            name: "synthetic".into(),
        })?;
        let item = mark("a", None);
        for project in [0, -1, 2, i64::MAX] {
            assert!(apply(&mut store, project, Some(Change::Select(item.clone()))).is_err());
        }
        apply(&mut store, 1, Some(Change::Select(item.clone())))?;
        let mut stale = item.clone();
        stale.revision = "b".repeat(64);
        for invalid in [stale, mark("X", None), mark("c", Some("!"))] {
            assert!(apply(&mut store, 1, Some(Change::Select(invalid.clone()))).is_err());
            assert!(apply(&mut store, 1, Some(Change::Remove(invalid))).is_err());
        }
        assert_eq!(apply(&mut store, 1, None)?, [item]);
        Ok(())
    }
}
