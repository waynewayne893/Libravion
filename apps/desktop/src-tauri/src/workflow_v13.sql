-- The project owns the graph. A save (including draft edits) invalidates
-- pending previews. The provider ledgers retain messages and native events.
CREATE TABLE workflows(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project INTEGER NOT NULL REFERENCES projects(id),
    revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
    name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
    updated INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('draft','active','paused','stopping','stopped','done','failed','unknown')),
    snapshot TEXT NOT NULL CHECK(json_valid(snapshot) AND length(snapshot)<=1048576),
    UNIQUE(id,project)
) STRICT;
CREATE INDEX workflows_recent ON workflows(project,updated DESC,id DESC);
CREATE TABLE workflow_events(
    flow INTEGER NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL CHECK(seq>0),
    revision INTEGER NOT NULL CHECK(revision>0),
    event TEXT NOT NULL CHECK(json_valid(event)),
    PRIMARY KEY(flow,seq)
) STRICT, WITHOUT ROWID;
-- Random one-use preflight, never an authorization for a model or tool.
CREATE TABLE workflow_previews(
    flow INTEGER NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    node TEXT NOT NULL,
    digest TEXT NOT NULL UNIQUE CHECK(length(digest)=64),
    issued INTEGER NOT NULL,
    stamp TEXT NOT NULL CHECK(length(stamp)=64),
    PRIMARY KEY(flow,node)
) STRICT, WITHOUT ROWID;
CREATE TABLE workflow_attempts(
    flow INTEGER NOT NULL,
    project INTEGER NOT NULL,
    node TEXT NOT NULL,
    attempt INTEGER NOT NULL CHECK(attempt BETWEEN 1 AND 4),
    agent TEXT NOT NULL CHECK(agent IN ('codex','deepseek-harness','antigravity','minimax-code')),
    session TEXT NOT NULL,
    request TEXT NOT NULL UNIQUE,
    proof TEXT NOT NULL CHECK(length(proof)=64),
    stamp TEXT NOT NULL CHECK(length(stamp)=64),
    started INTEGER NOT NULL,
    -- Codex records the native reservation atomically with the saved turn.
    turn_id INTEGER UNIQUE REFERENCES turns(id),
    settled INTEGER,
    outcome TEXT NOT NULL CHECK(outcome IN ('running','done','failed','unknown')),
    CHECK((settled IS NULL)=(outcome IN ('running','unknown'))),
    PRIMARY KEY(flow,node,attempt),
    FOREIGN KEY(flow,project) REFERENCES workflows(id,project)
) STRICT, WITHOUT ROWID;
CREATE UNIQUE INDEX workflow_session_lock ON workflow_attempts(agent,session) WHERE settled IS NULL;
PRAGMA user_version=13;
