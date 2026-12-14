/**
 * G1 — user-authored ONE Legal workflows (the self-service Workflow Builder's
 * backend). Persist a named recipe: trigger keywords + an ordered list of
 * governed-tool steps. Validation guarantees every step references a real tool
 * and dependsOn points at an earlier step, so an authored workflow is always
 * executable through the same governed gate as the code recipes. Every mutation
 * is chain-sealed.
 *
 * Composition-root glue (reads the ONE Legal tool registry). The spine detector
 * consults these in G1-2; this file is the model + CRUD only.
 */
import { prisma, logAudit } from "@aegis/db";
import { validToolIds } from "./one-legal/tools";

export interface WorkflowStepInput {
  toolId: string;
  title: string;
  dependsOn: number | null;
}
export interface OneLegalWorkflowInput {
  name: string;
  description?: string | null;
  triggerKeywords: string[];
  steps: WorkflowStepInput[];
  isActive?: boolean;
}

export interface OneLegalWorkflowDTO {
  id: string;
  name: string;
  description: string | null;
  triggerKeywords: string[];
  steps: WorkflowStepInput[];
  isActive: boolean;
  updatedAt: string;
}

/** Normalise + validate an authoring payload. Returns the clean value or an error. */
export function normalizeWorkflow(input: unknown): { ok: true; value: OneLegalWorkflowInput } | { ok: false; error: string } {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim().slice(0, 160) : "";
  if (!name) return { ok: false, error: "A workflow name is required." };
  const description = typeof o.description === "string" ? o.description.trim().slice(0, 1000) || null : null;
  const triggerKeywords = Array.isArray(o.triggerKeywords)
    ? [...new Set(o.triggerKeywords.filter((k): k is string => typeof k === "string").map((k) => k.trim().toLowerCase()).filter(Boolean))].slice(0, 20)
    : [];
  if (triggerKeywords.length === 0) return { ok: false, error: "Add at least one trigger keyword or phrase." };

  const rawSteps = Array.isArray(o.steps) ? o.steps : [];
  if (rawSteps.length === 0) return { ok: false, error: "Add at least one step." };
  if (rawSteps.length > 12) return { ok: false, error: "A workflow can have at most 12 steps." };
  const valid = validToolIds();
  const steps: WorkflowStepInput[] = [];
  for (let i = 0; i < rawSteps.length; i++) {
    const s = (rawSteps[i] && typeof rawSteps[i] === "object" ? rawSteps[i] : {}) as Record<string, unknown>;
    const toolId = typeof s.toolId === "string" ? s.toolId : "";
    if (!valid.has(toolId)) return { ok: false, error: `Step ${i + 1}: unknown tool "${toolId}".` };
    const title = (typeof s.title === "string" && s.title.trim() ? s.title.trim() : toolId).slice(0, 120);
    let dependsOn: number | null = null;
    if (s.dependsOn != null) {
      const d = Number(s.dependsOn);
      if (!Number.isInteger(d) || d < 0 || d >= i) return { ok: false, error: `Step ${i + 1}: dependsOn must reference an earlier step.` };
      dependsOn = d;
    }
    steps.push({ toolId, title, dependsOn });
  }
  const isActive = o.isActive === undefined ? true : o.isActive === true;
  return { ok: true, value: { name, description, triggerKeywords, steps, isActive } };
}

const toDTO = (w: { id: string; name: string; description: string | null; triggerKeywords: string[]; stepsJson: unknown; isActive: boolean; updatedAt: Date }): OneLegalWorkflowDTO => ({
  id: w.id,
  name: w.name,
  description: w.description,
  triggerKeywords: w.triggerKeywords,
  steps: (Array.isArray(w.stepsJson) ? w.stepsJson : []) as WorkflowStepInput[],
  isActive: w.isActive,
  updatedAt: new Date(w.updatedAt).toISOString(),
});

const SELECT = { id: true, name: true, description: true, triggerKeywords: true, stepsJson: true, isActive: true, updatedAt: true } as const;

export async function listWorkflows(organizationId: string): Promise<OneLegalWorkflowDTO[]> {
  const rows = await prisma.oneLegalWorkflow.findMany({ where: { organizationId }, orderBy: { updatedAt: "desc" }, take: 200, select: SELECT });
  return rows.map(toDTO);
}

