//! Project only a small set of explicitly declared MCP metadata. The config
//! is not a tools/list response or evidence that a service is connected.
use crate::local_resources::valid_name;
use serde::{
    de::{Error, MapAccess, Visitor},
    Deserialize, Deserializer, Serialize,
};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fmt,
};

const MAX_SERVERS: usize = 64;
const MAX_TOOLS: usize = 64;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Server {
    id: String,
    name: String,
    transport: &'static str,
    disabled: Option<bool>,
    tools: Vec<String>,
    excluded_tools: Vec<String>,
}

impl Server {
    pub(in crate::local_resources) fn declaration(&self, id: &str) -> Option<String> {
        if !self.selectable(Some(id)) {
            return None;
        }
        // A declaration supplies neither credentials nor actual capabilities.
        // Do not export excluded tool names or make assumptions when absent.
        let names: Vec<_> = self
            .tools
            .iter()
            .filter(|name| !self.excluded_tools.contains(name))
            .map(String::as_str)
            .collect();
        let tools = if names.is_empty() {
            "未列出".to_owned()
        } else {
            names.join("、")
        };
        Some(format!(
            "MCP 声明 · {}\n声明的工具名：{}\n未确认连接与可用性，未授权调用。",
            self.name, tools
        ))
    }

    pub(super) fn local_name(&self, id: Option<&str>) -> Option<&str> {
        (self.transport == "command" && self.selectable(id)).then_some(self.name.as_str())
    }

    pub(super) fn selectable(&self, id: Option<&str>) -> bool {
        id == Some(&self.id) && self.disabled != Some(true) && self.transport != "unknown"
    }
}

#[derive(Deserialize)]
struct Config {
    #[serde(rename = "mcpServers", deserialize_with = "unique_servers")]
    servers: BTreeMap<String, Definition>,
}

// Duplicate server names make a configuration ambiguous. Reject them even
// if the JSON parser would normally keep the last value.
fn unique_servers<'de, D: Deserializer<'de>>(
    d: D,
) -> Result<BTreeMap<String, Definition>, D::Error> {
    struct Servers;
    impl<'de> Visitor<'de> for Servers {
        type Value = BTreeMap<String, Definition>;
        fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
            f.write_str("MCP server map")
        }
        fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
            let mut values = BTreeMap::new();
            while let Some((key, value)) = map.next_entry()? {
                if values.insert(key, value).is_some() {
                    return Err(M::Error::custom("duplicate server"));
                }
            }
            Ok(values)
        }
    }
    d.deserialize_map(Servers)
}

// Never materialize full config objects as serde_json::Value. Unrelated
// fields (env, headers, args, auth, ...) are discarded by the deserializer;
// command and URL contribute only a boolean.
fn present<'de, D: Deserializer<'de>>(d: D) -> Result<bool, D::Error> {
    struct Presence;
    impl Visitor<'_> for Presence {
        type Value = bool;
        fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
            f.write_str("nonempty string")
        }
        fn visit_str<E: Error>(self, v: &str) -> Result<bool, E> {
            Ok(!v.trim().is_empty())
        }
    }
    d.deserialize_str(Presence)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Definition {
    #[serde(default, deserialize_with = "present")]
    command: bool,
    #[serde(default, alias = "serverUrl", deserialize_with = "present")]
    url: bool,
    disabled: Option<bool>,
    enabled: Option<bool>,
    #[serde(default)]
    tools: Vec<String>,
    #[serde(default, alias = "enabled_tools", alias = "includeTools")]
    enabled_tools: Vec<String>,
    #[serde(default, alias = "disabled_tools", alias = "excludeTools")]
    disabled_tools: Vec<String>,
}

fn names(values: impl Iterator<Item = String>, partial: &mut bool) -> BTreeSet<String> {
    let mut result = BTreeSet::new();
    for value in values {
        if !valid_name(&value) {
            *partial = true;
        } else {
            result.insert(value);
        }
    }
    result
}

pub(super) fn fields(id: &str, reader: impl std::io::Read) -> Option<(Vec<Server>, bool)> {
    project(id, serde_json::from_reader(reader).ok()?)
}

pub(super) fn codex(id: &str, mut reader: impl std::io::Read) -> Option<(Vec<Server>, bool)> {
    #[derive(Deserialize)]
    struct Settings {
        #[serde(default, deserialize_with = "unique_servers")]
        mcp_servers: BTreeMap<String, Definition>,
    }
    let mut raw = String::new();
    reader.read_to_string(&mut raw).ok()?;
    let settings: Settings = toml::from_str(&raw).ok()?;
    project(id, Config { servers: settings.mcp_servers })
}

fn project(id: &str, config: Config) -> Option<(Vec<Server>, bool)> {
    let mut servers = Vec::new();
    let mut partial = false;
    for (name, definition) in config.servers {
        if !valid_name(&name) || servers.len() == MAX_SERVERS {
            partial = true;
            continue;
        }
        let transport = match (definition.command, definition.url) {
            (true, false) => "command",
            (false, true) => "endpoint",
            _ => "unknown",
        };
        let disabled = match (definition.disabled, definition.enabled) {
            (Some(true), _) | (_, Some(false)) => Some(true),
            (Some(false), _) | (_, Some(true)) => Some(false),
            _ => None,
        };
        let tools = names(
            definition.tools.into_iter().chain(definition.enabled_tools),
            &mut partial,
        );
        let excluded = names(definition.disabled_tools.into_iter(), &mut partial);
        // Decide exclusions before applying the display budget. A name near
        // the end of a long disabled list must never reappear as declared.
        let mut visible: Vec<_> = tools
            .difference(&excluded)
            .take(MAX_TOOLS + 1)
            .cloned()
            .collect();
        partial |= visible.len() > MAX_TOOLS || excluded.len() > MAX_TOOLS;
        visible.truncate(MAX_TOOLS);
        let server_id = Sha256::digest(format!("libravion-mcp-v1:{id}:{name}").as_bytes());
        servers.push(Server {
            id: server_id.iter().map(|b| format!("{b:02x}")).collect(),
            name,
            transport,
            disabled,
            tools: visible,
            excluded_tools: excluded.into_iter().take(MAX_TOOLS).collect(),
        });
    }
    Some((servers, partial))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toml_projects_metadata_only() {
        let (s, partial) = codex("id", br#"
            other = "PRIVATE"
            [mcp_servers.example]
            command = "PRIVATE"
            args = ["PRIVATE"]
            enabled_tools = ["list", "update"]
            disabled_tools = ["update"]
            [mcp_servers.example.env]
            key = "PRIVATE"
        "#.as_slice()).unwrap();
        assert!(!partial);
        assert_eq!(s[0].tools, ["list"]);
        assert_eq!(s[0].transport, "command");
        assert!(!serde_json::to_string(&s).unwrap().contains("PRIVATE"));
    }

    #[test]
    fn exclusions_apply_before_truncation_and_conflicting_switches_fail_closed() {
        let mut excluded: Vec<_> = (0..MAX_TOOLS).map(|n| format!("tool_{n}")).collect();
        excluded.push("write".to_string());
        let data = serde_json::json!({"mcpServers":{"notes":{
            "command":"fixture", "disabled":false, "enabled":false,
            "tools":["write","read"], "disabledTools":excluded,
        }}})
        .to_string();
        let (servers, partial) = fields("synthetic", data.as_bytes()).unwrap();
        assert!(partial);
        let server = &servers[0];
        assert_eq!(server.tools, ["read"]);
        assert_eq!(server.excluded_tools.len(), MAX_TOOLS);
        assert!(!server.selectable(Some(&server.id)));
    }
}
