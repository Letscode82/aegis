/**
 * Governed-action intake record (two-tier model).
 *
 * ONE Legal runs two tiers of request. Tier 1 (assistance — ask, analyze,
 * deep review, research, draft) needs no approval ladder and leaves no
 * ticket. Tier 2 (a governed mutation: open a matter, draft a contract, file
 * a DSAR, create/notice a legal hold, start a review) is human-approved in
 * the console, executes through the universal governed gate
 * (`executeGovernedTool`), and THEN back-fills a tracking intake ticket here
 * so the governed action carries a REQ number and surfaces in the intake
 * queue, linked to the resource it created.
 *
 * This is a sanctioned, dedicated create path — deliberately NOT the
 * `saveTicketsV8` chokepoint. The governed action already ran (resource +
 * AgentDecision + chain-sealed audit all exist), so this record must not
 * re-run routing rules or re-spawn a matter/contract. It writes one
 * `intake.ticket.created` audit row of its own, the same canonical action the
 * chokepoint uses, so the ledger stays complete.
 *
 * Fail-loud discipline (CLAUDE.md "Auto-create patterns are seed/dev only"):
 * the requester is the acting user's Person. If that Person can't be
 * resolved, the tracking ticket is skipped — never fabricated — because the
 * governed action and its evidence row already stand on their own.
 *
 * Server-only. Reached from the composition root (apps/web) via
 * `@aegis/intake/governed`; never imported by another module's internals.
 */
import {
  prisma,
  logAudit,
  nextRequestNumberInTx,
  IntakeSource,
  IntakeStatus,
} from "@aegis/db";
import { startWorkflow } from "@aegis/workflow";
import { defaultLadderKeyForType } from "../workflow-bridge/server";

export interface GovernedActionTicketInput {
  organizationId: string;
  /** The acting (human-approving) user — becomes assignee + audit actor. */
  actor: { id: string; name?: string | null };
  /** The governed tool that ran (id + display label). */
  tool: { id: string; label: string };
  /** The free-text request the action was derived from. */
  requestText: string;
  /** The resource the governed action produced / acted on. `badge` is the
   *  short kind label (e.g. "Contract · NDA") shown on the result card. */
  resource: { type: string; id: string; label: string; navigate: string; badge?: string };
  /** A finished work product the step produced (e.g. a clearance memo saved as
   *  a Document). Recorded on the ticket so the deliverable is findable from the
   *  Intake REQ after the workflow — the request's durable home. */
  deliverable?: { documentId: string | null; title: string } | null;
  /** Typed matter link when the resource is (or hangs off) a matter. */
  matterId?: string | null;
  /**
   * When this action is one step of a multi-step ONE Legal workflow, the run is
   * consolidated into ONE tracking ticket (not one REQ per step). `runId` is
   * stable for the whole run; `labels` are the full plan's step titles; `stepIndex`
   * is the 0-based index of the step that just completed. The first step mints the
   * ticket (storing `runId`); later steps advance its ladder in place.
   */
  workflow?: { runId: string; stepIndex: number; labels: string[] } | null;
}

export interface GovernedActionTicketResult {
  /** The minted "REQ-<n>" id, also the ticket's primary key. */
  ticketId: string;
}

/** Human-facing intake "type" label per governed tool. */
const TOOL_TYPE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  "matter.create": "Matter — opened via ONE Legal",
  "contracts.draft": "Contract — drafted via ONE Legal",
  "privacy.dsar.create": "DSAR — filed via ONE Legal",
  "matter.legalhold.create": "Legal Hold — created via ONE Legal",
  "matter.legalhold.notice": "Hold Notice — issued via ONE Legal",
  "matter.review.start": "Document Review — started via ONE Legal",
  "spend.invoice.review": "Invoice Review — run via ONE Legal",
  "matter.investigation.start": "Investigation — opened via ONE Legal",
  "privacy.incident.create": "Privacy/Cyber Incident — opened via ONE Legal",
  "privacy.dpia.create": "DPIA — opened via ONE Legal",
  "privacy.ropa.create": "ROPA entry — registered via ONE Legal",
  "risk.sanctions.screen": "Sanctions Screen — run via ONE Legal",
});

/** The live step-ladder for a workflow ticket, built from the plan's step
 *  titles: everything up to and including the just-completed step is done; the
 *  next step is active. Shown in the Cockpit via WorkflowSteps. */
/**
 * Governed-resource types whose OWNING module runs the authoritative approval
 * ladder itself (contracts route for approval on a `Contract`-entity workflow
 * with the real stages + AI risk review). For these we do NOT also start a
 * parallel `intake_ticket` ladder — the Cockpit renders the resource's own
 * ladder, so the Intake and module views show one state. Keep in sync with
 * WorkflowLadderCard's `RESOURCE_LADDER_ENTITY` on the client.
 */
const RESOURCE_OWNS_MODULE_LADDER: ReadonlySet<string> = new Set(["Contract", "ContractReview"]);

