-- The session and turn ledgers stay authoritative. No message or provider
-- binding is copied. A missing row represents an untouched active session.
CREATE TABLE session_lifecycle (
    session INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    archived INTEGER NOT NULL CHECK (archived IN (0, 1)),
    revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991)
);
PRAGMA user_version=10;
