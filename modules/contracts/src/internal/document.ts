/**
 * Contract Word (.docx) generation (CTR-11).
 *
 * Produces a real, downloadable Word document from a persisted contract — the
 * "contract document produced during creation" surface. Gathers the contract,
 * its counterparty/org names, and its clause set, and hands them to the shared
 * @aegis/documents renderer. On-demand so the document always reflects the
 * current authored terms; no blob storage needed.
 */
import { prisma } from "@aegis/db";
import {
  renderContractDocx,
  contractDocxFilename,
  renderContractRedlineDocx,
  contractRedlineDocxFilename,
  renderRedlineDocx,
  redlineDocxFilename,
  type ContractRedlineClause,
} from "@aegis/documents";
import { diffContractVersions } from "./versions";
import { diffWords } from "./word-diff";

// Locate a clause's verbatim text in the document body, tolerant of whitespace
// normalisation from extraction. Mirrors the workspace's client-side matcher.
function findBodySpan(haystack: string, needle: string): [number, number] | null {
  const n = (needle || "").trim();
  if (!haystack || n.length < 8) return null;
  const exact = haystack.indexOf(n);
  if (exact >= 0) return [exact, exact + n.length];
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  try {
    const m = new RegExp(esc).exec(haystack);
    if (m) return [m.index, m.index + m[0].length];
  } catch { /* pattern too large */ }
  return null;
}

/**
 * Build a tracked-changes .docx for a review's proposed redline, WITHOUT
 * committing a version — the Legora/Spellbook "download the redline to send"
 * move. Applies the included findings' suggested language onto the contract
 * body, whole-document diffs base→revised, and renders real Word revisions.
 * `mode` picks which findings count: "accepted" (ACCEPTED/EDITED only) or
 * "all" (every actionable replacement with proposed language).
 */
export async function generateReviewRedlineDocx(
  organizationId: string,
  reviewId: string,
  author: string | null,
  mode: "accepted" | "all" = "accepted",
): Promise<{ buffer: Buffer; filename: string } | null> {
  const review = await prisma.contractReview.findFirst({
    where: { id: reviewId, organizationId },
    include: { findings: { orderBy: { orderIndex: "asc" } }, contract: { select: { title: true, draftText: true } } },
  });
  if (!review || !review.contract) return null;
  const draftText = review.contract.draftText ?? "";
  if (!draftText.trim()) return null;

  const included = review.findings.filter((f) =>
    f.grade !== "STANDARD" && f.editKind === "REPLACEMENT" && f.theirPosition && f.suggestedText &&
    (mode === "all" ? f.decision !== "REJECTED" : f.decision === "ACCEPTED" || f.decision === "EDITED"),
  );

  const spans: { start: number; end: number; text: string }[] = [];
  for (const f of included) {
    const span = findBodySpan(draftText, f.theirPosition as string);
    if (span) spans.push({ start: span[0], end: span[1], text: f.suggestedText as string });
  }
  spans.sort((a, b) => a.start - b.start);
  const kept: typeof spans = [];
  let lastEnd = -1;
  for (const s of spans) { if (s.start >= lastEnd) { kept.push(s); lastEnd = s.end; } }

  let revised = draftText;
  for (const s of [...kept].sort((a, b) => b.start - a.start)) {
    revised = revised.slice(0, s.start) + s.text + revised.slice(s.end);
  }

  const segments = diffWords(draftText, revised).map((seg) => ({ type: seg.type, text: seg.text }));
  const title = review.contract.title || "Contract";
  const buffer = await renderRedlineDocx({
    title,
    clauseLabel: `Proposed redline — ${kept.length} change${kept.length === 1 ? "" : "s"}${mode === "accepted" ? " (accepted)" : ""}`,
    segments,
    author: author || "OneLegal Redline",
    generatedAt: new Date().toISOString(),
    generatedBy: author,
  });
  return { buffer, filename: redlineDocxFilename(title) };
}

