//! Structured diagnostics backed by `tracing` (MIT, tokio-rs/tracing) with
//! mandatory secret redaction, plus verification that bundled `rusqlite`
//! includes SQLite FTS5 for local full-text search.

/// Emit a structured diagnostic event after redacting credential-like tokens.
pub fn emit_diagnostic(component: &str, event: &str, detail: &str) {
    let safe_detail = redact_secrets(detail);
    tracing::info!(target: "libravion::diagnostics", component, event, detail = %safe_detail);
}

/// Redact common credential patterns (`Bearer ...`, `ghp_...`, `sk-...`,
/// `github_pat_...`, `api_key=...`) before any diagnostic string is logged or
/// serialized.
pub fn redact_secrets(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut tokens = input.split_inclusive(|c: char| c.is_whitespace() || c == ',' || c == ';');
    while let Some(chunk) = tokens.next() {
        let lower = chunk.to_ascii_lowercase();
        if lower.starts_with("bearer ") {
            out.push_str("Bearer [REDACTED] ");
            // Drop the immediately following token that carries the secret value.
            let _ = tokens.next();
            continue;
        }
        if lower.starts_with("ghp_")
            || lower.starts_with("gho_")
            || lower.starts_with("github_pat_")
            || lower.starts_with("sk-")
            || lower.starts_with("api_key=")
            || lower.starts_with("authorization=")
        {
            out.push_str("[REDACTED]");
            if let Some(last) = chunk.chars().last() {
                if last.is_whitespace() || last == ',' || last == ';' {
                    out.push(last);
                }
            }
            continue;
        }
        out.push_str(chunk);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redact_secrets_strips_common_tokens_and_preserves_safe_text() {
        let raw = "status=ok, Bearer abc123SECRET, key=ok ghp_1234567890 sk-proj-xyz api_key=foo";
        let clean = redact_secrets(raw);
        assert!(clean.contains("status=ok"));
        assert!(!clean.contains("abc123SECRET"));
        assert!(!clean.contains("ghp_1234567890"));
        assert!(!clean.contains("sk-proj-xyz"));
        assert!(!clean.contains("api_key=foo"));
        emit_diagnostic("test", "startup", raw);
    }

    #[test]
    fn bundled_sqlite_supports_fts5_full_text_search() {
        let conn = rusqlite::Connection::open_in_memory().expect("open in-memory SQLite");
        conn.execute_batch(
            "CREATE VIRTUAL TABLE docs USING fts5(title, body);
             INSERT INTO docs(title, body) VALUES ('Libravion', 'open source workbench integration');
             INSERT INTO docs(title, body) VALUES ('Other', 'unrelated entry');",
        )
        .expect("bundled SQLite should include FTS5");
        let matched: String = conn
            .query_row(
                "SELECT title FROM docs WHERE docs MATCH 'workbench'",
                [],
                |row| row.get(0),
            )
            .expect("FTS5 match query");
        assert_eq!(matched, "Libravion");
    }
}
