/**
 * Intake stage-one completeness evaluator.
 *
 * "Nothing leaves intake half-specified." Before a request advances to the AI
 * agent or a human reviewer, it must carry every required input that downstream
 * work needs. This module is the single source of truth for "is stage one
 * complete?" — used by the handoff gate (park a NEEDS_INFO request + open a
 * structured RFI), by the AI agent's insufficient-info branch, and by the
 * Time & Motion dashboard (dwell lost to incomplete intake).
 *
 * Two sources of required fields are reconciled into one answer:
 *   1. The ticket's configured request type (`IntakeRequestField.required`) —
 *      the structured New-Request form schema.
 *   2. The `clarify` catalog (per-category required facts) — the fallback for
 *      legacy / free-text tickets that were filed with no typed form.
 *
 * A required field counts as satisfied when the requester supplied a typed
 * value OR the deterministic `clarify` extractors can recover it from the
 * request prose (so a request that names the counterparty in a sentence is not
 * nagged for a field it already answered). Recovered values are returned in
 * `derived` so the caller can persist them into `requestFieldValuesJson`.
 *
 * The core `evaluateCompleteness` is PURE (no imports, fully unit-tested); only
 * the DB entry point touches `@aegis/db` + the clarify extractors.
 */
import { prisma } from "@aegis/db";
import {
  requiredFieldsForCategory,
  extractFields,
  type ClarifyField,
} from "../clarify/server";

export interface ShowWhen {
  field: string;
  equals?: string | boolean;
  in?: string[];
}

export interface CompletenessField {
  key: string;
  label: string;
  /** text | textarea | select | date | number | boolean */
  kind: string;
  required: boolean;
  options?: Array<{ value: string; label: string }>;
  /** Conditional visibility — a hidden field is never required. */
  showWhen?: ShowWhen | null;
}

/** A field is visible when it has no condition or its condition matches the
 *  supplied values. Mirrors the client `evalShowWhen`. */
export function isFieldVisible(field: CompletenessField, values: Record<string, unknown>): boolean {
  const sw = field.showWhen;
  if (!sw || !sw.field) return true;
  const v = values[sw.field];
  if (Array.isArray(sw.in)) return sw.in.map(String).includes(String(v));
  if (sw.equals !== undefined) {
    if (typeof sw.equals === "boolean") return (v === true || v === "true") === sw.equals;
    return String(v) === String(sw.equals);
  }
  return true;
}

export interface CompletenessResult {
  complete: boolean;
  /** Required fields with no supplied/derivable value — the questions to ask. */
  missing: CompletenessField[];
  /** Keys that are satisfied (supplied or derived). */
  satisfiedKeys: string[];
  /** Values the extractors recovered from prose (persist into field values). */
  derived: Record<string, string>;
  requiredCount: number;
  /** satisfied / required, 0..1 (1 when the type has no required fields). */
  score: number;
}

export interface TicketCompleteness extends CompletenessResult {
  ticketId: string;
  /** Where the required-field contract came from. */
  source: "request-type" | "clarify-catalog" | "none";
  /** The full required-field set evaluated (for rendering an ask form). */
  fields: CompletenessField[];
}

/** A value is "present" when it is a non-empty string, a boolean, a non-empty
 *  array, or any other non-null scalar. */
