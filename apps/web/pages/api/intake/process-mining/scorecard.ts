/**
 * GET /api/intake/process-mining/scorecard?horizon=30&format=csv|json
 *
 * The department coaching scorecard (Phase 3): per-department volume, median
 * cycle, wait ratio, AI-triage rate, and "needed-more-info" (filed-incomplete)
 * rate. Downloadable as CSV (opens in Excel for a coaching deck) or JSON.
 *
 * Authorization: identical to the Time & Motion summary — caller must hold
 * `intake:read_all_tickets` OR `audit:read_all`. Read-only, no audit rows.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { withRequestLog } from "@aegis/observability";
import { Permission } from "@aegis/auth";
import { getProcessMiningSummary, scorecardToCsv } from "@aegis/intake/process-mining";
import { requireActorAny } from "../../../../lib/matter-actor";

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
  const format = req.query.format === "csv" ? "csv" : "json";

  try {
    const summary = await getProcessMiningSummary(actor.organizationId, horizon);
    const rows = summary.departmentScorecard;

    if (format === "csv") {
      const csv = scorecardToCsv(rows);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="intake-dept-scorecard-${horizon}d.csv"`,
      );
      return res.status(200).send(csv);
    }

    return res.status(200).json({
      ok: true,
      generatedAt: summary.generatedAt,
      horizonDays: horizon,
      scorecard: rows,
    });
  } catch (err) {
    console.error("[/api/intake/process-mining/scorecard] failed:", err);
    return res.status(500).json({ error: "Internal error" });
  }
}

export default withRequestLog(handler, "/api/intake/process-mining/scorecard");
