/**
 * GET /api/litigation/cnr-lookup?cnr=<CNR>
 *
 * Live Indian court-data lookup for the Litigation & Notices command center.
 * Calls the configured eCourts aggregator (ecourtsindia.com) SERVER-SIDE so
 * the API key never reaches the browser, normalizes the response to the shape
 * the UI renders, and DEGRADES GRACEFULLY to the seeded demo matter when the
 * key/endpoint is absent or the upstream call fails — so a live demo never
 * breaks on stage.
 *
 * Configuration (Vercel → Project → Settings → Environment Variables):
 *   ECOURTS_API_KEY   (the ONLY required var) — your eCourts key, which
 *                     starts with "eci_live_". Never commit it.
 * The endpoint + auth default to the real ecourtsindia.com Partner API
 * (GET https://webapi.ecourtsindia.com/api/partner/case/{cnr},
 *  Authorization: Bearer <key>), so setting the key alone goes live.
 * Overridable if the vendor changes paths:
 *   ECOURTS_API_URL       full URL template with a {cnr} placeholder.
 *   ECOURTS_AUTH_HEADER   default "Authorization".
 *   ECOURTS_AUTH_PREFIX   default "Bearer " (set "" for x-api-key style).
 *   ECOURTS_CNR_PARAM     query-param name when the URL has no {cnr}.
 *
 * Gated intake:read_all_tickets.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { withRequestLog } from "@aegis/observability";
import { Permission } from "@aegis/auth";
import { requireActor } from "../../../lib/matter-actor";
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- JS data module, no types
import { LITIGATION_MATTERS } from "../../../src/data/litigation-india.js";

export const config = { maxDuration: 30 };

type Normalized = {
  cnr: string; title: string | null; court: string | null; stage: string | null;
  nextHearing: string | null; parties: string | null; orders: Array<{ date?: string; summary?: string }>;
};

function pick(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    for (const actual of Object.keys(obj)) {
      if (actual.toLowerCase().replace(/[_\s-]/g, "") === k.toLowerCase().replace(/[_\s-]/g, "")) {
        const v = obj[actual];
        if (v != null && v !== "") return v;
      }
    }
  }
  return null;
}

/** Best-effort normalization — tolerant to field-name variations across
 *  aggregators. Returns the raw too so the exact shape can be mapped later. */
function normalize(cnr: string, raw: unknown): Normalized {
  const d = (raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}) as Record<string, unknown>;
  // Many APIs wrap the case under data/result/case.
  const body = (d.data || d.result || d.case || d.details || d) as Record<string, unknown>;
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const ordersRaw = (pick(b, ["orders", "interimOrders", "judgments", "orderList"]) as unknown[]) || [];
  const orders = Array.isArray(ordersRaw)
    ? ordersRaw.slice(0, 10).map((o) => {
        const oo = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
        return { date: String(pick(oo, ["date", "orderDate", "judgmentDate"]) ?? ""), summary: String(pick(oo, ["summary", "title", "description", "order"]) ?? "") };
      })
    : [];
  const petitioner = pick(b, ["petitioner", "petitionerName", "appellant"]) as string | null;
  const respondent = pick(b, ["respondent", "respondentName"]) as string | null;
  const partiesCombined = petitioner && respondent ? `${petitioner} vs ${respondent}` : null;
  return {
    cnr,
    title: (pick(b, ["title", "caseTitle", "caseName"]) as string) ?? partiesCombined ?? petitioner ?? null,
    court: (pick(b, ["court", "courtName", "courtComplex", "establishment", "establishmentName", "forum", "bench", "district"]) as string) ?? null,
    stage: (pick(b, ["stage", "caseStage", "stageOfCase", "status", "caseStatus", "caseStatusText", "purpose"]) as string) ?? null,
    nextHearing: (pick(b, ["nextHearing", "nextHearingDate", "nextDate", "nextListingDate", "hearingDate"]) as string) ?? null,
    parties: (pick(b, ["parties", "partyName", "petitionerRespondent"]) as string) ?? partiesCombined ?? null,
    orders,
  };
}

function demoMatch(cnr: string): Normalized {
  const m = (LITIGATION_MATTERS as Array<Record<string, unknown>>).find(
    (x) => String(x.cnr).toLowerCase() === cnr.toLowerCase(),
  );
  if (!m) {
    return { cnr, title: null, court: null, stage: null, nextHearing: null, parties: null, orders: [] };
  }
  return {
    cnr, title: String(m.title), court: String(m.forum), stage: String(m.stage),
    nextHearing: String(m.nextHearing), parties: null, orders: [],
  };
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const actor = await requireActor(req, res, Permission.IntakeReadAllTickets);
  if (!actor) return;

  const cnr = String(req.query.cnr ?? "").trim();
  if (!cnr) return res.status(400).json({ ok: false, error: "Provide a CNR number." });

  const key = process.env.ECOURTS_API_KEY;
  // Defaults to the real ecourtsindia.com Partner API so the key alone goes live.
  const urlTmpl = process.env.ECOURTS_API_URL || "https://webapi.ecourtsindia.com/api/partner/case/{cnr}";

  // No key → safe demo fallback (so the demo always shows something).
  if (!key) {
    return res.status(200).json({ ok: true, source: "demo", configured: false, result: demoMatch(cnr) });
  }

  const authHeader = process.env.ECOURTS_AUTH_HEADER || "Authorization";
  const authPrefix = process.env.ECOURTS_AUTH_PREFIX ?? "Bearer ";
  const cnrParam = process.env.ECOURTS_CNR_PARAM || "cnr";
  // The Partner API path uses the bare 16-char CNR (no hyphens/spaces).
  const apiCnr = cnr.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const url = urlTmpl.includes("{cnr}")
    ? urlTmpl.replace("{cnr}", encodeURIComponent(apiCnr))
    : `${urlTmpl}${urlTmpl.includes("?") ? "&" : "?"}${cnrParam}=${encodeURIComponent(apiCnr)}`;

  try {
    const r = await fetch(url, {
      method: "GET",
      headers: { [authHeader]: `${authPrefix}${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) {
      return res.status(200).json({ ok: true, source: "demo", configured: true, upstreamStatus: r.status, result: demoMatch(cnr) });
    }
    const raw = await r.json().catch(() => null);
    return res.status(200).json({ ok: true, source: "live", configured: true, result: normalize(cnr, raw), raw });
  } catch (err) {
    // Any network/parse error → demo fallback, never a stage error.
    return res.status(200).json({ ok: true, source: "demo", configured: true, error: String((err as Error)?.message || err), result: demoMatch(cnr) });
  }
}

export default withRequestLog(handler, "/api/litigation/cnr-lookup");
