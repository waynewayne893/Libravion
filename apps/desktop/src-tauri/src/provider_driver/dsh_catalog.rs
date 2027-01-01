//! A vendor account option is evidence of a model, not a spending grant.
//! Match the opaque selector, the product label and the account group together.
//! Preserve the full catalog in the ACP client for drift/recovery checks.
use crate::agent_adapter::dsh_acp::{AcpConfigCatalog, AcpModelOption};
use serde_json::{json, Value};

pub(crate) const UNAVAILABLE: &str =
    "当前账户目录未唯一确认 DeepSeek V4.1 Flash，请重新读取模型。不会切换到 API 或其他模型。";

fn flash(model: &AcpModelOption) -> bool {
    serde_json::from_str::<[String; 2]>(&model.value)
        .is_ok_and(|[group, id]| group == "deepseek-account" && id == "deepseek-flash")
}

#[cfg(all(test, target_os = "macos"))]
pub(crate) fn evidence_counts(config: &AcpConfigCatalog) -> (usize, usize, usize, usize) {
    let account = || config.models.iter().filter(|m| m.group == "deepseek-account");
    (config.models.len(), account().count(), account().filter(|m| flash(m)).count(),
        account().filter(|m| m.name == "DeepSeek-V4.1-Flash").count())
}

pub(crate) fn option(config: &AcpConfigCatalog) -> Option<&AcpModelOption> {
    if config.model_config_id.as_deref() != Some("model") { return None; }
    let mut matches = config.models.iter().filter(|m| flash(m)
        || (m.group == "deepseek-account" && m.name == "DeepSeek-V4.1-Flash"));
    let item = matches.next()?;
    (matches.next().is_none() && item.group == "deepseek-account"
        && item.name == "DeepSeek-V4.1-Flash" && flash(item)).then_some(item)
}

pub(crate) fn selected(config: &AcpConfigCatalog, expected: &str) -> bool {
    config.current_model.as_deref() == Some(expected)
        && option(config).is_some_and(|model| model.value == expected)
}

pub(crate) fn check_change(config: &AcpConfigCatalog, key: &str, value: &str) -> Result<(), String> {
    let allowed = option(config).is_some_and(|m| {
        (key == "model" && m.value == value)
            || (key != "model" && config.effort_config_id.as_deref() == Some(key)
                && selected(config, &m.value) && config.effort_value_allowed(value))
    });
    allowed.then_some(()).ok_or_else(|| UNAVAILABLE.into())
}

// The legacy Windows admission owns a separate budget and the original ACP
// configuration. Reject non-Flash requests before asking it to spend a turn.
pub(super) fn check_legacy(status: &Value, id: &str, change: Option<(&str, &str)>) -> Result<(), String> {
    let rows = status["sessions"].as_array().ok_or(UNAVAILABLE)?;
    let mut choices = rows.iter().filter(|s| s["id"] == id);
    let row = choices.next().ok_or(UNAVAILABLE)?;
    if choices.next().is_some() || !matches!(status["admitted"].as_bool(), Some(true))
        || row["open"] != true || row["locked"] != false {
        return Err(UNAVAILABLE.into());
    }
    let catalog: AcpConfigCatalog = serde_json::from_value(row["config"].clone())
        .map_err(|_| UNAVAILABLE)?;
    if let Some((key, value)) = change { return check_change(&catalog, key, value); }
    if !catalog.current_model.as_deref().is_some_and(|m| selected(&catalog, m)) {
        return Err(UNAVAILABLE.into());
    }
    Ok(())
}

fn restrict(raw: &mut Value) -> bool {
    if raw.is_null() { return false; }
    let Ok(config) = serde_json::from_value::<AcpConfigCatalog>(raw.clone()) else {
        *raw = Value::Null;
        return false;
    };
    let approved = option(&config);
    let current = approved.is_some_and(|m| config.current_model.as_ref() == Some(&m.value));
    raw["models"] = json!(approved.into_iter().collect::<Vec<_>>());
    // Never imply the account model was selected by removing a different
    // selection. The original remains in the native binding and history.
    if !current { raw["currentModel"] = Value::Null; }
    current
}

