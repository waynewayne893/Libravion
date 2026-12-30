CREATE TABLE project_github_mcp (
    project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    repository TEXT NOT NULL CHECK (length(repository) BETWEEN 3 AND 140),
    read_only_enabled INTEGER NOT NULL DEFAULT 0 CHECK (read_only_enabled IN (0, 1)),
    updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= 0)
) STRICT;
PRAGMA user_version=9;
