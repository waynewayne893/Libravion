use super::*;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Quota { Available, Limited, Exhausted, Unknown }

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Source { Manual, VerifiedProvider, LocalStatistics, Synthetic }

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum Grade { Observed, Estimated, Unknown }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Sample {
    pub schema: u8,
    pub window: String,
    pub status: Quota,
    pub remaining: Option<u32>,
    pub limit: Option<u32>,
    pub reset: Option<i64>,
    pub observed: i64,
    pub valid_until: i64,
    pub source: Source,
    pub grade: Grade,
    pub evidence: String,
}

#[derive(Serialize, Deserialize)]
pub struct Limits {
    pub capacity: u32,
    pub concurrency: u32,
    pub state: Availability,
    pub windows: BTreeSet<String>,
}

#[derive(Serialize)]
pub struct Pool {
    pub id: PoolId,
    pub revision: i64,
    pub limits: Limits,
    pub reserved: i64,
    pub free: i64,
    pub concurrent: i64,
    pub samples: BTreeMap<String, (i64, Sample)>,
    pub remaining: Option<i64>,
    pub valid_until: Option<i64>,
    pub blockers: Vec<String>,
}

pub fn configure(db: &Connection, registry: &AgentRegistry, pool: &PoolId, expected: i64, limits: &Limits) -> Result<()> {
    ensure(registry.pool(pool).is_some() && limits.capacity > 0 && limits.concurrency > 0 &&
        !limits.windows.is_empty() && limits.windows.iter().all(|s| label(s)), "invalid pool limits")?;
    let args = params![pool.as_str(), limits.capacity, limits.concurrency, encode(&limits.state)?, encode(&limits.windows)?];
    let n = if expected == 0 {
        db.execute("INSERT INTO pool_limits(pool,capacity,concurrency,state,windows) VALUES(?,?,?,?,?)", args)?
    } else {
        db.execute("UPDATE pool_limits SET capacity=?2,concurrency=?3,state=?4,windows=?5,revision=revision+1
             WHERE pool=?1 AND revision=?6", params![pool.as_str(), limits.capacity, limits.concurrency, encode(&limits.state)?, encode(&limits.windows)?, expected])?
    };
    ensure(n == 1, "stale pool revision")
}

pub fn observe_quota(db: &Connection, pool: &PoolId, sample: &Sample) -> Result<i64> {
    let s = sample;
    ensure(s.schema == 1 && label(&s.window) && label(&s.evidence) && s.observed >= 0 && s.observed <= clock(db)?
            && s.valid_until>s.observed && s.reset.is_none_or(|r| r>s.observed)
            && s.remaining.zip(s.limit).is_none_or(|(a, b)| a <= b)
            && (s.status != Quota::Exhausted || s.remaining.is_none_or(|v| v == 0)), "invalid observation")?;
    Ok(db.query_row("INSERT INTO quota_samples(pool,window,observed,body)
        SELECT ?1,?2,?3,?4 WHERE EXISTS (SELECT 1 FROM pool_limits,json_each(windows) WHERE pool=?1 AND value=?2)
        AND NOT EXISTS(SELECT 1 FROM quota_samples WHERE pool=?1 AND window=?2 AND observed>=?3)
        RETURNING id", params![pool.as_str(), s.window, s.observed, encode(s)?], |r| r.get(0))?)
}

// A reset is an expiry boundary, never proof of replenishment. Require fresh
// evidence after settlement so spent units cannot be repeatedly allocated.
pub(super) fn snapshot(db: &Connection, id: &PoolId, now: i64, exclude: Option<&str>) -> Result<Option<Pool>> {
    let Some((capacity, concurrency, state, windows, revision)) = db.query_row(
        "SELECT capacity,concurrency,state,windows,revision FROM pool_limits WHERE pool=?", [id.as_str()],
        |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get(4)?))).optional()? else { return Ok(None) };
    let limits = Limits { capacity, concurrency, state: serde_json::from_str(&state)?, windows: serde_json::from_str(&windows)? };
    let (reserved, concurrent, settled): (i64, i64, Option<i64>) = db.query_row(
        "SELECT coalesce(sum(units) FILTER(WHERE state IN ('reserved','bound')),0),
         count(*) FILTER(WHERE state IN ('reserved','bound')),max(changed) FILTER(WHERE state='settled')
         FROM reservations WHERE pool=? AND dispatch IS NOT ?", params![id.as_str(), exclude], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    let mut blockers = vec![];
    let mut samples = BTreeMap::new();
    let mut remaining = None;
    let mut until = None;
    let mut unknown = false;
    for w in &limits.windows {
        let Some((key, body)) = db.query_row("SELECT id,body FROM quota_samples WHERE pool=? AND window=? ORDER BY observed DESC LIMIT 1",
            params![id.as_str(), w], |r| Ok((r.get(0)?, r.get::<_, String>(1)?))).optional()? else {
            blockers.push(format!("quota_missing/{w}"));
            unknown = true;
            continue
        };
        let s: Sample = serde_json::from_str(&body)?;
        let end = s.valid_until.min(s.reset.unwrap_or(s.valid_until));
        if s.observed > now || end <= now || settled.is_some_and(|t| s.observed <= t) {
            blockers.push(format!("quota_stale/{w}"));
            unknown = true;
        } else if s.grade != Grade::Observed || s.status == Quota::Unknown {
            blockers.push(format!("quota_unknown/{w}"));
            unknown = true;
        } else if s.status == Quota::Exhausted || s.remaining == Some(0) {
            blockers.push(format!("quota_exhausted/{w}"));
            remaining = Some(0);
        } else if let Some(n) = s.remaining {
            let left = (i64::from(n) - reserved).max(0);
            remaining = Some(remaining.unwrap_or(left).min(left));
        } else {
            blockers.push(format!("remaining_unknown/{w}"));
            unknown = true;
        }
        until = Some(until.unwrap_or(end).min(end));
        samples.insert(w.clone(), (key, s));
    }
    if concurrent >= i64::from(concurrency) { blockers.push("concurrency".into()); }
    Ok(Some(Pool { id: id.clone(), revision, limits, reserved, free: (i64::from(capacity) - reserved).max(0),
                concurrent, samples, remaining: if unknown { None } else { remaining }, valid_until: until, blockers }))
}
