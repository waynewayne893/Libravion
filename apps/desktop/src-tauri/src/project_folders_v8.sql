CREATE TABLE project_folders (
    project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    canonical_path TEXT NOT NULL CHECK (length(canonical_path) BETWEEN 1 AND 32767),
    volume_id TEXT,
    directory_id TEXT,
    bound_at_ms INTEGER NOT NULL CHECK (bound_at_ms >= 0),
    CHECK ((volume_id IS NULL) = (directory_id IS NULL))
) STRICT;
PRAGMA user_version=8;