pub(crate) fn project(mut view: Value, legacy: bool) -> Value {
    if let Some(catalog) = view.pointer_mut("/agents/dsh/catalog") {
        restrict(catalog);
    }
    if let Some(rows) = view.get_mut("sessions").and_then(Value::as_array_mut) {
        for row in rows.iter_mut().filter(|row| legacy || row["agent"] == "dsh") {
            if let Some(config) = row.get_mut("config") {
                let current = restrict(config);
                row["flashSelected"] = json!(current);
            }
        }
    }
    view
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> AcpConfigCatalog {
        let raw = serde_json::from_str(include_str!("../dsh_native_fixture_config.json")).unwrap();
        AcpConfigCatalog::from_config_options(&raw).unwrap()
    }

    #[test]
    fn only_the_exact_unique_account_entry_can_be_selected() {
        let cfg = fixture();
        let model = cfg.current_model.clone().unwrap();
        assert!(selected(&cfg, &model));
        for other in cfg.models.iter().filter(|m| m.value != model) {
            let mut wrong = cfg.clone();
            wrong.current_model = Some(other.value.clone());
            assert!(!selected(&wrong, &other.value));
            assert!(!selected(&wrong, &model));
        }
        for duplicate in [false, true] {
            let mut broken = cfg.clone();
            let index = broken.models.iter().position(flash).unwrap();
            if duplicate {
                let mut item = broken.models[index].clone();
                item.value = item.value.replace(',', ", ");
                broken.models.push(item);
            } else {
                broken.models[index].name = "DeepSeek-V4-Flash".into();
            }
            assert!(option(&broken).is_none());
        }
    }

    #[test]
    fn legacy_profile_must_be_admitted_open_and_bound_to_the_exact_choice() {
        let cfg = fixture();
        let id = "new-session";
        let view = json!({"admitted":true,"sessions":[{"id":id,"open":true,"locked":false,"config":cfg}]});
        assert!(check_legacy(&view, id, None).is_ok());
        assert!(check_legacy(&view, "other", None).is_err());
        let mut locked = view.clone();
        locked["sessions"][0]["locked"] = json!(true);
        assert!(check_legacy(&locked, id, None).is_err());
        let mut duplicate = view.clone();
        duplicate["sessions"].as_array_mut().unwrap().push(view["sessions"][0].clone());
        assert!(check_legacy(&duplicate, id, None).is_err());
        for item in &cfg.models {
            let allowed = cfg.current_model.as_ref() == Some(&item.value);
            assert_eq!(check_legacy(&view, id, Some(("model", &item.value))).is_ok(), allowed);
        }
    }

    #[test]
    fn filtering_does_not_switch_models_or_rewrite_other_agents_and_receipts() {
        let mut cfg = fixture();
        cfg.current_model = Some(cfg.models.iter().find(|m| m.group == "deepseek-official").unwrap().value.clone());
        let view = json!({"agents":{"dsh":{"catalog":cfg}},"sessions":[
            {"agent":"dsh","config":cfg,"history":[{"state":"unknown"}]},
            {"agent":"antigravity","config":cfg}]});
        let out = project(view.clone(), false);
        assert_eq!(out["agents"]["dsh"]["catalog"]["models"].as_array().unwrap().len(), 1);
        assert!(out["sessions"][0]["config"]["currentModel"].is_null());
        assert_eq!(out["sessions"][0]["flashSelected"], false);
        assert_eq!(out["sessions"][0]["history"], view["sessions"][0]["history"]);
        assert_eq!(out["sessions"][1], view["sessions"][1]);
        assert_eq!(view["sessions"][0]["config"]["currentModel"], cfg.current_model.unwrap());
    }
}
