/**
 * POST /api/litigation/name-variations  { name }
 *
 * Step 1 of party-name case search. A GC types "Marico" or "EY"; the AI
 * returns the legal-entity name variations as they'd appear in Indian court
 * records — full legal name, common abbreviations, group entities, and known
 * affiliates (e.g. EY → "Ernst & Young LLP", "S.R. Batliboi & Co. LLP") — so
 * the search can be run across every spelling a registry might hold.
 *
 * The user confirms/edits the selection; nothing is searched automatically.
 * Degrades to the typed name when no model key is set. Gated
 * intake:read_all_tickets.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { withRequestLog } from "@aegis/observability";
import { Permission } from "@aegis/auth";
import { callClaudeJSON } from "@aegis/ai";
import { ensureServerClaudeTransport } from "@aegis/ai/server";
import { requireActor } from "../../../lib/matter-actor";

export const config = { api: { bodyParser: { sizeLimit: "256kb" } }, maxDuration: 45 };

interface RawVar { name?: unknown; note?: unknown }

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const actor = await requireActor(req, res, Permission.IntakeReadAllTickets);
  if (!actor) return;

  const name = String((req.body as { name?: unknown })?.name ?? "").trim();
  if (name.length < 2) return res.status(400).json({ ok: false, error: "Enter a party / company name." });

  const prompt = [
    "You help search Indian court records for all litigation involving a company.",
    "Given a party name, list the DISTINCT legal-entity name variations it may appear under in",
    "court records across India (Supreme Court, High Courts, District Courts, NCLT, tribunals):",
    "- the full registered legal name (e.g. 'Marico Limited'),",
    "- common abbreviations / short forms ('Marico Ltd', 'Marico'),",
    "- group / subsidiary / related entities if well known,",
    "- known professional-firm affiliates (e.g. EY → 'Ernst & Young LLP', 'S.R. Batliboi & Co. LLP',",
    "  'SRBC & Co LLP'), banks/PSUs → their registered name.",
    "Only list plausible real variations — do NOT invent entities. 4-10 items.",
    "",
    `PARTY NAME: ${name}`,
    "",
    'Respond with STRICT JSON only: {"variations":[{"name":"<legal name>","note":"<why / what it is>"}]}',
  ].join("\n");

  try {
    ensureServerClaudeTransport();
    const out = (await callClaudeJSON(prompt, { maxTokens: 700, timeout: 40000 })) as { variations?: RawVar[] };
    const list = Array.isArray(out?.variations) ? out.variations : [];
    const variations = list
      .map((v) => ({ name: String(v.name ?? "").trim().slice(0, 160), note: String(v.note ?? "").slice(0, 200) }))
      .filter((v) => v.name);
    // Always include the raw query as a selectable option.
    if (!variations.some((v) => v.name.toLowerCase() === name.toLowerCase())) {
      variations.unshift({ name, note: "as entered" });
    }
    return res.status(200).json({ ok: true, variations, degraded: false });
  } catch {
    return res.status(200).json({ ok: true, degraded: true, variations: [{ name, note: "as entered (AI unavailable)" }] });
  }
}

export default withRequestLog(handler, "/api/litigation/name-variations");
