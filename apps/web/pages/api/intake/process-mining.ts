/**
 * GET /api/intake/process-mining?horizon=30 — time-and-motion summary.
 *
 * Read-only aggregation over the intake event log (stageTimestampsJson): per-
 * stage cycle time, bottleneck ranking, by-type / by-department breakdowns, and
 * the AI-triaged (deflection) rate. The GC's "where does the time go" view.
 *
 * Authorization: identical to the ai-ops summaries — caller must hold
 * `intake:read_all_tickets` OR `audit:read_all`. No mutations, no audit rows.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { withRequestLog } from "@aegis/observability";
import { Permission } from "@aegis/auth";
import { getProcessMiningSummary } from "@aegis/intake/process-mining";
import { requireActorAny } from "../../../lib/matter-actor";

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const actor = await requireActorAny(req, res, [
    Permission.IntakeReadAllTickets,
    Permission.AuditReadAll,
  ]);
  if (!actor) return;

  const horizonRaw = Number(req.query.horizon);
  const horizon = [7, 30, 90].includes(horizonRaw) ? horizonRaw : 30;
  try {
    const summary = await getProcessMiningSummary(actor.organizationId, horizon);
    res.status(200).json(summary);
  } catch (err) {
    console.error("[/api/intake/process-mining] failed:", err);
    res.status(500).json({ error: "Internal error" });
  }
}

export default withRequestLog(handler, "/api/intake/process-mining");
