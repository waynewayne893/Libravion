-- Append-only. A deletion creates a tombstone, keeping earlier revisions
-- available for local review. Unconfirmed drafts never enter this ledger.
CREATE TABLE project_context_revisions (
    project_id INTEGER NOT NULL REFERENCES projects(id),
    entry_id TEXT NOT NULL CHECK (length(entry_id) = 32),
    version INTEGER NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991),
    category TEXT NOT NULL CHECK (category IN (
        'goal', 'decision', 'progress', 'todo', 'reference',
        'result', 'issue', 'next', 'summary'
    )),
    body TEXT NOT NULL CHECK (length(CAST(body AS BLOB)) <= 8192),
    origin TEXT NOT NULL CHECK (json_valid(origin)),
    updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms > 0),
    deleted INTEGER NOT NULL CHECK (deleted IN (0,1)),
    CHECK ((deleted = 1 AND body = '') OR (deleted = 0 AND length(trim(body)) > 0)),
    PRIMARY KEY (project_id, entry_id, version)
) WITHOUT ROWID;
PRAGMA user_version=11;
