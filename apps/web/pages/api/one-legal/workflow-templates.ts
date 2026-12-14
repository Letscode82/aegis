/**
 * GET /api/one-legal/workflow-templates — the built-in starting points (G2).
 *
 * Read-only catalog the Workflow Builder's "Start from template" picker reads.
 * Gated admin:agents:manage (same grant as the Workflow Builder itself). The
 * returned shape matches the authoring form so the UI can pre-fill it directly.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { assertAndAudit } from "../../../lib/authz";
import { WORKFLOW_TEMPLATES } from "../../../lib/custom-workflows";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });
  try {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return res.status(405).json({ ok: false, error: "Method not allowed" });
    }
    await assertAndAudit(user, Permission.AdminAgentsManage, { route: "one-legal.workflow-templates.list" });
    return res.status(200).json({ ok: true, templates: WORKFLOW_TEMPLATES });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
