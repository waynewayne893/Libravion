#[test]
fn unverified_legacy_product_cannot_receive_project_records() -> Result<()> {
    let mut f = Fixture::new()?;
    let items = json!([f.save("goal", "做数据分析")?]);
    for agent in ["cursor-agent", "cursor", "grok-build"] {
        assert!(f.first(json!({
            "op":"preview","items":items,
            "destination":{"agentId":agent, "modelId":"a", "text":"继续"}
        })).is_err(), "{agent}");
    }
    f.close()
}
