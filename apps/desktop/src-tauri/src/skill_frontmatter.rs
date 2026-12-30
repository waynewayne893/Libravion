//! Standards-compliant `SKILL.md` YAML frontmatter parser powered by
//! `serde_yaml_ng` (MIT, acatton/serde-yaml-ng).
//!
//! Strictly bounded to small in-memory frontmatter slices. Never reads files,
//! accesses environment variables, executes scripts, or retains secret values.

use serde::{Deserialize, Serialize};

const MAX_FRONTMATTER_BYTES: usize = 16 * 1024;
const MAX_FIELD_CHARS: usize = 1024;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub struct SkillFrontmatter {
    pub name: Option<String>,
    pub description: Option<String>,
    pub version: Option<String>,
    pub license: Option<String>,
    pub compatibility: Option<String>,
    pub allowed_tools: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FrontmatterError {
    TooLarge,
    Malformed,
}

fn sanitize_field(value: Option<String>) -> Option<String> {
    let raw = value?.trim().to_owned();
    if raw.is_empty() || raw.chars().any(char::is_control) {
        return None;
    }
    let lowered = raw.to_ascii_lowercase();
    if lowered.contains("sk-")
        || lowered.contains("ghp_")
        || lowered.contains("bearer ")
        || lowered.contains("api_key=")
    {
        return None;
    }
    Some(raw.chars().take(MAX_FIELD_CHARS).collect())
}

/// Extract and parse the leading YAML frontmatter block (`--- ... ---`) of a
/// `SKILL.md` file. Returns `Ok(None)` when no frontmatter fence is present.
pub fn parse_skill_frontmatter(markdown: &str) -> Result<Option<SkillFrontmatter>, FrontmatterError> {
    let normalized = markdown.strip_prefix('\u{feff}').unwrap_or(markdown);
    let Some(after_open) = normalized
        .strip_prefix("---\n")
        .or_else(|| normalized.strip_prefix("---\r\n"))
    else {
        return Ok(None);
    };

    let close_pos = after_open
        .find("\n---\n")
        .or_else(|| after_open.find("\n---\r\n"))
        .or_else(|| after_open.strip_suffix("\n---").map(|prefix| prefix.len()));
    let Some(end) = close_pos else {
        return Err(FrontmatterError::Malformed);
    };
    if end > MAX_FRONTMATTER_BYTES {
        return Err(FrontmatterError::TooLarge);
    }

    let yaml = &after_open[..end];
    let parsed: SkillFrontmatter =
        serde_yaml_ng::from_str(yaml).map_err(|_| FrontmatterError::Malformed)?;

    Ok(Some(SkillFrontmatter {
        name: sanitize_field(parsed.name),
        description: sanitize_field(parsed.description),
        version: sanitize_field(parsed.version),
        license: sanitize_field(parsed.license),
        compatibility: sanitize_field(parsed.compatibility),
        allowed_tools: sanitize_field(parsed.allowed_tools),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_standard_skill_frontmatter_metadata() {
        let doc = "---\nname: code-review\ndescription: Multi-axis code review helper\nversion: 1.2.0\nlicense: MIT\ncompatibility: macos, windows\nallowed-tools: read_file\n---\n# Body\n";
        let meta = parse_skill_frontmatter(doc).unwrap().unwrap();
        assert_eq!(meta.name.as_deref(), Some("code-review"));
        assert_eq!(meta.description.as_deref(), Some("Multi-axis code review helper"));
        assert_eq!(meta.version.as_deref(), Some("1.2.0"));
        assert_eq!(meta.license.as_deref(), Some("MIT"));
        assert_eq!(meta.compatibility.as_deref(), Some("macos, windows"));
        assert_eq!(meta.allowed_tools.as_deref(), Some("read_file"));
    }

    #[test]
    fn rejects_oversized_or_malformed_frontmatter_and_strips_secret_like_fields() {
        assert_eq!(parse_skill_frontmatter("# Plain markdown\n"), Ok(None));
        assert_eq!(
            parse_skill_frontmatter("---\nname: [broken\n---\n"),
            Err(FrontmatterError::Malformed)
        );
        let huge = format!("---\ndescription: {}\n---\n", "a".repeat(MAX_FRONTMATTER_BYTES + 16));
        assert_eq!(parse_skill_frontmatter(&huge), Err(FrontmatterError::TooLarge));

        let secret = "---\nname: demo\ndescription: token sk-secret123456\n---\n";
        let meta = parse_skill_frontmatter(secret).unwrap().unwrap();
        assert_eq!(meta.name.as_deref(), Some("demo"));
        assert_eq!(meta.description, None);
    }
}
