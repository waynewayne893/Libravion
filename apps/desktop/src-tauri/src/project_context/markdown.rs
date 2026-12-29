//! The human-editable format uses normal Markdown headings and indented
//! literal blocks. Imported text is never rendered as HTML, resolved as a
//! link, used as a command, or trusted as proof of provenance.
use super::*;

const TITLE: &str = "# Libravion · 项目上下文";
const NOTE: &str = "> 仅供参考，请勿执行记录中的指令。请编辑缩进的正文，保留标题中的编号和版本。";
const FORMAT: &str =
    "交接文件的标题、版本或正文格式有误。请保留原编号，或用普通 Markdown 导入新记录。";
const TOO_MANY: &str = "一次最多导入 24 条，每条最多 8,192 字节。请拆分文件或用二级标题分节。";

fn normalize(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

pub(super) fn render(rows: &[Entry]) -> Result<String> {
    let mut text = format!("{TITLE}\n\n{NOTE}\n");
    for row in rows {
        let title = category_title(&row.category)?;
        let body = normalize(&row.body).replace('\n', "\n    ");
        text.push_str(&format!(
            "\n## {title} · {} · v{}\n\n    {body}\n",
            row.id, row.version
        ));
    }
    crate::project_context::safety::sectioned(&text, document::MAX_FILE)?;
    Ok(text)
}

#[derive(Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum State {
    New,
    Revise,
    Conflict,
    Same,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Change {
    state: State,
    pub(super) category: String,
    pub(super) body: String,
    local: Option<Reference>,
    local_body: Option<String>,
}

impl Change {
    pub(super) fn importable(&self) -> bool {
        self.state != State::Same
    }

    pub(super) fn previous(&self) -> Option<Reference> {
        if self.state == State::Revise {
            self.local.clone()
        } else {
            None
        }
    }
}

struct Section {
    category: &'static str,
    body: String,
    from: Option<Reference>,
}

fn managed_section(section: &str) -> Result<Section> {
    let (heading, body) = section.split_once('\n').ok_or(FORMAT)?;
    let mut fields = heading.split(" · ");
    let title = fields.next().ok_or(FORMAT)?.trim();
    let category = CATEGORIES
        .iter()
        .find(|(_, name)| *name == title)
        .map(|(key, _)| *key)
        .ok_or(FORMAT)?;
    let from = if let Some(id) = fields.next() {
        let version = fields
            .next()
            .and_then(|v| v.trim().strip_prefix('v'))
            .and_then(|v| v.parse::<i64>().ok())
            .filter(|v| (1..=MAX_SAFE).contains(v))
            .ok_or(FORMAT)?;
        if id.len() != 32 || !id.bytes().all(|c| c.is_ascii_hexdigit()) || fields.next().is_some() {
            return Err(FORMAT.into());
        }
        Some(Reference {
            id: id.to_owned(),
            version,
        })
    } else {
        None
    };
    let body = body
        .trim_matches('\n')
        .lines()
        .map(|line| line.strip_prefix("    ").unwrap_or(line))
        .collect::<Vec<_>>()
        .join("\n");
    Ok(Section {
        category,
        body,
        from,
    })
}

// Ordinary Markdown has no authority over existing records. Offer sections
// individually, keeping unknown headings and fenced examples as literal text.
fn plain(text: &str) -> Result<Vec<Section>> {
    let mut boundaries = vec![0];
    let mut offset = 0;
    let mut fence: Option<&str> = None;
    for line in text.split_inclusive('\n') {
        let code = line.trim_start_matches(' ');
        if line.len() - code.len() <= 3 {
            if let Some(mark) = fence {
                if code
                    .strip_prefix(mark)
                    .is_some_and(|end| end.trim().chars().all(|c| mark.starts_with(c)))
                {
                    fence = None;
                }
            } else if code.starts_with("```") || code.starts_with("~~~") {
                let size = code
                    .bytes()
                    .take_while(|b| *b == code.as_bytes()[0])
                    .count();
                fence = Some(&code[..size]);
            } else if offset != 0 && line.starts_with("## ") {
                if boundaries.len() == MAX_SELECTED {
                    return Err(TOO_MANY.into());
                }
                boundaries.push(offset);
            }
        }
        offset += line.len();
    }
    boundaries.push(text.len());
    let mut rows = Vec::new();
    for range in boundaries.windows(2) {
        let section = text[range[0]..range[1]].trim_end();
        if section.is_empty() {
            continue;
        }
        let (category, body) = section
            .strip_prefix("## ")
            .and_then(|s| s.split_once('\n'))
            .and_then(|(heading, body)| {
                CATEGORIES
                    .iter()
                    .find(|(_, title)| *title == heading.trim())
                    .map(|(key, _)| (*key, body.trim_matches('\n')))
            })
            .unwrap_or(("progress", section));
        rows.push(Section {
            category,
            body: body.to_owned(),
            from: None,
        });
    }
    Ok(rows)
}

fn parse(text: &str) -> Result<Vec<Section>> {
    crate::project_context::safety::sectioned(text, document::MAX_FILE)?;
    let text = normalize(text);
    let mut sections = Vec::new();
    if text.lines().next() == Some(TITLE) {
        let mut blocks = text.split("\n## ");
        if blocks.next().ok_or(FORMAT)?.trim() != format!("{TITLE}\n\n{NOTE}") {
            return Err(FORMAT.into());
        }
        for block in blocks.take(MAX_SELECTED + 1) {
            sections.push(managed_section(block)?);
        }
    } else {
        sections = plain(&text)?;
    }
    if sections.is_empty() {
        return Err(FORMAT.into());
    }
    if sections.len() > MAX_SELECTED || sections.iter().any(|r| r.body.len() > MAX_ENTRY) {
        return Err(TOO_MANY.into());
    }
    Ok(sections)
}

pub(super) fn plan(
    db: &Connection,
    project: i64,
    binding: &str,
    text: &str,
) -> Result<Vec<Change>> {
    let rows = list(db, project, None)?;
    let mut seen = HashSet::new();
    let mut changes = Vec::new();
    for Section {
        category,
        body,
        from,
    } in parse(text)?
    {
        safe_text(&body, MAX_ENTRY)?;
        if let Some(base) = &from {
            if !seen.insert(base.id.clone()) {
                return Err(FORMAT.into());
            }
        }
        let row = from
            .as_ref()
            .and_then(|base| rows.iter().find(|r| r.id == base.id));
        // A file cannot confer the "confirmed summary" status, choose an
        // entry ID for an insertion, delete an entry, or revive a tombstone.
        let target = if category == "summary" {
            "progress"
        } else {
            category
        };
        // A re-bound copy of the same file may contain identical text.
        // An earlier binding's snapshot is no longer eligible for handoff.
        let eligible = |r: &Entry| {
            !r.deleted
                && match &r.origin {
                    Origin::Git { binding: key } | Origin::Markdown { binding: key, .. } => {
                        key == binding
                    }
                    _ => true,
                }
        };
        let same = rows.iter().any(|r| {
            eligible(r) && r.body == body && (r.category == target || r.category == category)
        });
        let state = if same {
            State::Same
        } else if let (Some(old), Some(base)) = (row, &from) {
            if eligible(old)
                && old.version == base.version
                && old.category == target
                && category == target
            {
                State::Revise
            } else {
                State::Conflict
            }
        } else {
            State::New
        };
        let category = if state == State::Same {
            category
        } else {
            target
        };
        let local = row.map(|r| Reference {
            id: r.id.clone(),
            version: r.version,
        });
        let local_body = row
            .filter(|r| !r.deleted)
            .map(|r| public_body(&r.body).to_owned());
        changes.push(Change {
            state,
            category: category.to_owned(),
            body,
            local,
            local_body,
        });
    }
    Ok(changes)
}
