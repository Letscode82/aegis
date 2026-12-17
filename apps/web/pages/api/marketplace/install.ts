/**
 * POST /api/marketplace/install  body: { key } (MKT)
 * Installs a catalog template into the org: an agent (createAgentDefinition,
 * executionMode "okf", published v1, chain-sealed) or a ONE Legal workflow
 * (createWorkflow). Everything installed is a real, editable, governed object —
 * no black box. Gated admin:agents:manage.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { createAgentDefinition, listAgentDefinitions } from "@aegis/intake/agent-designer";
import { assertAndAudit } from "../../../lib/authz";
import { MARKETPLACE_TEMPLATES } from "../../../lib/marketplace/catalog";
import { createWorkflow, normalizeWorkflow, listWorkflows } from "../../../lib/custom-workflows";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });
  try {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return res.status(405).json({ ok: false, error: "Method not allowed" });
    }
    await assertAndAudit(user, Permission.AdminAgentsManage, { route: "marketplace.install" });
    const key = String((req.body || {}).key || "");
    const t = MARKETPLACE_TEMPLATES.find((x) => x.key === key);
    if (!t) return res.status(404).json({ ok: false, error: "Unknown template" });

    if (t.kind === "agent" && t.agent) {
      // Don't create a duplicate — if an agent with this name already exists,
      // report it as already installed instead of minting a "…-2".
      const existing = (await listAgentDefinitions(user.organizationId)).find((a) => a.name === t.agent!.name);
      if (existing) return res.status(200).json({ ok: true, alreadyInstalled: true, kind: "agent", agentKey: existing.agentKey, name: existing.name });
      const created = await createAgentDefinition(user.organizationId, { name: t.agent.name, authored: t.agent }, { id: user.id, type: "USER" });
      return res.status(201).json({ ok: true, kind: "agent", agentKey: created.agentKey, name: created.name });
    }
    if (t.kind === "workflow" && t.workflow) {
      const dupe = (await listWorkflows(user.organizationId)).find((w) => w.name === t.workflow!.name);
      if (dupe) return res.status(200).json({ ok: true, alreadyInstalled: true, kind: "workflow", id: dupe.id, name: dupe.name });
      // Validate the catalog steps through the same normalizer the Builder uses.
      const norm = normalizeWorkflow(t.workflow);
      if (!norm.ok) return res.status(400).json({ ok: false, error: norm.error });
      const wf = await createWorkflow(user.organizationId, norm.value, user.id);
      return res.status(201).json({ ok: true, kind: "workflow", id: wf.id, name: wf.name });
    }
    return res.status(400).json({ ok: false, error: "Malformed template" });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
