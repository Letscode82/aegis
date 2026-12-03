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

type OrderRef = { date?: string; summary?: string; file?: string };
type Normalized = {
  cnr: string; title: string | null; court: string | null; stage: string | null;
  nextHearing: string | null; parties: string | null; caseType?: string | null;
  filedAt?: string | null; lastMovement?: string | null; disposed?: boolean; orders: OrderRef[];
};

const S = (v: unknown): string => (v == null ? "" : String(v)).trim();
const norm = (s: string) => s.toLowerCase().replace(/[_\s-]/g, "");

/** Find the first non-empty value for any of `keys` at ANY depth in the
 *  response — resilient to how a given court/aggregator nests its fields. */
function deepFind(obj: unknown, keys: string[], depth = 0): unknown {
  if (obj == null || typeof obj !== "object" || depth > 7) return undefined;
  const wanted = keys.map(norm);
  if (!Array.isArray(obj)) {
    for (const k of Object.keys(obj as Record<string, unknown>)) {
      if (wanted.includes(norm(k))) {
        const v = (obj as Record<string, unknown>)[k];
        if (v != null && v !== "" && !(Array.isArray(v) && v.length === 0)) return v;
      }
    }
  }
  const children = Array.isArray(obj) ? obj : Object.values(obj as Record<string, unknown>);
  for (const v of children) { const r = deepFind(v, keys, depth + 1); if (r !== undefined) return r; }
  return undefined;
}
const asArr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
const joinArrish = (v: unknown): string => (Array.isArray(v) ? v.filter((x) => x != null && x !== "").map(String).join(", ") : S(v));

/** Pull the last non-empty petitioner/respondent from businessOnDateEntries. */
function partyFromEntries(root: unknown, key: string): string {
  const arr = asArr(deepFind(root, ["businessOnDateEntries"]));
  for (let i = arr.length - 1; i >= 0; i--) {
    const v = S(arr[i]?.[key]);
    if (v && v !== "--") return v;
  }
  return "";
}

/** Normalize an eCourts Case Detail response by deep-searching for the fields,
 *  so it works regardless of whether the case nests under courtCaseData, data,
 *  result, etc. */
function normalize(cnr: string, raw: unknown): Normalized {
  const petitioner = joinArrish(deepFind(raw, ["petitioners", "petitionerName"])) || partyFromEntries(raw, "petitioner") || S(deepFind(raw, ["petitioner", "appellant"]));
  const respondent = joinArrish(deepFind(raw, ["respondents", "respondentName"])) || partyFromEntries(raw, "respondent") || S(deepFind(raw, ["respondent"]));
  const parties = petitioner && respondent ? `${petitioner} vs ${respondent}` : (petitioner || respondent || S(deepFind(raw, ["caseTitle", "title", "parties"])) || "");

  const disposal = S(deepFind(raw, ["disposalTypeRaw", "disposalType"]));
  const purpose = S(deepFind(raw, ["purpose", "stageOfCase", "stage"]));
  const caseStatus = S(deepFind(raw, ["caseStatus", "status"]));
  const stage = disposal ? `Disposed — ${disposal}` : (purpose || caseStatus || null);
  const nextHearing = disposal ? null : (S(deepFind(raw, ["nextHearingDate", "nextHearing", "nextDate", "nextListingDate"])) || null);

  // Orders/judgments — any array whose items look like orders (have an
  // orderUrl / order date), wherever they live in the response.
  const orderArrays = [
    deepFind(raw, ["judgmentOrders"]), deepFind(raw, ["judgementOrders"]), deepFind(raw, ["interimOrders"]),
    deepFind(raw, ["finalOrders"]), deepFind(raw, ["orders"]), deepFind(raw, ["judgments"]), deepFind(raw, ["orderList"]),
  ];
  const orders = orderArrays.flatMap(asArr)
    .map((o) => ({ date: S(o.orderDate || o.date || o.judgmentDate || o.dateOfOrder), summary: S(o.description || o.title || o.summary || o.order || o.orderType), file: S(o.orderUrl || o.fileName || o.filename || o.url || o.pdf) }))
    .filter((o) => o.date || o.summary || o.file)
    .slice(0, 30);

  // Last movement = most recent hearing date in history (for "stale" detection).
  const hist = asArr(deepFind(raw, ["historyOfCaseHearings", "caseHistory", "hearingHistory"]));
  const histDates = hist.map((h) => S(h.hearingDate || h.businessOnDate || h.date)).filter(Boolean).sort();
  const lastMovement = histDates[histDates.length - 1] || nextHearing || null;

  return {
    cnr: S(deepFind(raw, ["cnr", "cnrNumber"])) || cnr,
    title: parties || null,
    court: S(deepFind(raw, ["courtName", "establishmentName", "establishment"])) || S(deepFind(raw, ["court", "district", "bench", "forum", "courtComplex"])) || null,
    stage,
    nextHearing,
    parties: parties || null,
    caseType: S(deepFind(raw, ["caseType", "caseTypeSub", "caseTypeName"])) || null,
    filedAt: S(deepFind(raw, ["filingDate", "registrationDate"])) || null,
    lastMovement,
    disposed: !!disposal,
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