/** Per-step outcome snapshot stored on the run's ticket (aiTriageJson.steps),
 *  keyed by stepIndex. It is the record `findCompletedWorkflowStep` reads so a
 *  re-approved step is replayed instead of re-executed (server-side idempotency).
 */
function stepSnapshot(input: GovernedActionTicketInput) {
  return {
    toolId: input.tool.id,
    resourceType: input.resource.type,
    resourceId: input.resource.id,
    resourceLabel: input.resource.label,
    navigate: input.resource.navigate,
    badge: input.resource.badge ?? null,
    deliverable: input.deliverable ?? null,
  };
}

function ladderFromPlan(labels: string[] | undefined, stepIndex: number) {
  const steps = (Array.isArray(labels) ? labels : [])
    .filter((l) => typeof l === "string" && l.trim())
    .map((label, i) => ({
      label: String(label).slice(0, 120),
      done: i <= stepIndex,
      ...(i === stepIndex + 1 ? { active: true } : {}),
    }));
  return steps.length ? steps : [{ label: "Working", active: true }];
}

/**
 * Back-fill the tracking intake ticket for a governed ONE Legal action.
 * Returns the minted REQ id, or null when no requester Person resolves (the
 * governed action is unaffected either way).
 */
export async function recordGovernedActionTicket(
  input: GovernedActionTicketInput,
): Promise<GovernedActionTicketResult | null> {
  const { organizationId, actor } = input;

  const person = await prisma.person.findFirst({
    where: { organizationId, userId: actor.id },
    select: { id: true },
  });
  if (!person) return null;

  const desc = input.requestText.replace(/\s+/g, " ").trim().slice(0, 2000);
  const typeLabel =
    TOOL_TYPE_LABEL[input.tool.id] || `${input.tool.label} — via ONE Legal`;
  const runId = input.workflow?.runId || null;

  // Multi-step workflow → ONE ticket per run. If an earlier step already minted
  // the ticket for this run, advance its ladder in place (and link the matter the
  // moment a step creates one, e.g. breach: incident → matter) instead of minting
  // a new REQ for every step.
  if (runId) {
    const existing = await prisma.intakeTicket.findFirst({
      where: { organizationId, aiTriageJson: { path: ["workflowRunId"], equals: runId } },
      select: { id: true, matterId: true, aiTriageJson: true },
    });
    if (existing) {
      const prevTriage = (existing.aiTriageJson as Record<string, unknown>) || {};
      await prisma.intakeTicket.update({
        where: { id: existing.id },
        data: {
          workflowJson: ladderFromPlan(input.workflow?.labels, input.workflow?.stepIndex ?? 0) as never,
          ...(input.matterId && !existing.matterId ? { matterId: input.matterId } : {}),
          aiTriageJson: {
            ...prevTriage,
            lastStep: { toolId: input.tool.id, resourceType: input.resource.type, resourceId: input.resource.id, resourceLabel: input.resource.label },
            // Per-step outcome map for idempotent replay (findCompletedWorkflowStep).
            steps: { ...((prevTriage.steps as Record<string, unknown>) || {}), [String(input.workflow?.stepIndex ?? 0)]: stepSnapshot(input) },
            // A later step produced the run's deliverable — surface it on the REQ.
            ...(input.deliverable ? { deliverable: input.deliverable } : {}),
          } as never,
        },
      });
      await logAudit({
        organizationId,
        actorId: actor.id,
        actorType: "USER",
        action: "intake.ticket.workflow_advanced",
        resourceType: "IntakeTicket",
        resourceId: existing.id,
        afterJson: { toolId: input.tool.id, stepIndex: input.workflow?.stepIndex ?? 0, resourceId: input.resource.id },
        metadata: { source: "one-legal", governed: true, workflowRunId: runId },
      });
      return { ticketId: existing.id };
    }
  }

  // Reserve the REQ number and insert the ticket in one advisory-locked
  // transaction so concurrent governed actions can't mint the same id.
  const ticketId = await prisma.$transaction(async (tx) => {
    const id = await nextRequestNumberInTx(tx, organizationId);
    await tx.intakeTicket.create({
      data: {
        id,
        organizationId,
        requesterId: person.id,
        matterId: input.matterId ?? null,
        source: IntakeSource.COPILOT,
        type: typeLabel,
        priority: "Medium",
        // The action was already approved + executed in the console, so this
        // record lands IN the working queue — not awaiting triage, not
        // closed. It tracks live governed work and links back to the resource.
        status: IntakeStatus.IN_REVIEW,
        stage: "triaged",
        description: desc || typeLabel,
        assignedTo: actor.name || "ONE Legal",
        assignedToUserId: actor.id,
        slaHours: 24,
        slaStatus: "On Track",
        aiTriageJson: {
          source: "one-legal",
          governed: true,
          toolId: input.tool.id,
          resourceType: input.resource.type,
          resourceId: input.resource.id,
          resourceLabel: input.resource.label,
          navigate: input.resource.navigate,
          ...(runId ? { workflowRunId: runId, steps: { [String(input.workflow?.stepIndex ?? 0)]: stepSnapshot(input) } } : {}),
          ...(input.deliverable ? { deliverable: input.deliverable } : {}),
        } as never,
        workflowJson: (runId
          ? ladderFromPlan(input.workflow?.labels, input.workflow?.stepIndex ?? 0)
          : [
              { label: "Requested (ONE Legal)", done: true },
              { label: `Approved — ${input.tool.label}`, done: true },
              { label: `Created ${input.resource.label}`, done: true },
              { label: "Working", active: true },
            ]) as never,
      },
    });
    return id;
  });

  await logAudit({
    organizationId,
    actorId: actor.id,
    actorType: "USER",
    action: "intake.ticket.created",
    resourceType: "IntakeTicket",
    resourceId: ticketId,
    afterJson: {
      status: "IN_REVIEW",
      source: "copilot",
      governed: true,
      toolId: input.tool.id,
    },
    metadata: {
      source: "one-legal",
      governed: true,
      resourceType: input.resource.type,
      resourceId: input.resource.id,
    },
  });

  // Phase 1c — auto-assign the matching governance ladder so the Triage Cockpit
  // renders a live ladder (RAG / SLA / approve-reject) for this workflow, running
  // in the ticket's own module context. Queue-only: startWorkflow queues the
  // opening step (it does NOT run an agent inline), so we stay within the request
  // budget. Best-effort — a missing/unseeded library never blocks the governed
  // action, which already stands on its AgentDecision + chain-sealed audit.
  //
  // One workflow, one ladder: when the resource runs its OWN authoritative
  // module ladder (contracts route for approval on entityType="Contract" with
  // the real stages + AI risk review), we must NOT spin up a parallel skeleton
  // on the intake ticket — that is exactly the "two different ladders for REQ-xxxx"
  // the Cockpit vs Contracts views showed. The Cockpit renders the resource's
  // ladder instead (see WorkflowLadderCard's resource-awareness).
  try {
    const ownsModuleLadder = RESOURCE_OWNS_MODULE_LADDER.has(input.resource.type);
    const ladderKey = ownsModuleLadder ? null : defaultLadderKeyForType(typeLabel);
    if (ladderKey) {
      const def = await prisma.workflowDefinition.findUnique({
        where: { organizationId_key: { organizationId, key: ladderKey } },
        select: { isActive: true },
      });
      if (def?.isActive) {
        const already = await prisma.workflowInstance.findFirst({
          where: { organizationId, entityType: "intake_ticket", entityId: ticketId },
          select: { id: true },
        });
        if (!already) {
          await startWorkflow({
            organizationId,
            definitionKey: ladderKey,
            entityType: "intake_ticket",
            entityId: ticketId,
            startedById: actor.id,
            context: { source: "one-legal", governed: true, toolId: input.tool.id, resourceId: input.resource.id },
          });
        }
      }
    }
  } catch { /* ladder is best-effort — never blocks the governed action */ }

  return { ticketId };
}