function isPresent(v: unknown): boolean {
  if (v === undefined || v === null) return false;
  if (typeof v === "string") return v.trim().length > 0;
  if (typeof v === "boolean") return true;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

/**
 * PURE core. Given the required-field contract, the supplied values, and any
 * values derived from prose, decide what (if anything) is still missing.
 */
export function evaluateCompleteness(input: {
  fields: CompletenessField[];
  values: Record<string, unknown>;
  derived?: Record<string, string>;
}): CompletenessResult {
  const values = input.values || {};
  const derived = input.derived || {};
  // A hidden conditional field is never required (progressive disclosure).
  const required = (input.fields || []).filter((f) => f.required && isFieldVisible(f, values));

  const missing: CompletenessField[] = [];
  const satisfiedKeys: string[] = [];
  for (const f of required) {
    if (isPresent(values[f.key]) || isPresent(derived[f.key])) {
      satisfiedKeys.push(f.key);
    } else {
      missing.push(f);
    }
  }
  const requiredCount = required.length;
  const score = requiredCount === 0 ? 1 : satisfiedKeys.length / requiredCount;
  return {
    complete: missing.length === 0,
    missing,
    satisfiedKeys,
    derived,
    requiredCount,
    score,
  };
}

/**
 * Field keys the deterministic clarify extractors can recover from prose
 * (names, jurisdiction, NDA direction, DSAR type). The complement — purpose,
 * summary, custodians, trigger — is "always asked" and never prose-derivable,
 * so the DETERMINISTIC gate fallback must never park on those (it would park
 * every free-text ticket). The AI gate (which can read the prose) is free to
 * consider them.
 */
export const PROSE_EXTRACTABLE_KEYS = new Set<string>([
  "counterpartyName",
  "dataSubjectName",
  "matterName",
  "jurisdiction",
  "direction",
  "requestType",
]);

/** Missing required fields that ARE prose-extractable — the safe deterministic
 *  set to ask for when no model is available (never the always-asked fields). */
export function extractableMissing(result: CompletenessResult): CompletenessField[] {
  return result.missing.filter((f) => PROSE_EXTRACTABLE_KEYS.has(f.key));
}

/**
 * Extract-and-confirm: given a request type's fields and the requester's free
 * text, suggest values for the fields the deterministic extractors can recover
 * (counterparty, jurisdiction, direction, DSAR type, …). The UI pre-fills these
 * for the requester to CONFIRM or correct — it never files on their behalf.
 * Pure. Returns only the keys it could resolve. */
export function suggestFieldValues(
  fields: CompletenessField[],
  text: string,
): Record<string, string> {
  const clarifyShaped = (fields || []).map(completenessToClarify);
  return extractFields(text || "", clarifyShaped);
}

/** A clarify catalog field → the completeness/field shape (always required). */
function clarifyToCompleteness(f: ClarifyField): CompletenessField {
  return {
    key: f.key,
    label: f.label,
    kind: f.kind === "choice" ? "select" : "text",
    required: true,
    options: (f.options || []).map((o) => ({ value: o, label: o })),
  };
}

/** Shape a completeness field back into a ClarifyField so the deterministic
 *  prose extractors can run against the request description. */
function completenessToClarify(f: CompletenessField): ClarifyField {
  return {
    key: f.key,
    label: f.label,
    question: f.label,
    kind: f.kind === "select" ? "choice" : "text",
    options: (f.options || []).map((o) => o.value),
  };
}

/**
 * Evaluate a live ticket's stage-one completeness. Prefers the ticket's
 * configured request-type fields; falls back to the clarify catalog keyed on
 * the free-text type. Returns null only when the ticket does not exist.
 */
export async function getTicketCompleteness(
  organizationId: string,
  ticketId: string,
): Promise<TicketCompleteness | null> {
  const t = await prisma.intakeTicket.findFirst({
    where: { id: ticketId, organizationId },
    select: {
      id: true,
      type: true,
      description: true,
      requestTypeId: true,
      requestFieldValuesJson: true,
    },
  });
  if (!t) return null;

  let fields: CompletenessField[] = [];
  let source: TicketCompleteness["source"] = "none";

  if (t.requestTypeId) {
    const rt = await prisma.intakeRequestType.findFirst({
      where: { id: t.requestTypeId, organizationId },
      select: { fields: true },
    });
    if (rt && rt.fields.length) {
      source = "request-type";
      fields = rt.fields
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((f) => ({
          key: f.key,
          label: f.label,
          kind: f.kind,
          required: f.required,
          options: Array.isArray(f.optionsJson)
            ? (f.optionsJson as Array<{ value: string; label: string }>)
            : [],
          showWhen: (f.showWhenJson as ShowWhen | null) ?? null,
        }));
    }
  }

  if (fields.length === 0) {
    const clarify = requiredFieldsForCategory(t.type || "");
    if (clarify.length) {
      source = "clarify-catalog";
      fields = clarify.map(clarifyToCompleteness);
    }
  }

  const values =
    t.requestFieldValuesJson && typeof t.requestFieldValuesJson === "object"
      ? (t.requestFieldValuesJson as Record<string, unknown>)
      : {};

  // Recover whatever the deterministic extractors can find in the prose for the
  // required fields only — so a counterparty named in a sentence counts.
  const clarifyShaped = fields.filter((f) => f.required).map(completenessToClarify);
  const derived = extractFields(t.description || "", clarifyShaped);

  const res = evaluateCompleteness({ fields, values, derived });
  return { ...res, ticketId: t.id, source, fields };
}
