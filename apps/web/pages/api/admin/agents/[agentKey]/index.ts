/**
 * Agent Designer — one agent's definition.
 *   GET  → { document, versions }  (the current editable oKF doc + history)
 *   PUT  → save draft   body: { document }
 *   POST → publish      body: { changeLog? }   (new immutable version, live)
 *
 * Gated by `admin:agents:manage`. Publish is chain-sealed via logAudit in
 * the store. Nothing here touches the AgentDecision gate — this configures
 * WHAT the agent does, never whether a human signs off.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission } from "@aegis/auth";
import {
  getOrSeedAgentDocument,
  saveAgentDraft,
  publishAgentDefinition,
  listAgentDefinitionVersions,
  getAgentEvals,
  deleteAgentDefinition,
} from "@aegis/intake/agent-designer";
import { runEvalSuite } from "@aegis/intake/agent-preview";
import { requireActor } from "../../../../../lib/matter-actor";

// Publish may run the eval gate (Claude calls) before sealing a version.
export const config = { maxDuration: 60 };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const actor = await requireActor(req, res, Permission.AdminAgentsManage);
  if (!actor) return;
  const agentKey = String(req.query.agentKey || "");
  if (!agentKey) return res.status(400).json({ ok: false, error: "agentKey required" });

  if (req.method === "GET") {
    // Lazy-seeds from the static def when this org has no row yet, so the
    // Designer always opens (never a stuck "Loading…" modal).
    const document = await getOrSeedAgentDocument(actor.organizationId, agentKey);
    if (!document) return res.status(404).json({ ok: false, error: "Unknown agent" });
    const versions = await listAgentDefinitionVersions(actor.organizationId, agentKey);
    return res.status(200).json({ ok: true, document, versions });
  }

  if (req.method === "PUT") {
    const document = (req.body ?? {}).document;
    if (!document) return res.status(400).json({ ok: false, error: "document required" });
    try {
      await saveAgentDraft(actor.organizationId, agentKey, document);
    } catch (e) {
      return res.status(400).json({ ok: false, error: String((e as Error).message || e) });
    }
    return res.status(200).json({ ok: true });
  }

  if (req.method === "POST") {
    const body = req.body ?? {};
    const changeLog = body.changeLog ?? null;
    // AG3 — eval gate: when the agent requires passing evals, run the suite and
    // block the publish if any case fails, unless the author explicitly forces
    // it (an override is allowed but recorded in the suite result).
    const evals = await getAgentEvals(actor.organizationId, agentKey);
    if (evals.requirePassing && evals.cases.length > 0 && body.force !== true) {
      const suite = await runEvalSuite(actor.organizationId, agentKey);
      if (suite && !suite.allPass) {
        return res.status(409).json({ ok: false, blocked: true, error: `Publish blocked: ${suite.passed}/${suite.total} evals pass. Fix the failures or override.`, suite });
      }
    }
    const result = await publishAgentDefinition(actor.organizationId, agentKey, changeLog, { id: actor.id, type: "USER" });
    if (!result) return res.status(200).json({ ok: true, published: false, reason: "No changes to publish" });
    return res.status(200).json({ ok: true, published: true, version: result.version });
  }

  if (req.method === "DELETE") {
    try {
      await deleteAgentDefinition(actor.organizationId, agentKey, { id: actor.id, type: "USER" });
      return res.status(200).json({ ok: true, deleted: true });
    } catch (err) {
      return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
    }
  }

  res.setHeader("Allow", "GET, PUT, POST, DELETE");
  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
