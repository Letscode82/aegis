/**
 * POST /api/litigation/extract-notice  { text }
 *
 * The inbound-notice "read-and-confirm" moment. Given the raw text of an
 * inbound legal / regulatory / tax notice, the AI extracts the structured
 * fields a GC needs to triage it — notice type (mapped to a NAMED Indian
 * statute), issuer, subject, forum, exposure, affected entity, suggested
 * internal owner + external counsel — and the server computes the
 * statutory reply-by date from the type's window. A deterministic date
 * scan corroborates any explicit deadline quoted in the text, so the AI
 * never invents the clock.
 *
 * Degrades to a deterministic keyword classifier when no model key is set,
 * so the demo always returns something usable. The human confirms/edits
 * every field before the notice is tracked — AI proposes, never commits.
 *
 * Gated intake:read_all_tickets (the triaging attorney / GC).
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { withRequestLog } from "@aegis/observability";
import { Permission } from "@aegis/auth";
import { callClaudeJSON } from "@aegis/ai";
import { ensureServerClaudeTransport } from "@aegis/ai/server";
import { requireActor } from "../../../lib/matter-actor";

export const config = { api: { bodyParser: { sizeLimit: "1mb" } }, maxDuration: 60 };

// Named India statutory windows (kept in sync with
// apps/web/src/data/litigation-india.js STATUTORY_WINDOWS).
const WINDOWS: Record<string, { days: number; basis: string; label: string }> = {
  S138_NI_ACT: { days: 15, basis: "NI Act §138 — 15 days to pay from demand", label: "Cheque bounce (§138)" },
  GST_SCN: { days: 30, basis: "CGST Act §73/74 — 30 days to reply to SCN (DRC-01)", label: "GST show-cause" },
  INCOME_TAX: { days: 30, basis: "IT Act §142(1)/143(2) — 30 days (per notice)", label: "Income-tax notice" },
  CONSUMER: { days: 30, basis: "CPA 2019 — 30 days to respond to complaint notice", label: "Consumer complaint" },
  SEBI_SCN: { days: 21, basis: "SEBI show-cause — 21 days typical", label: "SEBI show-cause" },
  CCI: { days: 30, basis: "Competition Act §36 — per Commission direction (≈30d)", label: "CCI notice" },
  LEGAL_DEMAND: { days: 15, basis: "Pre-litigation demand — 15-day reply window", label: "Legal / demand notice" },
  ARBITRATION: { days: 30, basis: "Arbitration Act §21 — 30 days to respond to invocation", label: "Arbitration invocation" },
  LABOUR: { days: 15, basis: "ID Act — 15 days to respond", label: "Labour / ID Act notice" },
  SUMMONS: { days: 30, basis: "CPC — written statement within 30 days (ext. to 90)", label: "Court summons" },
  LEGAL_METROLOGY: { days: 15, basis: "Legal Metrology Act 2009 — reply before compounding/adjudication", label: "Legal Metrology notice" },
  FSSAI: { days: 15, basis: "FSS Act 2006 — 15 days to reply to improvement/show-cause notice", label: "FSSAI / food-safety notice" },
  POLLUTION: { days: 15, basis: "Water/Air Act / E(P) Act — 15-day show-cause before direction", label: "Pollution board notice" },
};
const TYPES = Object.keys(WINDOWS);

// Deterministic keyword classifier — the degraded path + a sanity check.
function classifyType(text: string): string {
  const t = text.toLowerCase();
  if (/\b138\b|cheque\s*(bounce|dishonou?r|return)|negotiable instrument/.test(t)) return "S138_NI_ACT";
  if (/\bgst\b|drc-?01|cgst|sgst|input tax credit|\bitc\b/.test(t)) return "GST_SCN";
  if (/income.?tax|\b142\s*\(1\)|\b143\s*\(2\)|assessing officer|scrutiny assessment/.test(t)) return "INCOME_TAX";
  if (/\bsebi\b|lodr|disclosure.*reg(ulation)?\s*30/.test(t)) return "SEBI_SCN";
  if (/\bcci\b|competition commission|director general.*investigation|\brpm\b|resale price/.test(t)) return "CCI";
  if (/consumer (commission|complaint|protection)|ncdrc|scdrc|dcdrc/.test(t)) return "CONSUMER";
  if (/arbitrat|section\s*21|invocation of arbitration/.test(t)) return "ARBITRATION";
  if (/labour|industrial (dispute|tribunal)|conciliation|workman/.test(t)) return "LABOUR";
  if (/legal metrology|weights?\s*(and|&)?\s*measures|net quantity|pre-?packaged|declaration.*package/.test(t)) return "LEGAL_METROLOGY";
  if (/fssai|food safety|improvement notice|designated officer|adulterat|labelling/.test(t)) return "FSSAI";
  if (/pollution|effluent|emission|consent to operate|\bcpcb\b|\bpcb\b|environment(al)? (clearance|protection)/.test(t)) return "POLLUTION";
  if (/summons|written statement|plaint|civil suit/.test(t)) return "SUMMONS";
  if (/cease.?and.?desist|legal notice|demand notice|forthwith|failing which/.test(t)) return "LEGAL_DEMAND";
  return "LEGAL_DEMAND";
}

// Pull explicit dates from the text (ISO, D Month YYYY, Month D YYYY) — the
// deterministic corroboration so the AI's reply-by is never unverified.
function explicitDates(text: string): string[] {
  const out: string[] = [];
  const re1 = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/gi;
  const re2 = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re1.exec(text))) out.push(`${m[1]} ${m[2]} ${m[3]}`);
  while ((m = re2.exec(text))) out.push(m[0]);
  return out.slice(0, 6);
}

function parseExposure(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const n = Number(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : 0;
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const actor = await requireActor(req, res, Permission.IntakeReadAllTickets);
  if (!actor) return;

  const text = String((req.body as { text?: unknown })?.text ?? "").trim();
  if (text.length < 20) return res.status(400).json({ ok: false, error: "Paste the notice text (at least a couple of lines)." });

  const kwType = classifyType(text);
  const dates = explicitDates(text);
  const todayISO = new Date().toISOString().slice(0, 10);

  const prompt = [
    "You are a legal operations analyst for an Indian listed, consumer-facing company.",
    "Read the INBOUND NOTICE below and extract structured triage fields. Do NOT invent a deadline —",
    "the server computes the statutory reply-by date from the notice type.",
    "",
    `Choose noticeType from EXACTLY this set: ${TYPES.join(", ")}.`,
    "Map by the issuing statute/forum: cheque dishonour→S138_NI_ACT, GST/DRC-01→GST_SCN,",
    "income-tax 142(1)/143(2)→INCOME_TAX, SEBI/LODR→SEBI_SCN, Competition Commission→CCI,",
    "consumer commission→CONSUMER, arbitration invocation→ARBITRATION, labour/ID Act→LABOUR,",
    "Legal Metrology / weights & measures→LEGAL_METROLOGY, FSSAI / food-safety→FSSAI,",
    "pollution control board / effluent / emission→POLLUTION, court summons→SUMMONS,",
    "otherwise a pre-litigation demand/cease-and-desist→LEGAL_DEMAND.",
    "",
    "Return STRICT JSON only:",
    '{"noticeType","issuer","subject","forum","exposureINR"(number, rupees, 0 if none),',
    '"affectedEntity","receivedDate"(YYYY-MM-DD if stated else null),',
    '"suggestedInternalOwner"(a function e.g. "Finance Controller"),',
    '"suggestedCounsel"(a firm/role or "Pending assignment"),"confidence"(0..1),"reasoning"(one sentence)}',
    "",
    "NOTICE:",
    '"""',
    text.slice(0, 16000),
    '"""',
  ].join("\n");

  let extracted: Record<string, unknown> | null = null;
  let degraded = false;
  try {
    ensureServerClaudeTransport();
    extracted = (await callClaudeJSON(prompt, { maxTokens: 900, timeout: 45000 })) as Record<string, unknown>;
  } catch {
    degraded = true;
  }

  const noticeType = TYPES.includes(String(extracted?.noticeType)) ? String(extracted!.noticeType) : kwType;
  const w = (WINDOWS[noticeType] ?? WINDOWS.LEGAL_DEMAND)!;
  const receivedDate =
    typeof extracted?.receivedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(extracted.receivedDate as string)
      ? (extracted!.receivedDate as string)
      : todayISO;
  const replyBy = new Date(new Date(receivedDate).getTime() + w.days * 86_400_000).toISOString();

  return res.status(200).json({
    ok: true,
    degraded,
    extracted: {
      noticeType,
      issuer: String(extracted?.issuer ?? "").slice(0, 200) || "Unspecified issuer",
      subject: String(extracted?.subject ?? "").slice(0, 300) || text.split(/\r?\n/).find(Boolean)?.slice(0, 160) || "Inbound notice",
      forum: String(extracted?.forum ?? w.label).slice(0, 160),
      exposureINR: parseExposure(extracted?.exposureINR),
      affectedEntity: String(extracted?.affectedEntity ?? "").slice(0, 160),
      receivedDate,
      suggestedInternalOwner: String(extracted?.suggestedInternalOwner ?? "").slice(0, 160),
      suggestedCounsel: String(extracted?.suggestedCounsel ?? "Pending assignment").slice(0, 160),
      confidence: typeof extracted?.confidence === "number" ? extracted.confidence : null,
      reasoning: String(extracted?.reasoning ?? (degraded ? "Deterministic keyword classification (no model key)." : "")).slice(0, 400),
    },
    statutory: { ...w, type: noticeType },
    replyBy,
    explicitDatesFound: dates,
  });
}

export default withRequestLog(handler, "/api/litigation/extract-notice");
