/**
 * ONE Legal tool registry (OL-2) — the declarative catalog of governed
 * actions the console can execute across the modules.
 *
 * Each tool wraps a module's public `api.ts` function behind a `Permission`.
 * ONE Legal never mutates directly: it *proposes* a tool for a task; the
 * human clicks Approve in the console; only then does `/api/one-legal/act`
 * run the tool, write an `AgentDecision` (the evidence record) and a
 * chain-sealed `AuditLog` row. Args are derived server-side from the request
 * text (never trusted from the client) and re-validated inside the module.
 *
 * Server-only (imports module `api.ts`). apps/web is the composition root, so
 * importing across modules here is allowed.
 *
 * Adding a tool = one entry. This first cut ships `matter.create`
 * (create-only, reversible via the matter close/archive lifecycle). Legal
 * hold, DSAR, contract-draft tools follow the same shape.
 */
import { Permission, type AuthUser } from "@aegis/auth";
import { createMatter, createInvestigation, createMatterTask, createLegalHold, issueNotice, listNoticeTemplates, type MatterType } from "@aegis/matter";
import {
  authorContractFromTemplate,
  startContractReview,
  submitContractForApproval,
  requestSignature,
  recordRenewalDecision,
  markRenewalNoticeSent,
  updateContract,
  listObligations,
  getContractReview,
} from "@aegis/contracts";
import { createDsarRequest, createIncident, markRegulatorNotified, createAssessment, createRopa } from "@aegis/privacy";
import { runAndPersistReview, approveInvoice } from "@aegis/spend";
import { persistReviewSet } from "@aegis/review";
import { prisma, logAudit, ReviewSetOrigin, DocumentOwnerType } from "@aegis/db";
import { screenTrademark } from "@aegis/intake/trademark";
import { recordGovernedActionTicket, findCompletedWorkflowStep } from "@aegis/intake/governed";
import { screenAgainstSanctions } from "@aegis/intake/sanctions";
import { createHash } from "crypto";
import { assertAndAudit } from "../authz";

export interface OneLegalUser { id: string; organizationId: string }
export interface ToolResult {
  resourceId: string;
  resourceLabel: string;
  label: string;
  navigate: string;
  /** One-line human summary of what the step produced and what to do next —
   *  shown on the ONE Legal result card (e.g. a review's verdict + counts). */
  detail?: string;
  /** Extra query params appended to the deep-link so "Open →" lands on the
   *  exact resource (e.g. { contract: "<id>" }), not just the module list. */
  navParams?: Record<string, string>;
  /** Set by the playbook-review step: the review whose findings the console
   *  surfaces inline (accept / reject each redline before sign-off). */
  reviewId?: string;
  /** A finished work product the step produced (e.g. a clearance memo). The
   *  console renders it in-window — read + download — so the workflow ends with
   *  its deliverable on the same screen, not only a link away. */
  deliverable?: { title: string; markdown: string; documentId?: string };
  /** Set by the route-for-approval step: the contract whose approval ladder the
   *  console renders live and actionable inline (T36) — approving a stage here
   *  drives the same ladder the Cockpit + Contracts show. */
  approvalContractId?: string;
}
/** Some tools act ON an existing resource (e.g. a legal hold needs a matter).
 *  When set, the console renders a picker of that kind before Approve, and
 *  passes the chosen id back as `targetId`. */
export interface ToolTarget { kind: "matter" | "invoice" | "hold" | "contract" | "incident"; label: string }
/** A question the console asks before running a tool, so the created record is
 *  complete (not a stub). Rendered on the proposal card; the answers flow to the
 *  tool's deriveArgs as `values[key]`. Harvey/Legora pattern: gather the context
 *  the action needs. `infer` pre-fills the field from the request text. */
export interface ToolField {
  key: string;
  label: string;
  type: "text" | "number" | "select" | "tags" | "date";
  options?: string[];
  required?: boolean;
  placeholder?: string;
  help?: string;
  infer?: (text: string) => string;
}
export type ToolValues = Record<string, string>;
export interface OneLegalTool<A> {
  id: string;
  label: string;
  kind: "write" | "read";
  permission: Permission;
  resourceType: string;
  needsTarget?: ToolTarget;
  /** Inputs to collect before running, so the record is complete. */
  fields?: ToolField[];
  deriveArgs: (text: string, targetId?: string, values?: ToolValues) => A;
  summary: (args: A) => string;
  run: (args: A, user: OneLegalUser) => Promise<ToolResult>;
}

