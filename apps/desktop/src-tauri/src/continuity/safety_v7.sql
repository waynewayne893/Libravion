-- v7. Durable observation-sequence fences. Existing time watermarks remain for
-- expiry/reset/anomaly checks but are no longer the only post-invalidation gate.
-- Conservative upgrade: every existing invalidation/settled reservation fences
-- all quota samples that exist at migration time. New trusted observations
-- receive a larger quota_samples.id and can become eligible again.
ALTER TABLE quota_invalidations ADD COLUMN after_sample INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN after_sample INTEGER NOT NULL DEFAULT 0;
UPDATE quota_invalidations SET after_sample = (SELECT coalesce(max(id),0) FROM quota_samples);
UPDATE reservations SET after_sample = (SELECT coalesce(max(id),0) FROM quota_samples)
 WHERE state='settled';
PRAGMA user_version=7;
