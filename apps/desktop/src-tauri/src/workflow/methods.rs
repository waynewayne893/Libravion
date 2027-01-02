//! Anonymous, revocable checklists for other projects in this local database.
//! Never reuse a provider's reply, a prompt, or private metadata as knowledge.
//! The source owner deliberately chooses individual fixed practices after
//! the original evidence has been verified. Recipients reference them via
//! project_context::node_inputs. A checklist never grants execution rights.
use super::{constellation, hash, model::*, Host, Store};
use crate::Result;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[path = "method_library.rs"]
mod library;
pub(crate) use library::Origin;

const TABLE: &str = "workflow_methods_v1";
const SCHEMA:&str="CREATE TABLE IF NOT EXISTS workflow_methods_v1(
  id TEXT PRIMARY KEY CHECK(length(id)=32),
  owner INTEGER NOT NULL,
  flow INTEGER NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0),
  topics TEXT NOT NULL CHECK(json_valid(topics)),
  created INTEGER NOT NULL CHECK(created>0),
  withdrawn INTEGER CHECK(withdrawn>=created),
  seal TEXT NOT NULL CHECK(length(seal)=64),
  FOREIGN KEY(flow,owner) REFERENCES workflows(id,project)
) STRICT, WITHOUT ROWID;
CREATE UNIQUE INDEX IF NOT EXISTS workflow_methods_by_flow_v1 ON workflow_methods_v1(flow) WHERE withdrawn IS NULL;
CREATE INDEX IF NOT EXISTS workflow_methods_recent_v1 ON workflow_methods_v1(created DESC,id) WHERE withdrawn IS NULL";
const UNAVAILABLE: &str = "此方法已撤回、版本已变化或无法核对。请重新选择。";
const SOURCE: &str = "本机其他项目 · 已脱敏";
const CATEGORY: &str = "协作方法";
const PAGE: usize = 12;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Action {
    Prepare {
        flow: Ref,
    },
    Share {
        flow: Ref,
        stamp: String,
        selected: Vec<Topic>,
        constellation: Option<library::Consent>,
    },
    Library {
        offset: usize,
    },
    Apply {
        origin: Origin,
        goal: String,
        acceptance: String,
        input: Option<library::Input>,
        #[serde(default)]
        parameters: Vec<library::Parameter>,
    },
    Owned {
        offset: usize,
    },
    Withdraw {
        id: String,
        stamp: String,
    },
    Browse {
        query: String,
        offset: usize,
    },
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Topic {
    Evidence,
    Scope,
    Handoff,
    Audit,
    Blind,
    Parallel,
    Approval,
}

impl Topic {
    fn text(self) -> &'static str {
        match self {
            Self::Evidence=>"每项交付列出依据、验证步骤和未验证部分。收到回复后由人核对原文，再决定是否验收。",
            Self::Scope=>"只选择当前任务所需的项目资料。逐项核对来源、版本和可转交范围，材料变化后重新审阅。",
            Self::Handoff=>"在两个任务之间设置人工交接。逐项选择已核对的原文与证据，检查下游预览中没有无关细节。",
            Self::Audit=>"复核者使用未参与上游任务的服务和全新会话。要求复核者给出独立依据，并说明分歧。",
            Self::Blind=>"独立复算使用相同的原始输入和验收标准。双方分别提交后再汇合，避免提前看到对方的答案。",
            Self::Parallel=>"只把互不依赖的任务并行安排。逐条核对各自回执，遇到结果未知时先对账，避免重复执行。",
            Self::Approval=>"最终审批覆盖所有交付。把确认项、仍待处理的问题和拒绝原因写入决定，保留可复核记录。",
        }
    }
}

fn choices(d: &Definition) -> Vec<Topic> {
    use Topic::*;
    let nodes = &d.nodes;
    let agents = nodes
        .iter()
        .filter(|n| n.kind == Kind::Agent)
        .collect::<Vec<_>>();
    let mut choices = vec![Evidence];
    if agents.iter().any(|n| !n.project_notes.is_empty()) {
        choices.push(Scope);
    }
    if nodes.iter().any(|n| {
        n.kind == Kind::Human
            && n.depends_on.len() == 1
            && agents.iter().any(|a| a.id == n.depends_on[0])
            && agents.iter().any(|a| a.depends_on.contains(&n.id))
    }) {
        choices.push(Handoff);
    }
    if agents.iter().any(|n| n.role == Some(Role::Auditor)) {
        choices.push(Audit);
    }
    if agents.iter().any(|n| n.blind_peer.is_some()) {
        choices.push(Blind);
    }
    if d.policy.parallel > 1
        && agents.iter().any(|a| {
            agents
                .iter()
                .any(|b| a.id != b.id && a.depends_on == b.depends_on)
        })
    {
        choices.push(Parallel);
    }
    choices.push(Approval);
    choices
}

