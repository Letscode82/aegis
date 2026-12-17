/**
 * GET  /api/admin/agents — list every agent definition for the org (Agent
 *   Designer landing).
 * POST /api/admin/agents — create a NEW agent:
 *   - blank oKF skeleton (body: { name })                              [AG1]
 *   - deep clone of an existing agent (body: { name, cloneFromKey })   [AG1]
 *   - AI-authored from a description (body: { name?, authorPrompt })   [AG2]
 *   The new agent runs executionMode "okf" and is published at v1 (chain-sealed).
 *
 * Both gated by `admin:agents:manage`.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission } from "@aegis/auth";
import { listAgentDefinitions, createAgentDefinition } from "@aegis/intake/agent-designer";
import { authorAgentSpec } from "@aegis/intake/agent-preview";
import { requireActor } from "../../../../lib/matter-actor";

// AG2 authoring calls Claude (can run 20-40s) — give the function room.
export const config = { maxDuration: 60 };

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
      const body = (req.body || {}) as { name?: string; cloneFromKey?: string; authorPrompt?: string };
      const authorPrompt = typeof body.authorPrompt === "string" ? body.authorPrompt.trim() : "";
      // AG2 — author a full spec from a description, then create from it.
      const authored = authorPrompt ? await authorAgentSpec(authorPrompt, body.name ? String(body.name) : undefined) : null;
      const name = String(body.name || authored?.name || "").trim();
      const created = await createAgentDefinition(
        actor.organizationId,
        { name, cloneFromKey: body.cloneFromKey ? String(body.cloneFromKey) : null, authored },
        { id: actor.id, type: "USER" },
      );
      return res.status(201).json({ ok: true, ...created, authored: !!authored });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
    }
  }
  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
