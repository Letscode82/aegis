/**
 * POST /api/intake/tickets/[id]/ai-edit  { instruction, text }
 *
 * AI-assisted redline during legal sign-off. The reviewer gives a plain-English
 * instruction ("make the term 3 years", "add a mutual indemnity cap", "soften
 * the non-solicit to 6 months") and the AI returns the COMPLETE revised
 * document. The client diffs it against the current text and presents every
 * change as an accept/reject redline — the human stays in control.
 *
 * Authority: gated `intake:read_all_tickets` (the reviewing attorney). The
 * governed sign-off itself is still the ladder Approve step (role-checked).
 * This endpoint only proposes text; it never approves or sends anything.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { withRequestLog } from "@aegis/observability";
import { Permission } from "@aegis/auth";
import { prisma } from "@aegis/db";
import { callClaude } from "@aegis/ai";
import { ensureServerClaudeTransport } from "@aegis/ai/server";
import { requireActor } from "../../../../../lib/matter-actor";

export const config = { api: { bodyParser: { sizeLimit: "1mb" } }, maxDuration: 60 };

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
  // Optional: revise ONLY this excerpt (the reviewer's selection). When present,
  // the model returns just the revised excerpt; the client splices it back in.
  const selection = typeof body.selection === "string" ? body.selection : "";
  if (!id) return res.status(400).json({ ok: false, error: "Missing ticket id" });
  if (instruction.length < 2) return res.status(400).json({ ok: false, error: "Enter what you'd like changed." });
  if (!text) return res.status(400).json({ ok: false, error: "No document text to revise." });

  // Confirm the ticket is in the caller's org (scope check).
  const ticket = await prisma.intakeTicket.findFirst({
    where: { id, organizationId: actor.organizationId },
    select: { id: true, type: true },
  });
  if (!ticket) return res.status(404).json({ ok: false, error: "Ticket not found" });

  const scoped = selection.trim().length > 0;
  const prompt = scoped
    ? [
        "You are a senior attorney revising ONE excerpt of a legal document during sign-off review.",
        "Apply ONLY the reviewer's requested change to the EXCERPT below. Keep everything else in the",
        "excerpt exactly as-is — same wording and formatting — so a redline shows only the intended",
        "change. Do NOT return the whole document, only the revised excerpt. No commentary, no code fences.",
        "",
        `REVIEWER'S REQUESTED CHANGE: ${instruction}`,
        "",
        "FULL DOCUMENT (for context only — do not return it):",
        '"""',
        text.slice(0, 20000),
        '"""',
        "",
        "EXCERPT TO REVISE (return ONLY the revised version of this):",
        '"""',
        selection.slice(0, 8000),
        '"""',
      ].join("\n")
    : [
        "You are a senior attorney revising a legal document during sign-off review.",
        "Apply ONLY the reviewer's requested change to the document below. Keep everything",
        "else EXACTLY as-is — same section numbering, same wording, same formatting and",
        "line breaks — so a redline shows only the intended change. Do not add commentary,",
        "do not summarise, do not wrap in code fences. Return the COMPLETE revised document",
        "text and nothing else.",
        "",
        `REVIEWER'S REQUESTED CHANGE: ${instruction}`,
        "",
        "CURRENT DOCUMENT:",
        '"""',
        text.slice(0, 24000),
        '"""',
      ].join("\n");

  try {
    ensureServerClaudeTransport();
    const revised = (await callClaude(prompt, { maxTokens: scoped ? 2000 : 4000, timeout: 55000 })).trim();
    const minLen = scoped ? 1 : 50;
    if (!revised || revised.length < minLen) {
      return res.status(502).json({ ok: false, error: "The AI didn't return a usable revision — try rephrasing, or edit the document directly." });
    }
    return res.status(200).json({ ok: true, revised, scope: scoped ? "selection" : "document" });
  } catch (err) {
    console.error("[/api/intake/tickets/[id]/ai-edit] failed:", err);
    return res.status(502).json({ ok: false, error: "AI is unavailable right now — edit the document directly, or try again." });
  }
}

export default withRequestLog(handler, "/api/intake/tickets/[id]/ai-edit");