export async function generateContractDocx(
  organizationId: string,
  contractId: string,
): Promise<{ buffer: Buffer; filename: string }> {
  const contract = await prisma.contract.findFirst({
    where: { id: contractId, organizationId },
    include: { counterparty: { select: { name: true } }, organization: { select: { name: true } } },
  });
  if (!contract) throw new Error("Contract not found");

  const clauses = await prisma.contractClause.findMany({
    where: { contractId },
    select: { type: true, text: true, risk: true, deviation: true },
    orderBy: { createdAt: "asc" },
  });

  const buffer = await renderContractDocx({
    contract: {
      id: contract.id,
      title: contract.title,
      type: contract.type,
      status: contract.status,
      counterpartyName: contract.counterparty?.name ?? null,
      orgName: contract.organization?.name ?? null,
      value: contract.value ?? null,
      currency: contract.currency,
      effectiveDate: contract.effectiveDate ? contract.effectiveDate.toISOString() : null,
      expiryDate: contract.expiryDate ? contract.expiryDate.toISOString() : null,
      governingLaw: contract.governingLaw ?? null,
      paymentTerms: contract.paymentTerms ?? null,
      scopeOfServices: contract.scopeOfServices ?? null,
      draftText: contract.draftText ?? null,
    },
    clauses: clauses.map((c) => ({ type: c.type, text: c.text, risk: c.risk, deviation: c.deviation })),
    generatedAt: new Date().toISOString(),
  });

  return { buffer, filename: contractDocxFilename(contract.title, contract.status) };
}

const humanize = (type: string): string => type.replace(/_/g, " ").toLowerCase().replace(/^\w/, (m) => m.toUpperCase());

/**
 * Render the redline between two contract versions as a tracked-changes .docx
 * (CLM Stage 3). Flattens the clause diff into the shared redline renderer:
 * each changed clause carries its word-level `textDiff` as track changes; an
 * added clause is one insertion, a removed clause one deletion; a metadata-only
 * change is shown with a note. Read-only — produces a downloadable artifact,
 * mutates nothing.
 */
export async function generateContractRedlineDocx(
  organizationId: string,
  contractId: string,
  fromVersion: number,
  toVersion: number,
  generatedBy?: string | null,
): Promise<{ buffer: Buffer; filename: string } | null> {
  const contract = await prisma.contract.findFirst({ where: { id: contractId, organizationId }, select: { title: true } });
  if (!contract) throw new Error("Contract not found");

  const diff = await diffContractVersions(organizationId, contractId, fromVersion, toVersion);
  if (!diff) return null;

  const clauses: ContractRedlineClause[] = diff.changes.map((c) => {
    if (c.kind === "added") return { label: humanize(c.type), status: "added" as const, segments: [{ type: "insert" as const, text: c.to.text }] };
    if (c.kind === "removed") return { label: humanize(c.type), status: "removed" as const, segments: [{ type: "delete" as const, text: c.from.text }] };
    // changed — word-level track changes when the text moved; otherwise a
    // metadata-only change rendered as context with a note.
    if (c.textDiff && c.textDiff.length) {
      return { label: humanize(c.type), status: "changed" as const, segments: c.textDiff.map((s) => ({ type: s.type, text: s.text })) };
    }
    const metaBits = c.fields
      .filter((f) => f !== "text")
      .map((f) => (f === "risk" ? `risk ${c.from.risk} → ${c.to.risk}` : f === "deviation" ? `deviation ${c.from.deviation ? "yes" : "no"} → ${c.to.deviation ? "yes" : "no"}` : f))
      .join("; ");
    return { label: humanize(c.type), status: "changed" as const, segments: [{ type: "equal" as const, text: c.to.text }], note: metaBits ? `Metadata changed: ${metaBits}` : null };
  });

  const buffer = await renderContractRedlineDocx({
    title: contract.title,
    fromVersion: diff.fromVersion,
    toVersion: diff.toVersion,
    counts: diff.counts,
    clauses,
    generatedAt: new Date().toISOString(),
    generatedBy: generatedBy ?? null,
  });

  return { buffer, filename: contractRedlineDocxFilename(contract.title, diff.fromVersion, diff.toVersion) };
}
