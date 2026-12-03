/**
 * Tracked-cases store — the GC's saved litigation portfolio.
 *
 * When a case is synced from eCourts it is SAVED here (browser localStorage),
 * so the portfolio and dashboard render from saved data and the eCourts API is
 * never re-queried for the same case (no repeated credit spend). A per-case
 * "refresh from eCourts" is user-initiated only.
 *
 * (Production: this is the CourtCase table in the Matter module — see the
 * architecture plan. localStorage is the demo-grade persistence: survives
 * refresh, per-browser.)
 */
const KEY = "onelegal.litigation.tracked.v1";
const DAY = 86_400_000;

export function getTracked() {
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function writeAll(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage disabled */ }
}

/** Upsert a synced case by CNR. `rec` is the normalized cnr-lookup result. */
export function saveTracked(rec, extra = {}) {
  if (!rec || !rec.cnr) return getTracked();
  const list = getTracked();
  const i = list.findIndex((c) => c.cnr === rec.cnr);
  const now = new Date().toISOString();
  const merged = {
    ...(i >= 0 ? list[i] : {}),
    cnr: rec.cnr,
    parties: rec.parties || rec.title || (i >= 0 ? list[i].parties : null),
    court: rec.court ?? (i >= 0 ? list[i].court : null),
    caseType: rec.caseType ?? (i >= 0 ? list[i].caseType : null),
    stage: rec.stage ?? (i >= 0 ? list[i].stage : null),
    nextHearing: rec.nextHearing ?? (i >= 0 ? list[i].nextHearing : null),
    filedAt: rec.filedAt ?? (i >= 0 ? list[i].filedAt : null),
    lastMovement: rec.lastMovement ?? (i >= 0 ? list[i].lastMovement : null),
    disposed: rec.disposed ?? (i >= 0 ? list[i].disposed : false),
    orders: rec.orders ?? (i >= 0 ? list[i].orders : []),
    syncedAt: now,
    addedAt: i >= 0 ? list[i].addedAt : now,
    ...extra,
  };
  if (i >= 0) list[i] = merged; else list.unshift(merged);
  writeAll(list);
  return list;
}

/** Attach/replace the AI enrichment (claim value / exposure / materiality). */
export function enrichTracked(cnr, enrichment) {
  const list = getTracked();
  const i = list.findIndex((c) => c.cnr === cnr);
  if (i < 0) return list;
  list[i] = { ...list[i], enrichment, enrichedAt: new Date().toISOString() };
  writeAll(list);
  return list;
}

export function removeTracked(cnr) {
  const list = getTracked().filter((c) => c.cnr !== cnr);
  writeAll(list);
  return list;
}

export function isTracked(cnr) {
  return getTracked().some((c) => c.cnr === cnr);
}

export function daysUntil(iso) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.ceil((t - Date.now()) / DAY);
}

const STALE_AFTER_DAYS = 120;

/** Classify one tracked case for the dashboard. */
export function caseHealth(c) {
  if (c.disposed) return { key: "disposed", label: "Disposed", col: "t4" };
  const d = daysUntil(c.nextHearing);
  if (d != null && d >= 0 && d <= 7) return { key: "hearing7", label: `Hearing in ${d}d`, col: "rd" };
  if (d != null && d >= 0 && d <= 30) return { key: "hearing30", label: `Hearing in ${d}d`, col: "am" };
  if (d != null && d >= 0) return { key: "scheduled", label: `Hearing in ${d}d`, col: "gn" };
  // No future hearing scheduled → check movement.
  const lm = daysUntil(c.lastMovement);
  const sinceMove = lm == null ? null : Math.abs(lm);
  if (sinceMove == null || sinceMove > STALE_AFTER_DAYS) return { key: "stale", label: "Stale · no movement", col: "rd" };
  return { key: "nonext", label: "No next date", col: "am" };
}

/** Portfolio dashboard roll-up over the tracked cases. */
export function trackedDashboard(cases = getTracked()) {
  const buckets = { hearing7: 0, hearing30: 0, scheduled: 0, nonext: 0, stale: 0, disposed: 0 };
  const byCourt = {};
  let withExposure = 0, totalExposure = 0;
  for (const c of cases) {
    buckets[caseHealth(c).key] = (buckets[caseHealth(c).key] || 0) + 1;
    const court = (c.court || "Unknown").split(",")[0];
    byCourt[court] = (byCourt[court] || 0) + 1;
    const exp = c.enrichment?.exposureINR || c.enrichment?.claimValueINR;
    if (exp) { withExposure += 1; totalExposure += Number(exp) || 0; }
  }
  return {
    total: cases.length,
    ...buckets,
    activeNoHearing: buckets.nonext + buckets.stale,
    byCourt: Object.entries(byCourt).sort((a, b) => b[1] - a[1]),
    withExposure, totalExposure,
  };
}

/** Upcoming hearings across tracked cases, soonest first. */
export function upcomingHearings(cases = getTracked()) {
  return cases
    .map((c) => ({ ...c, days: daysUntil(c.nextHearing) }))
    .filter((c) => c.days != null && c.days >= 0 && !c.disposed)
    .sort((a, b) => a.days - b.days);
}
