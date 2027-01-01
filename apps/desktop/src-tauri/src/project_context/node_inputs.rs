//! Explicit, revision-bound material for a single workflow node.
//! Resolve provenance separately so transport locks are never acquired twice.
//! Ordinary chat excerpts remain ineligible as unattended workflow inputs.
use super::*;

const PAGE: usize = 12;
const PICKS: usize = 8;
const CHANGED: &str =
    "项目资料已更改、不可用或来源已失效。请在草稿中重新选择，已启动的流程可复制为新草稿。";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Mode {
    Full,
    Extract,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Pick {
    id: String,
    version: i64,
    stamp: String,
    mode: Mode,
}

fn hex(s: &str, len: usize) -> bool {
    s.len() == len
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

pub(crate) fn validate(picks: &[Pick]) -> Ipc<()> {
    let mut ids = HashSet::new();
    if picks.len() > PICKS
        || picks.iter().any(|p| {
            !ids.insert(&p.id)
                || !hex(&p.id, 32)
                || !(1..=MAX_SAFE).contains(&p.version)
                || !hex(&p.stamp, 64)
        })
    {
        return Err("每个 Agent 节点最多引用 8 条不同的有效项目资料。".into());
    }
    Ok(())
}

struct Material {
    stamp: String,
    label: &'static str,
    origin: &'static str,
    extract: String,
    links: Vec<publications::Link>,
}

fn material(store: &Store, project: i64, row: &Entry, source: bool) -> Result<Material> {
    if row.deleted
        || !hex(&row.id, 32)
        || !(1..=MAX_SAFE).contains(&row.version)
        || !(1..=MAX_SAFE).contains(&row.updated_at)
        || (source && row.category == "summary")
    {
        return Err(CHANGED.into());
    }
    safe_text(&row.body, MAX_ENTRY)?;
    if row.body.contains(HEADER.trim()) || row.body.contains(crate::workflow::HEADER) {
        return Err(CHANGED.into());
    }
    let mut ancestry = vec![];
    let mut links = Vec::new();
    let published = publications::link(&store.0, project, row)?;
    let origin = match &row.origin {
        Origin::Excerpt { .. } => {
            let link = published.ok_or(CHANGED)?;
            ancestry.push(link.seal.clone());
            links.push(link);
            "已验收工作流摘录"
        }
        Origin::Manual => "人工记录",
        Origin::Edited => "人工修订",
        Origin::Markdown { binding, .. } | Origin::Git { binding } => {
            transfer::check_snapshot(store, project, binding, row)?;
            if matches!(row.origin, Origin::Git { .. }) {
                "Git 快照"
            } else {
                "Markdown 快照"
            }
        }
        Origin::Summary { items }
            if !source
                && row.category == "summary"
                && !items.is_empty()
                && items.len() <= MAX_SELECTED =>
        {
            let mut seen = HashSet::new();
            let mut rows = Vec::new();
            for r in items {
                if !seen.insert(&r.id) {
                    return Err(CHANGED.into());
                }
                let entry = current(&store.0, project, r)?;
                let parent = material(store, project, &entry, true)?;
                ancestry.push(parent.stamp);
                links.extend(parent.links);
                rows.push(entry);
            }
            if summary_text(&rows)? != row.body {
                return Err(CHANGED.into());
            }
            "项目摘要"
        }
        Origin::Summary { .. } | Origin::Deleted => return Err(CHANGED.into()),
    };
    let stamp = fingerprint(&("project-material/v1", project, row, ancestry))?
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let extract = summary_text(std::slice::from_ref(row))?;
    Ok(Material {
        stamp,
        label: category_title(&row.category)?,
        origin,
        extract,
        links,
    })
}

// Results are requested only by an explicit user search. Do not expose raw
// origin metadata (folder binding, path, conversation or credential data).
pub(crate) fn search(
    store: &Store,
    host: Option<&Host>,
    project: i64,
    query: String,
    offset: usize,
) -> Result<Value> {
    let query = query.trim();
    if offset % PAGE != 0
        || query.chars().count() > 80
        || (!query.is_empty() && safe_text(query, 320).is_err())
    {
        return Err("请检查搜索条件，关键词最多 80 字。".into());
    }
    let needle = query.to_lowercase();
    let mut rows = vec![];
    let mut skip = offset;
    let mut more = false;
    // Stream the latest revisions so paging never materializes the entire
    // project (including unselected private content) in an IPC response.
    let mut q=store.0.prepare("SELECT entry_id,version,category,body,origin,updated_at_ms,deleted
        FROM project_context_revisions r WHERE project_id=?1 AND deleted=0
        AND NOT EXISTS(SELECT 1 FROM project_context_revisions newer WHERE newer.project_id=r.project_id
            AND newer.entry_id=r.entry_id AND newer.version>r.version)
        ORDER BY updated_at_ms DESC,version DESC,entry_id")?;
    for row in q.query_map([project], entry)? {
        let row = row?;
        if !needle.is_empty()
            && !row.body.to_lowercase().contains(&needle)
            && !category_title(&row.category)?.contains(&needle)
        {
            continue;
        }
        let Ok(m) = material(store, project, &row, false) else {
            continue;
        };
        if crate::workflow::verify_publications(store, host, project, m.links).is_err() {
            continue;
        }
        if skip > 0 {
            skip -= 1;
            continue;
        }
        if rows.len() == PAGE {
            more = true;
            break;
        }
        rows.push(json!({"id":row.id,"version":row.version,"stamp":m.stamp,
            "category":m.label,"source":m.origin,"body":row.body,"extract":m.extract,"updatedAt":row.updated_at}));
    }
    // Probe one additional eligible row without a second search or a total
    // count. The caller does not receive a count of hidden records.
    Ok(json!({"projectId":project,"offset":offset,"items":rows,"more":more}))
}

pub(crate) fn render(store: &Store, project: i64, picks: &[Pick]) -> Result<Vec<Value>> {
    Ok(inputs(store, project, picks)?.0)
}

pub(crate) fn inputs(
    store: &Store,
    project: i64,
    picks: &[Pick],
) -> Result<(Vec<Value>, Vec<publications::Link>)> {
    resolve(store, project, picks, |_, _| {})
}

// Inspect only inputs already selected on a saved node. Keep this response
// separate from the provider payload. A summary may draw on several approved
// excerpts. A manual note or a shared method has no such source to disclose.
pub(crate) fn sources(
    store: &Store,
    host: Option<&Host>,
    project: i64,
    picks: &[Pick],
) -> Result<Vec<Value>> {
    let mut items = Vec::new();
    let (_, links) = resolve(store, project, picks, |pick, links| {
        let sources: Vec<_> = links
            .iter()
            .map(|p| {
                json!({
                    "entryId":p.entry.id, "version":p.entry.version,
                    "flowId":p.flow, "nodeId":p.node, "attempt":p.attempt
                })
            })
            .collect();
        items.push(json!({
            "id":pick.id, "version":pick.version, "mode":pick.mode, "sources":sources
        }));
    })?;
    crate::workflow::verify_publications(store, host, project, links)?;
    Ok(items)
}

fn resolve(
    store: &Store,
    project: i64,
    picks: &[Pick],
    mut report: impl FnMut(&Pick, &[publications::Link]),
) -> Result<(Vec<Value>, Vec<publications::Link>)> {
    validate(picks)?;
    let mut links = vec![];
    let mut result = vec![];
    for p in picks {
        // A published checklist is reference-only. No foreign project text
        // is read here, even just before crossing a provider boundary.
        if let Some(method) = crate::workflow::methods::input(&store.0, project,
            &p.id, p.version, &p.stamp, p.mode == Mode::Full)? {
            report(p, &[]);
            result.push(method);
            continue;
        }
        let row = current(
            &store.0,
            project,
            &Reference {
                id: p.id.clone(),
                version: p.version,
            },
        )
        .map_err(|_| CHANGED)?;
        let m = material(store, project, &row, false).map_err(|_| CHANGED)?;
        if m.stamp != p.stamp {
            return Err(CHANGED.into());
        }
        report(p, &m.links);
        links.extend(m.links);
        let (mode, body) = match p.mode {
            Mode::Full => ("全文", row.body),
            Mode::Extract => ("本地首句摘录", m.extract),
        };
        result.push(json!({"记录":p.id,"版本":p.version,"类别":m.label,"来源":m.origin,"范围":mode,"内容":body}));
    }
    if serde_json::to_string_pretty(&result)?.len() > 24576 {
        return Err("项目资料超过 24 KiB，请选择首句摘录或减少引用。".into());
    }
    Ok((result, links))
}
