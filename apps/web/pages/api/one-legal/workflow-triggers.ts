/**
 * GET /api/one-legal/workflow-triggers — the trigger keywords of active
 * authored workflows (G1-2). The ONE Legal console fetches this so a request
 * matching a user-built workflow is routed to the governed planner (/run), the
 * same way a code-recipe trigger is. Trigger phrases are not sensitive, so this
 * is readable by any ONE Legal user (intake:create_ticket), unlike the
 * admin-gated authoring endpoints.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { assertAndAudit } from "../../../lib/authz";
import { prisma } from "@aegis/db";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });
  try {
    await assertAndAudit(user, Permission.IntakeCreateTicket, { route: "one-legal.workflow-triggers" });
    let rows: Array<{ id: string; name: string; triggerKeywords: string[] }> = [];
    try {
      rows = await prisma.oneLegalWorkflow.findMany({ where: { organizationId: user.organizationId, isActive: true }, orderBy: { updatedAt: "desc" }, take: 200, select: { id: true, name: true, triggerKeywords: true } });
    } catch { rows = []; } // table not deployed yet
    return res.status(200).json({ ok: true, workflows: rows });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