fn preview(
    store: &Store,
    host: Option<&Host>,
    project: i64,
    key: Ref,
    now: i64,
) -> Result<(Vec<Topic>, String, library::Pattern)> {
    let f = constellation::verified(store, host, project, key, now)?;
    let choices = choices(&f.data.definition);
    let texts = choices.iter().map(|t| t.text()).collect::<Vec<_>>();
    let pattern = library::extract(&store.0, &f)?;
    let stamp = hash(("method-options/v2", project, key, &choices, texts, &pattern))?;
    Ok((choices, stamp, pattern))
}

fn text(topics: &[Topic]) -> String {
    topics
        .iter()
        .map(|t| t.text())
        .collect::<Vec<_>>()
        .join("\n")
}

struct Share {
    id: String,
    owner: i64,
    source: Ref,
    topics: Vec<Topic>,
    pattern: Option<library::Saved>,
    created: i64,
    seal: String,
    valid: bool,
}
impl Share {
    fn seal(&self) -> Result<String> {
        let base = hash((
            "workflow-method/v1",
            &self.id,
            self.owner,
            self.source,
            &self.topics,
            text(&self.topics),
            self.created,
        ))?;
        match &self.pattern {
            Some(saved) => hash(("workflow-constellation/v1", base, saved)),
            None => Ok(base),
        }
    }
    fn stamp(&self, recipient: i64) -> Result<String> {
        hash(("workflow-method-pick/v1", recipient, &self.seal))
    }
    fn check(&self) -> Result<()> {
        if self.id.len() != 32
            || !self
                .id
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            || self.topics.is_empty()
            || self.topics.windows(2).any(|w| w[0] >= w[1])
            || self.seal()? != self.seal
        {
            return Err(UNAVAILABLE.into());
        }
        Ok(())
    }
}

// On redemption, check only the approval state and version. The disclosed
// practice is the owner's own selection of fixed text, not a quotation.
// Do not open a different project's conversations or filesystem.
const SELECT: &str = "SELECT m.id,m.owner,m.flow,m.revision,m.topics,m.created,m.seal,
 EXISTS(SELECT 1 FROM workflows w WHERE w.project=m.owner AND w.id=m.flow
  AND w.revision=m.revision AND w.state='done')
 FROM workflow_methods_v1 m WHERE m.withdrawn IS NULL";

fn row(r: &rusqlite::Row<'_>) -> Result<Share> {
    let (topics, pattern) = library::decode(&r.get::<_, String>(4)?)?;
    let share = Share {
        id: r.get(0)?,
        owner: r.get(1)?,
        source: Ref {
            id: r.get(2)?,
            revision: r.get(3)?,
        },
        topics,
        pattern,
        created: r.get(5)?,
        seal: r.get(6)?,
        valid: r.get(7)?,
    };
    share.check()?;
    Ok(share)
}

pub(crate) fn input(
    db: &Connection,
    project: i64,
    id: &str,
    version: i64,
    stamp: &str,
    full: bool,
) -> Result<Option<Value>> {
    if !db.table_exists(None, TABLE)? {
        return Ok(None);
    }
    let mut q = db.prepare_cached(&format!("{SELECT} AND m.id=?"))?;
    let mut rows = q.query([id])?;
    let Some(record) = rows.next()? else {
        return Ok(None);
    };
    let share = row(record).map_err(|_| UNAVAILABLE)?;
    if share.owner == project
        || !share.valid
        || version != 1
        || !full
        || share.stamp(project)? != stamp
    {
        return Err(UNAVAILABLE.into());
    }
    Ok(Some(
        json!({"类别":CATEGORY,"来源":SOURCE,"版本":1,"范围":"仅人工选择的通用核对步骤","内容":text(&share.topics)}),
    ))
}

