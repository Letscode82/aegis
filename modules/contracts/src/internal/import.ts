/**
 * Bulk legacy contract import + auto-abstraction (CLM onboarding).
 *
 * The enterprise CLM table-stake: bring an existing book of contracts into the
 * repository without re-keying. Each uploaded document's text is run through a
 * deterministic metadata abstractor (title, type, parties, dates, value,
 * governing law) AND the shared clause/obligation extractor, then persisted as
 * a Contract — chain-sealed, and immediately visible in the repository and the
 * portfolio analytics.
 *
 * `abstractContractMetadata` is PURE (regex over text) and unit-tested.
 * `importLegacyContract` composes create → abstract → status-stamp → audit.
 */
import { prisma, logAudit, type ContractStatus, type ContractOrigin } from "@aegis/db";
import { createContract } from "./service";
import { extractAndPersistContractKnowledge } from "./intake-spawn";
import { scoreContractClauses, type RiskBand } from "./risk-score";

type Actor = { id: string | null; type?: "USER" | "AGENT" | "SYSTEM" };

export interface AbstractedContractMeta {
  title: string;
  type: string;
  counterpartyName: string | null;
  effectiveDate: Date | null;
  expiryDate: Date | null;
  value: number | null;
  currency: string;
  governingLaw: string | null;
}

const TYPE_RULES: { test: RegExp; type: string }[] = [
  { test: /data\s+processing|\bdpa\b|processor agreement/i, type: "Data Processing Addendum" },
  { test: /non.?disclosure|\bnda\b|confidentiality agreement/i, type: "NDA" },
  { test: /master\s+services|\bmsa\b|master agreement/i, type: "Master Services Agreement" },
  { test: /statement\s+of\s+work|\bsow\b|work order/i, type: "Statement of Work" },
  { test: /licen[sc]e agreement|end.user licen|software licen/i, type: "License Agreement" },
  { test: /supply agreement|purchase agreement|reseller/i, type: "Supply Agreement" },
  { test: /lease|tenancy/i, type: "Lease" },
  { test: /employment|offer letter/i, type: "Employment" },
];

const TITLE_HINT = /(agreement|contract|\bnda\b|deed|addendum|amendment|memorandum|statement of work|order form|licen[sc]e|policy|terms)/i;
const CCY_SYMBOL: Record<string, string> = { "$": "USD", "US$": "USD", "€": "EUR", "£": "GBP", "₹": "INR" };

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Parse a loose date string to a Date, or null. */
function parseLooseDate(raw: string): Date | null {
  const s = clean(raw).replace(/(\d+)(st|nd|rd|th)/gi, "$1").replace(/[,.]$/, "");
  const t = Date.parse(s);
  if (!Number.isNaN(t)) {
    const d = new Date(t);
    const y = d.getUTCFullYear();
    if (y >= 1980 && y <= 2100) return d;
  }
  return null;
}

