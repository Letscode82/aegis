/**
 * GET  /api/one-legal/workflows  — list user-authored ONE Legal workflows (G1).
 * POST /api/one-legal/workflows  — create one.
 *
 * The Workflow Builder's backend. Gated admin:agents:manage (the same grant
 * that governs agent/workflow authoring). Behaviour-neutral until G1-2 wires
 * these into the spine detector.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { assertAndAudit } from "../../../../lib/authz";
import { listWorkflows, createWorkflow, normalizeWorkflow } from "../../../../lib/custom-workflows";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });
  try {
    if (req.method === "GET") {
      await assertAndAudit(user, Permission.AdminAgentsManage, { route: "one-legal.workflows.list" });
      return res.status(200).json({ ok: true, workflows: await listWorkflows(user.organizationId) });
    }
    if (req.method === "POST") {
      await assertAndAudit(user, Permission.AdminAgentsManage, { resourceType: "OneLegalWorkflow", route: "one-legal.workflows.create" });
      const norm = normalizeWorkflow(req.body);
      if (!norm.ok) return res.status(400).json({ ok: false, error: norm.error });
      return res.status(201).json({ ok: true, workflow: await createWorkflow(user.organizationId, norm.value, user.id) });
    }
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
