/**
 * GET    /api/one-legal/workflows/[id]  — one authored workflow (G1).
 * PUT    /api/one-legal/workflows/[id]  — update it.
 * DELETE /api/one-legal/workflows/[id]  — remove it.
 *
 * Gated admin:agents:manage; chain-sealed in the service.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { assertAndAudit } from "../../../../lib/authz";
import { getWorkflow, updateWorkflow, deleteWorkflow, normalizeWorkflow } from "../../../../lib/custom-workflows";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });
  const id = typeof req.query.id === "string" ? req.query.id : "";
  try {
    if (req.method === "GET") {
      await assertAndAudit(user, Permission.AdminAgentsManage, { route: "one-legal.workflows.get" });
      const wf = await getWorkflow(user.organizationId, id);
      if (!wf) return res.status(404).json({ ok: false, error: "Workflow not found." });
      return res.status(200).json({ ok: true, workflow: wf });
    }
    if (req.method === "PUT") {
      await assertAndAudit(user, Permission.AdminAgentsManage, { resourceType: "OneLegalWorkflow", resourceId: id, route: "one-legal.workflows.update" });
      const norm = normalizeWorkflow(req.body);
      if (!norm.ok) return res.status(400).json({ ok: false, error: norm.error });
      const wf = await updateWorkflow(user.organizationId, id, norm.value, user.id);
      if (!wf) return res.status(404).json({ ok: false, error: "Workflow not found." });
      return res.status(200).json({ ok: true, workflow: wf });
    }
    if (req.method === "DELETE") {
      await assertAndAudit(user, Permission.AdminAgentsManage, { resourceType: "OneLegalWorkflow", resourceId: id, route: "one-legal.workflows.delete" });
      const ok = await deleteWorkflow(user.organizationId, id, user.id);
      if (!ok) return res.status(404).json({ ok: false, error: "Workflow not found." });
      return res.status(200).json({ ok: true });
    }
    res.setHeader("Allow", "GET, PUT, DELETE");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
