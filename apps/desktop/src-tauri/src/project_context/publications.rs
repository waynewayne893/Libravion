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
    fn seal_for(&self, project: i64, id: &str, version: i64) -> Result<String> {
        crate::workflow::hash((
            "approved-result/v1",
            project,
            id,
            version,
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

pub(super) fn link(db: &Connection, project: i64, row: &Entry) -> Result<Option<Link>> {
    if !db.table_exists(None, TABLE)? {
        return Ok(None);
    }
    let saved = db
        .query_row(
            "SELECT serial,flow,node,attempt,request,seal
        FROM workflow_publications_v1 WHERE project=? AND entry=? AND version=?",
            params![project, row.id, row.version],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .optional()?;
    let Some((serial, flow, node, attempt, request, seal)) = saved else {
        return Ok(None);
    };
    let Origin::Excerpt { source } = &row.origin else {
        return Err(SOURCE_CHANGED.into());
    };
    let link = Link {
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
        || link.seal_for(project, &row.id, row.version)? != link.seal
    {
        return Err(SOURCE_CHANGED.into());
    }
    Ok(Some(link))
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
        serial,
        flow,
        node: node.into(),
        attempt,
        request: request.into(),
        seal: String::new(),
        source,
        excerpt: excerpt.into(),
    }
    .seal_for(project, &item.id, item.version)?;
    db.execute("INSERT INTO workflow_publications_v1(serial,project,entry,version,flow,node,attempt,request,seal)
        VALUES(?,?,?,?,?,?,?,?,?)", params![serial,project,item.id,item.version,flow,node,attempt,request,seal])?;
    revoke(db, host, project)?;
    Ok(format!(
        "已确认保存成果摘录 · {node} · 第 {attempt} 次 · 资料 {}",
        &item.id[..8]
    ))
}

pub(crate) fn annotate(db: &Connection, project: i64, flow: i64, nodes: &mut Value) -> Result<()> {
    if !db.table_exists(None, TABLE)? {
        return Ok(());
    }
    let mut q = db.prepare(
        "SELECT p.node,p.attempt,COUNT(*) FROM workflow_publications_v1 p
        WHERE p.project=? AND p.flow=? AND NOT EXISTS (
          SELECT 1 FROM project_context_revisions newer WHERE newer.project_id=p.project
           AND newer.entry_id=p.entry AND newer.version>p.version)
        GROUP BY p.node,p.attempt",
    )?;
    // A partial count can misrepresent which excerpts remain current.
    let counts = q
        .query_map(params![project, flow], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, u8>(1)?,
                r.get::<_, u32>(2)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (id, attempt, count) in counts {
        if let Some(n) = nodes.as_array_mut().and_then(|values| {
            values
                .iter_mut()
                .find(|n| n["id"] == id && n["attempt"] == attempt)
        }) {
            n["publicationCount"] = json!(count);
        }
    }
    Ok(())
}