/** Deterministically abstract contract metadata from its text. Pure. */
export function abstractContractMetadata(text: string, filename?: string): AbstractedContractMeta {
  const raw = String(text || "");
  const lower = raw.toLowerCase();
  const firstLine = clean((raw.split(/\n/).find((l) => l.trim().length > 2) || ""));

  // Title: a title-looking first line, else the (cleaned) filename.
  const fileBase = clean(String(filename || "").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/^\d+\s+/, ""));
  const title = firstLine && firstLine.length <= 100 && TITLE_HINT.test(firstLine)
    ? firstLine
    : (fileBase || firstLine || "Imported contract").slice(0, 160);

  // Type from keyword rules. Prefer the title / first-line signal — a Statement
  // of Work that references its parent Master Services Agreement in the body
  // must still classify as a SOW — then fall back to the full text.
  const type = (TYPE_RULES.find((r) => r.test.test(firstLine))?.type)
    ?? (TYPE_RULES.find((r) => r.test.test(raw))?.type)
    ?? "Other";

  // Counterparty: "between A and B" — take the second party (A is usually us).
  let counterpartyName: string | null = null;
  const between = /between\s+(.+?)\s+and\s+(.+?)\s*(?:\(|,|\.|;|\bhaving\b|\bwhose\b|\bwith\b|\n|$)/is.exec(raw);
  const secondParty = between?.[2];
  if (secondParty) {
    // Cut a trailing clause the capture ran into ("… and shall take effect",
    // "… agrees", "… dated 1 Jan") without chopping a real "A and B" name.
    const head = clean(secondParty).split(/\s+(?:and\s+(?:shall|agrees?|will|hereby|is)\b|shall\b|agrees?\b|dated\b|effective\b|having\b|whose\b)/i)[0] ?? "";
    const cand = head.replace(/^the\s+/i, "").replace(/[.,;]+$/, "").trim().slice(0, 80);
    if (cand.length >= 2 && /[A-Za-z]/.test(cand)) counterpartyName = cand;
  }

  // Effective date: near "effective"/"dated", else first parseable date.
  let effectiveDate: Date | null = null;
  const effM = /(?:effective (?:date|as of)|dated|made (?:on|as of))[:\s]+([A-Za-z0-9,\s/-]{6,24})/i.exec(raw);
  if (effM) effectiveDate = parseLooseDate(effM[1] ?? "");
  if (!effectiveDate) {
    const any = /\b(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2},\s*\d{4}|\d{4}-\d{2}-\d{2})\b/.exec(raw);
    if (any) effectiveDate = parseLooseDate(any[1] ?? "");
  }

  // Expiry/termination date, best-effort.
  let expiryDate: Date | null = null;
  const expM = /(?:expir\w*|terminat\w*|until|through|valid until)[^\n]{0,40}?\b(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2},\s*\d{4}|\d{4}-\d{2}-\d{2})\b/i.exec(raw);
  if (expM) expiryDate = parseLooseDate(expM[1] ?? "");

  // Value + currency.
  let value: number | null = null;
  let currency = "USD";
  const valM = /(US\$|\$|€|£|₹|USD|EUR|GBP|INR)\s?([\d,]+(?:\.\d+)?)\s?(million|billion|m|bn|k)?(?![a-z])/i.exec(raw);
  if (valM) {
    const sym = (valM[1] ?? "").toUpperCase();
    currency = CCY_SYMBOL[sym] ?? (["USD", "EUR", "GBP", "INR"].includes(sym) ? sym : "USD");
    let n = parseFloat((valM[2] ?? "").replace(/,/g, ""));
    const scale = (valM[3] ?? "").toLowerCase();
    if (scale === "k") n *= 1_000;
    else if (scale === "m" || scale === "million") n *= 1_000_000;
    else if (scale === "bn" || scale === "billion") n *= 1_000_000_000;
    if (Number.isFinite(n) && n > 0) value = Math.round(n);
  }

  // Governing law.
  let governingLaw: string | null = null;
  const lawM = /governed by[^.]*?laws of (?:the state of |the commonwealth of )?([A-Za-z][A-Za-z ]{2,40}?)(?:[.,;)]|\s+and\b|\s*$)/i.exec(raw)
    || /laws of (?:the state of |the commonwealth of )?([A-Za-z][A-Za-z ]{2,40}?)(?:[.,;)]|\s+shall\b)/i.exec(raw);
  if (lawM && lawM[1]) governingLaw = clean(lawM[1]).replace(/\s+(and|the)$/i, "");

  void lower;
  return { title, type, counterpartyName, effectiveDate, expiryDate, value, currency, governingLaw };
}

export interface ImportContractInput {
  filename: string;
  text: string;
  /** Legacy books are typically executed; default EXECUTED. */
  status?: ContractStatus;
  /** Imported paper is usually the counterparty's; default THIRD_PARTY. */
  origin?: ContractOrigin;
}

export interface ImportContractResult {
  contractId: string;
  title: string;
  type: string;
  status: string;
  origin: ContractOrigin;
  clauseCount: number;
  obligationCount: number;
  riskBand: RiskBand;
  counterpartyMatched: boolean;
  value: number | null;
  currency: string;
  effectiveDate: string | null;
}

