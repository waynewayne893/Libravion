CREATE TABLE projects(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE);
CREATE TABLE sessions(id INTEGER PRIMARY KEY,project INTEGER REFERENCES projects,name TEXT NOT NULL,thread TEXT UNIQUE);
CREATE TABLE resources(id INTEGER PRIMARY KEY AUTOINCREMENT,project INTEGER NOT NULL REFERENCES projects,name TEXT NOT NULL,body TEXT NOT NULL,UNIQUE(project,name));
CREATE TABLE selection(id INTEGER PRIMARY KEY CHECK(id=1),project INTEGER REFERENCES projects,session INTEGER REFERENCES sessions);
INSERT INTO selection(id) VALUES(1);
CREATE TABLE turns(
 id INTEGER PRIMARY KEY,session INTEGER NOT NULL REFERENCES sessions,
 native_id TEXT UNIQUE,model TEXT,requested_effort TEXT,effective_effort TEXT,prompt TEXT NOT NULL,reply TEXT,
 state TEXT NOT NULL CHECK(state IN ('note','pending','completed','unknown')),
 CHECK((state='completed')=(reply IS NOT NULL AND native_id IS NOT NULL))
);
CREATE INDEX session_project ON sessions(project);
CREATE INDEX session_turns ON turns(session);
PRAGMA user_version=2;
