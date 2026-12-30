use crate::local_resources::valid_name;
use std::io::BufRead;

// Support only ordinary YAML scalars and description blocks. No loader,
// includes, tags, anchors, interpolation or evaluation of document content.
fn scalar(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.starts_with(['!', '&', '*', '#', '|', '>', '{', '[']) {
        return None;
    }
    if raw.starts_with('"') {
        return serde_json::from_str(raw).ok();
    }
    if raw.starts_with('\'') {
        let value = raw.strip_prefix('\'')?.strip_suffix('\'')?;
        return (!value.replace("''", "").contains('\'')).then(|| value.replace("''", "'"));
    }
    Some(raw.split(" #").next()?.trim().to_owned())
}

fn public_description(value: &str) -> bool {
    if crate::project_context::safe_text(value, 2048).is_err()
        || value.contains(['@', '<', '>', '\\', '=', '{', '}', '$'])
        || value.chars().any(|c| {
            c.is_control()
                || matches!(c,
            '\u{00ad}' | '\u{061c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' |
            '\u{2060}'..='\u{206f}' | '\u{feff}' | '\u{e0000}'..='\u{e007f}')
        })
    {
        return false;
    }
    let lower = value.to_ascii_lowercase();
    if [
        "://",
        "file:",
        "~/",
        "../",
        ".ssh/",
        "bearer",
        "private key",
        "password",
        "authorization",
        "api_key",
        "api-key",
        "apikey",
        "access_token",
        "secret",
        "credential",
        "github_pat_",
        "ghp_",
        "gho_",
        "ghs_",
        "ghr_",
        "xox",
        "eyj",
        "akia",
        "glpat-",
        "hf_",
        "密码",
        "密钥",
        "令牌",
        "凭据",
    ]
    .iter()
    .any(|word| lower.contains(word))
    {
        return false;
    }
    !lower
        .split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '_' | '-' | '/' | '+'))
        .any(|word| word.len() >= 32 || word.starts_with('/') || word.starts_with("sk-"))
}

pub(super) fn fields(mut reader: impl BufRead) -> Option<(String, String)> {
    let mut buffer = String::new();
    let mut bytes = reader.read_line(&mut buffer).ok()?;
    if buffer.trim_end_matches(['\r', '\n']) != "---" {
        return None;
    }
    let mut name: Option<String> = None;
    let mut description: Option<String> = None;
    let mut in_description = false;
    let mut block_scalar = false;
    loop {
        buffer.clear();
        let read = reader.read_line(&mut buffer).ok()?;
        bytes += read;
        if read == 0 || bytes as u64 > super::MAX_HEADER {
            return None;
        }
        let line = buffer.trim_end_matches(['\r', '\n']);
        if line == "---" {
            let name = name?;
            let description = description?;
            let description = description.trim();
            return (valid_name(&name) && public_description(description))
                .then(|| (name, description.to_owned()));
        }
        if line.trim().is_empty() || line.trim_start().starts_with('#') {
            continue;
        }
        if line.starts_with(' ') {
            if in_description {
                let mut fragment = line.trim();
                if !block_scalar {
                    // A nested mapping, list, tag or inline comment is not a
                    // continuation of the public description.
                    if fragment.contains(": ")
                        || fragment.starts_with(['!', '&', '*', '[', '{', '-', '?'])
                    {
                        return None;
                    }
                    fragment = fragment.split(" #").next()?.trim();
                }
                let text = description.as_mut()?;
                text.push(' ');
                text.push_str(fragment);
            }
            continue;
        }
        let (field, raw) = line.split_once(':')?;
        if field.is_empty()
            || !field
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        {
            return None;
        }
        in_description = false;
        match field {
            "name" if name.is_none() => name = Some(scalar(raw)?),
            "description" if description.is_none() => {
                let value = raw.trim();
                in_description = !value.starts_with(['"', '\'']);
                block_scalar = matches!(value, ">" | ">-" | ">+" | "|" | "|-" | "|+");
                description = Some(if block_scalar || value.is_empty() {
                    String::new()
                } else {
                    scalar(raw)?
                });
            }
            "name" | "description" => return None,
            _ => {}
        }
    }
}
