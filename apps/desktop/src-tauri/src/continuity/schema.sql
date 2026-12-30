-- Store::open holds the exclusive startup transaction for the entire migration.
CREATE TABLE goals(
 id INTEGER PRIMARY KEY, project INTEGER NOT NULL REFERENCES projects,
 rev INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1,
 state TEXT NOT NULL DEFAULT 'active', created INTEGER NOT NULL DEFAULT(unixepoch()),
 updated INTEGER NOT NULL DEFAULT(unixepoch()), UNIQUE(id,project)
) STRICT;
CREATE TABLE revisions(
 goal INTEGER NOT NULL REFERENCES goals, rev INTEGER NOT NULL, contract TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), PRIMARY KEY(goal,rev)
) STRICT;
CREATE TABLE tasks(
 id INTEGER PRIMARY KEY, project INTEGER NOT NULL, logical TEXT NOT NULL,
 goal INTEGER NOT NULL, rev INTEGER NOT NULL, spec TEXT NOT NULL,
 epoch INTEGER NOT NULL DEFAULT 0, UNIQUE(project,logical),
 FOREIGN KEY(goal,project) REFERENCES goals(id,project),
 FOREIGN KEY(goal,rev) REFERENCES revisions(goal,rev)
) STRICT;
CREATE TABLE issue_refs(issue TEXT PRIMARY KEY COLLATE NOCASE, task INTEGER NOT NULL REFERENCES tasks) STRICT;
CREATE TABLE edges(task INTEGER REFERENCES tasks, dependency INTEGER REFERENCES tasks,
 PRIMARY KEY(task,dependency), CHECK(task<>dependency)) STRICT;
CREATE TABLE permits(
 ref TEXT PRIMARY KEY, binding TEXT NOT NULL, approver TEXT NOT NULL,
 issued INTEGER NOT NULL DEFAULT(unixepoch()), expires INTEGER NOT NULL, revoked INTEGER
) STRICT;
CREATE TABLE attempts(
 dispatch TEXT PRIMARY KEY, task INTEGER NOT NULL REFERENCES tasks, epoch INTEGER NOT NULL,
 stage TEXT NOT NULL, attempt INTEGER NOT NULL CHECK(attempt>0), instance TEXT UNIQUE NOT NULL,
 permit TEXT UNIQUE NOT NULL REFERENCES permits, intent TEXT NOT NULL, fingerprint TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), seq INTEGER NOT NULL DEFAULT 0,
 execution TEXT NOT NULL DEFAULT 'NOT_STARTED', stop TEXT NOT NULL DEFAULT 'NOT_REQUESTED',
 ownership TEXT NOT NULL DEFAULT 'HELD' CHECK(ownership IN ('HELD','RELEASE_PENDING','RELEASED')),
 progress TEXT NOT NULL DEFAULT 'queued', review TEXT NOT NULL DEFAULT 'pending',
 acceptance TEXT NOT NULL DEFAULT 'pending', pause TEXT, conflict INTEGER NOT NULL DEFAULT 0,
 proof TEXT, decision TEXT UNIQUE, checkpoint INTEGER NOT NULL DEFAULT 0,
 UNIQUE(task,stage,attempt), UNIQUE(task,epoch)
) STRICT;
CREATE UNIQUE INDEX one_owner ON attempts(task) WHERE ownership <> 'RELEASED';
CREATE TABLE journal(
 id INTEGER PRIMARY KEY, dispatch TEXT NOT NULL REFERENCES attempts, event TEXT UNIQUE,
 kind TEXT NOT NULL, detail TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE TABLE evidence(digest TEXT PRIMARY KEY, content BLOB NOT NULL) STRICT;
CREATE TABLE checkpoints(
 dispatch TEXT NOT NULL REFERENCES attempts, revision INTEGER NOT NULL, body TEXT NOT NULL,
 digest TEXT NOT NULL UNIQUE, created INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(dispatch,revision)
) STRICT;
PRAGMA user_version=4;