/** A workflow step's recorded outcome, for idempotent replay. */
export interface CompletedWorkflowStep {
  ticketId: string;
  toolId: string;
  resourceType: string;
  resourceId: string;
  resourceLabel: string;
  navigate: string;
  badge: string | null;
  deliverable: { documentId: string | null; title: string } | null;
}

/**
 * Server-side idempotency: has step `stepIndex` of workflow run `runId` already
 * executed? Returns its recorded outcome (so the caller replays it instead of
 * re-running the mutation), or null. Reads the run's consolidated tracking
 * ticket (aiTriageJson.steps), written by recordGovernedActionTicket. This is
 * what stops a re-approved step from creating a duplicate contract/review/etc.
 */
export async function findCompletedWorkflowStep(
  organizationId: string,
  runId: string,
  stepIndex: number,
): Promise<CompletedWorkflowStep | null> {
  if (!runId) return null;
  const ticket = await prisma.intakeTicket.findFirst({
    where: { organizationId, aiTriageJson: { path: ["workflowRunId"], equals: runId } },
    select: { id: true, aiTriageJson: true },
  });
  if (!ticket) return null;
  const triage = (ticket.aiTriageJson as Record<string, unknown>) || {};
  const steps = (triage.steps as Record<string, unknown>) || {};
  const snap = steps[String(stepIndex)] as Record<string, unknown> | undefined;
  if (!snap || typeof snap !== "object" || typeof snap.resourceId !== "string" || typeof snap.toolId !== "string") return null;
  return {
    ticketId: ticket.id,
    toolId: snap.toolId,
    resourceType: typeof snap.resourceType === "string" ? snap.resourceType : "",
    resourceId: snap.resourceId,
    resourceLabel: typeof snap.resourceLabel === "string" ? snap.resourceLabel : snap.resourceId,
    navigate: typeof snap.navigate === "string" ? snap.navigate : "",
    badge: typeof snap.badge === "string" ? snap.badge : null,
    deliverable: snap.deliverable && typeof snap.deliverable === "object" ? (snap.deliverable as { documentId: string | null; title: string }) : null,
  };
}
