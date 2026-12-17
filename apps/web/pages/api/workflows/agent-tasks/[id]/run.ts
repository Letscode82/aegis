/**
 * POST /api/workflows/agent-tasks/[id]/run — execute a pending
 * AGENT-step task with the intake agent registry.
 *
 * Composition-root wiring: apps/web (allowed to import modules)
 * resolves the step's agentKey against @aegis/intake's registry and
 * hands @aegis/workflow.runAgentTask a handler. Conservative
 * governance holds — the run stores FINDINGS on the task (DONE or
 * ESCALATED below the step's minConfidence); it never advances the
 * ladder. The human approver acts on the step informed by them.
 *
 * Gate: mirrors the act route — the current step's approverRole (or
 * platform admin) may trigger a run.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { getResolvedUser } from "@aegis/auth/server";
import { prisma } from "@aegis/db";
import { runAgentTask, WorkflowError, type AgentTaskInput } from "@aegis/workflow";
import { AGENTS_BY_ID } from "@aegis/intake/agents";
import { runPublishedAgent } from "@aegis/intake/agent-preview";
import { ensureServerClaudeTransport } from "@aegis/ai/server";

// The intake agents call Claude; on the server their transport must be installed
// or callClaude falls back to a relative-URL fetch that never resolves and the
// agent degrades to "AI unavailable". Give the run the full serverless window too.
export const config = { maxDuration: 60 };

interface IntakeAgent {
  id: string;
  process(ticket: Record<string, unknown>): Promise<{
    confidence?: number;
    suggestedAction?: string;
    reasoning?: string;
    draftedResponse?: string;
    concerns?: string[];
  }>;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });

  const task = await prisma.workflowAgentTask.findUnique({
    where: { id: String(req.query.id) },
    include: {
      instance: {
        include: { definition: { include: { steps: true } } },
      },
    },
  });
  if (!task || task.instance.organizationId !== user.organizationId)
    return res.status(404).json({ ok: false, error: "Agent task not found" });

  const step = task.instance.definition.steps.find((s) => s.stepOrder === task.stepOrder);
  if (step?.approverRole && user.roleName !== "admin" && user.roleName !== step.approverRole)
    return res.status(403).json({
      ok: false,
      error: `This step is assigned to the '${step.approverRole}' role`,
    });

  try {
    const updated = await runAgentTask(task.id, async (input: AgentTaskInput) => {
      const agentKey = input.agentConfig?.agentKey;
      if (!agentKey) throw new Error("No agent assigned to this step");
      ensureServerClaudeTransport();
      const ticket = (input.context?.ticket ?? input.context ?? {}) as Record<string, unknown>;
      // A built-in agent runs its code process(); a custom agent (oKF-only, no
      // code) runs its published definition through the oKF runtime (AG6).
      const codeAgent = (AGENTS_BY_ID as Record<string, IntakeAgent>)[agentKey] ?? null;
      const rec = codeAgent
        ? await codeAgent.process(ticket)
        : await runPublishedAgent(user.organizationId, agentKey, ticket as never);
      if (!rec) throw new Error(`No agent '${agentKey}' — build and publish it in the Agent Designer first.`);
      return {
        confidence: typeof rec.confidence === "number" ? rec.confidence : 0,
        suggestedAction: rec.suggestedAction ?? "flag-for-review",
        summary: rec.reasoning ?? "",
        detail: {
          draftedResponse: rec.draftedResponse ?? null,
          concerns: rec.concerns ?? [],
        },
      };
    });
    return res.status(200).json({ ok: true, task: updated });
  } catch (err) {
    if (err instanceof WorkflowError)
      return res.status(err.status).json({ ok: false, error: err.message });
    throw err;
  }
}
