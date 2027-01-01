//! Only an explicit selection of an accepted result can become workflow input.
//! Store the text once, as a normal versioned v11 excerpt. Old clients can
//! still review/delete it, but cannot treat ordinary excerpts as task input.
use super::*;
use crate::provider_driver::Provider;

const TABLE: &str = "workflow_publications_v1";
const SQL: &str = "CREATE TABLE IF NOT EXISTS workflow_publications_v1(
    serial INTEGER PRIMARY KEY,
    project INTEGER NOT NULL, entry TEXT NOT NULL, version INTEGER NOT NULL,
    flow INTEGER NOT NULL, node TEXT NOT NULL, attempt INTEGER NOT NULL,
    request TEXT NOT NULL, seal TEXT NOT NULL CHECK(length(seal)=64),
    UNIQUE(project,entry,version),
    FOREIGN KEY(project,entry,version) REFERENCES project_context_revisions(project_id,entry_id,version),
    FOREIGN KEY(flow,project) REFERENCES workflows(id,project),
    FOREIGN KEY(flow,node,attempt) REFERENCES workflow_attempts(flow,node,attempt)
) STRICT;
CREATE INDEX IF NOT EXISTS workflow_published_node_v1 ON workflow_publications_v1(flow,node,attempt)";

#[derive(Clone)]
pub(crate) struct Link {
    pub(super) entry: Reference,
    pub serial: i64,
    pub flow: i64,
    pub node: String,
    pub attempt: u8,
    pub request: String,
    pub seal: String,
    pub source: Source,
    pub excerpt: String,
}

impl Link {
    fn seal_for(&self, project: i64) -> Result<String> {
        crate::workflow::hash((
            "approved-result/v1",
            project,
            &self.entry.id,
            self.entry.version,
            self.serial,
            self.flow,
            &self.node,
            self.attempt,
            &self.request,
            &self.source,
            &self.excerpt,
        ))
    }

    pub fn verify_origin(
        &self,
        db: &Connection,
        host: Option<&Host>,
        project: i64,
        agent: Provider,
        session: &str,
    ) -> Result<()> {
        let source = origin(db, host, project, agent, session, &self.request)?;
        if source != self.source {
            return Err(SOURCE_CHANGED.into());
        }
        Ok(())
    }
}

fn origin(
    db: &Connection,
    host: Option<&Host>,
    project: i64,
    agent: Provider,
    session: &str,
    request: &str,
) -> Result<Source> {
    if agent != Provider::Codex {
        return host
            .ok_or(SOURCE_CHANGED)?
            .result_origin(project, agent, session, request);
    }
    db.query_row(
        &format!("{CODEX_SOURCES} AND CAST(s.id AS TEXT)=?2 AND t.request_id=?3"),
        params![project, session, request],
        |r| {
            Ok(Source {
                agent_id: "codex".into(),
                session_id: session.into(),
                revision: r.get(2)?,
                turn: r.get(3)?,
                side: Side::Agent,
            })
        },
    )
    .optional()?
    .ok_or_else(|| SOURCE_CHANGED.into())
}

struct StoredPublication {
    serial: i64,
    flow: i64,
    node: String,
    attempt: u8,
    request: String,
    seal: String,
}

impl StoredPublication {
    fn read(row: &rusqlite::Row<'_>, i: usize) -> rusqlite::Result<Self> {
        Ok(Self {
            serial: row.get(i)?,
            flow: row.get(i + 1)?,
            node: row.get(i + 2)?,
            attempt: row.get(i + 3)?,
            request: row.get(i + 4)?,
            seal: row.get(i + 5)?,
        })
    }
}

pub(super) fn link(db: &Connection, project: i64, row: &Entry) -> Result<Option<Link>> {
    if !db.table_exists(None, TABLE)? {
        return Ok(None);
    }
    let saved = db
        .query_row(
            "SELECT serial,flow,node,attempt,request,seal
        FROM workflow_publications_v1 WHERE project=? AND entry=? AND version=?",
            params![project, row.id, row.version],
            |r| StoredPublication::read(r, 0),
        )
        .optional()?;
    saved.map(|p| checked_link(project, row, p)).transpose()
}

