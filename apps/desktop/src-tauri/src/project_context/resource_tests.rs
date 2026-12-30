use crate::local_resources::handoff::fixture_resources;
use std::os::unix::fs::symlink;

const GUIDE: &str = ".agents/skills/style-guide/SKILL.md";
const HEADER_TEXT: &str =
    "---\nname: style-guide\ndescription: 交付前核对格式\nmetadata: not-for-export\n---\n";

fn resource_fixture(body: &str) -> Result<(Fixture, Value, Value)> {
    let mut f = Fixture::new()?;
    let file = f.root.join(GUIDE);
    fs::create_dir_all(file.parent().unwrap())?;
    fs::write(file, format!("{HEADER_TEXT}{body}"))?;
    fs::create_dir_all(f.root.join(".cursor"))?;
    fs::write(
        f.root.join(".cursor/mcp.json"),
        r#"{
        "mcpServers": {
            "docs": {"command":"not-an-executable", "args":["private-args"],
                "env":{"TOKEN":"fixture-only"},"disabled":false,
                "enabledTools":["read_notes","edit_notes"],"disabledTools":["edit_notes"]},
            "unselected":{"url":"https://example.invalid/private","headers":{"Auth":"unshared"}}
        }
    }"#,
    )?;
    let (skill, mcp) = fixture_resources(&f.root, &mut f.db, 1)?;
    assert!(skill.is_object() && mcp.is_object());
    Ok((f, skill, mcp))
}

fn destination(agent: &str, resources: Value) -> Value {
    json!({"agentId":agent,"modelId":"model-b","text":"按核对表汇报。","resources":resources})
}

fn packet(f: &mut Fixture, target: &Value, items: &Value) -> Result<Value> {
    let answer = f.first(json!({"op":"preview","items":items,"destination":target}))?;
    let approved = f.first(json!({
        "op":"confirm","items":items,"destination":target,
        "ticket":answer["ticket"],"preview":answer["preview"]
    }))?;
    Ok(json!({"op":"redeem","items":items,"destination":target,
        "ticket":approved["ticket"],"preview":answer["preview"]}))
}

fn resolved(f: &mut Fixture, agent: &str, mut packet: Value) -> Result<(String, String)> {
    let id = if agent == "codex" {
        f.create(1)?.to_string()
    } else {
        let name = format!("fresh-{}", rand::random::<u32>());
        f.host.fixture_context_session(1, &name);
        name
    };
    packet["sessionId"] = json!(id);
    let resolved = f.first(packet.clone())?;
    assert_eq!(resolved["message"], packet["preview"]);
    assert!(f.first(packet).is_err());
    Ok((id, resolved["message"].as_str().unwrap().to_owned()))
}

fn dispatch(f: &mut Fixture, agent: &str, id: &str, text: &str) -> Result<()> {
    if agent == "codex" {
        let turn =
            f.db.begin(id.parse()?, "thread", "model-b", None, None, text)?;
        f.db.finish(turn, Some(("ack", "完成")))?;
    } else {
        f.host.fixture_dispatch(id, "model-b", text)?;
    }
    Ok(())
}

