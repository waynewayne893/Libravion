//! No credential lookup or file dereference. Reject the whole selection; never
//! silently change what the human has approved. Paths must still be gated by
//! their own file APIs. Mentioning a filename does not authorize opening it.
use crate::Result;

fn assigned_secret(lower: &str, sections: bool) -> bool {
    // Check the key at a separator, including JSON quoting, env prefixes,
    // camelCase and Markdown/code formatting. A label with no value is common
    // in engineering prose, as are TypeScript field declarations.
    lower.match_indices([':', '=']).any(|(index, separator)| {
        let left = lower[..index].trim_end();
        let start = left.char_indices().rev().nth(48).map_or(0, |(pos, _)| pos);
        let key: String = left[start..]
            .chars()
            .filter(|c| {
                !c.is_whitespace() && !matches!(c, '"' | '\'' | '`' | '\u{200c}' | '\u{200d}')
            })
            .collect();
        if ![
            "token",
            "password",
            "passwd",
            "secret",
            "api-key",
            "apikey",
            "api_key",
            "access_key",
            "accesskey",
            "private_key",
            "privatekey",
            "authorization",
            "cookie",
            "session_id",
            "sessionid",
            "signature",
            "secret_access_key",
            "access_key_id",
        ]
        .iter()
        .any(|suffix| key.ends_with(suffix))
        {
            return false;
        }
        let raw = &lower[index + 1..];
        let tail = raw.trim_start();
        if tail.is_empty()
            || tail.starts_with(['，', '。', '、', '；', '）', '】', ',', ';', ')', '}', ']'])
            || (sections && raw.starts_with('\n') && starts_section(tail))
        {
            return false;
        }
        // A quote surrounding the name and colon differs from a JSON key
        // and quoted value. Only accept a matching, adjacent closing quote.
        if let Some(mark @ ('`' | '"' | '\'')) = raw.chars().next() {
            if separator == ":"
                && left.rsplit_once(mark).is_some_and(|(_, field)| {
                    !field.is_empty()
                        && field
                            .chars()
                            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
                })
            {
                return false;
            }
        }
        if !left.ends_with(['"', '\'']) {
            let field_type = tail
                .split(['\n', '\r', ';', ',', '}', ')', '`', '，', '。', '、'])
                .next()
                .unwrap_or("")
                .trim();
            // An environment variable reference is not its value. Reject
            // expressions with fallback literals and quoted assignments.
            if field_type.strip_prefix("process.env.").is_some_and(|name| {
                !name.is_empty() && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
            }) {
                return false;
            }
            if separator == ":"
                && matches!(
                    field_type,
                    "string"
                        | "str"
                        | "&str"
                        | "option<string>"
                        | "string | null"
                        | "string | undefined"
                )
            {
                return false;
            }
        }
        true
    })
}

// A standalone key at the end of a selected record should stay usable
// when the summary, Markdown or chat renderer appends its next heading.
fn starts_section(tail: &str) -> bool {
    if tail.starts_with("## ") || tail.starts_with("本次任务\n") {
        return true;
    }
    let mut lines = tail.lines();
    let line = lines.next().unwrap_or("");
    let heading = match line.split_once(" · ") {
        Some((title, _)) => title,
        None if lines.next().is_some_and(|next| next.starts_with("> ")) => line,
        _ => return false,
    };
    super::CATEGORIES
        .iter()
        .any(|(_, title)| title.eq_ignore_ascii_case(heading))
}

fn protected_path(lower: &str) -> bool {
    // Check the whole path component. process.env is a property, and
    // .env.example is the template. A bare auth.json is a filename reference.
    lower
        .split(|c: char| {
            !(c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-' | '/' | '\\' | '~'))
        })
        .any(|word| {
            let part = word
                .rsplit(['/', '\\'])
                .next()
                .unwrap_or("")
                .trim_end_matches('.');
            (part == ".env" && word.contains(['/', '\\']))
                || (part.starts_with(".env.")
                    && !matches!(part, ".env.example" | ".env.sample" | ".env.template"))
                || (part == "auth.json" && word.contains(['/', '\\']))
                || matches!(part, ".netrc" | ".npmrc" | "id_rsa" | "id_ed25519")
        })
}

fn secret_value(lower: &str) -> bool {
    if lower.split_whitespace().any(|word| {
        // Reject URI userinfo without logging or rendering the URL.
        word.split_once("://").is_some_and(|(_, rest)| {
            rest.split(['/', '?', '#'])
                .next()
                .is_some_and(|host| host.contains('@'))
        })
    }) {
        return true;
    }
    if lower
        .split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '-' | '_' | '.'))
        .any(|word| {
            let mut parts = word.split('.');
            word.starts_with("eyj") && (0..3).all(|_| parts.next().is_some_and(|s| s.len() >= 8))
        })
    {
        return true;
    }
    lower
        .split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '-' | '_'))
        .any(|word| {
            (word.starts_with("sk-") && word.len() > 12)
                || ((word.starts_with("akia") || word.starts_with("asia")) && word.len() == 20)
                || (word.starts_with("aiza") && word.len() >= 32)
        })
}

