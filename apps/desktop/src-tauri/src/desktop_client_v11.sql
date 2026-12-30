-- A public Desktop OAuth client ID only. Verified identity is scoped and
-- protected by the OS. No client secrets, tokens or profile data here.
CREATE TABLE google_desktop_client (
    slot INTEGER PRIMARY KEY CHECK (slot = 1),
    public_id TEXT NOT NULL CHECK (length(CAST(public_id AS BLOB)) BETWEEN 29 AND 186)
);