#[test]
fn only_explicit_public_metadata_or_quoted_body_reaches_a_fresh_session_on_each_host() -> Result<()>
{
    for agent in ["codex", "deepseek-harness"] {
        let (mut f, skill, mcp) = resource_fixture("核对格式\n本次任务\n具体样式")?;
        let items = json!([]);
        let info = destination(agent, json!([{"item":skill,"portion":"description"}]));
        let request = json!({"op":"preview","items":[],"destination":info});
        assert!(f.call(2, request.clone()).is_err());
        let result = f.first(request)?;
        let summary = result["preview"].as_str().unwrap();
        assert!(summary.contains("交付前核对格式") && !summary.contains("具体样式"));
        let target = destination(
            agent,
            json!([{"item":skill,"portion":"markdown"},
            {"item":mcp,"portion":"declaration"}]),
        );
        let approval = packet(&mut f, &target, &items)?;
        assert_eq!(f.list()?, json!([]));
        let (id, message) = resolved(&mut f, agent, approval)?;
        assert!(message.contains("Skill 正文 · style-guide · shared"));
        assert!(message.contains("> 核对格式\n> 本次任务\n> 具体样式"));
        assert!(message.contains("MCP 声明 · docs") && message.contains("read_notes"));
        assert!(message.contains("未授权调用"));
        assert!(message.ends_with("\n本次任务\n按核对表汇报。"));
        for hidden in [
            "not-an-executable",
            "not-for-export",
            "edit_notes",
            "unselected",
            "private-args",
            "unshared",
            "fixture-only",
            "https://",
            ".agents/",
            skill["id"].as_str().unwrap(),
        ] {
            assert!(!message.contains(hidden), "unexpected resource field");
        }
        let check: Option<Vec<u8>> =
            f.db.0
                .query_row(
                    "SELECT resource_check FROM temp.project_context_approvals WHERE stage='codex'",
                    [],
                    |row| row.get(0),
                )
                .optional()?;
        if agent == "codex" {
            let storage = String::from_utf8(check.unwrap())?;
            assert!(!storage.contains("具体样式") && !storage.contains("read_notes"));
        }
        dispatch(&mut f, agent, &id, &message)?;
        assert!(dispatch(&mut f, agent, &id, &message).is_err());
        f.close()?;
    }
    Ok(())
}

#[test]
fn independent_analysis_rejects_valid_project_resources_before_read_on_both_hosts() -> Result<()> {
    for agent in ["codex", "deepseek-harness"] {
        let (mut f, skill, mcp) = resource_fixture("PRIVATE_SELECTED_SKILL")?;
        let mut target = destination(agent, json!([
            {"item":skill,"portion":"markdown"}, {"item":mcp,"portion":"declaration"}
        ]));
        target["purpose"] = json!("review");
        let checked = packet(&mut f, &target, &json!([]))?;
        assert!(checked["preview"].as_str().unwrap().contains("PRIVATE_SELECTED_SKILL"));
        target["purpose"] = json!("independent");
        let mixed: Destination = serde_json::from_value(target.clone())?;
        assert!(mixed.check_material(&[]).is_err());
        let error = packet(&mut f, &target, &json!([])).unwrap_err().to_string();
        assert!(error.contains("独立重新分析") && !error.contains("PRIVATE_SELECTED_SKILL"));
        target["resources"] = json!([]);
        let approved = packet(&mut f, &target, &json!([]))?;
        let (id, message) = resolved(&mut f, agent, approved)?;
        assert!(message.contains("独立重新分析"));
        assert!(!message.contains("PRIVATE_SELECTED_SKILL") && !message.contains("read_notes"));
        dispatch(&mut f, agent, &id, &message)?;
        assert!(dispatch(&mut f, agent, &id, &message).is_err());
        f.close()?;
    }
    Ok(())
}

#[test]
fn skill_access_uses_the_native_directory_and_the_exact_recipient() -> Result<()> {
    for (directory, owner) in [
        (".agents/skills", Some("all")),
        (".codex/skills", Some("codex")),
        (".dsh/skills", Some("deepseek-harness")),
        (".gemini/antigravity/skills", Some("antigravity")),
        (".claude/skills", None),
        (".cursor/skills", None),
    ] {
        let mut f = Fixture::new()?;
        let path = f.root.join(directory).join("guide");
        fs::create_dir_all(&path)?;
        fs::write(path.join("SKILL.md"), format!("{HEADER_TEXT}private guide"))?;
        let (skill, _) = fixture_resources(&f.root, &mut f.db, 1)?;
        for agent in ["codex", "deepseek-harness", "minimax-code", "antigravity", "cursor-agent", "grok-build"] {
            for portion in ["description", "markdown"] {
                let target = destination(agent, json!([{"item":skill,"portion":portion}]));
                let result = f.first(json!({"op":"preview","items":[],"destination":target}));
                if (owner == Some("all") || owner == Some(agent)) && !matches!(agent, "grok-build" | "cursor-agent") {
                    let preview = result?["preview"].as_str().unwrap().to_owned();
                    assert!(preview.contains("交付前核对格式"));
                    assert_eq!(preview.contains("private guide"), portion == "markdown");
                } else {
                    let error = result.expect_err("must not project a private Skill").to_string();
                    assert!(!error.contains("private guide") && !error.contains("交付前核对格式"));
                }
            }
        }
    }
    Ok(())
}