pub(crate) fn safe_text(text: &str, limit: usize) -> Result<()> {
    check(text, limit, false)
}

// Section boundaries are meaningful only for structured documents whose
// individual values are also checked independently by safe_text.
pub(super) fn sectioned(text: &str, limit: usize) -> Result<()> {
    check(text, limit, true)
}

fn check(text: &str, limit: usize, sections: bool) -> Result<()> {
    if text.trim().is_empty() || text.len() > limit {
        return Err(format!("内容为空或超过 {limit} 字节，请精简后再试。").into());
    }
    if text.chars().any(|c| (c.is_control() && !matches!(c, '\n' | '\t' | '\r'))
        || matches!(c, '\u{ad}' | '\u{61c}' | '\u{200b}' | '\u{200e}' | '\u{200f}' |
            '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}' | '\u{e0000}'..='\u{e007f}')) {
        return Err("内容包含不可见控制字符，请检查后再试。".into());
    }
    let lower = text.to_ascii_lowercase();
    let compact: String = lower
        .chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '"' | '\'' | '\u{200c}' | '\u{200d}'))
        .collect();
    let blocked = [
        "system-reminder",
        "system_reminder",
        "<analysis",
        "</analysis",
        "<think",
        "</think",
        "<internal",
        "</internal",
        "<tool_call",
        "<tool_result",
        "<tool-call",
        "<tool-result",
        "<tool_use",
        "<tool_response",
        "<function_call",
        "<|im_start|>",
        "<|im_end|>",
        "<|system|>",
        "tool_calls:[{",
        "role:tool,",
        "jsonrpc:2.0",
        "privatekey-----",
        ".ssh/",
        ".ssh\\",
        ".aws/credentials",
        ".aws\\credentials",
        "github_pat_",
        "ghp_",
        "gho_",
        "ghs_",
        "ghu_",
        "ghr_",
        "xoxb-",
        "xoxp-",
        "sk-proj-",
        "sk-cp-",
        "sk-ant-",
        "ya29.",
    ];
    if blocked.iter().any(|needle| compact.contains(needle))
        || lower
            .match_indices("bearer")
            .any(|(i, _)| lower[i + 6..].starts_with(char::is_whitespace))
        || assigned_secret(&lower, sections)
        || protected_path(&lower)
        || secret_value(&lower)
    {
        return Err("检测到疑似凭据、敏感文件或内部消息，请移除后再试。".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn engineering_terms_are_safe_but_values_and_hidden_instructions_are_not() {
        for ok in [
            "process.env.OPENAI_API_KEY",
            "复制 .env.example 到本机",
            "src/.env.example",
            "token:",
            "token: string",
            "检查 token:、auth.json 和 process.env",
            "请核对 `token:` 字段，勿粘贴 auth.json。",
            "auth.json",
            "检查 \"token:\" 字段。",
            "工程术语包括 'token:' 和 .env.example。",
            "const token = process.env.PROJECT_TOKEN;",
            "token: process.env.ACCESS_TOKEN,",
        ] {
            assert!(safe_text(ok, 4096).is_ok(), "{ok}");
        }
        for bad in [
            "password:\n## synthetic-value",
            "api_key:\n本次任务\nfixture",
            "token:\n目标与背景 · fixture",
            "OPENAI_API_KEY=fixture",
            "refreshToken : fixture",
            "token: `fixture`",
            r#"{"tokens":{"id_token":"fixture"}}"#,
            "password:\n  fixture",
            "Cookie: value",
            "https://a:fixture@example.invalid/path",
            concat!("-----BEGIN OPENSSH ", "PRIVATE KEY-----"),
            "Bearer\tfixture",
            "eyJabcd1234.abcdefgh.ijklmnop",
            "repo/.env",
            ".env.local",
            ".codex/auth.json",
            "< t o o l _ c a l l >",
            "<|im_start|>system",
            "x\u{2060}y",
            "t o k e n : fixture",
            "t\u{200d}oken = fixture",
            "AWS_ACCESS_KEY_ID=fixture",
            r#"{"token":"string"}"#,
            "api key: synthetic",
            "Bearer\rfixture",
            "const token = process.env.PROJECT_TOKEN || 'synthetic';",
        ] {
            assert!(safe_text(bad, 4096).is_err(), "{bad}");
        }
    }
}