fn list(db: &Connection, project: i64, own: bool, query: String, offset: usize) -> Result<Value> {
    if offset % PAGE != 0 || query.chars().count() > 80 {
        return Err("请检查搜索条件。".into());
    }
    let mut items = Vec::new();
    let mut more = false;
    if db.table_exists(None, TABLE)? {
        let filter = if own { "m.owner=?" } else { "m.owner<>?" };
        let mut q = db.prepare(&format!(
            "{SELECT} AND {filter} ORDER BY m.created DESC,m.id"
        ))?;
        let mut rows = q.query([project])?;
        let mut skip = offset;
        while let Some(record) = rows.next()? {
            let Ok(s) = row(record) else { continue };
            let body = text(&s.topics);
            if !own && (!s.valid || !body.contains(query.trim())) {
                continue;
            }
            if skip > 0 {
                skip -= 1;
                continue;
            }
            if items.len() >= PAGE {
                more = true;
                break;
            }
            items.push(if own {
                json!({"id":s.id,"stamp":s.seal,"flow":s.source,"body":body,"active":s.valid})
            } else {
                // No source project, flow ID, names, dates, evidence or runtime is exposed.
                json!({"id":s.id,"version":1,"stamp":s.stamp(project)?,"category":CATEGORY,
                    "source":SOURCE,"body":body,"extract":body})
            });
        }
    }
    Ok(json!({"projectId":project,"offset":offset,"items":items,"more":more}))
}

pub(super) fn execute(
    store: &Store,
    host: Option<&Host>,
    project: i64,
    action: Action,
    now: i64,
) -> Result<Value> {
    let db = &store.0;
    match action {
        Action::Prepare { flow } => {
            let (choices, stamp, pattern) = preview(store, host, project, flow, now)?;
            let items = choices
                .iter()
                .map(|t| json!({"id":t,"text":t.text()}))
                .collect::<Vec<_>>();
            Ok(json!({"projectId":project,"flow":flow,"stamp":stamp,"items":items,"pattern":pattern}))
        }
        Action::Share {
            flow,
            stamp,
            selected,
            constellation,
        } => {
            let (available, current, pattern) = preview(store, host, project, flow, now)?;
            if stamp != current
                || selected.is_empty()
                || selected.windows(2).any(|s| s[0] >= s[1])
                || !selected.iter().all(|s| available.contains(s))
            {
                return Err(UNAVAILABLE.into());
            }
            db.execute_batch(SCHEMA)?;
            let prior:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM workflow_methods_v1 WHERE flow=? AND withdrawn IS NULL)",
                [flow.id],|r|r.get(0))?;
            if prior {
                return Err("该流程已有共享方法，请先在项目工作流列表中撤回。".into());
            }
            let id: String = db.query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))?;
            let mut s = Share {
                id,
                owner: project,
                source: flow,
                topics: selected,
                pattern: constellation.map(|consent| pattern.confirm(consent)).transpose()?,
                created: now,
                seal: String::new(),
                valid: true,
            };
            s.seal = s.seal()?;
            db.execute("INSERT INTO workflow_methods_v1(id,owner,flow,revision,topics,created,seal) VALUES(?,?,?,?,?,?,?)",
                params![s.id,project,flow.id,flow.revision,library::encode(&s)?,now,s.seal])?;
            Ok(json!({"projectId":project,"flow":flow,"id":s.id,"selected":s.topics,
                "constellation":s.pattern.is_some()}))
        }
        Action::Library { offset } => library::list(db, project, offset),
        Action::Apply { origin, goal, acceptance, input, parameters } => {
            origin.apply(db, project, goal, acceptance, input, parameters)
        }
        Action::Owned { offset } => list(db, project, true, String::new(), offset),
        Action::Browse { query, offset } => list(db, project, false, query, offset),
        Action::Withdraw { id, stamp } => {
            if !db.table_exists(None, TABLE)?
                || db.execute(
                    "UPDATE workflow_methods_v1 SET withdrawn=max(created,?)
                WHERE id=? AND owner=? AND withdrawn IS NULL AND seal=?",
                    params![now, id, project, stamp],
                )? != 1
            {
                return Err(UNAVAILABLE.into());
            }
            // Delete already-issued tickets that directly reference this ID.
            // Transitive references also recheck their source at admission.
            db.execute(
                "DELETE FROM workflow_previews WHERE flow IN
                (SELECT id FROM workflows WHERE instr(snapshot,?)>0)",
                [&id],
            )?;
            Ok(json!({"projectId":project,"withdrawn":id}))
        }
    }
}