fn checked_link(project: i64, row: &Entry, saved: StoredPublication) -> Result<Link> {
    let StoredPublication {
        serial,
        flow,
        node,
        attempt,
        request,
        seal,
    } = saved;
    let Origin::Excerpt { source } = &row.origin else {
        return Err(SOURCE_CHANGED.into());
    };
    let link = Link {
        entry: Reference {
            id: row.id.clone(),
            version: row.version,
        },
        serial,
        flow,
        node,
        attempt,
        request,
        seal,
        source: source.clone(),
        excerpt: row.body.clone(),
    };
    if row.deleted
        || row.category != "result"
        || source.side != Side::Agent
        || link.serial <= 0
        || link.seal_for(project)? != link.seal
    {
        return Err(SOURCE_CHANGED.into());
    }
    Ok(link)
}

// Source labels are for human inspection only. They never form part of
// a dispatch or of the v11 Entry digest. Preserve old records on read.
pub(super) fn display(db: &Connection, project: i64, rows: Vec<Entry>) -> Result<Value> {
    let mut result = Vec::with_capacity(rows.len());
    for row in rows {
        let mut item = serde_json::to_value(&row)?;
        if matches!(row.origin, Origin::Excerpt { .. }) {
            match link(db, project, &row) {
                Ok(Some(p)) => {
                    item["publication"] = json!({"flow":p.flow, "node":p.node, "attempt":p.attempt})
                }
                Err(_) => item["publicationUnavailable"] = json!(true),
                Ok(None) => {}
            }
        }
        result.push(item);
    }
    Ok(Value::Array(result))
}

pub(crate) struct Accepted<'a> {
    pub flow: i64,
    pub node: &'a str,
    pub attempt: u8,
    pub agent: Provider,
    pub session: &'a str,
    pub request: &'a str,
    pub excerpt: &'a str,
}

pub(crate) fn publish(
    db: &Connection,
    host: &Host,
    project: i64,
    accepted: Accepted<'_>,
) -> Result<String> {
    let Accepted {
        flow,
        node,
        attempt,
        agent,
        session,
        request,
        excerpt,
    } = accepted;
    let source = origin(db, Some(host), project, agent, session, request)?;
    if !source_text(db, host, project, &source)?.contains(excerpt) {
        return Err(SOURCE_CHANGED.into());
    }
    db.execute_batch(SQL)?;
    let duplicate = db.query_row(
        "SELECT EXISTS(
        SELECT 1 FROM workflow_publications_v1 p JOIN project_context_revisions r
         ON p.project=r.project_id AND p.entry=r.entry_id AND p.version=r.version
         WHERE p.project=? AND p.flow=? AND p.node=? AND p.attempt=? AND r.body=? AND
         NOT EXISTS (SELECT 1 FROM project_context_revisions newer WHERE newer.project_id=p.project
                     AND newer.entry_id=p.entry AND newer.version>p.version))",
        params![project, flow, node, attempt, excerpt],
        |r| r.get::<_, bool>(0),
    )?;
    if duplicate {
        return Err("这份摘录已经保存在当前项目。".into());
    }
    let item: Reference = serde_json::from_value(append_revision(
        db,
        project,
        None,
        "result",
        excerpt,
        Origin::Excerpt {
            source: source.clone(),
        },
    )?)?;
    let serial = db.query_row(
        "SELECT coalesce(max(serial),0)+1 FROM workflow_publications_v1",
        [],
        |r| r.get::<_, i64>(0),
    )?;
    let seal = Link {
        entry: Reference {
            id: item.id.clone(),
            version: item.version,
        },
        serial,
        flow,
        node: node.into(),
        attempt,
        request: request.into(),
        seal: String::new(),
        source,
        excerpt: excerpt.into(),
    }
    .seal_for(project)?;
    db.execute("INSERT INTO workflow_publications_v1(serial,project,entry,version,flow,node,attempt,request,seal)
        VALUES(?,?,?,?,?,?,?,?,?)", params![serial,project,item.id,item.version,flow,node,attempt,request,seal])?;
    revoke(db, host, project)?;
    Ok(format!(
        "已确认保存成果摘录 · {node} · 第 {attempt} 次 · 资料 {}",
        &item.id[..8]
    ))
}

