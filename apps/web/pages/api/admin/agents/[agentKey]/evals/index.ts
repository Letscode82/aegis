/**
 * Agent eval suite (AG3) — the sample tickets + expected outcomes for an agent.
 *   GET → { evals: { requirePassing, cases[] } }
 *   PUT → save            body: { evals }
 * Gated by `admin:agents:manage`. Saving is chain-sealed (agent.evals.updated).
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission } from "@aegis/auth";
import { getAgentEvals, saveAgentEvals } from "@aegis/intake/agent-designer";
import { requireActor } from "../../../../../../lib/matter-actor";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await requireActor(req, res, Permission.AdminAgentsManage);
  if (!actor) return;
  const agentKey = String(req.query.agentKey || "");
  if (!agentKey) return res.status(400).json({ ok: false, error: "agentKey required" });

  if (req.method === "GET") {
    const evals = await getAgentEvals(actor.organizationId, agentKey);
    return res.status(200).json({ ok: true, evals });
  }
  if (req.method === "PUT") {
    try {
      const evals = await saveAgentEvals(actor.organizationId, agentKey, (req.body || {}).evals, { id: actor.id, type: "USER" });
      return res.status(200).json({ ok: true, evals });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
    }
  }
  res.setHeader("Allow", "GET, PUT");
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
