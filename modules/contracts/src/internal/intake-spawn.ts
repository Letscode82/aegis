/**
 * Intake CLM → Contract spawn + shared-agent extraction (server-only,
 * chain-sealed). The "both are the same" wiring: an approved contract-
 * type intake ticket creates the real Contract row (mirror of the
 * matter-spawn that already links IntakeTicket.matterId), and the shared
 * contract extractor populates its clauses + obligations. The exact same
 * extractor runs from inside the Contracts module on renewal/amendment —
 * one implementation, invoked from two entry points.
 *
 * Idempotent: a ticket that already spawned a contract is skipped.
 * Governance: `contract.created` is attributed to the approving USER; the
 * extracted clauses/obligations are attributed to the AGENT actor, so the
 * ledger distinguishes the human decision from the machine's analysis.
 */
import { prisma, type ContractOrigin } from "@aegis/db";
import { createContract, addClause, createObligation } from "./service";
import { extractContractKnowledge } from "./extract";
import { snapshotContractVersion } from "./versions";
import { startContractReview } from "./review";
import { getTemplateByKey } from "./templates";

interface Actor {
  id: string | null;
  organizationId?: string;
  type?: "USER" | "AGENT" | "SYSTEM";
}

export interface ContractExtractionResult {
  clauses: number;
  obligations: number;
}

/**
 * Persist the shared extractor's output onto a contract. Every clause +
 * obligation is chain-sealed as an AGENT-actor mutation. Reusable by the
 * Contracts module's own renewal/amendment review — the single
 * "run the contract agent over this text" surface.
 */
export async function extractAndPersistContractKnowledge(
  organizationId: string,
  contractId: string,
  sourceText: string,
  contractType: string,
  actor: Actor = { id: null, type: "AGENT" },
  opts?: { initialSnapshotLabel?: string },
): Promise<ContractExtractionResult> {
  // Origin-aware extraction: our own authored paper is captured as standard,
  // not deviation-reviewed against the playbook (that is for third-party paper).
  const originRow = await prisma.contract.findUnique({ where: { id: contractId }, select: { origin: true } });
  const { clauses, obligations } = extractContractKnowledge(sourceText, contractType, { origin: originRow?.origin });
  const agentActor = { id: actor.id, type: "AGENT" as const };
  const now = Date.now();
  const day = 86_400_000;

  for (const c of clauses) {
    await addClause(organizationId, contractId, c, agentActor);
  }
  for (const o of obligations) {
    await createObligation(
      organizationId,
      contractId,
      {
        description: o.description,
        dueDate: o.dueInDays != null ? new Date(now + o.dueInDays * day) : null,
        recurrence: o.recurrence,
      },
      agentActor,
    );
  }
  // CTR-5b — freeze this extraction as a contract version so the redline
  // history starts on spawn. Best-effort; never blocks the extraction.
  try {
    const existing = await prisma.contractVersion.count({ where: { contractId } });
    await snapshotContractVersion(
      organizationId,
      contractId,
      {
        label: existing === 0 ? opts?.initialSnapshotLabel ?? "Initial extraction" : "Re-review",
        source: existing === 0 ? "SPAWN" : "EXTRACTION",
      },
      { id: actor.id, type: "AGENT" },
    );
  } catch { /* snapshot is non-critical */ }
  return { clauses: clauses.length, obligations: obligations.length };
}

export interface SpawnContractFromIntakeInput {
  organizationId: string;
  sourceIntakeTicketId: string;
  title: string;
  /** Human-facing contract type, e.g. "NDA" | "Master Services Agreement". */
  contractType: string;
  description?: string | null;
  matterId?: string | null;
  counterpartyId?: string | null;
  /** Whose paper this is. THIRD_PARTY drives deviation review; defaults to OUR_PAPER. */
  origin?: ContractOrigin;
  /**
   * When true (third-party / opposition paper), run the graded playbook review
   * right after extraction so the spawned contract already carries the AI's
   * redline work product for the human to sign off in the Redline workspace.
   * Best-effort — a review failure never fails the spawn.
   */
  runReview?: boolean;
  /** Review posture passthrough (OUR_SIDE / THEIR_SIDE / MUTUAL). */
  perspective?: string | null;
  /**
   * For our-paper drafts: the template key (oKF store) to draft the body from —
   * e.g. "mutual-nda", "msa-standard". When set and resolvable, the spawned
   * contract's body IS the approved template (a real first draft), and the
   * extractor reads that body. Falls back to description-based extraction if the
   * template is missing. Ignored when `runReview` is set (third-party paper).
   */
  templateKey?: string | null;
}

export interface SpawnContractResult {
  contractId: string;
  title: string;
  clauses: number;
  obligations: number;
  /** The graded review id, when a third-party review was run at spawn time. */
  reviewId?: string | null;
}

/**
 * Create a Contract from an approved intake ticket and run the shared
 * extractor over its description. Returns null if a contract already
 * exists for this ticket (idempotent) — callers treat null as "nothing
 * to do".
 */
export async function spawnContractFromIntake(
  input: SpawnContractFromIntakeInput,
  actor: Actor,
): Promise<SpawnContractResult | null> {
  const existing = await prisma.contract.findFirst({
    where: { organizationId: input.organizationId, sourceIntakeTicketId: input.sourceIntakeTicketId },
    select: { id: true },
  });
  if (existing) return null;

  // Our-paper draft: resolve the approved template body so the spawned
  // contract is a real first draft (not a shell extracted from the request
  // text). Best-effort — a missing template falls back to the description.
  let templateBody: string | null = null;
  if (!input.runReview && input.templateKey) {
    try {
      const tpl = await getTemplateByKey(input.organizationId, input.templateKey);
      if (tpl?.body?.trim()) templateBody = tpl.body;
    } catch { /* fall back to description-based extraction */ }
  }

  const contract = await createContract(
    input.organizationId,
    {
      title: input.title,
      type: input.contractType,
      status: "IN_REVIEW",
      counterpartyId: input.counterpartyId ?? null,
      matterId: input.matterId ?? null,
      sourceIntakeTicketId: input.sourceIntakeTicketId,
      origin: input.origin ?? undefined,
      draftText: templateBody ?? undefined,
    },
    { id: actor.id, type: actor.type ?? "USER" },
  );

  const ext = await extractAndPersistContractKnowledge(
    input.organizationId,
    contract.id,
    templateBody ?? input.description ?? input.title,
    input.contractType,
    { id: actor.id, type: "AGENT" },
  );

  // Third-party paper: run the graded playbook review now so the ticket's work
  // product is a real redline the reviewer signs off (ties intake → the Redline
  // workspace). Best-effort: a review failure must never fail the spawn.
  let reviewId: string | null = null;
  if (input.runReview) {
    try {
      const review = await startContractReview(
        input.organizationId,
        contract.id,
        { paperType: "THEIR_PAPER" },
        { id: actor.id, type: actor.type ?? "USER" },
      );
      reviewId = review.id;
    } catch { /* review is best-effort; spawn succeeds regardless */ }
  }

  return { contractId: contract.id, title: input.title, clauses: ext.clauses, obligations: ext.obligations, reviewId };
}