// ── Field value helpers (shared by the tools' deriveArgs) ────────────────────
function fieldStr(values: ToolValues | undefined, key: string): string {
  return values && typeof values[key] === "string" ? values[key]!.trim() : "";
}
function fieldNum(values: ToolValues | undefined, key: string): number | null {
  const v = fieldStr(values, key);
  if (!v) return null;
  const n = Number(v.replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : null;
}
function fieldTags(values: ToolValues | undefined, key: string): string[] {
  return fieldStr(values, key).split(/[,;\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 40);
}

function inferTitle(text: string): string {
  const s = text.replace(/\s+/g, " ").trim();
  const cap = s.charAt(0).toUpperCase() + s.slice(1);
  return cap.slice(0, 120);
}

const MATTER_TYPE_RULES: Array<[RegExp, MatterType]> = [
  [/\b(sued|lawsuit|litigat|dispute|claim|subpoena|demand letter)\b/i, "LITIGATION"],
  [/\b(harass|discriminat|termination|employee|employment|wrongful)\b/i, "EMPLOYMENT"],
  [/\b(patent|trademark|copyright|\bip\b|inventorship|open.?source)\b/i, "IP"],
  [/\b(merger|acquisition|m&a|divestiture)\b/i, "MA"],
  [/\b(investigat|whistleblow|misconduct)\b/i, "INVESTIGATION"],
  [/\b(regulat|compliance|sanction)\b/i, "REGULATORY"],
  [/\b(breach|ransomware|cyber|exfiltrat|data (?:leak|exposure)|hacked|exposed)\b/i, "INVESTIGATION"],
  [/\b(contract|vendor|msa|nda|transaction|deal|procurement|saas)\b/i, "TRANSACTIONAL"],
];
function inferMatterType(text: string): MatterType {
  for (const [re, ty] of MATTER_TYPE_RULES) if (re.test(text)) return ty;
  return "ADVISORY";
}

interface MatterArgs { title: string; type: MatterType }

const MATTER_TYPES: MatterType[] = ["LITIGATION", "EMPLOYMENT", "IP", "MA", "INVESTIGATION", "REGULATORY", "TRANSACTIONAL", "ADVISORY"];
const matterCreate: OneLegalTool<MatterArgs> = {
  id: "matter.create",
  label: "Open a matter",
  kind: "write",
  permission: Permission.MatterCreate,
  resourceType: "Matter",
  fields: [
    { key: "title", label: "Matter title", type: "text", required: true, infer: inferTitle },
    { key: "type", label: "Matter type", type: "select", required: true, options: MATTER_TYPES as unknown as string[], infer: (t) => inferMatterType(t) },
  ],
  deriveArgs: (text, _t, values) => ({
    title: (fieldStr(values, "title") || inferTitle(text)).slice(0, 180),
    type: (MATTER_TYPES.includes(fieldStr(values, "type") as MatterType) ? fieldStr(values, "type") : inferMatterType(text)) as MatterType,
  }),
  summary: (args) => `Open a ${args.type} matter — "${args.title}"`,
  run: async (args, user) => {
    const m = await createMatter({ title: args.title, type: args.type }, { id: user.id, organizationId: user.organizationId });
    return { resourceId: m.id, resourceLabel: m.matterNumber || m.title || m.id, label: `Matter · ${args.type}`, navigate: "matters" };
  },
};

// Contract type is a free string on the Contract entity ("NDA" | "MSA" | …),
// so there's no enum to violate — infer a sensible label from the request.
function inferContractType(text: string): string {
  const t = text.toLowerCase();
  if (/\bnda\b|non.?disclos|confidential/.test(t)) return "NDA";
  if (/\bmsa\b|master service/.test(t)) return "MSA";
  if (/\bsow\b|statement of work/.test(t)) return "SOW";
  if (/\bdpa\b|data processing/.test(t)) return "DPA";
  if (/licen[cs]/.test(t)) return "License";
  if (/supply|supplier/.test(t)) return "Supply";
  return "Agreement";
}

interface ContractArgs { title: string; type: string; counterparty: string; value: number | null; currency: string; termMonths: number | null; governingLaw: string }

// A standard "our-paper" skeleton the draft step persists as the contract body.
// It is deliberately clause-rich so the deterministic extractor
// (modules/contracts .../extract.ts) populates a real clause set the moment the
// contract exists — which is what makes draft → review chainable without an AI
// call. Review then grades these clauses against the org playbook. The prose is
// standard even-handed boilerplate; the human edits it on the contract page.
// The guided inputs (counterparty / term / governing law) are woven in so the
// draft reflects the deal, not a blank template.
const CONTRACT_SKELETON = (type: string, title: string, opts: { counterparty?: string; termMonths?: number | null; governingLaw?: string } = {}): string => {
  const cp = (opts.counterparty || "").trim() || "the Counterparty";
  const termClause = opts.termMonths ? `an initial term of ${opts.termMonths} months` : "the initial term stated on the cover page";
  const law = (opts.governingLaw || "").trim() || "the State of Delaware";
  return [
    `${title}`,
    ``,
    `This ${type} (the "Agreement") is entered into as of the Effective Date between [Our Company] and ${cp} (each a "Party").`,
    ``,
    `1. Confidentiality. Each party shall keep the other party's Confidential Information confidential and use it solely to perform this Agreement. Confidentiality obligations are mutual and survive for three (3) years after termination.`,
    `2. Term and Termination. This Agreement commences on the Effective Date and continues for ${termClause}. Either party may terminate for convenience on thirty (30) days' written notice, and for cause on material breach uncured within thirty (30) days.`,
    `3. Fees and Payment. Fees are payable Net 45 days from the date of a valid invoice. Disputed amounts are handled in good faith and do not excuse payment of undisputed sums.`,
    `4. Intellectual Property. Each party retains ownership of its background intellectual property. Work product is assigned to the receiving party upon payment, subject to a license-back of background IP needed to use the deliverables.`,
    `5. Limitation of Liability. Except for the customary carve-outs (confidentiality, IP infringement, and indemnification), each party's aggregate liability is capped at the fees paid or payable in the twelve (12) months preceding the claim.`,
    `6. Indemnification. Each party shall indemnify the other against third-party claims arising from its breach of this Agreement or its gross negligence or wilful misconduct.`,
    `7. Governing Law. This Agreement is governed by the laws of ${law}, and the parties submit to the exclusive jurisdiction of its courts.`,
    `8. Assignment. Neither party may assign this Agreement without the other party's prior written consent, except to an affiliate or a successor in a merger or sale of substantially all assets.`,
    `9. Warranty. Each party warrants it has the authority to enter into this Agreement and will perform in a professional and workmanlike manner.`,
  ].join("\n");
};

const CURRENCIES = ["USD", "EUR", "GBP", "INR", "SGD", "AUD"];
const contractDraft: OneLegalTool<ContractArgs> = {
  id: "contracts.draft",
  label: "Draft a contract",
  kind: "write",
  permission: Permission.ContractsCreate,
  resourceType: "Contract",
  fields: [
    { key: "counterparty", label: "Counterparty (the other side)", type: "text", required: true, placeholder: "Acme Corp" },
    { key: "type", label: "Contract type", type: "select", required: true, options: ["NDA", "MSA", "SOW", "DPA", "License", "Supply", "Agreement"], infer: inferContractType },
    { key: "value", label: "Contract value", type: "number", placeholder: "250000" },
    { key: "currency", label: "Currency", type: "select", options: CURRENCIES, infer: () => "USD" },
    { key: "termMonths", label: "Initial term (months)", type: "number", placeholder: "24" },
    { key: "governingLaw", label: "Governing law", type: "text", placeholder: "Delaware", infer: () => "Delaware" },
  ],
  deriveArgs: (text, _t, values) => {
    const type = fieldStr(values, "type") || inferContractType(text);
    const counterparty = fieldStr(values, "counterparty");
    return {
      title: (counterparty ? `${type} — ${counterparty}` : inferTitle(text)).slice(0, 160),
      type,
      counterparty,
      value: fieldNum(values, "value"),
      currency: fieldStr(values, "currency") || "USD",
      termMonths: fieldNum(values, "termMonths"),
      governingLaw: fieldStr(values, "governingLaw"),
    };
  },
  summary: (args) => `Draft a ${args.type}${args.counterparty ? ` with ${args.counterparty}` : ""}${args.value != null ? ` · ${args.currency} ${args.value.toLocaleString()}` : ""} (starts in DRAFT, our paper, clauses extracted)`,
  run: async (args, user) => {
    const c = await authorContractFromTemplate(
      user.organizationId,
      {
        title: args.title,
        type: args.type,
        counterpartyName: args.counterparty || undefined,
        body: CONTRACT_SKELETON(args.type, args.title, { counterparty: args.counterparty, termMonths: args.termMonths, governingLaw: args.governingLaw }),
        value: args.value ?? undefined,
        currency: args.currency || undefined,
        governingLaw: args.governingLaw || undefined,
      },
      { id: user.id, type: "USER" },
    );
    return { resourceId: c.contractId, resourceLabel: c.title || c.contractId, label: `Contract · ${args.type}`, navigate: "contracts", navParams: { contract: c.contractId } };
  },
};

// --- Contract lifecycle tools (OL-CLM) ------------------------------------
// These act ON a contract produced by an earlier spine step (chained via
// dependsOn → targetId), so they are absent from `selectToolId` and surface
// only through the clm-lifecycle recipe. Each wraps one Contracts api.ts
// function and runs through the same PENDING→APPROVED gate.

interface ContractTargetArgs { contractId: string }

const contractReviewStart: OneLegalTool<ContractTargetArgs> = {
  id: "contracts.review.start",
  label: "Review against the playbook",
  kind: "write",
  permission: Permission.ContractsCreate,
  resourceType: "ContractReview",
  needsTarget: { kind: "contract", label: "Contract" },
  deriveArgs: (_text, targetId) => ({ contractId: targetId || "" }),
  summary: () => "Grade every clause against the org playbook (AI, degrades to the deterministic engine) and surface off-market terms",
  run: async (args, user) => {
    const review = await startContractReview(user.organizationId, args.contractId, {}, { id: user.id, type: "USER" });
    const s = review.summary;
    const off = s ? s.escalate + s.missing : 0;
    const fallback = s ? s.fallback : 0;
    // "What changes do I need to make?" — the verdict + counts answer it on the
    // card; the deep-link lands on the contract's graded-review panel where the
    // off-market clauses and suggested redlines live.
    const bits = [
      off > 0 ? `${off} off-market / missing` : null,
      fallback > 0 ? `${fallback} at fallback` : null,
    ].filter(Boolean);
    const detail = `${review.riskBand ?? "—"} risk · ${review.verdict ?? "graded against the playbook"}${bits.length ? ` (${bits.join(", ")})` : ""}`;
    return {
      resourceId: args.contractId,
      resourceLabel: `Review ${review.id.slice(0, 8)}`,
      label: "Playbook review",
      navigate: "contracts",
      detail,
      navParams: { contract: args.contractId },
      reviewId: review.id,
    };
  },
};

// Reviewer-facing ladder choices → the seeded workflow definition key. "Auto"
// leaves the pick to the server resolver (routing rule / type default).
const LADDER_CHOICES: Record<string, string | null> = {
  "Auto — pick by contract type (recommended)": null,
  "Full commercial ladder": "clm_contract_approval",
  "NDA fast-track": "nda_fasttrack",
};
const LADDER_CHOICE_LABELS = Object.keys(LADDER_CHOICES);
const LADDER_CHOICE_DEFAULT = "Auto — pick by contract type (recommended)";

interface SubmitApprovalArgs { contractId: string; ladderKey: string | null }

const contractSubmitApproval: OneLegalTool<SubmitApprovalArgs> = {
  id: "contracts.submit-approval",
  label: "Route for approval",
  kind: "write",
  permission: Permission.ContractsApprove,
  resourceType: "Contract",
  needsTarget: { kind: "contract", label: "Contract" },
  fields: [
    { key: "ladder", label: "Approval ladder", type: "select", required: true, options: LADDER_CHOICE_LABELS, infer: () => LADDER_CHOICE_DEFAULT },
  ],
  deriveArgs: (_text, targetId, values) => {
    const choice = fieldStr(values, "ladder");
    const ladderKey = (choice && choice in LADDER_CHOICES ? LADDER_CHOICES[choice] : null) ?? null;
    return { contractId: targetId || "", ladderKey };
  },
  summary: (args) => {
    const name = Object.keys(LADDER_CHOICES).find((k) => LADDER_CHOICES[k] === args.ladderKey);
    return `Submit the contract into the ${args.ladderKey ? `"${name}"` : "type-matched"} governance approval ladder — moves it to IN_REVIEW`;
  },
  run: async (args, user) => {
    const sub = await submitContractForApproval(user.organizationId, args.contractId, { id: user.id, type: "USER" }, { ladderKey: args.ladderKey });
    // Name the ladder that was started so the step reads as a decision, not a
    // dead-end "done" (the smoke-test complaint). submitContractForApproval
    // picks NDA fast-track vs the full commercial ladder by contract type; the
    // returned state tells us how many stages it has and where it now sits.
    const stageCount = sub.steps?.length ?? 0;
    const currentStage = sub.currentStep?.name ?? null;
    const ladderDesc = stageCount > 0 ? `${stageCount}-stage approval ladder` : "approval ladder";
    return {
      resourceId: args.contractId,
      resourceLabel: ladderDesc,
      label: "Approval ladder",
      navigate: "contracts",
      detail: `Routed into a ${ladderDesc}${currentStage ? `, now at "${currentStage}"` : ""} — status IN_REVIEW. Approve each stage below, or in the contract's workspace.`,
      navParams: { contract: args.contractId },
      approvalContractId: args.contractId,
    };
  },
};

const PAYMENT_TERMS = ["Net 15", "Net 30", "Net 45", "Net 60", "Net 90", "Due on receipt", "Milestone-based"];
interface FinalizeArgs { contractId: string; effectiveDate: string | null; expiryDate: string | null; paymentTerms: string | null }

// Pre-signature completeness gate. The required fields are the key terms that
// render blank on a fresh draft (effective date, payment terms); the reviewer
// must fill them before the sign step unlocks — "highlight the blanks and let
// me correct them before sign-off". Patches the contract via updateContract.
const contractFinalize: OneLegalTool<FinalizeArgs> = {
  id: "contracts.finalize",
  label: "Finalize key terms",
  kind: "write",
  permission: Permission.ContractsApprove,
  resourceType: "Contract",
  needsTarget: { kind: "contract", label: "Contract" },
  fields: [
    { key: "effectiveDate", label: "Effective date", type: "date", required: true },
    { key: "expiryDate", label: "Expiry date", type: "date" },
    { key: "paymentTerms", label: "Payment terms", type: "select", required: true, options: PAYMENT_TERMS, infer: () => "Net 45" },
  ],
  deriveArgs: (_text, targetId, values) => ({
    contractId: targetId || "",
    effectiveDate: fieldStr(values, "effectiveDate") || null,
    expiryDate: fieldStr(values, "expiryDate") || null,
    paymentTerms: fieldStr(values, "paymentTerms") || null,
  }),
  summary: (args) => `Fill the key terms before signature — effective ${args.effectiveDate || "—"}, payment ${args.paymentTerms || "—"}`,
  run: async (args, user) => {
    const patch: Record<string, unknown> = {};
    if (args.effectiveDate) patch.effectiveDate = new Date(args.effectiveDate);
    if (args.expiryDate) patch.expiryDate = new Date(args.expiryDate);
    if (args.paymentTerms) patch.paymentTerms = args.paymentTerms;
    await updateContract(user.organizationId, args.contractId, patch, { id: user.id, type: "USER" });
    return {
      resourceId: args.contractId,
      resourceLabel: "Key terms finalized",
      label: "Key terms",
      navigate: "contracts",
      detail: `Effective ${args.effectiveDate || "—"}${args.expiryDate ? ` · expires ${args.expiryDate}` : ""} · payment ${args.paymentTerms || "—"}. Ready for signature.`,
      navParams: { contract: args.contractId },
    };
  },
};

interface SignArgs { contractId: string; party: "INTERNAL" | "COUNTERPARTY"; signerName: string; signerEmail: string }

const contractSignRequest: OneLegalTool<SignArgs> = {
  id: "contracts.sign.request",
  label: "Send for signature",
  kind: "write",
  permission: Permission.ContractsExecute,
  resourceType: "Contract",
  needsTarget: { kind: "contract", label: "Contract" },
  fields: [
    { key: "signerName", label: "Signer name", type: "text", required: true, placeholder: "Jordan Lee" },
    { key: "signerEmail", label: "Signer email", type: "text", placeholder: "jordan@ourcompany.com" },
    { key: "party", label: "Signing party", type: "select", required: true, options: ["INTERNAL", "COUNTERPARTY"], infer: () => "INTERNAL" },
  ],
  deriveArgs: (_text, targetId, values) => ({
    contractId: targetId || "",
    party: (fieldStr(values, "party") === "COUNTERPARTY" ? "COUNTERPARTY" : "INTERNAL"),
    signerName: fieldStr(values, "signerName") || "Authorized signatory",
    signerEmail: fieldStr(values, "signerEmail"),
  }),
  summary: (args) => `Mint a native e-signature link for ${args.signerName} (${args.party === "COUNTERPARTY" ? "counterparty" : "our side"})`,
  run: async (args, user) => {
    const minted = await requestSignature(
      user.organizationId,
      args.contractId,
      { party: args.party, signerName: args.signerName, signerEmail: args.signerEmail || null },
      { id: user.id, type: "USER" },
    );
    return {
      resourceId: args.contractId,
      resourceLabel: `Signing ${minted.requestId.slice(0, 8)}`,
      label: "E-signature",
      navigate: "contracts",
      detail: `E-signature link sent to ${args.signerName}${args.signerEmail ? ` (${args.signerEmail})` : ""}. Track delivery and completion in the contract's signing panel.`,
      navParams: { contract: args.contractId },
    };
  },
};

// DSAR request type is an enum; infer from the request, default to ACCESS.
function inferDsarType(text: string): string {
  const t = text.toLowerCase();
  if (/eras|delet|right to be forgotten|forget/.test(t)) return "ERASURE";
  if (/correct|rectif/.test(t)) return "CORRECTION";
  if (/portab|export my data/.test(t)) return "PORTABILITY";
  if (/\bobject\b/.test(t)) return "OBJECT";
  if (/restrict/.test(t)) return "RESTRICT_PROCESSING";
  return "ACCESS";
}

interface DsarArgs { requestType: string; jurisdiction: string; requesterName: string }

const dsarCreate: OneLegalTool<DsarArgs> = {
  id: "privacy.dsar.create",
  label: "File a DSAR",
  kind: "write",
  permission: Permission.PrivacyDsarFulfill,
  resourceType: "DataSubjectRequest",
  fields: [
    { key: "requesterName", label: "Requester (data subject)", type: "text", required: true, placeholder: "Jane Doe" },
    { key: "requestType", label: "Request type", type: "select", required: true, options: ["ACCESS", "ERASURE", "CORRECTION", "PORTABILITY", "OBJECT", "RESTRICT_PROCESSING"], infer: (t) => inferDsarType(t) },
    { key: "jurisdiction", label: "Jurisdiction / regime", type: "select", required: true, options: ["US", "EU", "UK", "IN", "CA", "BR"], infer: () => "US" },
  ],
  deriveArgs: (text, _t, values) => ({
    requestType: fieldStr(values, "requestType") || inferDsarType(text),
    jurisdiction: fieldStr(values, "jurisdiction") || "US",
    requesterName: fieldStr(values, "requesterName") || "(requester — capture in Privacy)",
  }),
  summary: (args) => `File a ${args.requestType} DSAR for ${args.requesterName} (${args.jurisdiction})`,
  run: async (args, user) => {
    const d = await createDsarRequest(
      user.organizationId,
      { requestType: args.requestType as never, jurisdiction: args.jurisdiction, requesterName: args.requesterName, source: "internal" },
      { id: user.id, type: "USER" },
    );
    return { resourceId: d.id, resourceLabel: d.id, label: `DSAR · ${args.requestType}`, navigate: "privacy" };
  },
};

// Data breach / cyber incident (Privacy & Cyber path). The incident starts the
// 72-hour regulator clock; markRegulatorNotified later stops it.
function inferIncidentSeverity(text: string): "HIGH" | "CRITICAL" {
  const t = (text || "").toLowerCase();
  if (/ransomware|exfiltrat|nation.?state|\bmass\b|million|hundred thousand|\b\d{5,}\b|all (?:customer|user|patient|employee) (?:records|data)|critical|catastroph/.test(t)) return "CRITICAL";
  return "HIGH";
}

interface IncidentArgs { severity: string; description: string; discoveredAt: string; affectedRecordsCount: number | null }

const incidentCreate: OneLegalTool<IncidentArgs> = {
  id: "privacy.incident.create",
  label: "Open a privacy/cyber incident",
  kind: "write",
  permission: Permission.PrivacyIncidentRespond,
  resourceType: "PrivacyIncident",
  fields: [
    { key: "severity", label: "Severity", type: "select", required: true, options: ["LOW", "MEDIUM", "HIGH", "CRITICAL"], infer: (t) => inferIncidentSeverity(t) },
    { key: "affectedRecordsCount", label: "Records affected (est.)", type: "number", placeholder: "50000" },
    { key: "discoveredAt", label: "Discovered on", type: "date" },
    { key: "description", label: "What happened", type: "text", required: true, infer: (t) => t.replace(/\s+/g, " ").trim().slice(0, 300) },
  ],
  deriveArgs: (text, _t, values) => ({
    severity: fieldStr(values, "severity") || inferIncidentSeverity(text),
    description: fieldStr(values, "description") || text.replace(/\s+/g, " ").trim().slice(0, 1000),
    discoveredAt: fieldStr(values, "discoveredAt"),
    affectedRecordsCount: fieldNum(values, "affectedRecordsCount"),
  }),
  summary: (args) => `Open a ${args.severity} privacy/cyber incident${args.affectedRecordsCount != null ? ` · ${args.affectedRecordsCount.toLocaleString()} records` : ""} — starts the GDPR Art. 33 72-hour clock`,
  run: async (args, user) => {
    const inc = await createIncident(
      user.organizationId,
      {
        severity: args.severity,
        description: args.description,
        ...(args.discoveredAt ? { discoveredAt: args.discoveredAt } : {}),
        ...(args.affectedRecordsCount != null ? { affectedRecordsCount: args.affectedRecordsCount } : {}),
      },
      user.id,
    );
    return { resourceId: inc.id, resourceLabel: `Incident ${inc.id.slice(0, 8)} · ${args.severity}`, label: "Privacy incident", navigate: "privacy" };
  },
};

interface IncidentNotifyArgs { incidentId: string }

const incidentNotify: OneLegalTool<IncidentNotifyArgs> = {
  id: "privacy.incident.notify",
  label: "Record the regulator notification",
  kind: "write",
  permission: Permission.PrivacyIncidentRespond,
  resourceType: "PrivacyIncident",
  needsTarget: { kind: "incident", label: "Incident" },
  deriveArgs: (_text, targetId) => ({ incidentId: targetId || "" }),
  summary: () => "Record that the supervisory authority was notified — stops the 72-hour clock and chain-seals the defensible fact",
  run: async (args, user) => {
    const inc = await markRegulatorNotified(user.organizationId, args.incidentId, user.id);
    return { resourceId: inc.id, resourceLabel: `Incident ${inc.id.slice(0, 8)}`, label: "Regulator notified", navigate: "privacy" };
  },
};

// DPIA / privacy assessment (Privacy path). Opens a DRAFT DPIA from the
// seeded template — the human fills the answers + approves in Privacy.
interface DpiaArgs { title: string; subject: string }

const dpiaCreate: OneLegalTool<DpiaArgs> = {
  id: "privacy.dpia.create",
  label: "Open a DPIA",
  kind: "write",
  permission: Permission.PrivacyDpiaRead,
  resourceType: "PrivacyAssessment",
  fields: [
    { key: "subject", label: "What is being assessed? (system / activity)", type: "text", required: true, placeholder: "New marketing analytics platform" },
    { key: "title", label: "DPIA title", type: "text", required: true, infer: (t) => `DPIA — ${inferTitle(t)}`.slice(0, 180) },
  ],
  deriveArgs: (text, _t, values) => ({
    title: (fieldStr(values, "title") || `DPIA — ${inferTitle(text)}`).slice(0, 180),
    subject: (fieldStr(values, "subject") || text.replace(/\s+/g, " ").trim()).slice(0, 300),
  }),
  summary: (args) => `Open a DRAFT DPIA — "${args.title}" on ${args.subject} (template questions ready; complete + approve in Privacy)`,
  run: async (args, user) => {
    const a = await createAssessment(user.organizationId, { type: "DPIA", title: args.title, subject: args.subject }, user.id);
    return { resourceId: a.id, resourceLabel: a.title || a.id, label: "DPIA", navigate: "privacy" };
  },
};

// ROPA entry (Article 30 record of processing).
interface RopaArgs {
  name: string;
  lawfulBasis: string;
  retentionPeriodDays: number | null;
  dataTypes: string[];
  dataSubjectCategories: string[];
  systems: string[];
  transferredCountries: string[];
}

// Infer the activity name from the request ("register a processing activity for
// marketing" → "Marketing"); the rest are asked so the Article-30 record is
// complete instead of a 0-day / no-basis stub.
function inferRopaName(text: string): string {
  const m = (text || "").match(/\bfor\s+([\w &/-]{2,60})/i);
  const raw = (m && m[1] ? m[1] : inferTitle(text)).replace(/\b(ropa|processing activity|record of processing)\b/gi, "").trim();
  const s = raw || inferTitle(text);
  return (s.charAt(0).toUpperCase() + s.slice(1)).slice(0, 180);
}

const ropaCreate: OneLegalTool<RopaArgs> = {
  id: "privacy.ropa.create",
  label: "Register a processing activity",
  kind: "write",
  permission: Permission.PrivacyDpiaRead,
  resourceType: "DataProcessingActivity",
  fields: [
    { key: "name", label: "Activity name", type: "text", required: true, placeholder: "Marketing analytics", infer: inferRopaName },
    { key: "lawfulBasis", label: "Lawful basis (GDPR Art. 6)", type: "select", required: true, options: ["Consent", "Contract", "Legal obligation", "Vital interests", "Public task", "Legitimate interests"] },
    { key: "retentionPeriodDays", label: "Retention (days)", type: "number", required: true, placeholder: "365" },
    { key: "dataTypes", label: "Data categories", type: "tags", placeholder: "email, name, purchase history" },
    { key: "dataSubjectCategories", label: "Data subjects", type: "tags", placeholder: "customers, prospects" },
    { key: "systems", label: "Systems", type: "tags", placeholder: "Salesforce, Mailchimp" },
    { key: "transferredCountries", label: "Cross-border transfers (countries)", type: "tags", placeholder: "US, IN" },
  ],
  deriveArgs: (text, _targetId, values) => ({
    name: (fieldStr(values, "name") || inferRopaName(text)).slice(0, 180),
    lawfulBasis: fieldStr(values, "lawfulBasis"),
    retentionPeriodDays: fieldNum(values, "retentionPeriodDays"),
    dataTypes: fieldTags(values, "dataTypes"),
    dataSubjectCategories: fieldTags(values, "dataSubjectCategories"),
    systems: fieldTags(values, "systems"),
    transferredCountries: fieldTags(values, "transferredCountries"),
  }),
  summary: (args) => `Register an Article-30 record of processing — "${args.name}"${args.lawfulBasis ? ` · ${args.lawfulBasis}` : ""}${args.retentionPeriodDays != null ? ` · retain ${args.retentionPeriodDays}d` : ""}`,
  run: async (args, user) => {
    const r = await createRopa(
      user.organizationId,
      {
        name: args.name,
        lawfulBasis: args.lawfulBasis || undefined,
        retentionPeriodDays: args.retentionPeriodDays ?? undefined,
        dataTypes: args.dataTypes,
        dataSubjectCategories: args.dataSubjectCategories,
        systems: args.systems,
        transferredCountries: args.transferredCountries,
      },
      user.id,
    );
    return { resourceId: r.id, resourceLabel: r.name || r.id, label: "ROPA entry", navigate: "privacy" };
  },
};

interface HoldArgs { matterId: string; title: string; scopeDescription: string }

const legalHoldCreate: OneLegalTool<HoldArgs> = {
  id: "matter.legalhold.create",
  label: "Create a legal hold",
  kind: "write",
  permission: Permission.MatterLegalHoldIssue,
  resourceType: "LegalHold",
  needsTarget: { kind: "matter", label: "Matter" },
  fields: [
    { key: "title", label: "Hold title", type: "text", required: true, infer: (t) => inferTitle(t) || "Legal hold" },
    { key: "scopeDescription", label: "Preservation scope (what must be preserved)", type: "text", required: true, placeholder: "All emails, documents and data relating to…" },
  ],
  deriveArgs: (text, targetId, values) => ({
    matterId: targetId || "",
    title: (fieldStr(values, "title") || inferTitle(text) || "Legal hold").slice(0, 180),
    scopeDescription: (fieldStr(values, "scopeDescription") || text.replace(/\s+/g, " ").trim()).slice(0, 500),
  }),
  summary: (args) => `Create a legal hold on the selected matter — "${args.title}" (starts in DRAFT)`,
  run: async (args, user) => {
    const h = await createLegalHold({ matterId: args.matterId, title: args.title, scopeDescription: args.scopeDescription }, { id: user.id, organizationId: user.organizationId });
    return { resourceId: h.id, resourceLabel: h.title || h.id, label: "Legal hold · DRAFT", navigate: "matters" };
  },
};

// ── Trademark clearance (IP path) ────────────────────────────────────
// A governed workflow that ends on its deliverable: screen a proposed mark
// against the TrademarkMark dataset (deterministic phonetic + visual + class
// similarity), then produce a clearance memo, persist it as a Document on the
// matter, and return it so the analysis AND the memo land on the same ONE
// Legal screen.
function inferMark(text: string): string {
  const t = (text || "").replace(/\s+/g, " ").trim();
  const q = t.match(/["“'']([^"”'']{2,40})["”'']/); // a quoted mark
  if (q && q[1]) return q[1].trim();
  const m = t.match(/\b(?:mark|trademark|trade\s?mark|brand|wordmark|word\s?mark)\s+(?:called\s+|named\s+)?["'']?([A-Z][\w-]{1,30})/i);
  if (m && m[1]) return m[1].trim();
  return "";
}
function parseClasses(raw: string): number[] {
  return (raw || "").split(/[,\s]+/).map((c) => parseInt(c, 10)).filter((n) => Number.isFinite(n) && n >= 1 && n <= 45);
}
type TMScreen = { status: string; conflicts: Array<{ wordMark: string; score: number; basis: string[]; classes: number[]; status: string }>; screened: number; listAsOf: string | null; sources: string[] };
function buildClearanceMemo(mark: string, classes: number[], goods: string, screen: TMScreen): string {
  const date = new Date().toISOString().slice(0, 10);
  const determination = screen.status === "clear" ? "CLEAR — no blocking conflicts in the screened dataset"
    : screen.status === "conflict" ? "CONFLICTS IDENTIFIED — do not adopt without a full search"
      : "INCONCLUSIVE — data unavailable/stale; a formal registry search is required";
  const recommendation = screen.status === "clear"
    ? "The preliminary knock-out screen surfaced no confusingly similar marks in the relevant classes. Subject to a full availability search, the mark appears available to file. Recommend proceeding to a formal clearance search, then filing in the identified classes."
    : screen.status === "conflict"
      ? "One or more confusingly similar marks were identified in overlapping classes. Adopting the mark as-is carries registration-refusal and infringement risk. Recommend (a) a full availability search, (b) a distinguishable variant, or (c) a coexistence/consent strategy with the senior holder."
      : "The screening dataset is unavailable or stale, so no reliable determination can be made. Do not rely on this as an all-clear. Commission a full registry / availability search before any filing decision.";
  const conflictLines = screen.conflicts.length
    ? screen.conflicts.map((c, i) => `${i + 1}. **${c.wordMark}** — classes ${c.classes.join(", ") || "—"} · ${Math.round(c.score * 100)}% similarity (${c.basis.join(", ") || "n/a"}) · ${c.status}`).join("\n")
    : "_None found in the screened dataset._";
  return [
    `# Trademark Clearance Memo — ${mark}`, ``,
    `**Date:** ${date}  `,
    `**Proposed mark:** ${mark}  `,
    `**Nice classes:** ${classes.join(", ") || "—"}  `,
    `**Goods / services:** ${goods || "—"}  `,
    `**Marks screened:** ${screen.screened}${screen.listAsOf ? ` (data as of ${screen.listAsOf.slice(0, 10)})` : ""}  `,
    `**Registries queried:** ${screen.sources.length ? screen.sources.join(", ") : "local dataset only"}`, ``,
    `## Determination`, `**${determination}**`, ``,
    `## Recommendation`, recommendation, ``,
    `## Conflicting / similar marks`, conflictLines, ``,
    `---`,
    `*Preliminary knock-out screen (deterministic phonetic + visual + class similarity). This is not a formal legal opinion; a full registry / availability search is recommended before filing.*`,
  ].join("\n");
}

interface TrademarkArgs { matterId: string; mark: string; classes: number[]; goods: string }

const trademarkClearance: OneLegalTool<TrademarkArgs> = {
  id: "trademark.clearance",
  label: "Clearance search & memo",
  kind: "write",
  permission: Permission.IntakeCreateTicket,
  resourceType: "Document",
  needsTarget: { kind: "matter", label: "Matter" },
  fields: [
    { key: "mark", label: "Proposed mark", type: "text", required: true, placeholder: "AURORA", infer: inferMark },
    { key: "classes", label: "Nice classes (e.g. 9, 42)", type: "text", placeholder: "9, 42" },
    { key: "goods", label: "Goods / services", type: "text", placeholder: "SaaS legal-ops platform" },
  ],
  deriveArgs: (text, targetId, values) => ({
    matterId: targetId || "",
    mark: (fieldStr(values, "mark") || inferMark(text)).slice(0, 80),
    classes: parseClasses(fieldStr(values, "classes")),
    goods: fieldStr(values, "goods").slice(0, 300),
  }),
  summary: (args) => `Screen "${args.mark || "the mark"}"${args.classes.length ? ` in class(es) ${args.classes.join(", ")}` : ""} and produce a clearance memo`,
  run: async (args, user) => {
    const mark = args.mark || "the proposed mark";
    const screen = (await screenTrademark(mark, args.classes)) as TMScreen;
    const markdown = buildClearanceMemo(mark, args.classes, args.goods, screen);
    const title = `Trademark Clearance — ${mark}`;
    let documentId: string | undefined;
    try {
      const doc = await prisma.document.create({
        data: {
          organizationId: user.organizationId,
          name: title,
          mimeType: "text/markdown",
          sizeBytes: markdown.length,
          storageUrl: `inline://trademark-clearance/${args.matterId || user.id}/${Date.now().toString(36)}`,
          ownerType: args.matterId ? DocumentOwnerType.MATTER : DocumentOwnerType.CONSOLE,
          ownerId: args.matterId || user.id,
          uploadedBy: user.id,
          extractedText: markdown,
        },
        select: { id: true },
      });
      documentId = doc.id;
    } catch { /* the deliverable is still returned in-window if persistence hiccups */ }
    const n = screen.conflicts.length;
    const statusWord = screen.status === "clear" ? "CLEAR" : screen.status === "conflict" ? "CONFLICTS" : "INCONCLUSIVE";
    const detail = `${statusWord} — ${n} similar mark${n === 1 ? "" : "s"} across ${screen.screened} screened. Clearance memo ready below.`;
    return {
      resourceId: documentId || args.matterId || `tm:${mark}`.slice(0, 120),
      resourceLabel: title,
      label: "Clearance memo",
      navigate: "trademark",
      detail,
      deliverable: { title, markdown, documentId },
    };
  },
};

// O1 — the filing step after clearance: produce the filing-instruction memo
// (the deliverable counsel acts on). Deterministic; no external registry call.
const TM_REGISTRIES = ["USPTO (United States)", "EUIPO (European Union)", "WIPO (Madrid / international)", "UKIPO (United Kingdom)", "IP India", "Other"];
interface TrademarkFileArgs { matterId: string; mark: string; classes: number[]; applicant: string; registry: string }
function buildFilingMemo(mark: string, classes: number[], applicant: string, registry: string): string {
  const date = new Date().toISOString().slice(0, 10);
  return [
    `# Trademark Filing Instructions — ${mark}`, ``,
    `**Date:** ${date}  `,
    `**Mark:** ${mark}  `,
    `**Applicant:** ${applicant || "—"}  `,
    `**Registry:** ${registry}  `,
    `**Nice classes:** ${classes.length ? classes.join(", ") : "— (confirm before filing)"}`, ``,
    `## Instruction`,
    `File an application to register **${mark}** with the **${registry}** in the class(es) above, on behalf of ${applicant || "the applicant"}. Confirm the specimen/intent-to-use basis and the goods/services description for each class before submission.`, ``,
    `## Pre-filing checklist`,
    `1. Confirm the clearance search is current (no new conflicting marks since the clearance memo).`,
    `2. Verify the applicant's legal name and address of record.`,
    `3. Finalise the goods/services wording per class against the registry's acceptable-identifications manual.`,
    `4. Confirm filing basis (use in commerce vs intent-to-use) and attach specimens if applicable.`,
    `5. Calculate and authorise the per-class filing fees.`, ``,
    `---`,
    `*Filing instructions generated by OneLegal. Not a substitute for a filing attorney's review; confirm all particulars before submission.*`,
  ].join("\n");
}
const trademarkFile: OneLegalTool<TrademarkFileArgs> = {
  id: "trademark.file",
  label: "Prepare filing instructions",
  kind: "write",
  permission: Permission.IntakeCreateTicket,
  resourceType: "Document",
  needsTarget: { kind: "matter", label: "Matter" },
  fields: [
    { key: "mark", label: "Mark to file", type: "text", required: true, placeholder: "AURORA", infer: inferMark },
    { key: "classes", label: "Nice classes", type: "text", placeholder: "9, 42" },
    { key: "applicant", label: "Applicant (legal name)", type: "text", placeholder: "AEGIS Demo Corp" },
    { key: "registry", label: "Registry", type: "select", required: true, options: TM_REGISTRIES, infer: () => "USPTO (United States)" },
  ],
  deriveArgs: (text, targetId, values) => ({
    matterId: targetId || "",
    mark: (fieldStr(values, "mark") || inferMark(text)).slice(0, 80),
    classes: parseClasses(fieldStr(values, "classes")),
    applicant: fieldStr(values, "applicant").slice(0, 160),
    registry: fieldStr(values, "registry") || TM_REGISTRIES[0]!,
  }),
  summary: (args) => `Prepare filing instructions for "${args.mark || "the mark"}" at ${args.registry}`,
  run: async (args, user) => {
    const mark = args.mark || "the proposed mark";
    const markdown = buildFilingMemo(mark, args.classes, args.applicant, args.registry);
    const title = `Trademark Filing — ${mark}`;
    let documentId: string | undefined;
    try {
      const doc = await prisma.document.create({
        data: {
          organizationId: user.organizationId, name: title, mimeType: "text/markdown", sizeBytes: markdown.length,
          storageUrl: `inline://trademark-filing/${args.matterId || user.id}/${Date.now().toString(36)}`,
          ownerType: args.matterId ? DocumentOwnerType.MATTER : DocumentOwnerType.CONSOLE,
          ownerId: args.matterId || user.id, uploadedBy: user.id, extractedText: markdown,
        },
        select: { id: true },
      });
      documentId = doc.id;
    } catch { /* deliverable still returns in-window */ }
    return {
      resourceId: documentId || args.matterId || `tmf:${mark}`.slice(0, 120),
      resourceLabel: title,
      label: "Filing instructions",
      navigate: "trademark",
      detail: `Filing instructions for ${mark} at ${args.registry}${args.classes.length ? ` · class(es) ${args.classes.join(", ")}` : ""} — ready below.`,
      deliverable: { title, markdown, documentId },
    };
  },
};

// Sanctions / denied-party screening (Risk & vendors path). A governed READ:
// it runs the OFAC screen and surfaces clear / hit / unavailable. Best-effort
// name extraction from the request; the screener handles an empty/short name
// gracefully (returns "unavailable" with a manual-screening note), so it never
// dead-ends.
function inferCounterpartyName(text: string): string {
  const t = (text || "").replace(/\s+/g, " ").trim();
  // "...onboard/screen/vendor/supplier/counterparty/with/for <Proper Noun ...>"
  const m = t.match(/\b(?:onboard(?:ing)?|screen|vendor|supplier|counterpart(?:y|ies)|provider|partner|with|for|against)\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3}(?:\s+(?:Inc|Incorporated|Corp|Corporation|Ltd|Limited|LLC|LLP|PLC|GmbH|AG|SA|BV|Pte|Pvt|Co))?\.?)/);
  if (m && m[1]) return m[1].replace(/[.,;:]$/, "").trim().slice(0, 120);
  // Fallback: first capitalised multi-word proper noun in the text.
  const p = t.match(/\b([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){1,3})\b/);
  return p && p[1] ? p[1].trim().slice(0, 120) : "";
}

interface SanctionsArgs { name: string; country: string }

const sanctionsScreen: OneLegalTool<SanctionsArgs> = {
  id: "risk.sanctions.screen",
  label: "Screen for sanctions",
  kind: "read",
  permission: Permission.RegulatoryRead,
  resourceType: "SanctionsScreen",
  fields: [
    { key: "name", label: "Party to screen", type: "text", required: true, placeholder: "Zenith Global Ltd", infer: inferCounterpartyName },
    { key: "country", label: "Country / jurisdiction (optional)", type: "text", placeholder: "US" },
  ],
  deriveArgs: (text, _t, values) => ({ name: fieldStr(values, "name") || inferCounterpartyName(text), country: fieldStr(values, "country") }),
  summary: (args) => args.name
    ? `Run an OFAC / denied-party screen on "${args.name}"${args.country ? ` (${args.country})` : ""} — clear / hit / unavailable, chain-sealed`
    : "Run an OFAC / denied-party screen on the counterparty — clear / hit / unavailable, chain-sealed",
  run: async (args, user) => {
    const result = await screenAgainstSanctions(args.name, args.country || null);
    const who = args.name || "counterparty";
    return {
      resourceId: `sanctions:${who}`.slice(0, 120),
      resourceLabel: who,
      label: `Sanctions screen · ${result.status.toUpperCase()}`,
      navigate: "intake",
    };
  },
};

interface InvoiceArgs { invoiceId: string }

const invoiceReview: OneLegalTool<InvoiceArgs> = {
  id: "spend.invoice.review",
  label: "Run an invoice review",
  kind: "write",
  permission: Permission.SpendReadAll,
  resourceType: "Invoice",
  needsTarget: { kind: "invoice", label: "Invoice" },
  deriveArgs: (_text, targetId) => ({ invoiceId: targetId || "" }),
  summary: () => "Run the AI + deterministic billing-guideline review on the selected invoice",
  run: async (args, user) => {
    await runAndPersistReview(user.organizationId, args.invoiceId, user.id);
    return { resourceId: args.invoiceId, resourceLabel: args.invoiceId, label: "Invoice review", navigate: "spend" };
  },
};

// Renewal decision + non-renewal notice (CLM auto-renewal-trap path). These act
// on an EXISTING contract: the decision step takes a contract from the picker
// (dependsOn=null + needsTarget), the notice step chains off it.
type RenewalDecisionT = "RENEW" | "RENEGOTIATE" | "NON_RENEWAL";
function inferRenewalDecision(text: string): RenewalDecisionT {
  const t = (text || "").toLowerCase();
  if (/\b(do ?n'?t|don'?t|do not|decide not to|choose not to|opt not to|not to)\s+renew\b|\bnon[-\s]?renew\w*|let .{0,24}(?:lapse|expire)|walk away|cancel (?:before|at) (?:renewal|expiry)|exit (?:the )?(?:contract|agreement)\b/.test(t)) return "NON_RENEWAL";
  if (/\brenegotiat\w*|new terms|re.?negotiat\w*|renegotiate the (?:price|fee|rate|terms)\b/.test(t)) return "RENEGOTIATE";
  if (/\b(renew|extend|continue|roll over|keep)\b/.test(t)) return "RENEW";
  return "RENEGOTIATE";
}
const RENEWAL_LABEL: Record<RenewalDecisionT, string> = {
  RENEW: "renew (roll the term forward)",
  RENEGOTIATE: "renegotiate before renewing",
  NON_RENEWAL: "not renew (let it lapse at expiry)",
};

interface RenewalDecisionArgs { contractId: string; decision: RenewalDecisionT; reason: string }

const renewalDecision: OneLegalTool<RenewalDecisionArgs> = {
  id: "contracts.renewal.decision",
  label: "Record the renewal decision",
  kind: "write",
  permission: Permission.ContractsApprove,
  resourceType: "Contract",
  needsTarget: { kind: "contract", label: "Contract" },
  fields: [
    { key: "decision", label: "Renewal decision", type: "select", required: true, options: ["RENEW", "RENEGOTIATE", "NON_RENEWAL"], infer: (t) => inferRenewalDecision(t) },
    { key: "reason", label: "Reason / rationale", type: "text", placeholder: "Pricing uplift above cap — renegotiate" },
  ],
  deriveArgs: (text, targetId, values) => ({
    contractId: targetId || "",
    decision: (["RENEW", "RENEGOTIATE", "NON_RENEWAL"].includes(fieldStr(values, "decision")) ? fieldStr(values, "decision") : inferRenewalDecision(text)) as RenewalDecisionT,
    reason: fieldStr(values, "reason"),
  }),
  summary: (args) => `Record the GC's explicit decision to ${RENEWAL_LABEL[args.decision]} — closes the auto-renewal trap and chain-seals it`,
  run: async (args, user) => {
    await recordRenewalDecision(user.organizationId, args.contractId, { decision: args.decision, reason: args.reason || undefined }, { id: user.id, type: "USER" });
    return { resourceId: args.contractId, resourceLabel: args.contractId.slice(0, 8), label: `Renewal · ${args.decision}`, navigate: "contracts", navParams: { contract: args.contractId } };
  },
};

interface ContractOnlyArgs { contractId: string }

const renewalNotice: OneLegalTool<ContractOnlyArgs> = {
  id: "contracts.renewal.notice",
  label: "Record the renewal notice",
  kind: "write",
  permission: Permission.ContractsApprove,
  resourceType: "Contract",
  needsTarget: { kind: "contract", label: "Contract" },
  deriveArgs: (_text, targetId) => ({ contractId: targetId || "" }),
  summary: () => "Record that the (non-)renewal notice was issued to the counterparty — defensible fact + closes the open notice obligation",
  run: async (args, user) => {
    await markRenewalNoticeSent(user.organizationId, args.contractId, { id: user.id, type: "USER" });
    return { resourceId: args.contractId, resourceLabel: args.contractId.slice(0, 8), label: "Renewal notice", navigate: "contracts", navParams: { contract: args.contractId } };
  },
};

const invoiceApprove: OneLegalTool<InvoiceArgs> = {
  id: "spend.invoice.approve",
  label: "Approve the invoice",
  kind: "write",
  permission: Permission.SpendApproveInvoice,
  resourceType: "Invoice",
  needsTarget: { kind: "invoice", label: "Invoice" },
  deriveArgs: (_text, targetId) => ({ invoiceId: targetId || "" }),
  summary: () => "Approve the invoice at the reviewed amount — folds in approved AI judgment reductions and advances the matter budget",
  run: async (args, user) => {
    await approveInvoice(user.organizationId, args.invoiceId, user.id);
    return { resourceId: args.invoiceId, resourceLabel: args.invoiceId.slice(0, 8), label: "Invoice approved", navigate: "spend" };
  },
};

// --- Cross-module demo-spine tools (OL-7) ---------------------------------
// These power the "Acme served us → matter → hold → review → notice" governed
// spine. They act ON a resource produced by an earlier spine step (chained),
// so they are deliberately absent from `selectToolId` — they surface only
// through the spine planner, where the target is supplied by the prior step's
// result rather than a manual picker.

// Investigation kickoff (INV path). Creates a Matter of type INVESTIGATION plus
// its companion Investigation row (AI-extracted issues + draft plan) in one
// call. Produces the matter id so the preserve/review steps chain off it.
interface InvestigationArgs { title: string; sourceText: string }

const investigationStart: OneLegalTool<InvestigationArgs> = {
  id: "matter.investigation.start",
  label: "Open an investigation",
  kind: "write",
  permission: Permission.MatterCreate,
  resourceType: "Matter",
  deriveArgs: (text) => ({ title: inferTitle(text), sourceText: text.replace(/\s+/g, " ").trim() }),
  summary: (args) => `Open an INVESTIGATION matter + workup — "${args.title}" (extracts the issues + a draft plan from the allegation)`,
  run: async (args, user) => {
    const inv = await createInvestigation(
      { title: args.title, sourceText: args.sourceText },
      { id: user.id, organizationId: user.organizationId },
    );
    return { resourceId: inv.matterId, resourceLabel: inv.matterNumber || inv.matterTitle || inv.matterId, label: "Investigation", navigate: "matters" };
  },
};

// Matter tracking task (Regulatory-impact path). Opens a task on the matter to
// assess the new obligation and assign an owner — the "flag + assign" step a
// new-regulation review needs, using the shared matter backend (no governance
// module exists yet).
interface MatterTaskArgs { matterId: string; title: string; description: string }

const matterTaskCreate: OneLegalTool<MatterTaskArgs> = {
  id: "matter.task.create",
  label: "Create a tracking task",
  kind: "write",
  permission: Permission.MatterUpdate,
  resourceType: "MatterTask",
  needsTarget: { kind: "matter", label: "Matter" },
  deriveArgs: (text, targetId) => ({
    matterId: targetId || "",
    title: `Assess impact & assign owner — ${inferTitle(text)}`.slice(0, 180),
    description: text.replace(/\s+/g, " ").trim().slice(0, 1000),
  }),
  summary: (args) => `Open a tracking task on the selected matter — "${args.title}"`,
  run: async (args, user) => {
    const task = await createMatterTask(
      args.matterId,
      { title: args.title, description: args.description },
      { id: user.id, organizationId: user.organizationId },
    );
    return { resourceId: task.id, resourceLabel: args.title, label: "Matter task", navigate: "matters" };
  },
};

interface ReviewStartArgs { matterId: string; name: string; query: string }

const reviewStart: OneLegalTool<ReviewStartArgs> = {
  id: "matter.review.start",
  label: "Start document review",
  kind: "write",
  permission: Permission.MatterLegalHoldIssue,
  resourceType: "ReviewSet",
  needsTarget: { kind: "matter", label: "Matter" },
  deriveArgs: (text, targetId) => ({
    matterId: targetId || "",
    name: `Review — ${inferTitle(text)}`.slice(0, 120),
    query: text.replace(/\s+/g, " ").trim().slice(0, 500),
  }),
  summary: (args) => `Open a document-review set on the selected matter — "${args.name}" (starts empty, simulated)`,
  run: async (args, user) => {
    const rs = await persistReviewSet(
      user.organizationId,
      { origin: ReviewSetOrigin.LEGAL_HOLD, name: args.name, queryString: args.query, sources: [], matterId: args.matterId, custodianCount: 0, simulated: true },
      [],
      { id: user.id, type: "USER" },
    );
    return { resourceId: rs.id, resourceLabel: rs.name || rs.id, label: "Review set", navigate: "matters" };
  },
};

interface HoldNoticeArgs { holdId: string }

const legalHoldNotice: OneLegalTool<HoldNoticeArgs> = {
  id: "matter.legalhold.notice",
  label: "Issue a hold notice",
  kind: "write",
  permission: Permission.MatterLegalHoldIssue,
  resourceType: "HoldNoticeIssuance",
  needsTarget: { kind: "hold", label: "Legal hold" },
  deriveArgs: (_text, targetId) => ({ holdId: targetId || "" }),
  summary: () => "Issue the legal-hold preservation notice to the hold's custodians (org default template)",
  run: async (args, user) => {
    const templates = await listNoticeTemplates(user.organizationId);
    const tpl = templates.find((t) => t.isActive) || templates[0];
    if (!tpl) throw new Error("No hold notice template is configured for this organization.");
    const issuance = await issueNotice({ holdId: args.holdId, templateId: tpl.id }, { id: user.id, organizationId: user.organizationId });
    return { resourceId: issuance.id, resourceLabel: `Notice ${issuance.id.slice(0, 8)}`, label: "Hold notice", navigate: "matters" };
  },
};

// G4 — finer-grained CLM document agents. Each reads an existing contract and
// produces a work-product deliverable (shown in-window + saved as a Document on
// the contract) — the kind of narrow doc task Harvey/Legora agents do.
async function saveContractDeliverable(user: OneLegalUser, contractId: string, title: string, markdown: string): Promise<string | undefined> {
  try {
    const doc = await prisma.document.create({
      data: { organizationId: user.organizationId, name: title, mimeType: "text/markdown", sizeBytes: markdown.length, storageUrl: `inline://clm-deliverable/${contractId}/${Date.now().toString(36)}`, ownerType: DocumentOwnerType.CONTRACT, ownerId: contractId, uploadedBy: user.id, extractedText: markdown },
      select: { id: true },
    });
    return doc.id;
  } catch { return undefined; }
}

const contractObligationsTable: OneLegalTool<ContractTargetArgs> = {
  id: "contracts.obligations-table",
  label: "Extract obligations to a table",
  kind: "write",
  permission: Permission.ContractsReadAll,
  resourceType: "Document",
  needsTarget: { kind: "contract", label: "Contract" },
  deriveArgs: (_t, targetId) => ({ contractId: targetId || "" }),
  summary: () => "Extract this contract's obligations into a table (type · obligation · due · status)",
  run: async (args, user) => {
    const q = await listObligations(user.organizationId);
    const rows = (q.rows || []).filter((r) => r.contractId === args.contractId);
    const title = `Obligations — ${args.contractId.slice(0, 8)}`;
    const header = `| # | Type | Obligation | Due | Status |\n|---|---|---|---|---|`;
    const body = rows.length
      ? rows.map((r, i) => `| ${i + 1} | ${r.obligationType} | ${r.description.replace(/\|/g, "/").replace(/\n/g, " ").slice(0, 160)} | ${r.dueDate ? r.dueDate.slice(0, 10) : "—"} | ${r.status} |`).join("\n")
      : `| — | — | _No obligations extracted yet — extract the contract first._ | — | — |`;
    const markdown = `# Obligations register — contract ${args.contractId.slice(0, 8)}\n\n${rows.length} obligation(s).\n\n${header}\n${body}\n`;
    const documentId = await saveContractDeliverable(user, args.contractId, title, markdown);
    return { resourceId: documentId || args.contractId, resourceLabel: title, label: "Obligations table", navigate: "contracts", navParams: { contract: args.contractId }, detail: `${rows.length} obligation(s) extracted into a table.`, deliverable: { title, markdown, documentId } };
  },
};

const contractIssuesList: OneLegalTool<ContractTargetArgs> = {
  id: "contracts.issues-list",
  label: "Draft an issues list",
  kind: "write",
  permission: Permission.ContractsReadAll,
  resourceType: "Document",
  needsTarget: { kind: "contract", label: "Contract" },
  deriveArgs: (_t, targetId) => ({ contractId: targetId || "" }),
  summary: () => "Draft an issues list from the latest playbook review (off-market / missing clauses + suggested positions)",
  run: async (args, user) => {
    const latest = await prisma.contractReview.findFirst({ where: { contractId: args.contractId, organizationId: user.organizationId }, orderBy: { createdAt: "desc" }, select: { id: true } });
    const review = latest ? await getContractReview(user.organizationId, latest.id) : null;
    const findings = (review?.findings ?? []).filter((f) => f.grade !== "STANDARD");
    const title = `Issues list — ${args.contractId.slice(0, 8)}`;
    const items = findings.length
      ? findings.map((f, i) => `${i + 1}. **${f.clauseType}** (${f.grade})${f.rationale ? ` — ${f.rationale}` : ""}${f.suggestedText ? `\n   - Suggested: ${f.suggestedText.replace(/\n/g, " ").slice(0, 300)}` : ""}`).join("\n")
      : "_No open issues — run a playbook review first, or the contract is already on our positions._";
    const markdown = `# Issues list — contract ${args.contractId.slice(0, 8)}\n\n${review ? `Verdict: ${review.verdict || "—"} · Risk: ${review.riskBand || "—"}` : "No review on file yet — run \"review against our playbook\" first."}\n\n## Open issues (${findings.length})\n${items}\n\n---\n*Generated from the latest playbook review. Resolve each item (accept / edit / reject) before signing.*`;
    const documentId = await saveContractDeliverable(user, args.contractId, title, markdown);
    return { resourceId: documentId || args.contractId, resourceLabel: title, label: "Issues list", navigate: "contracts", navParams: { contract: args.contractId }, detail: `${findings.length} open issue(s) from the latest review.`, deliverable: { title, markdown, documentId } };
  },
};

// The registry. Keyed by tool id.
export const TOOLS: Record<string, OneLegalTool<unknown>> = {
  [matterCreate.id]: matterCreate as OneLegalTool<unknown>,
  [investigationStart.id]: investigationStart as OneLegalTool<unknown>,
  [matterTaskCreate.id]: matterTaskCreate as OneLegalTool<unknown>,
  [contractDraft.id]: contractDraft as OneLegalTool<unknown>,
  [contractReviewStart.id]: contractReviewStart as OneLegalTool<unknown>,
  [contractSubmitApproval.id]: contractSubmitApproval as OneLegalTool<unknown>,
  [contractObligationsTable.id]: contractObligationsTable as OneLegalTool<unknown>,
  [contractIssuesList.id]: contractIssuesList as OneLegalTool<unknown>,
  [contractFinalize.id]: contractFinalize as OneLegalTool<unknown>,
  [contractSignRequest.id]: contractSignRequest as OneLegalTool<unknown>,
  [renewalDecision.id]: renewalDecision as OneLegalTool<unknown>,
  [renewalNotice.id]: renewalNotice as OneLegalTool<unknown>,
  [dsarCreate.id]: dsarCreate as OneLegalTool<unknown>,
  [incidentCreate.id]: incidentCreate as OneLegalTool<unknown>,
  [incidentNotify.id]: incidentNotify as OneLegalTool<unknown>,
  [dpiaCreate.id]: dpiaCreate as OneLegalTool<unknown>,
  [ropaCreate.id]: ropaCreate as OneLegalTool<unknown>,
  [legalHoldCreate.id]: legalHoldCreate as OneLegalTool<unknown>,
  [trademarkClearance.id]: trademarkClearance as OneLegalTool<unknown>,
  [trademarkFile.id]: trademarkFile as OneLegalTool<unknown>,
  [invoiceReview.id]: invoiceReview as OneLegalTool<unknown>,
  [invoiceApprove.id]: invoiceApprove as OneLegalTool<unknown>,
  [sanctionsScreen.id]: sanctionsScreen as OneLegalTool<unknown>,
  [reviewStart.id]: reviewStart as OneLegalTool<unknown>,
  [legalHoldNotice.id]: legalHoldNotice as OneLegalTool<unknown>,
};

export function getTool(id: string): OneLegalTool<unknown> | undefined {
  return TOOLS[id];
}

/** G1 — the building blocks a user-authored workflow can compose. Wire-safe
 *  metadata for every governed tool (no functions), so the Workflow Builder can
 *  list steps and render their guided-input fields. */
export interface ToolCatalogEntry {
  id: string;
  label: string;
  kind: "write" | "read";
  resourceType: string;
  needsTarget: { kind: string; label: string } | null;
  fields: Array<{ key: string; label: string; type: string; options?: string[]; required?: boolean }>;
}
export function toolCatalog(): ToolCatalogEntry[] {
  return Object.values(TOOLS).map((t) => ({
    id: t.id,
    label: t.label,
    kind: t.kind,
    resourceType: t.resourceType,
    needsTarget: t.needsTarget ? { kind: t.needsTarget.kind, label: t.needsTarget.label } : null,
    fields: (t.fields ?? []).map((f) => ({ key: f.key, label: f.label, type: f.type, options: f.options, required: f.required })),
  }));
}
/** The set of valid tool ids — used to validate an authored workflow's steps. */
export function validToolIds(): Set<string> {
  return new Set(Object.keys(TOOLS));
}

/** Deterministic tool selection from request text — conservative, so most
 *  requests fall through to the normal governed intake pipeline. */
export function selectToolId(text: string): string | null {
  const t = text.toLowerCase();
  if (/\b(open|start|create|file|spin up)\b[^.]*\bmatter\b/.test(t) || /\bmatter\b[^.]*\b(for|on)\b/.test(t) || /\b(sued|lawsuit|litigation matter)\b/.test(t)) return "matter.create";
  // Draft-a-contract: needs an authoring verb so "review a third-party MSA"
  // (a review, not a create) falls through to the intake pipeline.
  if (/\b(draft|create|prepare|author|generate|write|new)\b[^.]*\b(nda|msa|sow|dpa|contract|agreement|licen[cs]e)\b/.test(t)) return "contracts.draft";
  if (/\bdsar\b|data subject (access|request|erasure)|right to (be forgotten|erasure|access)|(access|erasure|deletion) request/.test(t)) return "privacy.dsar.create";
  if (/\b(legal hold|litigation hold|preservation hold)\b|\bput\b[^.]*\bon hold\b|\bhold\b[^.]*\b(custodian|deal team|documents|evidence)\b|\bpreserve\b[^.]*\b(documents|evidence|data)\b/.test(t)) return "matter.legalhold.create";
  if (/\b(invoice|bill|legal spend)\b[^.]*\b(review|audit|check|scrub)\b|\breview\b[^.]*\b(invoice|bill)\b/.test(t)) return "spend.invoice.review";
  return null;
}

/** Wire-safe field for the client (no functions): `default` is pre-computed from
 *  the request text so the form opens pre-filled where we can infer a value. */
export interface DisplayField { key: string; label: string; type: ToolField["type"]; options?: string[]; required?: boolean; placeholder?: string; help?: string; default?: string }
export interface ToolProposal { id: string; label: string; argsSummary: string; needsTarget?: ToolTarget; fields?: DisplayField[] }

function displayFields(tool: OneLegalTool<unknown>, text: string): DisplayField[] | undefined {
  if (!tool.fields || !tool.fields.length) return undefined;
  return tool.fields.map((f) => ({
    key: f.key, label: f.label, type: f.type, options: f.options, required: f.required, placeholder: f.placeholder, help: f.help,
    default: f.infer ? String(f.infer(text) || "").slice(0, 300) : "",
  }));
}

/** A display-only proposal for a specific tool id (no execution). Used by the
 *  spine planner, which selects tools by id rather than from free text. */
export function proposalForTool(toolId: string, text: string): ToolProposal | null {
  const tool = TOOLS[toolId];
  if (!tool) return null;
  const args = tool.deriveArgs(text);
  return { id: toolId, label: tool.label, argsSummary: tool.summary(args), needsTarget: tool.needsTarget, fields: displayFields(tool, text) };
}

/** A display-only proposal for the console (no execution). */
export function toolProposalFor(text: string): ToolProposal | null {
  const id = selectToolId(text);
  if (!id) return null;
  return proposalForTool(id, text);
}

/**
 * The universal governed-execution path for ONE Legal mutations (OL-3).
 *
 * Every orchestrated mutation — not a hand-wired subset — runs through here, so
 * the `AgentDecision` gate is structural rather than per-tool: adding a tool to
 * the registry governs it automatically. Both human-approved surfaces (the
 * single-action `/api/one-legal/act` route and the streaming `/api/one-legal/run`
 * route) call this, so the gate behaves identically on each.
 *
 * Two-phase, mirroring the platform gate contract (a recommendation is born
 * PENDING; the only path off PENDING is a human Approve; the executed mutation
 * links back to the approved decision):
 *   1. write a PENDING `AgentDecision` (the proposal) BEFORE anything mutates;
 *   2. assert the tool's `Permission` (denials chain-sealed by SEC2);
 *   3. run the module `api.ts` mutation (which chain-seals its own audit);
 *   4. flip the decision PENDING → APPROVED, sealing in the approver, the
 *      resulting `one_legal.tool.executed` audit row, and the real resource id.
 *
 * This is reached only after a human Approve keystroke — the console never calls
 * the act/run execution path without one. If the gate denies or the mutation
 * throws, the orphan PENDING row is dropped so the ledger shows no approved or
 * executed action for a proposal that never ran.
 */
export interface GovernedExecution extends ToolResult {
  argsSummary: string;
  decisionId: string | null;
  auditLogId: string | null;
  /** Two-tier model: the REQ number of the tracking intake ticket this
   *  governed action back-filled, so it carries a request id and surfaces in
   *  the queue. Null when no requester Person resolved (ticket skipped). */
  requestNumber: string | null;
}

function decisionSeed(toolId: string, text: string, resourceType: string, args: unknown, label: string) {
  return {
    agentName: "one-legal",
    modelId: "one-legal",
    modelVersion: "1",
    promptHash: createHash("sha256").update(text).digest("hex"),
    recommendationJson: { toolId, args, label } as never,
    confidence: null,
    resourceType,
  };
}

export async function executeGovernedTool(
  tool: OneLegalTool<unknown>,
  input: { text: string; targetId?: string; user: AuthUser; values?: ToolValues; workflow?: { runId: string; stepIndex: number; labels: string[] } | null },
  opts: { route: string },
): Promise<GovernedExecution> {
  const { text, targetId, user } = input;
  const actor: OneLegalUser = { id: user.id, organizationId: user.organizationId };
  const args = tool.deriveArgs(text, targetId, input.values);
  const argsSummary = tool.summary(args);

  // Phase 0 — server-side idempotency. If this exact workflow step (runId +
  // stepIndex) already executed, replay its recorded outcome instead of running
  // the mutation again. This makes a re-approved step a no-op at the source, so
  // a flaky/duplicated client approval can never create a second contract,
  // review, hold, etc. Best-effort: on any lookup error, fall through to execute.
  if (input.workflow && input.workflow.runId) {
    try {
      const prior = await findCompletedWorkflowStep(user.organizationId, input.workflow.runId, input.workflow.stepIndex);
      if (prior && prior.toolId === tool.id) {
        return {
          resourceId: prior.resourceId,
          resourceLabel: prior.resourceLabel,
          label: prior.badge || prior.resourceType || "Done",
          navigate: prior.navigate,
          detail: "Already completed in this run — not re-run.",
          ...(prior.navigate === "contracts" && prior.resourceId ? { navParams: { contract: prior.resourceId } } : {}),
          ...(prior.deliverable ? { deliverable: { title: prior.deliverable.title, markdown: "", documentId: prior.deliverable.documentId ?? undefined } } : {}),
          argsSummary,
          decisionId: null,
          auditLogId: null,
          requestNumber: prior.ticketId,
        };
      }
    } catch { /* idempotency check is best-effort — fall through to normal execution */ }
  }

  // Phase 1 — PENDING proposal, recorded before any mutation. The resource it
  // governs doesn't exist yet, so `resourceId` is filled in phase 4.
  let decisionId: string | null = null;
  try {
    const d = await prisma.agentDecision.create({
      data: { organizationId: user.organizationId, approvalStatus: "PENDING", ...decisionSeed(tool.id, text, tool.resourceType, args, argsSummary) },
      select: { id: true },
    });
    decisionId = d.id;
  } catch { /* evidence row is best-effort — never block the human-approved action */ }

  const dropOrphan = async () => {
    if (!decisionId) return;
    try { await prisma.agentDecision.delete({ where: { id: decisionId } }); } catch { /* ignore */ }
    decisionId = null;
  };

  // Phase 2 — the gate. Denials are chain-sealed (SEC2) inside assertAndAudit.
  try {
    await assertAndAudit(user, tool.permission, { resourceType: tool.resourceType, resourceId: tool.id, route: opts.route });
  } catch (err) { await dropOrphan(); throw err; }

  // Phase 3 — the mutation. The module api.ts function chain-seals its own audit.
  let result: ToolResult;
  try {
    result = await tool.run(args, actor);
  } catch (err) { await dropOrphan(); throw err; }

  // Phase 4 — the ONE Legal approval that authorized this action, on the chain,
  // plus the PENDING → APPROVED flip that links decision ⇄ audit ⇄ resource.
  let auditLogId: string | null = null;
  try {
    auditLogId = await logAudit({
      organizationId: user.organizationId,
      actorId: user.id,
      actorType: "USER",
      action: "one_legal.tool.executed",
      resourceType: tool.resourceType,
      resourceId: result.resourceId,
      afterJson: { toolId: tool.id, args, label: result.label } as never,
      metadata: { source: "one-legal", route: opts.route } as never,
    });
  } catch { /* audit is best-effort; never undoes the action */ }

  if (decisionId) {
    try {
      await prisma.agentDecision.update({
        where: { id: decisionId },
        data: { approvalStatus: "APPROVED", approvedById: user.id, approvedAt: new Date(), resultingAuditLogId: auditLogId, resourceId: result.resourceId },
      });
    } catch { /* seal is best-effort */ }
  } else {
    // Phase-1 write failed (e.g. DB hiccup): still capture the approved decision
    // so the executed mutation never lacks its governance evidence row.
    try {
      await prisma.agentDecision.create({
        data: {
          organizationId: user.organizationId,
          approvalStatus: "APPROVED", approvedById: user.id, approvedAt: new Date(),
          resultingAuditLogId: auditLogId, resourceId: result.resourceId,
          ...decisionSeed(tool.id, text, tool.resourceType, args, result.label),
        },
        select: { id: true },
      }).then((d) => { decisionId = d.id; });
    } catch { /* ignore */ }
  }

  // Two-tier model — a governed WRITE enters the approval ladder/workflow, so
  // it earns a REQ number and shows in the intake queue. Pure-assistance tiers
  // (ask/analyze/review/research/draft) never reach this path, so they stay
  // unticketed by construction. Best-effort: the governed action already
  // executed, so a back-fill failure never undoes it.
  let requestNumber: string | null = null;
  if (tool.kind === "write") {
    const matterId =
      tool.resourceType === "Matter"
        ? result.resourceId
        : tool.needsTarget?.kind === "matter" && targetId
          ? targetId
          : null;
    try {
      const ticket = await recordGovernedActionTicket({
        organizationId: user.organizationId,
        actor: { id: user.id, name: user.name ?? null },
        tool: { id: tool.id, label: tool.label },
        requestText: text,
        resource: {
          type: tool.resourceType,
          id: result.resourceId,
          label: result.resourceLabel,
          navigate: result.navigate,
          badge: result.label,
        },
        deliverable: result.deliverable
          ? { documentId: result.deliverable.documentId ?? null, title: result.deliverable.title }
          : null,
        matterId,
        workflow: input.workflow ?? null,
      });
      requestNumber = ticket?.ticketId ?? null;
    } catch { /* tracking ticket is best-effort — never undo the action */ }
  }

  return { ...result, argsSummary, decisionId, auditLogId, requestNumber };
}