export async function getWorkflow(organizationId: string, id: string): Promise<OneLegalWorkflowDTO | null> {
  const row = await prisma.oneLegalWorkflow.findFirst({ where: { id, organizationId }, select: SELECT });
  return row ? toDTO(row) : null;
}

export async function createWorkflow(organizationId: string, value: OneLegalWorkflowInput, actorId: string): Promise<OneLegalWorkflowDTO> {
  const row = await prisma.oneLegalWorkflow.create({
    data: { organizationId, name: value.name, description: value.description ?? null, triggerKeywords: value.triggerKeywords, stepsJson: value.steps as never, isActive: value.isActive ?? true, createdById: actorId },
    select: SELECT,
  });
  await logAudit({ organizationId, actorId, actorType: "USER", action: "one_legal.workflow.created", resourceType: "OneLegalWorkflow", resourceId: row.id, afterJson: { name: value.name, steps: value.steps.length, triggerKeywords: value.triggerKeywords } as never, metadata: { source: "workflow-builder" } as never });
  return toDTO(row);
}

export async function updateWorkflow(organizationId: string, id: string, value: OneLegalWorkflowInput, actorId: string): Promise<OneLegalWorkflowDTO | null> {
  const existing = await prisma.oneLegalWorkflow.findFirst({ where: { id, organizationId }, select: { id: true } });
  if (!existing) return null;
  const row = await prisma.oneLegalWorkflow.update({
    where: { id },
    data: { name: value.name, description: value.description ?? null, triggerKeywords: value.triggerKeywords, stepsJson: value.steps as never, isActive: value.isActive ?? true },
    select: SELECT,
  });
  await logAudit({ organizationId, actorId, actorType: "USER", action: "one_legal.workflow.updated", resourceType: "OneLegalWorkflow", resourceId: id, afterJson: { name: value.name, steps: value.steps.length, isActive: value.isActive } as never, metadata: { source: "workflow-builder" } as never });
  return toDTO(row);
}

/** A built spine from an authored workflow — same shape the code recipes emit. */
export interface AuthoredSpine {
  label: string;
  workflowId: string;
  steps: Array<{ toolId: string; title: string; request: string; dependsOn: number | null }>;
}

/**
 * G1-2 — detect an authored workflow for a request. Consulted AFTER the code
 * recipes (they take precedence) and BEFORE the AI planner. A match is any
 * active workflow one of whose trigger keywords appears in the (lowercased)
 * text; the most recently updated match wins. Each step's request is the
 * original text, so the governed tool derives its args + guided fields exactly
 * as the code recipes do.
 */
export async function detectAuthoredWorkflow(organizationId: string, text: string): Promise<AuthoredSpine | null> {
  const t = (text || "").replace(/\s+/g, " ").trim();
  if (t.length < 3) return null;
  const lower = t.toLowerCase();
  let rows;
  try {
    rows = await prisma.oneLegalWorkflow.findMany({ where: { organizationId, isActive: true }, orderBy: { updatedAt: "desc" }, take: 200, select: { id: true, name: true, triggerKeywords: true, stepsJson: true } });
  } catch {
    return null; // table not deployed / transient — fall through to the AI planner
  }
  for (const w of rows) {
    const kws = Array.isArray(w.triggerKeywords) ? w.triggerKeywords : [];
    if (!kws.some((k) => k && lower.includes(String(k).toLowerCase()))) continue;
    const steps = (Array.isArray(w.stepsJson) ? w.stepsJson : []) as unknown as WorkflowStepInput[];
    if (steps.length === 0) continue;
    return {
      label: w.name,
      workflowId: w.id,
      steps: steps.map((s) => ({ toolId: s.toolId, title: s.title, request: t, dependsOn: s.dependsOn ?? null })),
    };
  }
  return null;
}

export async function deleteWorkflow(organizationId: string, id: string, actorId: string): Promise<boolean> {
  const existing = await prisma.oneLegalWorkflow.findFirst({ where: { id, organizationId }, select: { id: true, name: true } });
  if (!existing) return false;
  await prisma.oneLegalWorkflow.delete({ where: { id } });
  await logAudit({ organizationId, actorId, actorType: "USER", action: "one_legal.workflow.deleted", resourceType: "OneLegalWorkflow", resourceId: id, beforeJson: { name: existing.name } as never, metadata: { source: "workflow-builder" } as never });
  return true;
}
