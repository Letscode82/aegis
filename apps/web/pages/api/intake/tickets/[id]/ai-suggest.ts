/**
 * POST /api/intake/tickets/[id]/ai-suggest  { instruction, text, selection? }
 *
 * The Legora/Harvey-style review assistant. Given the reviewer's instruction,
 * the AI proposes a list of DISCRETE suggested edits — each with a title, a
 * severity, the exact existing text to change, the replacement, and a short
 * rationale — which the reviewer accepts or rejects one by one. The AI never
 * changes the document itself; the client applies only the accepted edits.
 *
 * Gated `intake:read_all_tickets` (the reviewing attorney). Sign-off itself
 * stays the role-checked ladder Approve step.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { withRequestLog } from "@aegis/observability";
import { Permission } from "@aegis/auth";
import { prisma } from "@aegis/db";
import { callClaudeJSON } from "@aegis/ai";
import { ensureServerClaudeTransport } from "@aegis/ai/server";
import { requireActor } from "../../../../../lib/matter-actor";

export const config = { api: { bodyParser: { sizeLimit: "1mb" } }, maxDuration: 60 };

interface RawSuggestion {
  title?: unknown; severity?: unknown; before?: unknown; after?: unknown; rationale?: unknown;
}

const SEV = new Set(["high", "medium", "low"]);

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const actor = await requireActor(req, res, Permission.IntakeReadAllTickets);
  if (!actor) return;

  const id = typeof req.query.id === "string" ? req.query.id : "";
  const body = (req.body ?? {}) as { instruction?: unknown; text?: unknown; selection?: unknown };
  const instruction = String(body.instruction ?? "").trim();
  const text = String(body.text ?? "").trim();
  const selection = typeof body.selection === "string" ? body.selection.trim() : "";
  if (!id) return res.status(400).json({ ok: false, error: "Missing ticket id" });
  if (instruction.length < 2) return res.status(400).json({ ok: false, error: "Tell the AI what to change." });
  if (!text) return res.status(400).json({ ok: false, error: "No document text to review." });

  const ticket = await prisma.intakeTicket.findFirst({
    where: { id, organizationId: actor.organizationId },
    select: { id: true },
  });
  if (!ticket) return res.status(404).json({ ok: false, error: "Ticket not found" });

  const scopeLine = selection
    ? `Focus ONLY on this selected excerpt (quote your "before" verbatim from it):\n"""\n${selection.slice(0, 8000)}\n"""`
    : "Consider the whole document.";

  const prompt = [
    "You are a senior attorney reviewing a legal document during sign-off.",
    "Propose the DISCRETE edits needed to satisfy the reviewer's instruction — one",
    "suggestion per distinct change. For each suggestion give:",
    "- title: a short label (e.g. \"Shorten term to 3 years\")",
    "- severity: \"high\" | \"medium\" | \"low\"",
    "- before: the EXACT existing text to change, quoted VERBATIM from the document,",
    "  long enough to be unique (a full clause or sentence).",
    "- after: the replacement text",
    "- rationale: one or two sentences on why.",
    "Do not invent text that is not in the document for \"before\". If nothing needs",
    "changing, return an empty list.",
    "",
    `REVIEWER'S INSTRUCTION: ${instruction}`,
    "",
    scopeLine,
    "",
    "FULL DOCUMENT:",
    '"""',
    text.slice(0, 22000),
    '"""',
    "",
    'Respond with STRICT JSON only: {"suggestions":[{"title","severity","before","after","rationale"}]}',
  ].join("\n");

  try {
    ensureServerClaudeTransport();
    const out = (await callClaudeJSON(prompt, { maxTokens: 3000, timeout: 55000 })) as { suggestions?: RawSuggestion[] };
    const list = Array.isArray(out?.suggestions) ? out.suggestions : [];
    const suggestions = list
      .map((s, i) => ({
        id: `s${i}`,
        title: String(s.title ?? "Suggested change").slice(0, 160),
        severity: SEV.has(String(s.severity)) ? String(s.severity) : "medium",
        before: String(s.before ?? ""),
        after: String(s.after ?? ""),
        rationale: String(s.rationale ?? "").slice(0, 600),
      }))
      // Keep only suggestions whose "before" actually appears in the document.
      .filter((s) => s.before && text.includes(s.before));
    return res.status(200).json({ ok: true, suggestions });
  } catch (err) {
    console.error("[/api/intake/tickets/[id]/ai-suggest] failed:", err);
    return res.status(502).json({ ok: false, error: "AI is unavailable right now — edit the document directly, or try again." });
  }
}

export default withRequestLog(handler, "/api/intake/tickets/[id]/ai-suggest");
