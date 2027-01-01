//! Optional, explicit structure sharing on the existing method ledger.
//! A v1 array is always checklist-only. Recipients never open the source
//! workflow, all parameters in the new draft come from the receiving project.
use super::*;
use crate::workflow::{ledger, planner::Domain, validation};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Pattern {
    edition: u32,
    template: constellation::Template,
    outputs: Vec<Vec<Output>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Consent {
    edition: u32,
    scope: Option<Domain>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Saved {
    pattern: Pattern,
    scope: Option<Domain>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Input {
    step: usize,
    text: String,
}

// Recipient-supplied text lives in the draft only. Never add these fields
// to Saved or Pattern, including when the recipient re-shares the method.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Parameter {
    step: usize,
    text: Option<String>,
    acceptance: Option<String>,
}

fn personalize(
    def: &mut Definition,
    input: Option<Input>,
    mut parameters: Vec<Parameter>,
) -> Result<()> {
    if let Some(input) = input {
        if !parameters.is_empty() {
            return Err("请勿同时提供单项输入与多节点参数。".into());
        }
        parameters.push(Parameter {
            step: input.step,
            text: Some(input.text),
            acceptance: None,
        });
    }
    if parameters.len() > def.nodes.len() {
        return Err(UNAVAILABLE.into());
    }
    // Both recipients must have been named. A value intended for one
    // position never implicitly becomes input to a second provider.
    let fields = |i: usize| {
        parameters.iter().find(|p| p.step == i)
            .map(|p| (p.text.as_deref(), p.acceptance.as_deref()))
    };
    for (index, node) in def.nodes.iter().enumerate() {
        if let Some(peer) = &node.blind_peer {
            let other = def.nodes.iter().position(|n| n.id == *peer).ok_or(UNAVAILABLE)?;
            if fields(index) != fields(other) {
                return Err("独立复算两侧须同时指定相同的输入与验收要求。".into());
            }
        }
    }
    let mut seen = std::collections::HashSet::new();
    for Parameter {
        step,
        text,
        acceptance,
    } in parameters
    {
        let node = def.nodes.get(step).ok_or(UNAVAILABLE)?;
        if !matches!(node.kind, Kind::Human | Kind::Agent) {
            return Err("请仅为人工或 Agent 任务指定输入。".into());
        }
        if !seen.insert(step) || (text.is_none() && acceptance.is_none()) {
            return Err("请为每个节点提供一组输入或验收要求。".into());
        }
        if let Some(value) = text {
            validation::text(&value, 4000, false)?;
            def.nodes[step].context = value;
        }
        if let Some(value) = acceptance {
            validation::text(&value, 1000, false)?;
            def.nodes[step].acceptance = value;
        }
    }
    Ok(())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Origin {
    id: String,
    edition: u32,
    stamp: String,
}

pub(super) fn extract(db: &Connection, flow: &Flow) -> Result<Pattern> {
    // Reissuing a withdrawn structure is a new edition for this source.
    // Ordinary checklist shares never consume a structure edition.
    let previous: u32 = if db.table_exists(None, TABLE)? {
        db.query_row(
            "SELECT count(*) FROM workflow_methods_v1
             WHERE owner=? AND flow=? AND json_type(topics)='object'",
            params![flow.project, flow.id], |r| r.get(0),
        )?
    } else {
        0
    };
    let def = &flow.data.definition;
    Ok(Pattern {
        edition: previous.checked_add(1).ok_or(UNAVAILABLE)?,
        template: constellation::shape(def)?,
        outputs: def.nodes.iter().map(|n| n.outputs.clone()).collect(),
    })
}

impl Pattern {
    pub(super) fn confirm(self, consent: Consent) -> Result<Saved> {
        if consent.edition != self.edition {
            return Err(UNAVAILABLE.into());
        }
        Ok(Saved { pattern: self, scope: consent.scope })
    }

    fn matches(&self, def: &Definition) -> Result<bool> {
        Ok(constellation::shape(def)? == self.template
            && def.nodes.iter().map(|n| &n.outputs).eq(self.outputs.iter()))
    }

    fn draft(&self, goal: String) -> Result<Definition> {
        let mut d = self.template.draft(goal)?;
        if self.edition == 0 || d.nodes.len() != self.outputs.len() {
            return Err(UNAVAILABLE.into());
        }
        for (n, items) in d.nodes.iter_mut().zip(&self.outputs) {
            n.outputs.clone_from(items);
        }
        validation::validate(&d)?;
        Ok(d)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Extended {
    topics: Vec<Topic>,
    constellation: Saved,
}

pub(super) fn encode(s: &Share) -> Result<String> {
    Ok(match &s.pattern {
        Some(saved) => json!({"topics":s.topics, "constellation":saved}).to_string(),
        None => serde_json::to_string(&s.topics)?,
    })
}

pub(super) fn decode(raw: &str) -> Result<(Vec<Topic>, Option<Saved>)> {
    if raw.trim_start().starts_with('[') {
        return Ok((serde_json::from_str(raw)?, None));
    }
    let row: Extended = serde_json::from_str(raw)?;
    Ok((row.topics, Some(row.constellation)))
}

impl Origin {
    fn resolve(&self, db: &Connection, project: i64) -> Result<Share> {
        if !db.table_exists(None, TABLE)? {
            return Err(UNAVAILABLE.into());
        }
        let mut q = db.prepare_cached(&format!("{SELECT} AND m.id=?"))?;
        let mut rows = q.query([&self.id])?;
        let s = row(rows.next()?.ok_or(UNAVAILABLE)?).map_err(|_| UNAVAILABLE)?;
        if !s.valid || s.stamp(project)? != self.stamp ||
            s.pattern.as_ref().map(|p| p.pattern.edition) != Some(self.edition)
        {
            return Err(UNAVAILABLE.into());
        }
        Ok(s)
    }

    pub(super) fn apply(&self, db: &Connection, project: i64, goal: String, acceptance: String,
        input: Option<Input>, parameters: Vec<Parameter>) -> Result<Value> {
        let share = self.resolve(db, project)?;
        let pattern = &share.pattern.as_ref().ok_or(UNAVAILABLE)?.pattern;
        let mut def = pattern.draft(goal)?;
        validation::text(&acceptance, 1000, false)?;
        let gate = constellation::final_gate(&def)?;
        def.nodes[gate].acceptance = acceptance;
        personalize(&mut def, input, parameters)?;
        validation::validate(&def)?;
        Ok(json!({"projectId":project, "origin":self, "definition":def, "reasons":[
            format!("已套用星座第 {} 版。输入与验收条件由本项目提供，未继承指派、额度、会话或授权。", self.edition),
            text(&share.topics)
        ]}))
    }

    // The source may have been withdrawn since the recipient saved a draft.
    // Resolve only the recipient-bound offer. Never load its project, names,
    // notes, requests, results or sessions to describe the current structure.
    pub(in crate::workflow) fn usage(
        db: &Connection,
        flow: &Flow,
        recent: &[Event],
    ) -> Option<Value> {
        let first = recent.first()?;
        if first.seq == 1 && first.method_origin.is_none() {
            return None;
        }
        // Long-running flows may have rolled the initial save off the page.
        // The indexed first row is the only origin. Later revisions cannot
        // attach another method, even if it happens to have the same shape.
        let raw: String = db
            .prepare_cached(
                "SELECT event FROM workflow_events WHERE flow=? AND seq=1 AND revision=1",
            )
            .ok()?
            .query_row([flow.id], |r| r.get(0))
            .ok()?;
        let start: Event = serde_json::from_str(&raw).ok()?;
        if start.seq != 1
            || start.state != "draft"
            || start.node_id.is_some()
            || start.attempt != 0
            || start.agent.is_some()
            || start.request_id.is_some()
            || start.session_id.is_some()
            || start.time > flow.updated
        {
            return None;
        }
        let origin = start.method_origin?;
        let hex = |s: &str, length| {
            s.len() == length
                && s.bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        };
        if origin.edition == 0 || !hex(&origin.id, 32) || !hex(&origin.stamp, 64) {
            return None;
        }
        let mut result = json!({"id":origin.id,"edition":origin.edition,"structure":"unavailable"});
        if let Some(saved) = origin
            .resolve(db, flow.project)
            .ok()
            .and_then(|share| share.pattern)
        {
            if let Ok(same) = saved.pattern.matches(&flow.data.definition) {
                result["scope"] = json!(saved.scope);
                result["structure"] = json!(if same { "matching" } else { "modified" });
            }
        }
        Some(result)
    }

    // An origin describes the starting structure, never approval of later
    // edits. A withdrawn or stale offer may not create a new attributed run.
    pub(in crate::workflow) fn record(self, db: &Connection, draft: &mut Flow) -> Result<()> {
        let s = self.resolve(db, draft.project)?;
        let pattern = s.pattern.ok_or(UNAVAILABLE)?.pattern;
        if !pattern.matches(&draft.data.definition)? {
            return Err("星座结构或交付类型已修改。请解除方法关联后另存为草稿。".into());
        }
        draft.changes.first_mut().ok_or(UNAVAILABLE)?.method_origin = Some(self);
        Ok(())
    }
}

// Only report the receiving project's own runs. Other projects' names,
// answers, counts, dates and success rates never appear in this query.
fn history(db: &Connection, project: i64, origin: &Origin) -> Result<Vec<Value>> {
    let mut q = db.prepare_cached(
        "SELECT w.id FROM workflows w JOIN workflow_events e ON e.flow=w.id
         AND e.seq=1 AND e.revision=1 WHERE w.project=? AND CASE WHEN json_valid(e.event) THEN
            json_extract(e.event,'$.methodOrigin.id')=?
            AND json_extract(e.event,'$.methodOrigin.edition')=?
            AND json_extract(e.event,'$.methodOrigin.stamp')=?
         END ORDER BY w.updated DESC,w.id DESC LIMIT 5",
    )?;
    let mut out = Vec::new();
    let matches = params![project, origin.id, origin.edition, origin.stamp];
    for row in q.query_map(matches, |r| r.get::<_, i64>(0))? {
        let id = row?;
        if let Some(f) = ledger::readable(Flow::load(db, project, id))? {
            out.push(json!({"id":id,"revision":f.revision,"state":f.state}));
        }
    }
    Ok(out)
}

pub(super) fn list(db: &Connection, project: i64, offset: usize) -> Result<Value> {
    if offset % PAGE != 0 {
        return Err(UNAVAILABLE.into());
    }
    let mut items = Vec::new();
    let mut more = false;
    if db.table_exists(None, TABLE)? {
        let mut query = db.prepare(&format!(
            "{SELECT} AND json_type(m.topics)='object' ORDER BY m.created DESC,m.id"
        ))?;
        let mut rows = query.query([])?;
        let mut skip = offset;
        while let Some(record) = rows.next()? {
            let Ok(s) = row(record) else { continue };
            let Some(saved) = &s.pattern else { continue };
            if !s.valid || saved.pattern.draft("核对结构".into()).is_err() {
                continue;
            }
            if skip > 0 {
                skip -= 1;
                continue;
            }
            if items.len() == PAGE {
                more = true;
                break;
            }
            let origin = Origin { id:s.id.clone(), edition:saved.pattern.edition, stamp:s.stamp(project)? };
            let mut item = json!({
                "origin":origin, "pattern":saved.pattern, "scope":saved.scope,
                "body":text(&s.topics), "history":history(db, project, &origin)?
            });
            if s.owner == project {
                item["source"] = json!(s.source);
            }
            items.push(item);
        }
    }
    Ok(json!({"projectId":project,"offset":offset,"items":items,"more":more}))
}

#[cfg(test)]
#[test]
fn paired_reuse_requires_two_matching_choices_and_keeps_a_joint_gate() -> Result<()> {
    let template: constellation::Template = serde_json::from_value(json!({
        "format":1,"version":2,"collaboration":{
            "policy":{"parallel":2,"maxAgentTurns":0,"maxRetries":0,"ttlMinutes":120,
                "delegation":false,"tools":false,"extraBilling":false},
            "steps":[
                {"task":{"kind":"agent","role":"executor","needs":"freshText"},"dependsOn":[]},
                {"task":{"kind":"agent","role":"auditor","needs":"freshText","blindPeer":0},"dependsOn":[]},
                {"task":{"kind":"approval"},"dependsOn":[0,1]}
            ]
        }
    }))?;
    let apply = |values: Value| -> Result<Definition> {
        let mut d = template.draft("新项目复算".to_string())?;
        personalize(&mut d, None, serde_json::from_value(values)?)?;
        validation::validate(&d)?;
        Ok(d)
    };
    let left = json!({"step":0,"text":"本次样本","acceptance":"说明缺失与单位"});
    let right = json!({"step":1,"text":"本次样本","acceptance":"说明缺失与单位"});
    for values in [
        json!([left]),
        json!([right]),
        json!([left,left]),
        json!([left,{"step":1,"text":"其他样本","acceptance":"说明缺失与单位"}]),
        json!([left,{"step":1,"text":"本次样本"}]),
        json!([left,{"step":2,"text":"本次样本","acceptance":"说明缺失与单位"}]),
    ] {
        assert!(apply(values).is_err());
    }
    let applied = apply(json!([right,left]))?;
    for node in &applied.nodes[..2] {
        assert_eq!(node.context, "本次样本");
        assert_eq!(node.acceptance, "说明缺失与单位");
        assert!(node.agent.is_none() && node.fallback.is_none());
    }
    assert!(applied.nodes[2].context.is_empty());
    assert_eq!(applied.nodes[2].depends_on, ["step1", "step2"]);
    assert_eq!(applied.policy.max_agent_turns, 0);
    assert_eq!(applied.policy.parallel, 2);
    assert!(apply(json!([]))?.nodes.iter().all(|n| n.context.is_empty()));
    Ok(())
}
