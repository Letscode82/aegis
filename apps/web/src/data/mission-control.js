/**
 * Mission Control — a unified "one view" of key legal activities across modules.
 *
 * It aggregates the SAME relative-dated data the Litigation & Notices module
 * uses (so a deadline on the home screen is the same one inside the module —
 * one brain, reconciling numbers), plus a curated cross-module set (contracts /
 * privacy / spend / legal hold / governance / IP) so the opener spans the whole
 * legal operation. Every date is relative to "now", so the first screen never
 * shows a stale date.
 *
 * Pure data helpers — no React. The view maps severity to Aurora colors.
 */
import {
  LITIGATION_MATTERS, INBOUND_NOTICES, replyByFor, daysUntil, fmtINR, fmtDate,
  portfolioStats,
} from "./litigation-india.js";

const DAY = 86400000;
const iso = (n) => new Date(Date.now() + n * DAY).toISOString();

const NOTICE_LABEL = {
  S138_NI_ACT: "S.138", GST_SCN: "GST", SEBI_SCN: "SEBI", CONSUMER: "Consumer",
  LEGAL_DEMAND: "IP demand", CCI: "CCI", LABOUR: "Labour", INCOME_TAX: "Income-tax",
  LEGAL_METROLOGY: "Metrology", FSSAI: "FSSAI", POLLUTION: "Pollution",
};

/** Per-module accent + the AppShell view each item drills into. */
export const MODULE_META = {
  Litigation:   { color: "#7C6FF0", view: "litigation" },
  Notices:      { color: "#E8793B", view: "litigation" },
  Contracts:    { color: "#3B82F6", view: "contracts" },
  Privacy:      { color: "#14B8A6", view: "privacy" },
  Spend:        { color: "#E8A33B", view: "spend" },
  "Legal Hold": { color: "#E83B6B", view: "matters" },
  Governance:   { color: "#33C48E", view: "governance" },
  IP:           { color: "#9B6BF0", view: "litigation" },
};

// Curated cross-module activities (beyond litigation), all relative-dated.
function crossModule() {
  return [
    { module: "Spend", kind: "Approval", title: "Invoice — Shardul Amarchand ₹48L (8% over budget)", owner: "Awaiting GC approval", due: iso(1), amount: 48_00_000, hard: true },
    { module: "Privacy", kind: "DSAR SLA", title: "DSAR — erasure request (GDPR 30-day clock)", owner: "Privacy Office", due: iso(4), hard: true },
    { module: "Legal Hold", kind: "Re-attestation", title: "Hold LH-2026-0001 — 2 custodians overdue acknowledgment", owner: "Litigation Ops", due: iso(-2), hard: true },
    { module: "Contracts", kind: "Auto-renew", title: "Enterprise SaaS MSA — auto-renews unless notice given", owner: "Procurement Legal", due: iso(6), amount: 24_00_00_000, hard: true },
    { module: "Contracts", kind: "Expiry", title: "Distribution MSA (North) — term expires", owner: "Commercial Legal", due: iso(21) },
    { module: "Governance", kind: "Board item", title: "Board — SEBI materiality policy ratification", owner: "Company Secretary", due: iso(12) },
    { module: "Governance", kind: "Attestation", title: "UK FCA Consumer Duty — annual attestation", owner: "Compliance", due: iso(24) },
    { module: "IP", kind: "TM renewal", title: "Trademark ‘ProMax’ (class 3) — renewal deadline", owner: "Brand Counsel", due: iso(28) },
  ];
}

function litigationActivities() {
  const out = [];
  for (const m of LITIGATION_MATTERS) {
    if (m.limitationDate) out.push({ module: "Litigation", kind: "Limitation / deadline", title: m.title, note: m.limitationNote, owner: m.ownerName, due: m.limitationDate, amount: m.exposureINR, materiality: m.materiality, ref: m.cnr, hard: true });
    if (m.nextHearing) out.push({ module: "Litigation", kind: "Hearing", title: m.title, owner: m.ownerName, firm: m.firmName, due: m.nextHearing, amount: m.exposureINR, materiality: m.materiality, ref: m.cnr });
  }
  for (const n of INBOUND_NOTICES) {
    out.push({ module: "Notices", kind: (NOTICE_LABEL[n.type] || "Notice") + " reply-by", title: n.subject, owner: n.internalOwner, due: replyByFor(n), amount: n.exposureINR, ref: n.ref, hard: true });
  }
  return out;
}

export function severityFor(days, hard) {
  if (days == null) return "upcoming";
  if (days < 0) return "overdue";
  if (days <= 2 || (hard && days <= 3)) return "critical";
  if (days <= 7) return "soon";
  return "upcoming";
}

function decorate(a) {
  const days = daysUntil(a.due);
  return { ...a, days, severity: severityFor(days, a.hard), view: (MODULE_META[a.module] || {}).view || "litigation" };
}

/** Every tracked activity, decorated with days-until + severity, soonest first. */
export function allActivities() {
  return [...litigationActivities(), ...crossModule()]
    .map(decorate)
    .sort((x, y) => (x.days ?? 999) - (y.days ?? 999));
}

/** The prioritized "needs attention now" list: overdue + imminent; by severity then date. */
export function attentionItems(limit = 7) {
  const sevRank = { overdue: 0, critical: 1, soon: 2, upcoming: 3 };
  return allActivities()
    .filter((a) => a.severity !== "upcoming" || (a.hard && a.days != null && a.days <= 10))
    .sort((x, y) => (sevRank[x.severity] - sevRank[y.severity]) || ((x.days ?? 999) - (y.days ?? 999)))
    .slice(0, limit);
}

/** Everything due in the next 90 days (plus just-overdue), for the key-dates radar. */
export function keyDates() {
  return allActivities().filter((a) => a.days != null && a.days >= -3 && a.days <= 90);
}

/** Reconciling headline counts for the KPI strip. */
export function missionStats() {
  const p = portfolioStats();
  const all = allActivities();
  return {
    liveMatters: p.liveMatters,
    totalExposure: p.totalExposure,
    hearings7: p.hearings7,
    limitationAtRisk: p.limitationAtRisk,
    noticesDue7: p.noticesDue7,
    noticesOverdue: p.noticesOverdue,
    material: p.material,
    overdue: all.filter((a) => a.days != null && a.days < 0).length,
    approvals: all.filter((a) => a.kind === "Approval").length,
    renewals: all.filter((a) => a.module === "Contracts" && a.days != null && a.days <= 30).length,
    attention: attentionItems(99).length,
  };
}

/** Short relative-date label for a days-until value. */
export function relDays(days) {
  if (days == null) return "—";
  if (days < 0) return `${Math.abs(days)}d overdue`;
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return `in ${days}d`;
}

export { fmtINR, fmtDate, daysUntil };
