//! Human routing preferences. Store separately from the v14 snapshot and
//! never send them to a provider, grant authority or invent price data.
use super::{hash, ledger, model::*, routing, validation};
use crate::{provider_driver::Provider, Result};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;

const TABLE: &str = "workflow_requirements_v1";
const SQL: &str = "CREATE TABLE IF NOT EXISTS workflow_requirements_v1(
  flow INTEGER NOT NULL,
  project INTEGER NOT NULL,
  node TEXT NOT NULL,
  scope TEXT NOT NULL CHECK(length(scope)=64),
  requirement TEXT NOT NULL CHECK(json_valid(requirement)),
  PRIMARY KEY(flow,node),
  FOREIGN KEY(flow,project) REFERENCES workflows(id,project) ON DELETE CASCADE
) STRICT, WITHOUT ROWID";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Complexity {
    Routine,
    Standard,
    Complex,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Preference {
    Balanced,
    Planning,
    Economy,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Model {
    agent: Provider,
    model: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Requirement {
    node_id: String,
    complexity: Complexity,
    preference: Preference,
    #[serde(skip_serializing_if = "Option::is_none")]
    candidate: Option<Model>,
}

impl Requirement {
    fn scope(&self, f: &Flow) -> Result<String> {
        let i = f.index(&self.node_id)?;
        let spec = &f.data.definition.nodes[i];
        if spec.kind != Kind::Agent {
            return Err("只能为 Agent 任务设置分配偏好。".into());
        }
        if let Some(choice) = &self.candidate {
            validation::text(&choice.model, 512, false)?;
            if !routing::ROUTES.iter().any(|(p, _, _)| *p == choice.agent)
                || choice.model.trim() != choice.model
                || choice.model.contains(['\n', '\r'])
                || (choice.agent == Provider::DeepSeekHarness
                    && choice.model != r#"["deepseek-account","deepseek-flash"]"#)
            {
                return Err("请选择可核对的工作流模型。".into());
            }
        }
        // Assignments, edits to local context and other nodes can change.
        // The user's requested job, role and intended evidence may not.
        hash((
            "energy/requirement/v1",
            f.project,
            f.id,
            &f.data.definition.goal,
            &spec.id,
            spec.role,
            &spec.goal,
            &spec.acceptance,
            self,
        ))
    }
}

pub(super) fn replace(db: &Connection, f: &Flow, rows: Vec<Requirement>) -> Result<()> {
    if f.state != Status::Draft || rows.len() > f.data.definition.nodes.len() {
        return Err(ledger::STALE.into());
    }
    if rows.is_empty() && !db.table_exists(None, TABLE)? {
        return Ok(());
    }
    db.execute_batch(SQL)?;
    db.execute(
        "DELETE FROM workflow_requirements_v1 WHERE flow=? AND project=?",
        params![f.id, f.project],
    )?;
    let mut seen = HashSet::new();
    for row in &rows {
        if !seen.insert(&row.node_id) {
            return Err("同一个任务只保留一份分配偏好。".into());
        }
        db.execute("INSERT INTO workflow_requirements_v1(flow,project,node,scope,requirement) VALUES(?,?,?,?,?)",
            params![f.id,f.project,row.node_id,row.scope(f)?,serde_json::to_string(row)?])?;
    }
    Ok(())
}

fn verified_rows(db: &Connection, f: &Flow) -> Result<Vec<(usize, Value)>> {
    if !db.table_exists(None, TABLE)? {
        return Ok(vec![]);
    }
    let mut q = db.prepare(
        "SELECT node,scope,requirement FROM workflow_requirements_v1 WHERE flow=? AND project=?",
    )?;
    let mut verified = Vec::new();
    for item in q.query_map(params![f.id, f.project], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    })? {
        let (id, scope, raw) = item?;
        let row: Requirement = serde_json::from_str(&raw)?;
        if row.node_id != id || row.scope(f)? != scope {
            return Err(ledger::STALE.into());
        }
        let i = f.index(&id)?;
        let mut info = json!(row);
        info.as_object_mut().ok_or(ledger::STALE)?.remove("nodeId");
        verified.push((i, info));
    }
    Ok(verified)
}

// Retire precisely the converted task's preference in the same transaction.
// A damaged binding cannot authorize deleting any preference.
pub(super) fn retire(db: &Connection, f: &Flow, index: usize) -> Result<()> {
    if verified_rows(db, f)?.iter().any(|(i, _)| *i == index)
        && db.execute(
            "DELETE FROM workflow_requirements_v1 WHERE project=? AND flow=? AND node=?",
            params![f.project, f.id, f.data.nodes[index].id],
        )? != 1
    {
        return Err(ledger::STALE.into());
    }
    Ok(())
}

pub(super) fn annotate(db: &Connection, f: &Flow, out: &mut Value) -> Result<()> {
    for (i, info) in verified_rows(db, f)? {
        out["definition"]["nodes"][i]["energy"] = info;
    }
    Ok(())
}
