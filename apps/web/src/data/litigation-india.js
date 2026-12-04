/**
 * India litigation & inbound-notice demo dataset + pure helpers.
 *
 * Powers the Litigation & Notices Command Center. This is a build-time demo
 * fixture (same pattern as litigations.js / the v8 intake fixtures) so the
 * GC command center renders a credible Indian portfolio on onelegal.si with
 * no database dependency. Persistence (CourtCase / Hearing / Notice Prisma
 * models + seed) is the documented follow-on; the shapes here are the
 * contract those models will fill.
 *
 * All dates are computed RELATIVE TO NOW so the demo always has imminent
 * hearings, at-risk limitation windows, and notices on a live countdown.
 */

// ── date helpers ─────────────────────────────────────────────────────
const DAY = 86_400_000;
const now = () => Date.now();
/** ISO date N days from now (N negative = in the past). */
export function inDays(n) {
  return new Date(now() + n * DAY).toISOString();
}
/** Whole days from now until `iso` (negative = overdue). */
export function daysUntil(iso) {
  if (!iso) return null;
  return Math.ceil((new Date(iso).getTime() - now()) / DAY);
}
export function fmtDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

// ── INR formatting (lakh / crore) ────────────────────────────────────
/** Format rupees the Indian way: ₹1.25 Cr, ₹45.0 L, ₹90,000. */
export function fmtINR(rupees) {
  if (rupees == null) return "—";
  const n = Number(rupees);
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(1)} L`;
  return `₹${n.toLocaleString("en-IN")}`;
}

// ── statutory clocks (the named India windows the generic engine lacks) ─
// Each notice type maps to its statutory reply/response window and the
// legal basis string shown on the countdown.
export const STATUTORY_WINDOWS = {
  S138_NI_ACT: { days: 15, basis: "NI Act §138 — 15 days to pay from demand", label: "Cheque bounce (§138)" },
  GST_SCN: { days: 30, basis: "CGST Act §73/74 — 30 days to reply to SCN (DRC-01)", label: "GST show-cause" },
  INCOME_TAX: { days: 30, basis: "IT Act §142(1)/143(2) — 30 days (per notice)", label: "Income-tax notice" },
  CONSUMER: { days: 30, basis: "CPA 2019 — 30 days to respond to complaint notice", label: "Consumer complaint" },
  SEBI_SCN: { days: 21, basis: "SEBI (Intermediaries) / show-cause — 21 days typical", label: "SEBI show-cause" },
  CCI: { days: 30, basis: "Competition Act §36 — per Commission direction (≈30d)", label: "CCI notice" },
  LEGAL_DEMAND: { days: 15, basis: "Pre-litigation demand — 15-day reply window", label: "Legal / demand notice" },
  ARBITRATION: { days: 30, basis: "Arbitration Act §21 — 30 days to respond to invocation", label: "Arbitration invocation" },
  LABOUR: { days: 15, basis: "ID Act — 15 days to respond", label: "Labour / ID Act notice" },
  SUMMONS: { days: 30, basis: "CPC — written statement within 30 days (ext. to 90)", label: "Court summons" },
  LEGAL_METROLOGY: { days: 15, basis: "Legal Metrology Act 2009 — reply before compounding/adjudication", label: "Legal Metrology notice" },
  FSSAI: { days: 15, basis: "FSS Act 2006 — 15 days to reply to improvement/show-cause notice", label: "FSSAI / food-safety notice" },
  POLLUTION: { days: 15, basis: "Water/Air Act / E(P) Act — 15-day show-cause before direction", label: "Pollution board notice" },
};

export function statutoryWindow(type) {
  return STATUTORY_WINDOWS[type] || { days: 30, basis: "Default 30-day window", label: "Notice" };
}

// ── urgency banding (shared by hearings, limitation, notices) ─────────
// Returns a band + Aurora colour token name used across the center.
export function urgency(days, palette) {
  const C = palette;
  if (days == null) return { band: "none", col: C.t4, label: "No date" };
  if (days < 0) return { band: "overdue", col: C.rd, label: `${Math.abs(days)}d overdue` };
  if (days <= 3) return { band: "critical", col: C.rd, label: `in ${days}d` };
  if (days <= 7) return { band: "urgent", col: C.am, label: `in ${days}d` };
  if (days <= 21) return { band: "soon", col: C.cy, label: `in ${days}d` };
  return { band: "ok", col: C.t2, label: `in ${days}d` };
}

// ── the matter portfolio (CNR-keyed, India forums) ───────────────────
// relatedGroup ties small cases together for SEBI aggregation.
export const LITIGATION_MATTERS = [
  {
    id: "m-ibc-01", cnr: "DLCT01-004512-2026", title: "Vendor insolvency — Brightline Components Pvt Ltd",
    forum: "NCLT, New Delhi", forumType: "NCLT", city: "New Delhi", matterType: "IBC / Insolvency",
    stage: "Appeal window open", nextHearing: inDays(9), limitationDate: inDays(4),
    limitationNote: "IBC §61 NCLAT appeal — 30 days (15 condonable). File or lose the remedy.",
    exposureINR: 142_00_00_000, businessUnit: "Procurement", ownerName: "Priya Nair",
    firmName: "Trilegal", partnerName: "A. Deshpande", status: "Active",
    materiality: "material", relatedGroup: null, lastCounselUpdate: inDays(-2),
    counselUpdateNote: "NCLT dismissed our §9 objection; appeal to NCLAT recommended before limitation.",
  },
  {
    id: "m-sebi-01", cnr: "SAT-APL-000231-2026", title: "SEBI LODR disclosure adequacy — show-cause response",
    forum: "SAT, Mumbai", forumType: "SAT", city: "Mumbai", matterType: "Regulatory / Securities",
    stage: "Reply filed, listed", nextHearing: inDays(2), limitationDate: null,
    exposureINR: 50_00_00_000, businessUnit: "Secretarial", ownerName: "Rohan Mehta",
    firmName: "Shardul Amarchand Mangaldas", partnerName: "N. Khaitan", status: "Active",
    materiality: "material", relatedGroup: null, lastCounselUpdate: inDays(-1),
    counselUpdateNote: "SAT listed for arguments; bench inclined to remit to SEBI on materiality policy point.",
  },
  {
    id: "m-writ-01", cnr: "BOMHC-WP-012874-2026", title: "Advertising / misleading-claim writ — 'ProMax' campaign",
    forum: "Bombay High Court", forumType: "HIGH_COURT", city: "Mumbai", matterType: "Writ / Advertising",
    stage: "Interim order in force", nextHearing: inDays(5), limitationDate: null,
    exposureINR: 18_00_00_000, businessUnit: "Marketing", ownerName: "Anjali Rao",
    firmName: "Cyril Amarchand Mangaldas", partnerName: "S. Iyer", status: "Active",
    materiality: "material", relatedGroup: "ad-claims", lastCounselUpdate: inDays(-6),
    counselUpdateNote: "HC continued interim stay on the ASCI direction; affidavit-in-reply due next listing.",
  },
  {
    id: "m-cci-01", cnr: "CCI-C-000098-2026", title: "CCI information — distributor pricing / RPM allegation",
    forum: "CCI, New Delhi", forumType: "CCI", city: "New Delhi", matterType: "Competition",
    stage: "DG investigation", nextHearing: inDays(16), limitationDate: inDays(12),
    limitationNote: "Reply to DG notice due; non-response invites adverse inference.",
    exposureINR: 75_00_00_000, businessUnit: "Sales", ownerName: "Rohan Mehta",
    firmName: "AZB & Partners", partnerName: "V. Menon", status: "Active",
    materiality: "material", relatedGroup: null, lastCounselUpdate: inDays(-3),
    counselUpdateNote: "DG sought vertical-agreement documents; privilege review underway.",
  },
  {
    id: "m-cons-01", cnr: "NCDRC-CC-003310-2025", title: "Product liability — National Consumer Commission",
    forum: "NCDRC, New Delhi", forumType: "NCDRC", city: "New Delhi", matterType: "Consumer",
    stage: "Evidence", nextHearing: inDays(3), limitationDate: null,
    exposureINR: 2_40_00_000, businessUnit: "Quality", ownerName: "Priya Nair",
    firmName: "In-house + local counsel", partnerName: "—", status: "Active",
    materiality: "watch", relatedGroup: "consumer-batch", lastCounselUpdate: inDays(-4),
    counselUpdateNote: "Complainant's expert affidavit filed; our rebuttal expert to be identified.",
  },
  {
    id: "m-cons-02", cnr: "SCDRC-MH-CC-00781-2025", title: "Service deficiency — State Commission (Maharashtra)",
    forum: "State Commission, Mumbai", forumType: "SCDRC", city: "Mumbai", matterType: "Consumer",
    stage: "Arguments", nextHearing: inDays(11), limitationDate: null,
    exposureINR: 38_00_000, businessUnit: "Customer Care", ownerName: "Anjali Rao",
    firmName: "In-house + local counsel", partnerName: "—", status: "Active",
    materiality: "immaterial", relatedGroup: "consumer-batch", lastCounselUpdate: inDays(-8),
    counselUpdateNote: "Matter part-heard; likely order next date.",
  },
  {
    id: "m-cheque-01", cnr: "MMCT-ND-CC-55120-2025", title: "Cheque dishonour — distributor Skyline Traders",
    forum: "Magistrate Court, New Delhi", forumType: "MAGISTRATE", city: "New Delhi", matterType: "S.138 NI Act",
    stage: "Summons issued", nextHearing: inDays(7), limitationDate: null,
    exposureINR: 1_15_00_000, businessUnit: "Finance", ownerName: "Vikram Shah",
    firmName: "In-house", partnerName: "—", status: "Active",
    materiality: "immaterial", relatedGroup: "cheque-batch", lastCounselUpdate: inDays(-5),
    counselUpdateNote: "Accused appeared; plea recorded, matter for evidence.",
  },
  {
    id: "m-tax-01", cnr: "CESTAT-ND-ST-00421-2025", title: "Indirect-tax demand — CESTAT appeal",
    forum: "CESTAT, New Delhi", forumType: "CESTAT", city: "New Delhi", matterType: "Tax",
    stage: "Appeal admitted", nextHearing: inDays(21), limitationDate: inDays(6),
    limitationNote: "Pre-deposit / rejoinder deadline — missing it risks dismissal.",
    exposureINR: 63_00_00_000, businessUnit: "Finance", ownerName: "Vikram Shah",
    firmName: "Lakshmikumaran & Sridharan", partnerName: "R. Subramaniam", status: "Active",
    materiality: "material", relatedGroup: null, lastCounselUpdate: inDays(-7),
    counselUpdateNote: "Tribunal admitted appeal; pre-deposit verified, rejoinder to be filed.",
  },
  {
    id: "m-lab-01", cnr: "ITBLR-ID-00219-2025", title: "Contract-labour dispute — Industrial Tribunal (Bengaluru)",
    forum: "Industrial Tribunal, Bengaluru", forumType: "TRIBUNAL", city: "Bengaluru", matterType: "Labour",
    stage: "Conciliation failed", nextHearing: inDays(14), limitationDate: null,
    exposureINR: 4_20_00_000, businessUnit: "HR / Plant Ops", ownerName: "Meera Krishnan",
    firmName: "Local counsel", partnerName: "—", status: "Active",
    materiality: "watch", relatedGroup: null, lastCounselUpdate: inDays(-9),
    counselUpdateNote: "Reference received; written statement to be filed.",
  },
  {
    id: "m-cheque-02", cnr: "MMCT-MH-CC-61144-2025", title: "Cheque dishonour — vendor Apex Logistics",
    forum: "Magistrate Court, Mumbai", forumType: "MAGISTRATE", city: "Mumbai", matterType: "S.138 NI Act",
    stage: "Pre-summons", nextHearing: inDays(19), limitationDate: null,
    exposureINR: 72_00_000, businessUnit: "Finance", ownerName: "Vikram Shah",
    firmName: "In-house", partnerName: "—", status: "Active",
    materiality: "immaterial", relatedGroup: "cheque-batch", lastCounselUpdate: inDays(-11),
    counselUpdateNote: "Complaint filed; awaiting cognizance.",
  },
  {
    id: "m-cons-03", cnr: "DCDRC-KA-CC-00934-2025", title: "Warranty dispute — District Commission (Bengaluru)",
    forum: "District Commission, Bengaluru", forumType: "DCDRC", city: "Bengaluru", matterType: "Consumer",
    stage: "Notice stage", nextHearing: inDays(23), limitationDate: null,
    exposureINR: 9_50_000, businessUnit: "Customer Care", ownerName: "Meera Krishnan",
    firmName: "In-house", partnerName: "—", status: "Active",
    materiality: "immaterial", relatedGroup: "consumer-batch", lastCounselUpdate: inDays(-13),
    counselUpdateNote: "Appearance filed; version to be submitted.",
  },
  {
    id: "m-arb-01", cnr: "ARB-MUM-000077-2026", title: "Supply-contract arbitration — Meridian Chemicals",
    forum: "Arbitral Tribunal, Mumbai", forumType: "ARBITRATION", city: "Mumbai", matterType: "Commercial / Arbitration",
    stage: "Statement of claim", nextHearing: inDays(28), limitationDate: inDays(18),
    limitationNote: "Statement of defence deadline set by tribunal.",
    exposureINR: 31_00_00_000, businessUnit: "Procurement", ownerName: "Priya Nair",
    firmName: "JSA", partnerName: "K. Banerjee", status: "Active",
    materiality: "material", relatedGroup: null, lastCounselUpdate: inDays(-10),
    counselUpdateNote: "Tribunal constituted; SoC received, SoD due.",
  },
];

// ── inbound notices (the mailroom-to-matter pipeline) ────────────────
// receivedDate + type → statutory replyBy is computed by replyByFor().
export const INBOUND_NOTICES = [
  {
    id: "n-01", ref: "NTC-2026-0098", type: "S138_NI_ACT", issuer: "Skyline Traders (through counsel)",
    subject: "Statutory demand — dishonour of cheque no. 004512 for ₹1.15 Cr",
    forum: "Pre-litigation (Magistrate, New Delhi)", receivedDate: inDays(-13), exposureINR: 1_15_00_000,
    businessUnit: "Finance", affectedEntity: "North DC — Delhi", internalOwner: "Vikram Shah (Finance Controller)",
    externalCounsel: "In-house litigation", routing: "both", stage: "Response drafted",
    escalated: true, promotedMatterId: "m-cheque-01",
  },
  {
    id: "n-02", ref: "NTC-2026-0101", type: "GST_SCN", issuer: "Office of the Commissioner, CGST Mumbai",
    subject: "Show-cause notice (DRC-01) — ITC mismatch, FY 2023-24",
    forum: "CGST Mumbai", receivedDate: inDays(-26), exposureINR: 8_90_00_000,
    businessUnit: "Finance / Indirect Tax", affectedEntity: "Maharashtra GSTIN", internalOwner: "Vikram Shah (Finance Controller)",
    externalCounsel: "Lakshmikumaran & Sridharan — R. Subramaniam", routing: "both", stage: "Counsel engaged",
    escalated: true, promotedMatterId: null,
  },
  {
    id: "n-03", ref: "NTC-2026-0104", type: "SEBI_SCN", issuer: "SEBI — Corporation Finance Dept",
    subject: "Show-cause — adequacy of Reg 30 material-event disclosure",
    forum: "SEBI, Mumbai", receivedDate: inDays(-9), exposureINR: 50_00_00_000,
    businessUnit: "Secretarial", affectedEntity: "Listed entity", internalOwner: "Rohan Mehta (Company Secretary)",
    externalCounsel: "Shardul Amarchand Mangaldas — N. Khaitan", routing: "both", stage: "Reply in review",
    escalated: true, promotedMatterId: "m-sebi-01",
  },
  {
    id: "n-04", ref: "NTC-2026-0107", type: "CONSUMER", issuer: "District Consumer Commission, Bengaluru",
    subject: "Notice of complaint — warranty / service deficiency",
    forum: "DCDRC Bengaluru", receivedDate: inDays(-24), exposureINR: 9_50_000,
    businessUnit: "Customer Care", affectedEntity: "South service hub", internalOwner: "Meera Krishnan (Head, Customer Care)",
    externalCounsel: "In-house", routing: "both", stage: "Version filed",
    escalated: false, promotedMatterId: "m-cons-03",
  },
  {
    id: "n-05", ref: "NTC-2026-0112", type: "LEGAL_DEMAND", issuer: "Greywood IP LLP (for a third party)",
    subject: "Cease-and-desist — alleged trademark infringement 'ProMax'",
    forum: "Pre-litigation", receivedDate: inDays(-2), exposureINR: 0,
    businessUnit: "Marketing / Brand", affectedEntity: "Brand — ProMax", internalOwner: "Anjali Rao (Brand Counsel)",
    externalCounsel: "Cyril Amarchand Mangaldas — S. Iyer", routing: "both", stage: "Under review",
    escalated: false, promotedMatterId: null,
  },
  {
    id: "n-06", ref: "NTC-2026-0115", type: "CCI", issuer: "Competition Commission of India (DG office)",
    subject: "Notice seeking information — distributor agreements (RPM inquiry)",
    forum: "CCI, New Delhi", receivedDate: inDays(-5), exposureINR: 75_00_00_000,
    businessUnit: "Sales", affectedEntity: "Distribution network", internalOwner: "Rohan Mehta (Company Secretary)",
    externalCounsel: "AZB & Partners — V. Menon", routing: "both", stage: "Collating documents",
    escalated: true, promotedMatterId: "m-cci-01",
  },
  {
    id: "n-07", ref: "NTC-2026-0119", type: "LABOUR", issuer: "Labour Commissioner, Karnataka",
    subject: "Notice of conciliation failure / reference — contract labour",
    forum: "Industrial Tribunal, Bengaluru", receivedDate: inDays(-11), exposureINR: 4_20_00_000,
    businessUnit: "HR / Plant Ops", affectedEntity: "Bengaluru plant", internalOwner: "Meera Krishnan (Head, Customer Care)",
    externalCounsel: "Local counsel", routing: "both", stage: "Written statement due",
    escalated: false, promotedMatterId: "m-lab-01",
  },
  {
    id: "n-08", ref: "NTC-2026-0123", type: "INCOME_TAX", issuer: "Assessing Officer, Circle 4(1)",
    subject: "Notice u/s 142(1) — documents for scrutiny assessment AY 2024-25",
    forum: "Income-tax Dept", receivedDate: inDays(-1), exposureINR: 22_00_00_000,
    businessUnit: "Finance / Direct Tax", affectedEntity: "Corporate", internalOwner: "Vikram Shah (Finance Controller)",
    externalCounsel: "Pending assignment", routing: "internal", stage: "Triage",
    escalated: false, promotedMatterId: null,
  },
  {
    id: "n-09", ref: "NTC-2026-0127", type: "LEGAL_METROLOGY", issuer: "Controller of Legal Metrology, Pune",
    subject: "Notice — declaration / net-quantity discrepancy on pre-packaged SKUs",
    forum: "Legal Metrology Dept, Maharashtra", receivedDate: inDays(-4), exposureINR: 6_00_000,
    businessUnit: "Packaging / Plant Ops", affectedEntity: "Pune depot", internalOwner: "Meera Krishnan (Head, Customer Care)",
    externalCounsel: "Local counsel", routing: "both", stage: "Field-captured → triage",
    escalated: true, promotedMatterId: null, capturedViaMobile: true,
  },
  {
    id: "n-10", ref: "NTC-2026-0131", type: "FSSAI", issuer: "Designated Officer, FSSAI — Guwahati",
    subject: "Improvement notice — labelling non-compliance at manufacturing unit",
    forum: "FSSAI, Assam", receivedDate: inDays(-6), exposureINR: 12_00_000,
    businessUnit: "Quality / Plant Ops", affectedEntity: "Guwahati plant", internalOwner: "Priya Nair (Head, Quality)",
    externalCounsel: "Local counsel", routing: "both", stage: "Response drafted",
    escalated: false, promotedMatterId: null, capturedViaMobile: true,
  },
  {
    id: "n-11", ref: "NTC-2026-0134", type: "POLLUTION", issuer: "State Pollution Control Board, Tamil Nadu",
    subject: "Show-cause — effluent parameter exceedance at plant",
    forum: "TNPCB", receivedDate: inDays(-3), exposureINR: 45_00_000,
    businessUnit: "EHS / Plant Ops", affectedEntity: "Hosur plant", internalOwner: "Priya Nair (Head, Quality)",
    externalCounsel: "Environmental counsel — pending", routing: "both", stage: "Under review",
    escalated: true, promotedMatterId: null, capturedViaMobile: false,
  },
];

/** The statutory reply-by date for a notice (received + window). */
export function replyByFor(notice) {
  const w = statutoryWindow(notice.type);
  return new Date(new Date(notice.receivedDate).getTime() + w.days * DAY).toISOString();
}

// ── portfolio aggregation ────────────────────────────────────────────
export function portfolioStats(matters = LITIGATION_MATTERS, notices = INBOUND_NOTICES) {
  const totalExposure = matters.reduce((a, m) => a + (m.exposureINR || 0), 0);
  const hearings7 = matters.filter((m) => { const d = daysUntil(m.nextHearing); return d != null && d >= 0 && d <= 7; }).length;
  const limitationAtRisk = matters.filter((m) => { const d = daysUntil(m.limitationDate); return d != null && d <= 7; }).length;
  const noticesDue7 = notices.filter((n) => { const d = daysUntil(replyByFor(n)); return d != null && d <= 7; }).length;
  const noticesOverdue = notices.filter((n) => daysUntil(replyByFor(n)) < 0).length;
  const material = matters.filter((m) => m.materiality === "material").length;
  return {
    liveMatters: matters.length, totalExposure, hearings7, limitationAtRisk,
    noticesDue7, noticesOverdue, material,
    byForum: groupCount(matters, "forumType"), byBU: groupCount(matters, "businessUnit"),
  };
}
function groupCount(rows, key) {
  const m = {};
  for (const r of rows) m[r[key]] = (m[r[key]] || 0) + 1;
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
}

/** Upcoming hearings sorted by date, with days-until. */
export function hearingCalendar(matters = LITIGATION_MATTERS) {
  return matters
    .map((m) => ({ ...m, days: daysUntil(m.nextHearing) }))
    .filter((m) => m.days != null)
    .sort((a, b) => a.days - b.days);
}

// ── SEBI LODR Reg 30 disclosure radar ────────────────────────────────
// Materiality turns on (a) a single matter's exposure crossing the
// board-approved threshold, or (b) a GROUP of related matters aggregating
// past it. Default threshold models the lower-of 2%-of-turnover / ₹X test
// as a flat rupee line for the demo.
export const DISCLOSURE_THRESHOLD_INR = 25_00_00_000; // ₹25 Cr demo threshold

export function disclosureRadar(matters = LITIGATION_MATTERS, threshold = DISCLOSURE_THRESHOLD_INR) {
  // Individually material matters.
  const individuallyMaterial = matters
    .filter((m) => (m.exposureINR || 0) >= threshold)
    .map((m) => ({ ...m, reason: "single-matter exposure ≥ threshold" }));

  // Related-group aggregation.
  const groups = {};
  for (const m of matters) {
    if (!m.relatedGroup) continue;
    (groups[m.relatedGroup] ||= []).push(m);
  }
  const aggregated = Object.entries(groups)
    .map(([group, ms]) => ({ group, matters: ms, total: ms.reduce((a, m) => a + (m.exposureINR || 0), 0) }))
    .filter((g) => g.total >= threshold && g.matters.length > 1)
    .map((g) => ({ ...g, reason: "aggregated related matters ≥ threshold" }));

  const triggered = individuallyMaterial.length > 0 || aggregated.length > 0;
  return { threshold, triggered, individuallyMaterial, aggregated };
}

/** Outside-counsel scorecard rows (responsiveness = recency of last update). */
export function counselScorecard(matters = LITIGATION_MATTERS) {
  const firms = {};
  for (const m of matters) {
    const f = m.firmName || "Unassigned";
    (firms[f] ||= { firm: f, matters: 0, exposure: 0, lastUpdateDays: Infinity, partners: new Set() });
    firms[f].matters += 1;
    firms[f].exposure += m.exposureINR || 0;
    if (m.partnerName && m.partnerName !== "—") firms[f].partners.add(m.partnerName);
    const d = m.lastCounselUpdate ? Math.abs(daysUntil(m.lastCounselUpdate)) : Infinity;
    firms[f].lastUpdateDays = Math.min(firms[f].lastUpdateDays, d);
  }
  return Object.values(firms)
    .map((f) => ({ ...f, partners: [...f.partners], responsiveness: f.lastUpdateDays <= 3 ? "high" : f.lastUpdateDays <= 7 ? "medium" : "low" }))
    .sort((a, b) => b.exposure - a.exposure);
}

// ── Contingent-liability classification (Ind AS 37) ──────────────────
// Every dispute is bucketed Probable / Possible / Remote — the input a
// listed company needs for quarterly SEBI disclosure and the statutory
// audit's contingent-liability schedule (the "₹450+ Cr contingent
// liabilities" line in a consumer-company balance sheet).
//   • PROBABLE → outflow likely → PROVIDE (a reserve is recognised).
//   • POSSIBLE → not probable but not remote → DISCLOSE as a contingent
//     liability (no provision).
//   • REMOTE  → ignore (neither provide nor disclose).
// Per-matter assessment is counsel's call; the override map models that
// judgement, falling back to a deterministic rule from materiality.
const PROVISION_OVERRIDE = {
  "m-ibc-01": "possible", "m-sebi-01": "possible", "m-writ-01": "possible",
  "m-cci-01": "possible", "m-cons-01": "probable", "m-cheque-01": "probable",
  "m-tax-01": "probable", "m-lab-01": "possible", "m-arb-01": "possible",
  "m-cons-02": "remote", "m-cheque-02": "probable", "m-cons-03": "remote",
};
// Fraction of exposure recognised as a reserve when PROBABLE (counsel's
// best estimate; demo heuristic).
const PROVISION_RATE = 0.6;

export function classifyProvision(matter) {
  const bucket = PROVISION_OVERRIDE[matter.id]
    || (matter.materiality === "material" ? "possible" : matter.materiality === "watch" ? "possible" : "remote");
  const exposure = matter.exposureINR || 0;
  const provisionAmount = bucket === "probable" ? Math.round(exposure * PROVISION_RATE) : 0;
  return { bucket, exposure, provisionAmount };
}

export const PROVISION_LABEL = {
  probable: "Probable — provided", possible: "Possible — disclosed", remote: "Remote — not disclosed",
};

/** Ind AS 37 roll-up for the audit / SEBI contingent-liability schedule. */
export function contingentLiability(matters = LITIGATION_MATTERS) {
  const rows = matters.map((m) => ({ ...m, ...classifyProvision(m) }));
  const by = (b) => rows.filter((r) => r.bucket === b);
  const sum = (rs, k) => rs.reduce((a, r) => a + (r[k] || 0), 0);
  const probable = by("probable"), possible = by("possible"), remote = by("remote");
  return {
    rows,
    buckets: {
      probable: { matters: probable, exposure: sum(probable, "exposure"), provision: sum(probable, "provisionAmount") },
      possible: { matters: possible, exposure: sum(possible, "exposure"), provision: 0 },
      remote: { matters: remote, exposure: sum(remote, "exposure"), provision: 0 },
    },
    // What the balance sheet shows: provision recognised + contingent
    // liability disclosed (possible + the unprovided part of probable).
    totalProvision: sum(probable, "provisionAmount"),
    contingentDisclosed: sum(possible, "exposure") + (sum(probable, "exposure") - sum(probable, "provisionAmount")),
  };
}

// ── Court & tribunal data sources (integration status) ───────────────
// Models the e-Courts / NJDG / tribunal feeds AEGIS syncs. In production
// this is a CourtDataClient over a commercial aggregator (mock→real, same
// pattern as the M365 factory). Here it drives the "Sync cause lists"
// demo action.
export const COURT_SOURCES = [
  { id: "ecourts", label: "e-Courts (District)", forums: ["MAGISTRATE", "DCDRC"], status: "connected", coverage: "Cause lists, case status, orders" },
  { id: "njdg-hc", label: "High Courts / NJDG", forums: ["HIGH_COURT"], status: "connected", coverage: "Cause lists, orders" },
  { id: "nclt", label: "NCLT / NCLAT", forums: ["NCLT"], status: "connected", coverage: "Cause lists, orders" },
  { id: "sat", label: "SAT", forums: ["SAT"], status: "connected", coverage: "Daily board" },
  { id: "consumer", label: "NCDRC / State Commissions", forums: ["NCDRC", "SCDRC"], status: "connected", coverage: "Cause lists" },
  { id: "tax", label: "CESTAT / ITAT", forums: ["CESTAT"], status: "connected", coverage: "Cause lists, orders" },
  { id: "cci", label: "CCI", forums: ["CCI"], status: "manual", coverage: "Manual docket (no public API)" },
];

// Pre-defined "sync deltas" so the demo's "Sync cause lists" surfaces
// tangible, deterministic updates (a real sync reconciles the aggregator
// feed against the portfolio). Keyed by matter id.
export const SYNC_DELTAS = {
  "m-ibc-01": { newHearingDays: 7, order: { date: "today", kind: "Interim order", summary: "NCLT fixed next date; directed exchange of pleadings." } },
  "m-sebi-01": { newHearingDays: 2, order: { date: "today", kind: "Daily board", summary: "SAT listed at item 14 for final arguments." } },
  "m-cci-01": { newHearingDays: 14, order: null },
  "m-tax-01": { newHearingDays: 19, order: { date: "today", kind: "Order", summary: "CESTAT recorded pre-deposit compliance; rejoinder due." } },
};

/** One court-data sync pass → the tangible result the demo shows. */
export function runCourtSync(matters = LITIGATION_MATTERS) {
  const updatedDates = [];
  const newOrders = [];
  for (const m of matters) {
    const d = SYNC_DELTAS[m.id];
    if (!d) continue;
    if (typeof d.newHearingDays === "number") updatedDates.push({ id: m.id, title: m.title, nextHearing: inDays(d.newHearingDays) });
    if (d.order) newOrders.push({ id: m.id, title: m.title, forum: m.forum, ...d.order });
  }
  return { syncedAt: new Date().toISOString(), updatedDates, newOrders, sourcesPolled: COURT_SOURCES.filter((s) => s.status === "connected").length };
}

// ── IP enforcement & brand protection ────────────────────────────────
// John Doe / injunction matters, e-commerce takedowns, and raid tracking —
// the rapid-response surface a consumer brand needs.
export const IP_ENFORCEMENT = {
  actions: [
    { id: "ip-jd-01", kind: "John Doe order", brand: "ProMax", forum: "Delhi High Court", status: "Order obtained", filedAt: inDays(-21), note: "Ex-parte John Doe + Ashok Kumar order against unknown counterfeiters; dynamic injunction covers rogue sites.", exposure: "Brand dilution" },
    { id: "ip-inj-01", kind: "Injunction", brand: "HerbaPure", forum: "Bombay High Court", status: "Interim granted", filedAt: inDays(-9), note: "Interim injunction restraining a deceptively similar mark; next date for confirmation.", exposure: "Passing-off" },
    { id: "ip-inj-02", kind: "Injunction (filing)", brand: "ProMax", forum: "Madras High Court", status: "Drafting", filedAt: inDays(-2), note: "Urgent filing against a copycat packaging trade-dress in TN market.", exposure: "Trade dress" },
  ],
  takedowns: [
    { id: "td-01", platform: "Amazon", target: "12 counterfeit 'ProMax' listings", status: "Removed", requestedAt: inDays(-6), resolvedAt: inDays(-4), basis: "Brand Registry + John Doe order" },
    { id: "td-02", platform: "Flipkart", target: "5 counterfeit listings", status: "Removed", requestedAt: inDays(-5), resolvedAt: inDays(-3), basis: "IP complaint" },
    { id: "td-03", platform: "Meesho", target: "9 counterfeit listings", status: "In progress", requestedAt: inDays(-1), resolvedAt: null, basis: "John Doe order" },
    { id: "td-04", platform: "Instagram", target: "Defamatory reel + impersonation handle", status: "Escalated", requestedAt: inDays(-2), resolvedAt: null, basis: "IT Rules 2021 — grievance officer" },
    { id: "td-05", platform: "YouTube", target: "Misleading 'exposé' video", status: "Counter-noticed", requestedAt: inDays(-8), resolvedAt: null, basis: "Defamation / trademark" },
  ],
  raids: [
    { id: "rd-01", location: "Bhiwandi, MH", status: "Executed", date: inDays(-12), note: "Local commissioner raid; 3,400 counterfeit units seized under the John Doe order.", seized: "3,400 units" },
    { id: "rd-02", location: "Sivakasi, TN", status: "Scheduled", date: inDays(4), note: "Raid pending with court-appointed commissioner.", seized: "—" },
  ],
};

export function ipEnforcementStats() {
  const td = IP_ENFORCEMENT.takedowns;
  const removed = td.filter((t) => t.status === "Removed");
  const avgTurnaround = removed.length
    ? Math.round(removed.reduce((a, t) => a + (new Date(t.resolvedAt) - new Date(t.requestedAt)) / 86_400_000, 0) / removed.length)
    : null;
  return {
    actions: IP_ENFORCEMENT.actions.length,
    takedownsTotal: td.length,
    takedownsRemoved: removed.length,
    takedownsOpen: td.filter((t) => !t.resolvedAt).length,
    avgTurnaroundDays: avgTurnaround,
    raids: IP_ENFORCEMENT.raids.length,
  };
}

// ── Response playbooks (pre-approved templates) ──────────────────────
// Routine, low-value notices are resolved in-house from a pre-approved
// template that the AI tailors — so junior in-house counsel close
// 70-80% of them without an external law firm.
export const RESPONSE_PLAYBOOKS = [
  {
    id: "pb-consumer", title: "Consumer complaint — first response", tier: "Routine",
    appliesTo: ["CONSUMER"], resolutionRate: 0.82, approvedBy: "GC office",
    body: "Without admission of liability, the Company acknowledges the complaint bearing no. {{ref}} and is examining the concern raised regarding {{subject}}. The Company reserves all rights and contentions. A detailed response / resolution will be provided within the statutory timeline. The Company remains committed to fair resolution and may offer {{remedy}} on a goodwill basis, without precedent.",
  },
  {
    id: "pb-138", title: "§138 demand — rights-reserving reply", tier: "Routine",
    appliesTo: ["S138_NI_ACT", "LEGAL_DEMAND"], resolutionRate: 0.70, approvedBy: "GC office",
    body: "This is in reply to your notice dated {{date}}. The contents are denied save as expressly admitted. The dishonour, if any, is disputed and/or arises from {{reason}}. Your client is put to strict proof. This reply is without prejudice to the Company's rights and contentions, all of which are expressly reserved. Any coercive step will be defended at your client's risk as to costs.",
  },
  {
    id: "pb-cnd", title: "Cease-and-desist — holding reply", tier: "Standard",
    appliesTo: ["LEGAL_DEMAND"], resolutionRate: 0.60, approvedBy: "Brand counsel",
    body: "We write on behalf of the Company in response to your communication dated {{date}}. The allegations are denied in entirety. The Company's use of {{mark}} is bona fide and lawful. Your client is called upon to withdraw the unwarranted threats, failing which the Company reserves its right to seek relief including under the groundless-threats provisions. All rights reserved.",
  },
  {
    id: "pb-fssai", title: "FSSAI improvement notice — compliance response", tier: "Routine",
    appliesTo: ["FSSAI"], resolutionRate: 0.75, approvedBy: "Quality + GC office",
    body: "The Company acknowledges improvement notice no. {{ref}} dated {{date}} concerning {{subject}} at {{location}}. The Company has initiated corrective action: {{corrective}}. Evidence of compliance (CAPA report, photographs, revised labels) is enclosed / will be furnished within the time granted. The Company is committed to full compliance with the FSS Act and Regulations.",
  },
  {
    id: "pb-lm", title: "Legal Metrology — compounding response", tier: "Routine",
    appliesTo: ["LEGAL_METROLOGY"], resolutionRate: 0.78, approvedBy: "Packaging + GC office",
    body: "With reference to notice no. {{ref}} dated {{date}} under the Legal Metrology Act, 2009 regarding {{subject}} at {{location}}, the Company submits that the discrepancy, if any, was inadvertent and has been rectified. Without admission, the Company is willing to have the matter compounded under the Act and requests the quantum be intimated. All rights reserved.",
  },
];

export function playbookStats() {
  const avg = RESPONSE_PLAYBOOKS.reduce((a, p) => a + p.resolutionRate, 0) / RESPONSE_PLAYBOOKS.length;
  return {
    templates: RESPONSE_PLAYBOOKS.length,
    avgResolution: Math.round(avg * 100),
    // Illustrative external-fee avoidance for routine matters handled in-house.
    estAnnualSaving: 1_80_00_000,
  };
}

// ── Counsel spend, budget & invoices (outside-counsel management) ────
// Per-matter budget vs actual + invoice approval — the operational edge
// incumbents (Provakil/Legistify/Komlit) lead with. Feeds the Ind AS 37
// accrual picture. Amounts are illustrative demo data.
const MATTER_SPEND = {
  "m-ibc-01": { budget: 85_00_000, billed: 72_00_000, paid: 60_00_000 },
  "m-sebi-01": { budget: 60_00_000, billed: 71_00_000, paid: 55_00_000 }, // over budget
  "m-writ-01": { budget: 25_00_000, billed: 18_50_000, paid: 18_50_000 },
  "m-cci-01": { budget: 90_00_000, billed: 44_00_000, paid: 30_00_000 },
  "m-tax-01": { budget: 40_00_000, billed: 47_50_000, paid: 40_00_000 }, // over budget
  "m-arb-01": { budget: 55_00_000, billed: 22_00_000, paid: 12_00_000 },
  "m-lab-01": { budget: 12_00_000, billed: 9_00_000, paid: 9_00_000 },
  "m-cons-01": { budget: 8_00_000, billed: 6_50_000, paid: 5_00_000 },
};

export const INVOICES = [
  { id: "INV-2041", firm: "Trilegal", matterId: "m-ibc-01", period: "Nov 2026", amountINR: 18_00_000, status: "approved", submitted: inDays(-18) },
  { id: "INV-2042", firm: "Shardul Amarchand Mangaldas", matterId: "m-sebi-01", period: "Nov 2026", amountINR: 22_00_000, status: "pending", submitted: inDays(-4), flags: ["over-budget"] },
  { id: "INV-2043", firm: "AZB & Partners", matterId: "m-cci-01", period: "Nov 2026", amountINR: 14_00_000, status: "pending", submitted: inDays(-2) },
  { id: "INV-2044", firm: "Lakshmikumaran & Sridharan", matterId: "m-tax-01", period: "Oct 2026", amountINR: 9_50_000, status: "pending", submitted: inDays(-6), flags: ["over-budget"] },
  { id: "INV-2045", firm: "Cyril Amarchand Mangaldas", matterId: "m-writ-01", period: "Oct 2026", amountINR: 7_50_000, status: "approved", submitted: inDays(-25) },
  { id: "INV-2046", firm: "JSA", matterId: "m-arb-01", period: "Nov 2026", amountINR: 10_00_000, status: "paid", submitted: inDays(-30) },
  { id: "INV-2047", firm: "Trilegal", matterId: "m-ibc-01", period: "Oct 2026", amountINR: 12_00_000, status: "paid", submitted: inDays(-40) },
  { id: "INV-2048", firm: "AZB & Partners", matterId: "m-cci-01", period: "Oct 2026", amountINR: 16_00_000, status: "approved", submitted: inDays(-33) },
];

export function litigationSpend(matters = LITIGATION_MATTERS) {
  const rows = matters
    .filter((m) => MATTER_SPEND[m.id])
    .map((m) => {
      const s = MATTER_SPEND[m.id];
      const overrun = s.billed > s.budget;
      return { id: m.id, title: m.title, firm: m.firmName, ...s, utilization: s.budget ? s.billed / s.budget : 0, overrun, variance: s.budget - s.billed };
    })
    .sort((a, b) => b.billed - a.billed);
  const totalBudget = rows.reduce((a, r) => a + r.budget, 0);
  const totalBilled = rows.reduce((a, r) => a + r.billed, 0);
  const totalPaid = rows.reduce((a, r) => a + r.paid, 0);
  return { rows, totalBudget, totalBilled, totalPaid, overBudget: rows.filter((r) => r.overrun).length, pendingApproval: INVOICES.filter((i) => i.status === "pending").length, pendingValue: INVOICES.filter((i) => i.status === "pending").reduce((a, i) => a + i.amountINR, 0) };
}

// ── Outside-counsel performance analytics (win-rate, cost, speed) ────
// Firm-level outcome data — what GCs rationalize panels on. Incumbents
// advertise this; we add it on top of our responsiveness scorecard.
const FIRM_OUTCOMES = {
  "Trilegal": { won: 7, lost: 2, settled: 3, avgDisposalDays: 410, satisfaction: 4.4 },
  "Shardul Amarchand Mangaldas": { won: 9, lost: 1, settled: 2, avgDisposalDays: 365, satisfaction: 4.6 },
  "Cyril Amarchand Mangaldas": { won: 6, lost: 3, settled: 4, avgDisposalDays: 450, satisfaction: 4.2 },
  "AZB & Partners": { won: 8, lost: 2, settled: 1, avgDisposalDays: 520, satisfaction: 4.3 },
  "Lakshmikumaran & Sridharan": { won: 11, lost: 2, settled: 2, avgDisposalDays: 300, satisfaction: 4.5 },
  "JSA": { won: 5, lost: 2, settled: 3, avgDisposalDays: 480, satisfaction: 4.1 },
};

export function counselPerformance(matters = LITIGATION_MATTERS) {
  const base = counselScorecard(matters);
  const spend = litigationSpend(matters);
  const spendByFirm = {};
  for (const r of spend.rows) spendByFirm[r.firm] = (spendByFirm[r.firm] || 0) + r.billed;
  return base
    .filter((f) => FIRM_OUTCOMES[f.firm])
    .map((f) => {
      const o = FIRM_OUTCOMES[f.firm];
      const total = o.won + o.lost + o.settled;
      const winRate = total ? (o.won + o.settled * 0.5) / total : null;
      const billed = spendByFirm[f.firm] || 0;
      return { ...f, won: o.won, lost: o.lost, settled: o.settled, total, winRate, avgDisposalDays: o.avgDisposalDays, satisfaction: o.satisfaction, billed, costPerMatter: f.matters ? Math.round(billed / f.matters) : 0 };
    })
    .sort((a, b) => (b.winRate ?? 0) - (a.winRate ?? 0));
}

// ── Live portal monitoring (GST / e-way bill / income-tax / MCA) ─────
// Automated watchers that poll the government portals and surface a notice
// the day it lands — the "never miss a notice, even the ones nobody
// forwarded" layer. Production: a PortalMonitorClient over a GSP (GST
// Suvidha Provider) / NIC e-way-bill API / income-tax e-Proceedings, on a
// scheduled worker (same mock→real pattern as eCourts/M365). The detected
// notices flow into the inbound-notice board with their statutory clocks.
export const PORTAL_FEEDS = [
  { id: "gst", label: "GST portal (GSTN)", status: "connected", lastChecked: inDays(0), newCount: 1, scope: "Maharashtra GSTIN 27AABCM••••1Z5", coverage: "Notices, orders, returns status, e-way bills" },
  { id: "eway", label: "E-way bill system (NIC)", status: "connected", lastChecked: inDays(0), newCount: 1, scope: "All GSTINs", coverage: "E-way bills raised on us" },
  { id: "incometax", label: "Income-tax e-Proceedings", status: "connected", lastChecked: inDays(0), newCount: 1, scope: "Corporate PAN", coverage: "Notices u/s 142(1)/143(2)/148, intimations" },
  { id: "mca", label: "MCA / ROC", status: "connected", lastChecked: inDays(-1), newCount: 0, scope: "CIN", coverage: "ROC notices, filing status" },
  { id: "icegate", label: "ICEGATE (Customs)", status: "manual", lastChecked: null, newCount: 0, scope: "IEC", coverage: "Customs / DRI notices" },
];

export const GST_PORTAL_NOTICES = [
  { id: "gstn-asmt10", form: "Form GST ASMT-10", title: "Scrutiny of returns, FY 2025-26", ref: "ZD271126041832K", issued: inDays(-6), amountINR: 1_84_320, reason: "ITC claimed in GSTR-3B is more than GSTR-2B", replyBy: inDays(24), gstin: "Maharashtra", status: "new", owner: "Vikram Shah (Finance)" },
  { id: "gstn-drc01", form: "Form GST DRC-01", title: "Show-cause — excess ITC availed, FY 2023-24", ref: "ZD271026019044T", issued: inDays(-26), amountINR: 8_90_00_000, reason: "ITC mismatch u/s 16", replyBy: inDays(4), gstin: "Maharashtra", status: "in-progress", owner: "Vikram Shah (Finance)" },
];

export const INCOME_TAX_NOTICES = [
  { id: "it-142", form: "Notice u/s 142(1)", title: "Documents for scrutiny assessment, AY 2024-25", ref: "ITBA/AST/142(1)/2026-27", issued: inDays(-1), amountINR: 22_00_00_000, replyBy: inDays(29), status: "new", owner: "Vikram Shah (Finance)" },
];

export const EWAY_BILLS = [
  { supplier: "Nimbus Traders Pvt Ltd", number: "HSZ/LRA/6683/473", date: inDays(-4), amountINR: 26_04_364, booked: true },
  { supplier: "Nimbus Traders Pvt Ltd", number: "FPM/GDV/9428/178", date: inDays(-4), amountINR: 13_06_198, booked: true },
  { supplier: "Nimbus Traders Pvt Ltd", number: "GUY/LJB/4621/172", date: inDays(-3), amountINR: 45_41_418, booked: false },
  { supplier: "Apex Logistics", number: "QRT/MNB/1192/805", date: inDays(-2), amountINR: 8_72_050, booked: true },
  { supplier: "Skyline Distributors", number: "KLD/WSX/3340/661", date: inDays(-1), amountINR: 18_33_900, booked: false },
];

export function monitoringStats() {
  const gstDue = GST_PORTAL_NOTICES.concat(INCOME_TAX_NOTICES).filter((n) => { const d = daysUntil(n.replyBy); return d != null && d <= 7; }).length;
  const newNotices = GST_PORTAL_NOTICES.concat(INCOME_TAX_NOTICES).filter((n) => n.status === "new").length;
  const unbooked = EWAY_BILLS.filter((b) => !b.booked).length;
  return {
    connected: PORTAL_FEEDS.filter((f) => f.status === "connected").length,
    newNotices, gstDue, unbooked,
    unbookedValue: EWAY_BILLS.filter((b) => !b.booked).reduce((a, b) => a + b.amountINR, 0),
  };
}
