-- These are preferences, never proof that a path or authorization is still valid.
-- An executable must pass the current native policy again on every use.
CREATE TABLE local_cli_bindings (
    agent TEXT PRIMARY KEY CHECK(agent IN ('codex','deepseek-harness','antigravity','minimax-code','cursor','grok-build')),
    path TEXT NOT NULL CHECK(length(path) BETWEEN 2 AND 4096 AND substr(path,1,1) = '/'),
    version TEXT NOT NULL CHECK(length(version) BETWEEN 1 AND 64),
    fingerprint TEXT NOT NULL CHECK(length(fingerprint) = 64 AND fingerprint NOT GLOB '*[^a-f0-9]*')
) STRICT, WITHOUT ROWID;

-- Empty server_id denotes a skill. Never store a server command, token or document body.
CREATE TABLE project_local_resources (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    resource_id TEXT NOT NULL CHECK(length(resource_id) = 64 AND resource_id NOT GLOB '*[^a-f0-9]*'),
    revision TEXT NOT NULL CHECK(length(revision) = 64 AND revision NOT GLOB '*[^a-f0-9]*'),
    server_id TEXT NOT NULL CHECK(length(server_id) IN (0,64) AND server_id NOT GLOB '*[^a-f0-9]*'),
    PRIMARY KEY(project_id, resource_id, server_id)
) STRICT, WITHOUT ROWID;
PRAGMA user_version=12;