/**
 * Import one legacy contract: abstract its metadata, create the Contract,
 * stamp execution for an executed book, run clause/obligation extraction, and
 * seal a `contract.imported` audit row. Counterparties are MATCHED to existing
 * rows by name only — never auto-created (per the fail-loud production rule).
 */
export async function importLegacyContract(
  organizationId: string,
  input: ImportContractInput,
  actor: Actor,
): Promise<ImportContractResult> {
  if (!input.text?.trim()) throw new Error("No contract text to import");
  const meta = abstractContractMetadata(input.text, input.filename);
  const status: ContractStatus = input.status ?? "EXECUTED";
  const origin: ContractOrigin = input.origin ?? "THIRD_PARTY";

  // Match (never create) a counterparty by name. Exact (case-insensitive)
  // first; then tolerant of trailing-punctuation differences the abstractor
  // introduces (e.g. "Snowflake Inc" ↔ seeded "Snowflake Inc.").
  let counterpartyId: string | null = null;
  let counterpartyMatched = false;
  if (meta.counterpartyName) {
    const normalize = (s: string) => s.toLowerCase().replace(/[.,;]+$/, "").trim();
    const target = normalize(meta.counterpartyName);
    let cp = await prisma.counterparty.findFirst({
      where: { organizationId, name: { equals: meta.counterpartyName, mode: "insensitive" } },
      select: { id: true },
    });
    if (!cp) {
      const candidates = await prisma.counterparty.findMany({
        where: { organizationId, name: { startsWith: target.slice(0, 40), mode: "insensitive" } },
        select: { id: true, name: true },
        take: 10,
      });
      const hit = candidates.find((c) => normalize(c.name) === target);
      if (hit) cp = { id: hit.id };
    }
    if (cp) { counterpartyId = cp.id; counterpartyMatched = true; }
  }

  const contract = await createContract(
    organizationId,
    {
      title: meta.title,
      type: meta.type,
      status,
      value: meta.value,
      currency: meta.currency,
      counterpartyId,
      effectiveDate: meta.effectiveDate,
      expiryDate: meta.expiryDate,
      governingLaw: meta.governingLaw,
      origin,
      draftText: input.text,
    },
    actor,
  );

  // Stamp execution so cycle-time / value-at-risk / renewals read correctly
  // for an imported executed book.
  if (status === "EXECUTED" || status === "ACTIVE") {
    await prisma.contract.update({
      where: { id: contract.id },
      data: { executedAt: meta.effectiveDate ?? new Date() },
    }).catch(() => {});
  }

  const ext = await extractAndPersistContractKnowledge(
    organizationId,
    contract.id,
    input.text,
    meta.type,
    { id: actor.id, type: "AGENT" },
    { initialSnapshotLabel: `Imported from "${input.filename}"` },
  );

  // Score the abstracted clauses for the result badge.
  const clauses = await prisma.contractClause.findMany({
    where: { contractId: contract.id },
    select: { type: true, risk: true, deviation: true },
  });
  const score = scoreContractClauses(clauses.map((c) => ({ type: c.type, risk: c.risk as "LOW" | "MEDIUM" | "HIGH", deviation: c.deviation })));

  await logAudit({
    organizationId,
    actorId: actor.id,
    actorType: actor.type ?? (actor.id ? "USER" : "SYSTEM"),
    action: "contract.imported",
    resourceType: "Contract",
    resourceId: contract.id,
    afterJson: { filename: input.filename, title: meta.title, type: meta.type, status, origin, counterpartyMatched, clauses: ext.clauses } as never,
    metadata: { source: "bulk-import" } as never,
  });

  return {
    contractId: contract.id,
    title: meta.title,
    type: meta.type,
    status,
    origin,
    clauseCount: ext.clauses,
    obligationCount: ext.obligations,
    riskBand: score.band,
    counterpartyMatched,
    value: meta.value,
    currency: meta.currency,
    effectiveDate: meta.effectiveDate ? meta.effectiveDate.toISOString() : null,
  };
}