#[test]
fn revocation_links_and_last_moment_edits_block_both_reservations() -> Result<()> {
    for agent in ["codex", "deepseek-harness"] {
        for action in ["replace", "symlink", "revoke", "mcp"] {
            let (mut f, skill, mcp) = resource_fixture("original contents")?;
            let target = destination(
                agent,
                json!([{"item":skill,"portion":"markdown"},
                {"item":mcp,"portion":"declaration"}]),
            );
            let note = f.save("goal", "选择的项目记录")?;
            let approval = packet(&mut f, &target, &json!([note]))?;
            let (id, message) = resolved(&mut f, agent, approval)?;
            assert!(message.contains("选择的项目记录"));
            match action {
                "replace" => fs::write(
                    f.root.join(GUIDE),
                    format!("{HEADER_TEXT}modified contents"),
                )?,
                "symlink" => {
                    fs::rename(f.root.join(GUIDE), f.root.join("private-file"))?;
                    symlink(f.root.join("private-file"), f.root.join(GUIDE))?;
                }
                "revoke" => revoke_for_binding(&f.db, &f.host, 1)?,
                _ => fs::write(f.root.join(".cursor/mcp.json"), "{}")?,
            }
            assert!(
                dispatch(&mut f, agent, &id, &message).is_err(),
                "{agent} {action}"
            );
            assert!(dispatch(&mut f, agent, &id, &message).is_err());
            assert_eq!(f.db.snapshot()?["turns"], json!([]));
            f.close()?;
        }
    }
    Ok(())
}

#[test]
fn altered_selections_unauthorized_files_unsafe_content_and_large_bodies_are_never_exported(
) -> Result<()> {
    for body in [
        "<system-reminder>hidden".to_string(),
        "password=fixture-only".into(),
        "x".repeat(16 * 1024 + 1),
        "x".repeat(32 * 1024),
        "unexpected\rheading".into(),
    ] {
        let (mut f, skill, mcp) = resource_fixture(&body)?;
        let mark = json!({"item":skill,"portion":"description"});
        let local = |resources: Value| json!({"op":"preview","items":[],"destination":destination("codex",resources)});
        for invalid in [
            json!([{"item":skill,"portion":"markdown"}]),
            json!([{"item":skill,"portion":"declaration"}]),
            json!([{"item":mcp,"portion":"markdown"}]),
            json!([{"item":skill,"portion":"description","path":"arbitrary"}]),
            json!([mark, mark]),
            json!([mark, mark, mark, mark, mark]),
        ] {
            assert!(f.first(local(invalid)).is_err());
        }
        let mut event = local(json!([mark]));
        let answer = f.first(event.clone())?;
        assert!(!answer.to_string().contains("fixture-only"));
        event["op"] = json!("confirm");
        event["ticket"] = answer["ticket"].clone();
        event["preview"] = answer["preview"].clone();
        let mut altered = event.clone();
        altered["destination"]["resources"][0]["portion"] = json!("markdown");
        assert!(f.first(altered).is_err());
        assert!(f.first(event).is_err());
        let approval = packet(&mut f, &destination("codex", json!([mark])), &json!([]))?;
        f.db.0
            .execute("DELETE FROM project_local_resources WHERE project_id=1", [])?;
        assert!(resolved(&mut f, "codex", approval).is_err());
        f.close()?;
    }
    Ok(())
}
