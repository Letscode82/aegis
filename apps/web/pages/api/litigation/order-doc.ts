/**
 * GET /api/litigation/order-doc?cnr=<CNR>&file=<orderUrl>
 *
 * Fetches a court order / judgment document from eCourts (Order Markdown & PDF:
 * GET /api/partner/case/{cnr}/order-md/{filename}), returning the extracted
 * markdown text + the certified-true-copy PDF (base64) so the GC can read and
 * download the judgment in-app. Server-side (key from env, never in browser).
 * Gated intake:read_all_tickets.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { withRequestLog } from "@aegis/observability";
import { Permission } from "@aegis/auth";
import { requireActor } from "../../../lib/matter-actor";

export const config = { maxDuration: 60 };

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const actor = await requireActor(req, res, Permission.IntakeReadAllTickets);
  if (!actor) return;

  const cnr = String(req.query.cnr ?? "").trim().replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const file = String(req.query.file ?? "").trim().replace(/[^A-Za-z0-9._-]/g, "");
  if (!cnr || !file) return res.status(400).json({ ok: false, error: "Need a CNR and an order filename." });

  const key = process.env.ECOURTS_API_KEY;
  if (!key) return res.status(200).json({ ok: false, configured: false, error: "Court-data key not configured." });

  const base = process.env.ECOURTS_API_BASE || "https://webapi.ecourtsindia.com";
  const authHeader = process.env.ECOURTS_AUTH_HEADER || "Authorization";
  const authPrefix = process.env.ECOURTS_AUTH_PREFIX ?? "Bearer ";
  const url = `${base}/api/partner/case/${encodeURIComponent(cnr)}/order-md/${encodeURIComponent(file)}?signed=true`;

  try {
    const r = await fetch(url, {
      headers: { [authHeader]: `${authPrefix}${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(55000),
    });
    const body = await r.json().catch(() => null) as { data?: { pdfBase64?: string; markdownContent?: string }; error?: { message?: string } } | null;
    if (!r.ok) {
      const msg = body?.error?.message || `Court server returned ${r.status}` + (r.status === 429 ? " (busy — retry shortly)" : "");
      return res.status(200).json({ ok: false, upstreamStatus: r.status, error: msg });
    }
    const d = body?.data || {};
    return res.status(200).json({ ok: true, markdown: d.markdownContent ?? null, pdfBase64: d.pdfBase64 ?? null });
  } catch (err) {
    return res.status(200).json({ ok: false, error: `Could not fetch the order — ${String((err as Error)?.message || err)}` });
  }
}

export default withRequestLog(handler, "/api/litigation/order-doc");
