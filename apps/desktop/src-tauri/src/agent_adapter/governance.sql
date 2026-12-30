-- v5. Only ledger::claim connects a hold to an execution instance.
CREATE TABLE pool_limits(
 pool TEXT PRIMARY KEY, capacity INTEGER NOT NULL CHECK(capacity>0),
 concurrency INTEGER NOT NULL CHECK(concurrency>0), state TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1, windows TEXT NOT NULL
) STRICT;
CREATE TABLE quota_samples(
 id INTEGER PRIMARY KEY, pool TEXT NOT NULL REFERENCES pool_limits,
 window TEXT NOT NULL, observed INTEGER NOT NULL, body TEXT NOT NULL,
 UNIQUE(pool,window,observed)
) STRICT;
CREATE TABLE scheduling_policy(version INTEGER PRIMARY KEY, body TEXT NOT NULL) STRICT;
CREATE TABLE reservations(
 dispatch TEXT PRIMARY KEY, instance TEXT NOT NULL UNIQUE,
 task INTEGER NOT NULL REFERENCES tasks, fingerprint TEXT NOT NULL,
 pool TEXT NOT NULL REFERENCES pool_limits, units INTEGER NOT NULL CHECK(units>0),
 policy INTEGER NOT NULL REFERENCES scheduling_policy,
 revision INTEGER NOT NULL, expires INTEGER NOT NULL,
 plan TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch()),
 state TEXT NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','bound','cancelled','settled')),
 reason TEXT, changed INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
CREATE UNIQUE INDEX active_reservation ON reservations(task) WHERE state IN ('reserved','bound');
CREATE INDEX pool_holds ON reservations(pool,state);
CREATE TABLE usage_records(
 dispatch TEXT PRIMARY KEY REFERENCES reservations,
 body TEXT NOT NULL, recorded INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;
PRAGMA user_version=5;
