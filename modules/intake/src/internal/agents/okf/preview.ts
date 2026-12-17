/**
 * Agent Designer preview — dry-run an agent's CURRENT (draft) definition
 * against a sample ticket, server-side, with the real Claude transport.
 * Produces the recommendation the published definition WOULD generate,
 * without persisting anything and without touching the AgentDecision gate.
 * This is how the Designer's "Preview" button shows the effect of an edit
 * before publish.
 */
import { ensureServerClaudeTransport } from "@aegis/ai/server";
import { callClaude, callClaudeJSON, friendlyAIError } from "@aegis/ai";
import { runDefinition } from "./runtime";
import { buildRec, buildDegradedRec } from "../build-rec.js";
import { getAgentDocument, getPublishedAgentDocument, getAgentEvals, evaluateCase, type EvalCaseResult } from "./store";

/**
 * AI-assisted knowledge authoring — drafts a single KnowledgeItem
 * (title + body) from a short instruction. The human reviews and saves;
 * nothing is persisted here (same discipline as the template generator).
 */
export async function draftKnowledgeItem(
  instruction: string,
  opts: { packName: string; kind: string },
): Promise<{ title: string; body: string }> {
  ensureServerClaudeTransport();
  const prompt =
    `You are helping a General Counsel author one knowledge entry for a legal AI agent's "${opts.packName}" pack (item kind: ${opts.kind}). ` +
    `Draft a concise, accurate entry for this request: "${instruction}". ` +
    `Keep the body to 1-3 sentences of practical legal-ops guidance — no preamble. ` +
    `Respond with ONLY this JSON: {"title":"a short title","body":"the guidance"}.`;
  try {
    const result = await callClaudeJSON(prompt, { maxTokens: 500, timeout: 55000 });
    return { title: String(result.title || instruction).slice(0, 120), body: String(result.body || "") };
  } catch {
    // Plain-text fallback so authoring still works if JSON truncates.
    const prose = await callClaude(`${prompt}\n\n(Plain text: first line = title, rest = body.)`, { maxTokens: 500, timeout: 55000 });
    const lines = String(prose || "").trim().split("\n");
    return { title: (lines[0] || instruction).slice(0, 120), body: lines.slice(1).join("\n").trim() };
  }
}

// ── AG2: author a whole agent from a natural-language description ──────

export interface AuthoredAgentSpec {
  name: string;
  shortName: string | null;
  icon: string | null;
  description: string;
  routing: { matchKeyword: string[]; matchType: string[]; matchCategory: string[] };
  systemTemplate: string;
  risks: string[];
  knowledge: { title: string; body: string }[];
}

const strArr = (v: unknown, max = 12): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((s) => s.trim()).filter(Boolean).slice(0, max) : [];

/**
 * Generate a complete, editable agent spec from a plain-language description
 * (AG2 — Harvey's "describe-it" authoring, but it lands as a transparent oKF
 * draft the author reviews, versions and publishes). Degrades to a usable
 * skeleton seeded with the description when the model is unavailable, so
 * authoring never dead-ends.
 */
export async function authorAgentSpec(instruction: string, nameHint?: string): Promise<AuthoredAgentSpec> {
  ensureServerClaudeTransport();
  const prompt =
    `You are helping a General Counsel design a governed legal-operations AI agent for the AEGIS platform. ` +
    `The agent reads an incoming legal request and recommends the next action; a human ALWAYS approves before anything happens. ` +
    `Design an agent for this description: "${instruction}".\n\n` +
    `Respond with ONLY this JSON:\n` +
    `{"name":"short agent name","shortName":"<=16 char label or empty","icon":"a single emoji",` +
    `"description":"one sentence on what it does",` +
    `"routing":{"matchKeyword":["words in a request that should route here"],"matchType":["request type names"],"matchCategory":[]},` +
    `"systemTemplate":"the agent system prompt; use {{ticket.from}}, {{ticket.dept}}, {{ticket.desc}}, {{knowledge}}; end by asking for one concise recommended action",` +
    `"risks":["2-4 risks a reviewer weighs before approving this agent's recommendation"],` +
    `"knowledge":[{"title":"...","body":"1-3 sentences of practical guidance"}]}`;
  const fallback = (): AuthoredAgentSpec => ({
    name: (nameHint || "Custom agent").slice(0, 80),
    shortName: null,
    icon: "✦",
    description: instruction.slice(0, 160),
    routing: { matchKeyword: [], matchType: [], matchCategory: [] },
    systemTemplate:
      `You are a legal-operations assistant. Task: ${instruction}\n\n` +
      `Request from {{ticket.from}} ({{ticket.dept}}): {{ticket.desc}}\n\n{{knowledge}}\n\n` +
      `Recommend the single next action, concisely. A human approves before anything happens.`,
    risks: [],
    knowledge: [],
  });
  try {
    const r = await callClaudeJSON(prompt, { maxTokens: 1500, timeout: 55000 }) as Record<string, unknown>;
    const routing = (r.routing && typeof r.routing === "object" ? r.routing : {}) as Record<string, unknown>;
    const knowledge = Array.isArray(r.knowledge) ? r.knowledge : [];
    const spec: AuthoredAgentSpec = {
      name: (typeof r.name === "string" && r.name.trim() ? r.name.trim() : nameHint || "Custom agent").slice(0, 80),
      shortName: typeof r.shortName === "string" && r.shortName.trim() ? r.shortName.trim().slice(0, 24) : null,
      icon: typeof r.icon === "string" && r.icon.trim() ? r.icon.trim().slice(0, 4) : "✦",
      description: (typeof r.description === "string" ? r.description : instruction).slice(0, 240),
      routing: { matchKeyword: strArr(routing.matchKeyword), matchType: strArr(routing.matchType), matchCategory: strArr(routing.matchCategory) },
      systemTemplate: typeof r.systemTemplate === "string" && r.systemTemplate.trim() ? r.systemTemplate : fallback().systemTemplate,
      risks: strArr(r.risks, 6).map((s) => s.slice(0, 300)),
      knowledge: knowledge
        .map((k) => (k && typeof k === "object" ? k as Record<string, unknown> : {}))
        .filter((k) => typeof k.title === "string" || typeof k.body === "string")
        .slice(0, 6)
        .map((k) => ({ title: String(k.title || "Guidance").slice(0, 120), body: String(k.body || "").slice(0, 1200) })),
    };
    return spec;
  } catch {
    return fallback();
  }
}

