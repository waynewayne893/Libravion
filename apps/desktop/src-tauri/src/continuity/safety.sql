-- v6. Additive under Store::open's EXCLUSIVE transaction.
CREATE TABLE stop_records(
 event TEXT PRIMARY KEY REFERENCES journal(event), dispatch TEXT NOT NULL REFERENCES attempts,
 body TEXT NOT NULL, digest TEXT NOT NULL UNIQUE
) STRICT;
CREATE TABLE recovery_permits(
 ref TEXT PRIMARY KEY, dispatch TEXT NOT NULL REFERENCES attempts,
 instance TEXT NOT NULL, epoch INTEGER NOT NULL, fingerprint TEXT NOT NULL,
 issuer TEXT NOT NULL, authority TEXT NOT NULL, actions TEXT NOT NULL,
 issued INTEGER NOT NULL DEFAULT(unixepoch()), expires INTEGER NOT NULL, revoked INTEGER,
 CHECK(expires>issued)
) STRICT;
CREATE TRIGGER immutable_recovery BEFORE UPDATE ON recovery_permits
 WHEN OLD.revoked IS NOT NULL OR NEW.revoked IS NULL OR NEW.ref<>OLD.ref
 OR NEW.dispatch<>OLD.dispatch OR NEW.instance<>OLD.instance OR NEW.epoch<>OLD.epoch
 OR NEW.fingerprint<>OLD.fingerprint OR NEW.issuer<>OLD.issuer OR NEW.authority<>OLD.authority
 OR NEW.actions<>OLD.actions OR NEW.issued<>OLD.issued OR NEW.expires<>OLD.expires
 BEGIN SELECT RAISE(ABORT,'recovery grants can only be revoked'); END;
CREATE TRIGGER separate_execution BEFORE INSERT ON permits
 WHEN EXISTS(SELECT 1 FROM recovery_permits WHERE ref=NEW.ref)
 BEGIN SELECT RAISE(ABORT,'settlement only'); END;
CREATE TRIGGER separate_recovery BEFORE INSERT ON recovery_permits
 WHEN EXISTS(SELECT 1 FROM permits WHERE ref=NEW.ref)
 BEGIN SELECT RAISE(ABORT,'execution reference'); END;
CREATE TABLE release_decisions(
 ref TEXT PRIMARY KEY, dispatch TEXT NOT NULL REFERENCES attempts, body TEXT NOT NULL,
 digest TEXT NOT NULL UNIQUE, created INTEGER NOT NULL DEFAULT(unixepoch())
) STRICT;

CREATE TABLE quota_invalidations(
 id INTEGER PRIMARY KEY, dispatch TEXT NOT NULL REFERENCES attempts,
 reason TEXT NOT NULL, scope TEXT NOT NULL CHECK(scope IN ('workspace','pool','account','runtime')),
 subject TEXT, invalidated INTEGER NOT NULL DEFAULT(unixepoch()),
 CHECK((scope='workspace')=(subject IS NULL))
) STRICT;
CREATE INDEX quota_by_subject ON quota_invalidations(scope,subject,invalidated);
CREATE TABLE legacy_pool_links(
 dispatch TEXT PRIMARY KEY REFERENCES attempts, fingerprint TEXT NOT NULL,
 pool TEXT NOT NULL REFERENCES pool_limits, evidence TEXT NOT NULL REFERENCES evidence(digest)
) STRICT;

-- No trustworthy v5 invalidation watermark exists for these histories.
-- Include recorded late exhaustion: v5 journaled it as kind='late' without
-- changing state, while v6 observation semantics would still fence quota.
INSERT INTO quota_invalidations(dispatch,reason,scope)
 SELECT a.dispatch,'migration','workspace' FROM attempts a
 WHERE a.pause='quota' OR EXISTS(SELECT 1 FROM journal j WHERE j.dispatch=a.dispatch
  AND j.kind IN ('observation','late') AND json_extract(j.detail,'$[1]')='exhausted')
 OR (a.ownership='RELEASED' AND NOT EXISTS(
   SELECT 1 FROM reservations r WHERE r.dispatch=a.dispatch AND r.state='settled'));

-- Preserve historical CPs and receipts, but never promote an event-only proof.
INSERT INTO journal(dispatch,kind,detail)
 SELECT dispatch,'legacy_proof',proof FROM attempts WHERE ownership!='RELEASED' AND proof IS NOT NULL;
UPDATE attempts SET stop='STOP_UNKNOWN',proof=NULL,progress='blocked',seq=seq+1
 WHERE ownership!='RELEASED' AND proof IS NOT NULL;
PRAGMA user_version=6;
