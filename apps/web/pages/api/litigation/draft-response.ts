/**
 * POST /api/litigation/draft-response  { playbookTitle, playbookBody, context }
 *
 * Playbook automation: a junior in-house counsel picks a pre-approved
 * response template and the AI tailors it to the specific matter from a
 * short context, so routine low-value notices (consumer complaints,
 * cease-and-desist, §138 demands, FSSAI/Legal-Metrology notices) are
 * resolved in-house without an external law firm. The AI drafts; a human
 * reviews and sends — the template is the pre-approved guardrail.
 *
 * Degrades to the raw template with the context appended when no model
 * key is set. Gated intake:read_all_tickets.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { withRequestLog } from "@aegis/observability";
import { Permission } from "@aegis/auth";
import { callClaude } from "@aegis/ai";
import { ensureServerClaudeTransport } from "@aegis/ai/server";
import { requireActor } from "../../../lib/matter-actor";

export const config = { api: { bodyParser: { sizeLimit: "1mb" } }, maxDuration: 60 };

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const actor = await requireActor(req, res, Permission.IntakeReadAllTickets);
  if (!actor) return;

  const body = (req.body ?? {}) as { playbookTitle?: unknown; playbookBody?: unknown; context?: unknown };
  const title = String(body.playbookTitle ?? "").trim();
  const template = String(body.playbookBody ?? "").trim();
  const context = String(body.context ?? "").trim();
  if (!template) return res.status(400).json({ ok: false, error: "Missing playbook template." });
  if (context.length < 10) return res.status(400).json({ ok: false, error: "Add a line of context about this specific matter." });

  const prompt = [
    "You are an in-house counsel at an Indian listed, consumer-facing company.",
    "Tailor the PRE-APPROVED response template to the specific matter using the context.",
    "Keep the template's legal posture and rights-reserving tone exactly — the template is the",
    "approved guardrail; do not add admissions, do not invent facts, keep it concise and",
    "professional. Fill the bracketed/variable fields from the context; where the context is",
    "silent, leave a clearly-marked [ ] placeholder. Return ONLY the finished letter text.",
    "",
    `TEMPLATE ("${title}"):`,
    '"""',
    template.slice(0, 8000),
    '"""',
    "",
    "MATTER CONTEXT:",
    '"""',
    context.slice(0, 6000),
    '"""',
  ].join("\n");

  try {
    ensureServerClaudeTransport();
    const draft = (await callClaude(prompt, { maxTokens: 1600, timeout: 50000 })).trim();
    if (!draft || draft.length < 40) throw new Error("empty");
    return res.status(200).json({ ok: true, draft, degraded: false });
  } catch {
    // Deterministic fallback: the raw template with the context noted.
    const draft = `${template}\n\n---\n[Context for this matter — reconcile before sending]\n${context}`;
    return res.status(200).json({ ok: true, draft, degraded: true });
  }
}

export default withRequestLog(handler, "/api/litigation/draft-response");
