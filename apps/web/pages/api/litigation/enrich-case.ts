/**
 * POST /api/litigation/enrich-case  { caseTitle, court, stage, documentText }
 *
 * The "complete the case" step. eCourts returns court metadata only — it has
 * no concept of a company's internal numbers. This endpoint takes the client-
 * side document(s) a GC actually holds (the plaint / statement of claim /
 * demand / internal memo) plus the eCourts metadata, and the AI extracts the
 * business-side fields eCourts cannot give: amount in dispute / claim value,
 * the company's estimated exposure, Ind AS 37 provision bucket, materiality,
 * business unit, a short summary and the suggested next action.
 *
 * AI PROPOSES — a human confirms before these values enter the matter record.
 * Degrades to a deterministic structured note when no model key is set.
 * Gated intake:read_all_tickets.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { withRequestLog } from "@aegis/observability";
import { Permission } from "@aegis/auth";
import { callClaudeJSON } from "@aegis/ai";
import { ensureServerClaudeTransport } from "@aegis/ai/server";
import { requireActor } from "../../../lib/matter-actor";

export const config = { api: { bodyParser: { sizeLimit: "2mb" } }, maxDuration: 60 };

const PROV = new Set(["probable", "possible", "remote"]);
const MAT = new Set(["material", "watch", "immaterial"]);

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return Math.round(v);
  const n = Number(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const actor = await requireActor(req, res, Permission.IntakeReadAllTickets);
  if (!actor) return;

  const body = (req.body ?? {}) as { caseTitle?: unknown; court?: unknown; stage?: unknown; documentText?: unknown };
  const caseTitle = String(body.caseTitle ?? "").trim();
  const court = String(body.court ?? "").trim();
  const stage = String(body.stage ?? "").trim();
  const doc = String(body.documentText ?? "").trim();
  if (doc.length < 30) return res.status(400).json({ ok: false, error: "Paste or upload the client document text (the plaint / claim / demand / memo)." });

  const prompt = [
    "You are an Indian litigation analyst for a listed, consumer-facing company.",
    "You are given (a) a court case's public metadata and (b) the client's own document(s).",
    "Extract the BUSINESS-SIDE facts that court records do NOT contain. Read money figures",
    "carefully (lakh/crore, ₹/Rs). Do NOT invent numbers — if a figure isn't stated, use null.",
    "",
    "Return STRICT JSON only:",
    "{",
    '  "claimValueINR": number|null,        // amount in dispute / claimed, in rupees',
    '  "exposureINR": number|null,          // the company\'s realistic exposure, in rupees',
    '  "provision": "probable"|"possible"|"remote"|null,   // Ind AS 37 assessment',
    '  "materiality": "material"|"watch"|"immaterial"|null,',
    '  "businessUnit": string|null,',
    '  "counterparty": string|null,',
    '  "summary": string,                   // 2-3 sentence case summary',
    '  "suggestedAction": string,           // the next legal step',
    '  "keyDeadlines": [ { "what": string, "date": string } ],',
    '  "reasoning": string                  // one sentence on how you read the exposure',
    "}",
    "",
    `CASE: ${caseTitle || "(untitled)"} | Court: ${court || "—"} | Stage: ${stage || "—"}`,
    "",
    "CLIENT DOCUMENT(S):",
    '"""',
    doc.slice(0, 30000),
    '"""',
  ].join("\n");

  try {
    ensureServerClaudeTransport();
    const out = (await callClaudeJSON(prompt, { maxTokens: 1400, timeout: 55000 })) as Record<string, unknown>;
    const deadlines = Array.isArray(out.keyDeadlines) ? out.keyDeadlines : [];
    return res.status(200).json({
      ok: true, degraded: false,
      enrichment: {
        claimValueINR: num(out.claimValueINR),
        exposureINR: num(out.exposureINR),
        provision: PROV.has(String(out.provision)) ? String(out.provision) : null,
        materiality: MAT.has(String(out.materiality)) ? String(out.materiality) : null,
        businessUnit: out.businessUnit ? String(out.businessUnit).slice(0, 120) : null,
        counterparty: out.counterparty ? String(out.counterparty).slice(0, 160) : null,
        summary: String(out.summary ?? "").slice(0, 1200),
        suggestedAction: String(out.suggestedAction ?? "").slice(0, 600),
        keyDeadlines: deadlines.slice(0, 8).map((d) => {
          const o = (d && typeof d === "object" ? d : {}) as Record<string, unknown>;
          return { what: String(o.what ?? "").slice(0, 160), date: String(o.date ?? "").slice(0, 60) };
        }),
        reasoning: String(out.reasoning ?? "").slice(0, 400),
      },
    });
  } catch (err) {
    console.error("[/api/litigation/enrich-case] failed:", err);
    return res.status(200).json({
      ok: true, degraded: true,
      enrichment: { claimValueINR: null, exposureINR: null, provision: null, materiality: "watch", businessUnit: null, counterparty: null, summary: "AI enrichment unavailable (no model key) — capture the claim value and exposure manually from the document.", suggestedAction: "Manual review", keyDeadlines: [], reasoning: "" },
    });
  }
}

export default withRequestLog(handler, "/api/litigation/enrich-case");
