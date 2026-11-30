/**
 * AI insufficient-info assessment (the agent decides whether it can proceed).
 *
 * For a free-text / legacy request (no configured request-type contract), the
 * deterministic completeness gate can only reason about a handful of
 * prose-extractable facts. This module lets the AI actually READ the request
 * and decide whether it has enough to do the work — and if not, name the
 * specific facts it needs. It is the "the AI picked up the task and realized it
 * needs X" step: the output drives a structured RFI back to the requester.
 *
 * Conservative + degrade-safe:
 *   - The model is only allowed to ask for fields from the request category's
 *     own catalog (stable keys/labels/kinds), so the resulting RFI is always a
 *     well-formed mini-form — the model never invents arbitrary fields.
 *   - On ANY model failure (no API key, timeout, bad JSON) it degrades to the
 *     DETERMINISTIC extractable-missing set, which never includes the
 *     always-asked purpose/summary fields — so a model outage can never park a
 *     well-formed free-text ticket.
 *   - The prompt is biased toward proceeding: a field is "missing" only when
 *     the request genuinely does not provide it or a clear equivalent.
 *
 * Server-only (imports @aegis/ai). The field-mapping is pure + unit-tested.
 */
import { callClaudeJSON } from "@aegis/ai";
import type { CompletenessField } from "../completeness/server";

export interface SufficiencyResult {
  sufficient: boolean;
  /** The fields to request (a subset of the catalog), empty when sufficient. */
  needs: CompletenessField[];
  /** Whether the judgment came from the model or the deterministic fallback. */
  source: "ai" | "deterministic";
}

/** Map the model's chosen keys back to the catalog field definitions (so the
 *  RFI mini-form keeps the real labels / kinds / options). Pure. */
export function needsFromKeys(
  catalog: CompletenessField[],
  keys: unknown,
): CompletenessField[] {
  if (!Array.isArray(keys)) return [];
  const want = new Set(keys.map((k) => String(k)));
  return catalog.filter((f) => want.has(f.key));
}

function buildPrompt(category: string, description: string, catalog: CompletenessField[]): string {
  const fieldList = catalog
    .map((f) => `- ${f.key}: ${f.label}${f.kind === "select" && f.options?.length ? ` (one of: ${f.options.map((o) => o.label).join(", ")})` : ""}`)
    .join("\n");
  return [
    `You are a senior legal intake analyst triaging a "${category}" request.`,
    `Decide whether the request below contains enough information for a lawyer or an AI agent to START the work without guessing.`,
    ``,
    `These are the facts that matter for this request category:`,
    fieldList,
    ``,
    `REQUEST:`,
    `"""`,
    description.slice(0, 4000),
    `"""`,
    ``,
    `Rules:`,
    `- Bias toward proceeding. Only list a field as missing when the request genuinely does not state it or a clear equivalent.`,
    `- Never list a field the request already answers, even loosely.`,
    `- Only use the field keys listed above.`,
    ``,
    `Respond with STRICT JSON only: {"sufficient": boolean, "missingKeys": string[]}.`,
    `If sufficient is true, missingKeys must be empty.`,
  ].join("\n");
}

/**
 * Assess whether a free-text request carries enough to begin the work. `catalog`
 * is the request category's required-field set (from the clarify catalog). The
 * deterministic `fallbackNeeds` (extractable-missing) is used when the model is
 * unavailable — it must never contain always-asked fields.
 */
export async function assessInfoSufficiency(input: {
  category: string;
  description: string;
  catalog: CompletenessField[];
  fallbackNeeds: CompletenessField[];
}): Promise<SufficiencyResult> {
  const { category, description, catalog, fallbackNeeds } = input;

  // Nothing to reason about (no catalog) → sufficient.
  if (!catalog || catalog.length === 0) {
    return { sufficient: true, needs: [], source: "deterministic" };
  }

  try {
    const out = (await callClaudeJSON(buildPrompt(category, description, catalog), {
      maxTokens: 300,
      temperature: 0,
    })) as { sufficient?: unknown; missingKeys?: unknown };
    const needs = needsFromKeys(catalog, out?.missingKeys);
    const sufficient = out?.sufficient === true || needs.length === 0;
    return { sufficient, needs: sufficient ? [] : needs, source: "ai" };
  } catch {
    // Model unavailable → the conservative deterministic floor.
    return {
      sufficient: fallbackNeeds.length === 0,
      needs: fallbackNeeds,
      source: "deterministic",
    };
  }
}
