/**
 * POST /api/intake/tickets/[id]/rfi/[rfiId] — resolve an outstanding RFI.
 *   Body: { action: "answer", answer: string }  — the requester answers.
 *   Body: { action: "cancel" }                  — a reviewer cancels it.
 *
 * CW-5 — Cockpit RFI round-trip. The two transitions carry different gates:
 *   - "answer" is the requester's own action → `intake:read_own_tickets`,
 *     and the service enforces that the caller actually is the ticket's
 *     requester (self-scoped, not trust-the-client).
 *   - "cancel" is a reviewer action → `intake:read_all_tickets`.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission } from "@aegis/auth";
import {
  answerRfi,
  cancelRfi,
  RfiTicketNotFoundError,
  RfiNotFoundError,
  RfiValidationError,
  RfiForbiddenError,
} from "@aegis/intake/rfi";
import { getTicketCompleteness } from "@aegis/intake/completeness";
import { runLadderAgentForTicket } from "@aegis/intake/agent-run";
import { requireActor } from "../../../../../../lib/matter-actor";

// Runs an intake agent inline (can take ~a minute on the model) — long ceiling so the draft isn't cut off.
export const config = { maxDuration: 60 };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const id = typeof req.query.id === "string" ? req.query.id : "";
  const rfiId = typeof req.query.rfiId === "string" ? req.query.rfiId : "";
  if (!id || !rfiId) return res.status(400).json({ ok: false, error: "Missing ticket or RFI id" });

  const body = (req.body ?? {}) as Record<string, unknown>;
  const action = typeof body.action === "string" ? body.action : "";
  if (action !== "answer" && action !== "cancel") {
    return res.status(400).json({ ok: false, error: 'action must be "answer" or "cancel"' });
  }

  // Per-action gate: the requester answers their own ticket; a reviewer cancels.
  const permission =
    action === "answer" ? Permission.IntakeReadOwnTickets : Permission.IntakeReadAllTickets;
  const actor = await requireActor(req, res, permission);
  if (!actor) return;

  try {
    if (action === "cancel") {
      const rfi = await cancelRfi(actor.organizationId, id, rfiId, { req, res });
      return res.status(200).json({ ok: true, rfi });
    }

    const rfi = await answerRfi(
      actor.organizationId,
      id,
      rfiId,
      {
        answer: typeof body.answer === "string" ? body.answer : "",
        answerValues:
          body.answerValues && typeof body.answerValues === "object"
            ? (body.answerValues as Record<string, unknown>)
            : null,
      },
      { req, res },
    );

    // Auto-resume: when the requester answered a structured completeness RFI and
    // the request is now complete, re-run the agent so the AI picks the work
    // back up without a human having to nudge it. Best-effort — the answer has
    // already landed; the gate inside the runner re-parks if still incomplete.
    let resumed = false;
    if (rfi.requestedFields && rfi.requestedFields.length > 0) {
      try {
        const completeness = await getTicketCompleteness(actor.organizationId, id);
        if (completeness && completeness.complete) {
          const result = await runLadderAgentForTicket(actor.organizationId, id);
          resumed = !!result && !result.parked;
        }
      } catch (e) {
        console.error("[rfi answer] auto-resume failed:", e);
      }
    }
    return res.status(200).json({ ok: true, rfi, resumed });
  } catch (err) {
    if (err instanceof RfiTicketNotFoundError || err instanceof RfiNotFoundError)
      return res.status(404).json({ ok: false, error: err.message });
    if (err instanceof RfiForbiddenError) return res.status(403).json({ ok: false, error: err.message });
    if (err instanceof RfiValidationError) return res.status(400).json({ ok: false, error: err.message });
    console.error("[/api/intake/tickets/[id]/rfi/[rfiId]] failed:", err);
    return res.status(500).json({ ok: false, error: "Internal error" });
  }
}
