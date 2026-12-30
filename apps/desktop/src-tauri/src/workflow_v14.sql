-- A stop is durable even when no workflow is open. Reopening the gate does
-- not resume any run or restore any old dispatch preview.
CREATE TABLE workflow_interlock(
    id INTEGER PRIMARY KEY CHECK(id=1),
    revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
    closed INTEGER NOT NULL CHECK(closed IN (0,1)),
    changed INTEGER NOT NULL CHECK(changed>=0)
) STRICT;
INSERT INTO workflow_interlock VALUES(1,1,0,0);
CREATE INDEX workflow_recent_attempts ON workflow_attempts(project,agent,started DESC,request);
-- One project-scoped receipt log per handoff. Identity is independent of
-- local database row numbers. A receipt is evidence for review, never a grant.
CREATE TABLE workflow_relay(
    uid TEXT PRIMARY KEY CHECK(length(uid)=32 AND uid NOT GLOB '*[^0-9a-f]*'),
    project INTEGER NOT NULL REFERENCES projects(id),
    revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
    state TEXT NOT NULL CHECK(state IN ('offered','claimed','delivered','accepted','returned','closed')),
    updated INTEGER NOT NULL CHECK(updated>=0),
    document TEXT NOT NULL CHECK(json_valid(document) AND length(document)<=65536)
) STRICT, WITHOUT ROWID;
CREATE INDEX workflow_relay_project ON workflow_relay(project,updated DESC,uid);
CREATE TABLE workflow_relay_history(
    uid TEXT NOT NULL REFERENCES workflow_relay(uid),
    revision INTEGER NOT NULL CHECK(revision>0),
    digest TEXT NOT NULL CHECK(length(digest)=64 AND digest NOT GLOB '*[^0-9a-f]*'),
    document TEXT NOT NULL CHECK(json_valid(document) AND length(document)<=65536),
    PRIMARY KEY(uid,revision),
    UNIQUE(uid,digest)
) STRICT, WITHOUT ROWID;
PRAGMA user_version=14;