export interface PreviewTicket {
  from?: string;
  dept?: string;
  type?: string;
  desc?: string;
  hasDocument?: boolean;
}

export async function previewAgentDefinition(
  organizationId: string,
  agentKey: string,
  ticket: PreviewTicket,
) {
  ensureServerClaudeTransport();
  const doc = await getAgentDocument(organizationId, agentKey);
  if (!doc) return null;
  const recommendation = await runDefinition(ticket, doc, doc.knowledge, {
    callClaude,
    callClaudeJSON,
    buildRec,
    buildDegradedRec,
    friendlyAIError,
  });
  return { recommendation, agentKey: doc.agent.key };
}

/**
 * Run an oKF agent's PUBLISHED definition on a ticket (AG6) — the path a
 * governance-ladder AGENT step uses for a CUSTOM agent, which has no code
 * process(). Returns a recommendation in the same shape a code agent produces,
 * or null when the agent has no published definition.
 */
export async function runPublishedAgent(
  organizationId: string,
  agentKey: string,
  ticket: { from?: string; dept?: string; type?: string; desc?: string } & Record<string, unknown>,
): Promise<{ confidence: number; suggestedAction: string; reasoning: string; draftedResponse: string | null; concerns: string[] } | null> {
  ensureServerClaudeTransport();
  const doc = await getPublishedAgentDocument(organizationId, agentKey);
  if (!doc) return null;
  const rec = await runDefinition(ticket, doc, doc.knowledge, { callClaude, callClaudeJSON, buildRec, buildDegradedRec, friendlyAIError });
  return {
    confidence: typeof rec.confidence === "number" ? rec.confidence : 0,
    suggestedAction: rec.suggestedAction ?? "flag-for-review",
    reasoning: rec.reasoning ?? "",
    draftedResponse: rec.draftedResponse ?? null,
    concerns: Array.isArray(rec.concerns) ? rec.concerns : [],
  };
}

export interface EvalSuiteResult {
  requirePassing: boolean;
  total: number;
  passed: number;
  allPass: boolean;
  results: EvalCaseResult[];
}

/**
 * AG3 — run the agent's eval suite: each case's sample ticket through the
 * CURRENT (draft) definition, then assert the recommendation against the case.
 * Returns per-case pass/fail. Used by the Designer's Evals tab and by the
 * publish gate (block publish when requirePassing and any case fails).
 */
export async function runEvalSuite(organizationId: string, agentKey: string): Promise<EvalSuiteResult | null> {
  ensureServerClaudeTransport();
  const [doc, evals] = await Promise.all([
    getAgentDocument(organizationId, agentKey),
    getAgentEvals(organizationId, agentKey),
  ]);
  if (!doc) return null;
  const results: EvalCaseResult[] = [];
  for (const c of evals.cases) {
    try {
      const rec = await runDefinition(c.input, doc, doc.knowledge, { callClaude, callClaudeJSON, buildRec, buildDegradedRec, friendlyAIError });
      const { pass, detail } = evaluateCase(rec as never, c.assertion);
      results.push({ id: c.id, name: c.name, pass, detail });
    } catch (e) {
      results.push({ id: c.id, name: c.name, pass: false, detail: `error: ${String((e as Error).message || e)}` });
    }
  }
  const passed = results.filter((r) => r.pass).length;
  return { requirePassing: evals.requirePassing, total: results.length, passed, allPass: results.length > 0 && passed === results.length, results };
}
