/**
 * GET  /api/admin/agents — list every agent definition for the org (Agent
 *   Designer landing).
 * POST /api/admin/agents — create a NEW agent (AG1): a blank oKF skeleton, or a
 *   deep clone of an existing agent (body: { name, cloneFromKey? }). The new
 *   agent runs executionMode "okf" and is published at v1 (chain-sealed).
 *
 * Both gated by `admin:agents:manage`.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission } from "@aegis/auth";
import { listAgentDefinitions, createAgentDefinition } from "@aegis/intake/agent-designer";
import { requireActor } from "../../../../lib/matter-actor";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === "GET") {
    const actor = await requireActor(req, res, Permission.AdminAgentsManage);
    if (!actor) return;
    const agents = await listAgentDefinitions(actor.organizationId);
    return res.status(200).json({ ok: true, agents });
  }
  if (req.method === "POST") {
    const actor = await requireActor(req, res, Permission.AdminAgentsManage);
    if (!actor) return;
    try {
      const body = (req.body || {}) as { name?: string; cloneFromKey?: string };
      const created = await createAgentDefinition(
        actor.organizationId,
        { name: String(body.name || ""), cloneFromKey: body.cloneFromKey ? String(body.cloneFromKey) : null },
        { id: actor.id, type: "USER" },
      );
      return res.status(201).json({ ok: true, ...created });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
    }
  }
  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
