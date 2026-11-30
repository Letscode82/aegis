/**
 * POST /api/intake/extract-fields  { text, requestTypeId }
 *
 * Extract-and-confirm: given the requester's free text and a selected request
 * type, suggest values for the type's fields the deterministic extractors can
 * recover (counterparty, jurisdiction, direction, DSAR type, …). The New
 * Request form pre-fills these for the requester to CONFIRM or correct before
 * filing — it never files on their behalf, and it never overwrites a field the
 * requester already filled.
 *
 * Gated like filing a request (`intake:create_ticket`). Read-only: no mutation,
 * no audit row. Deterministic — no model round-trip, so it is instant and safe.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { withRequestLog } from "@aegis/observability";
import { Permission } from "@aegis/auth";
import { getRequestType } from "@aegis/intake/request-types";
import { suggestFieldValues, type CompletenessField } from "@aegis/intake/completeness";
import { requireActor } from "../../../lib/matter-actor";

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const actor = await requireActor(req, res, Permission.IntakeCreateTicket);
  if (!actor) return;

  const body = (req.body ?? {}) as { text?: unknown; requestTypeId?: unknown };
  const text = String(body.text ?? "").trim();
  const requestTypeId = typeof body.requestTypeId === "string" ? body.requestTypeId : "";
  if (!requestTypeId) return res.status(400).json({ ok: false, error: "requestTypeId is required" });
  if (!text) return res.status(200).json({ ok: true, values: {} });

  try {
    const rt = await getRequestType(actor.organizationId, requestTypeId);
    if (!rt) return res.status(404).json({ ok: false, error: "Request type not found" });

    const fields: CompletenessField[] = rt.fields.map((f) => ({
      key: f.key,
      label: f.label,
      kind: f.kind,
      required: f.required,
      options: f.options,
      showWhen: f.showWhen ?? null,
    }));
    const values = suggestFieldValues(fields, text);
    return res.status(200).json({ ok: true, values });
  } catch (err) {
    console.error("[/api/intake/extract-fields] failed:", err);
    return res.status(500).json({ ok: false, error: "Internal error" });
  }
}

export default withRequestLog(handler, "/api/intake/extract-fields");
