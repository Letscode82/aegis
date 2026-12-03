/**
 * GET /api/litigation/case-search?party=<name>
 *
 * Step 2 of party-name search. Calls the eCourts case-search endpoint for a
 * party name and returns the matching cases (CNR + title + court). The UI
 * calls this once per confirmed name variation and merges the results.
 *
 * Server-side (key from env, never in the browser). Endpoint is env-
 * configurable and the response is normalized tolerantly; the raw payload is
 * returned so the exact field mapping can be finalized. Degrades to the
 * seeded demo matters that match the name, so the workflow always shows
 * something.
 *
 * Config (Vercel env):
 *   ECOURTS_API_KEY      the key (also used by cnr-lookup).
 *   ECOURTS_SEARCH_URL   default https://webapi.ecourtsindia.com/api/partner/v2/search?query={query}
 *   ECOURTS_SEARCH_METHOD  "GET" (default) or "POST".
 *   ECOURTS_SEARCH_PARAM   body/query param name when no {query} placeholder (default "query").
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

type Row = { cnr: string | null; title: string | null; court: string | null; type: string | null; year: string | null };

function g(o: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) for (const a of Object.keys(o)) {
    if (a.toLowerCase().replace(/[_\s-]/g, "") === k.toLowerCase().replace(/[_\s-]/g, "")) {
      const v = o[a]; if (v != null && v !== "") return String(v);
    }
  }
  return null;
}
/** Normalize a value that may be a string or an array of strings to a joined string. */
function joinArr(v: unknown): string {
  if (Array.isArray(v)) return v.filter((x) => x != null && x !== "").map(String).join(", ");
  return v != null && v !== "" ? String(v) : "";
}

function normalizeList(raw: unknown): Row[] {
  const top = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  // eCourts v2 wraps the list under data.results (data is an object, not an array).
  const data = (top.data && typeof top.data === "object" ? top.data : top) as Record<string, unknown>;
  const arr = (data.results || top.results || data.cases || top.cases || data.items
    || (Array.isArray(top.data) ? top.data : Array.isArray(raw) ? raw : [])) as unknown[];
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 50).map((c) => {
    const o = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
    // eCourts v2 returns petitioners[] / respondents[] arrays.
    const pet = joinArr(o.petitioners ?? o.petitioner ?? o.appellant);
    const resp = joinArr(o.respondents ?? o.respondent);
    const title = pet || resp ? [pet, resp].filter(Boolean).join(" vs ") : (g(o, ["title", "caseTitle", "caseName"]) || null);
    const status = g(o, ["caseStatus", "status"]);
    const type = g(o, ["caseType", "type", "caseTypeName"]);
    const filing = g(o, ["filingDate", "registrationDate", "year", "filingYear"]);
    return {
      cnr: g(o, ["cnr", "cnrNumber"]),
      title,
      court: g(o, ["courtName", "establishment", "district", "court", "forum", "courtCode"]),
      type: [type, status].filter(Boolean).join(" · ") || null,
      year: filing ? (filing.match(/\d{4}/)?.[0] ?? filing) : null,
    };
  }).filter((r) => r.cnr || r.title);
}

function demoSearch(party: string): Row[] {
  const q = party.toLowerCase();
  return (LITIGATION_MATTERS as Array<Record<string, unknown>>)
    .filter((m) => String(m.title).toLowerCase().includes(q) || String(m.forum).toLowerCase().includes(q) || String(m.businessUnit).toLowerCase().includes(q))
    .map((m) => ({ cnr: String(m.cnr), title: String(m.title), court: String(m.forum), type: String(m.matterType), year: null }));
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const actor = await requireActor(req, res, Permission.IntakeReadAllTickets);
  if (!actor) return;

  const party = String(req.query.party ?? "").trim();
  if (party.length < 2) return res.status(400).json({ ok: false, error: "Enter a party name." });

  const key = process.env.ECOURTS_API_KEY;
  if (!key) {
    return res.status(200).json({ ok: true, source: "demo", configured: false, party, results: demoSearch(party) });
  }

  const method = (process.env.ECOURTS_SEARCH_METHOD || "GET").toUpperCase();
  // eCourts Case Search v2 (recommended): GET /api/partner/v2/search?query=<full-text>.
  const tmpl = process.env.ECOURTS_SEARCH_URL || "https://webapi.ecourtsindia.com/api/partner/v2/search?query={query}";
  const param = process.env.ECOURTS_SEARCH_PARAM || "query";
  const authHeader = process.env.ECOURTS_AUTH_HEADER || "Authorization";
  const authPrefix = process.env.ECOURTS_AUTH_PREFIX ?? "Bearer ";

  try {
    let url = tmpl;
    const init: RequestInit = { method, headers: { [authHeader]: `${authPrefix}${key}`, Accept: "application/json" }, signal: AbortSignal.timeout(20000) };
    if (tmpl.includes("{query}")) {
      url = tmpl.replace("{query}", encodeURIComponent(party));
    } else if (method === "POST") {
      (init.headers as Record<string, string>)["Content-Type"] = "application/json";
      init.body = JSON.stringify({ [param]: party });
    } else {
      url = `${tmpl}${tmpl.includes("?") ? "&" : "?"}${param}=${encodeURIComponent(party)}`;
    }
    const r = await fetch(url, init);
    if (!r.ok) {
      // Surface the upstream error so the exact contract issue is visible.
      const upstreamBody = await r.text().catch(() => "");
      return res.status(200).json({ ok: true, source: "demo", configured: true, upstreamStatus: r.status, upstreamUrl: url.replace(/(Bearer\s+)[^&\s]+/i, "$1***"), upstreamBody: upstreamBody.slice(0, 600), party, results: demoSearch(party) });
    }
    const raw = await r.json().catch(() => null);
    const results = normalizeList(raw);
    // If the call succeeded but nothing parsed, return the raw so the shape can be mapped.
    return res.status(200).json({ ok: true, source: "live", configured: true, party, results, raw: results.length === 0 ? raw : undefined });
  } catch (err) {
    return res.status(200).json({ ok: true, source: "demo", configured: true, error: String((err as Error)?.message || err), party, results: demoSearch(party) });
  }
}

export default withRequestLog(handler, "/api/litigation/case-search");
