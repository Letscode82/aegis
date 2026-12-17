/**
 * POST /api/admin/agents/[agentKey]/evals/run (AG3) — run the agent's eval
 * suite: each case's sample ticket through the current (draft) definition, then
 * assert the recommendation. Returns per-case pass/fail. Nothing is mutated.
 * Gated by `admin:agents:manage`.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission } from "@aegis/auth";
import { runEvalSuite } from "@aegis/intake/agent-preview";
import { requireActor } from "../../../../../../lib/matter-actor";

// Each case is a Claude call — a suite can run a while.
export const config = { maxDuration: 60 };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const actor = await requireActor(req, res, Permission.AdminAgentsManage);
  if (!actor) return;
  const agentKey = String(req.query.agentKey || "");
  if (!agentKey) return res.status(400).json({ ok: false, error: "agentKey required" });
  try {
    const suite = await runEvalSuite(actor.organizationId, agentKey);
    if (!suite) return res.status(404).json({ ok: false, error: "Unknown agent" });
    return res.status(200).json({ ok: true, ...suite });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String((err as Error).message || err) });
  }
}