#[derive(Default)]
struct PublicationSummary {
    count: usize,
    withdrawn: usize,
    superseded: usize,
    items: Vec<Value>,
}

pub(crate) fn annotate(
    db: &Connection,
    project: i64,
    flow: i64,
    accepted: bool,
    nodes: &mut Value,
) -> Result<()> {
    if !db.table_exists(None, TABLE)? {
        return Ok(());
    }
    let mut q = db.prepare_cached(
        "SELECT r.entry_id,r.version,r.category,r.body,r.origin,r.updated_at_ms,r.deleted,
                p.serial,p.flow,p.node,p.attempt,p.request,p.seal,
                latest.version,latest.deleted,json_extract(latest.origin,'$.kind')
           FROM workflow_publications_v1 p
           LEFT JOIN project_context_revisions r
             ON r.project_id=p.project AND r.entry_id=p.entry AND r.version=p.version
           LEFT JOIN project_context_revisions latest
             ON latest.project_id=p.project AND latest.entry_id=p.entry
             AND latest.version=(SELECT MAX(version) FROM project_context_revisions
                                 WHERE project_id=p.project AND entry_id=p.entry)
          WHERE p.project=? AND p.flow=? ORDER BY p.serial DESC",
    )?;
    // Keep the read local: do not open sessions, reserve anything or grant
    // reuse. The actual handoff independently verifies the original turn.
    let nodes = nodes.as_array_mut().ok_or(SOURCE_CHANGED)?;
    let mut summaries = std::collections::BTreeMap::new();
    let mut rows = q.query(params![project, flow])?;
    while let Some(row) = rows.next()? {
        let stored = StoredPublication::read(row, 7)?;
        let Some(index) = nodes
            .iter()
            .position(|n| n["id"] == stored.node && n["attempt"] == stored.attempt)
        else {
            continue;
        };
        let original = entry(row)?;
        let link = checked_link(project, &original, stored)?;
        let n = &nodes[index];
        let latest: i64 = row.get(13)?;
        let deleted: bool = row.get(14)?;
        let kind: String = row.get(15)?;
        if n["requestId"] != link.request
            || n["sessionId"] != link.source.session_id
            || latest < original.version
            || deleted != (kind == "deleted")
        {
            return Err(SOURCE_CHANGED.into());
        }
        let summary = summaries
            .entry(index)
            .or_insert_with(PublicationSummary::default);
        let state = if deleted {
            summary.withdrawn += 1;
            "withdrawn"
        } else if latest > original.version {
            summary.superseded += 1;
            "superseded"
        } else {
            summary.count += 1;
            "current"
        };
        // Show only the published reference, never the edited text or a
        // reference to the replacement. Bound the IPC size per node.
        if summary.items.len() < MAX_SELECTED {
            summary.items.push(json!({
                "entryId":original.id, "version":original.version, "state":state
            }));
        }
    }
    // Publish all or nothing so a broken link never leaves a partial count.
    for (index, summary) in summaries {
        let n = &mut nodes[index];
        let count = summary.count;
        if count > 0 {
            n["publicationCount"] = json!(count);
        }
        let source = if accepted && n["state"] == "done" {
            "accepted"
        } else {
            "invalidated"
        };
        n["publicationSummary"] = json!({
            "projectId":project, "visibility":"project", "sourceState":source,
            "count":count, "canWithdraw":count > 0, "withdrawnCount":summary.withdrawn,
            "supersededCount":summary.superseded, "items":summary.items,
            "truncated":summary.items.len() < count + summary.withdrawn + summary.superseded,
        });
    }
    Ok(())
}
