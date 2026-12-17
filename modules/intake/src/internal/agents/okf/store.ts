/**
 * oKF store — AgentDefinition + KnowledgePack persistence (server-only,
 * chain-sealed). Assembles DB rows into an OkfDocument, saves drafts,
 * publishes immutable versions, lists history, reverts, and seeds the
 * code-shipped static defs.
 *
 * Every publish + revert writes an AuditLog row via logAudit (best-effort,
 * matching the module's mutation discipline). The Agent Designer never
 * touches Prisma directly — it goes through these functions.
 */
import { prisma, logAudit, sha256Hex } from "@aegis/db";
import {
  normalizeDocument,
  serializeDocument,
  canonicalStringify,
} from "./serialize";
import { staticDefForKey } from "./static-defs";
import type { OkfDocument, OkfPack } from "./schema";

interface Actor {
  id: string | null;
  type?: "USER" | "AGENT" | "SYSTEM";
}

export interface AgentDefinitionSummary {
  agentKey: string;
  name: string;
  icon: string | null;
  enabled: boolean;
  status: string;
  publishedVersion: number;
  hasDraft: boolean;
  updatedAt: string;
}

// ── Assemble ─────────────────────────────────────────────────────────

type DefRow = NonNullable<Awaited<ReturnType<typeof loadDefRow>>>;

function loadDefRow(organizationId: string, agentKey: string) {
  return prisma.agentDefinition.findUnique({
    where: { organizationId_agentKey: { organizationId, agentKey } },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
  });
}

async function loadPacks(organizationId: string, agentKey: string): Promise<OkfPack[]> {
  const packs = await prisma.knowledgePack.findMany({
    where: { organizationId, agentKey },
    include: { items: { orderBy: { sortOrder: "asc" } }, cohorts: { orderBy: { sortOrder: "asc" } } },
    orderBy: { createdAt: "asc" },
  });
  return packs.map((p) => ({
    key: p.key,
    name: p.name,
    description: p.description,
    kind: p.kind as OkfPack["kind"],
    items: p.items
      .filter((it) => it.active)
      .map((it) => ({
        code: it.code,
        kind: it.kind as OkfPack["items"][number]["kind"],
        title: it.title,
        bodyMarkdown: it.bodyMarkdown,
        data: (it.dataJson as Record<string, unknown>) ?? {},
        cohortTags: it.cohortTags ?? [],
        sortOrder: it.sortOrder,
      })),
    cohorts: p.cohorts.map((c) => ({
      key: c.key,
      name: c.name,
      tag: c.tag,
      selector: (c.selectorJson as Record<string, unknown>) ?? {},
      sortOrder: c.sortOrder,
    })),
  }));
}

function agentFromRow(row: DefRow, knowledge: OkfPack[]): OkfDocument {
  return normalizeDocument({
    okfVersion: 1,
    agent: {
      key: row.agentKey,
      name: row.name,
      shortName: row.shortName,
      icon: row.icon,
      description: row.description,
      enabled: row.enabled,
      productionReady: row.productionReady,
      displayOrder: row.displayOrder,
      routing: row.routingJson,
      model: row.modelJson,
      prompt: row.promptJson,
      output: row.outputJson,
      risks: row.risks,
      playbook: row.playbookJson,
      approverRole: row.approverRole,
      executionMode: row.executionMode,
    },
    knowledge,
  });
}

/**
 * The published oKF document for an agent (or null if none). This is what
 * the runtime resolves. Falls back to the draft only if explicitly asked.
 */
export async function getPublishedAgentDocument(
  organizationId: string,
  agentKey: string,
): Promise<OkfDocument | null> {
  const row = await loadDefRow(organizationId, agentKey);
  if (!row) return null;
  const latest = row.versions[0];
  // A published version is the source of truth for the live agent; the
  // AgentDefinition columns mirror it. Prefer the frozen specJson so
  // the runtime is byte-stable with what was published.
  if (row.publishedVersion > 0 && latest) {
    return normalizeDocument(latest.specJson);
  }
  return agentFromRow(row, await loadPacks(organizationId, agentKey));
}

/** The current editable document (draft columns + live packs). */
export async function getAgentDocument(
  organizationId: string,
  agentKey: string,
): Promise<OkfDocument | null> {
  const row = await loadDefRow(organizationId, agentKey);
  if (!row) return null;
  return agentFromRow(row, await loadPacks(organizationId, agentKey));
}

/**
 * The Designer's read path: return the editable document, LAZY-SEEDING it
 * from the code-shipped static definition when this org has no row yet
 * (a fresh / un-seeded org, or one created after the oKF seed landed). This
 * is why the Agent Designer opens for any of the 11 agents in any org —
 * the same "fall back to the static def" resilience the client runtime
 * route has. Subsequent save/publish then persist normally.
 */
export async function getOrSeedAgentDocument(
  organizationId: string,
  agentKey: string,
): Promise<OkfDocument | null> {
  const existing = await getAgentDocument(organizationId, agentKey);
  if (existing) return existing;
  const stat = staticDefForKey(agentKey);
  if (!stat) return null;
  try {
    await seedAgentDefinition(organizationId, stat);
  } catch {
    // If the lazy seed fails (e.g. read-only replica), still let the
    // Designer show the static definition so it's never a dead modal.
    return normalizeDocument(stat);
  }
  return (await getAgentDocument(organizationId, agentKey)) ?? normalizeDocument(stat);
}

export async function listAgentDefinitions(organizationId: string): Promise<AgentDefinitionSummary[]> {
  const rows = await prisma.agentDefinition.findMany({
    where: { organizationId },
    orderBy: { displayOrder: "asc" },
  });
  return rows.map((r) => ({
    agentKey: r.agentKey,
    name: r.name,
    icon: r.icon,
    enabled: r.enabled,
    status: r.status,
    publishedVersion: r.publishedVersion,
    hasDraft: canonicalStringify(r.draftJson) !== "{}",
    updatedAt: r.updatedAt.toISOString(),
  }));
}

// ── Write the agent columns from an oKF document (shared by seed + save)

async function writeAgentColumns(
  organizationId: string,
  doc: OkfDocument,
  extra: { status?: "DRAFT" | "PUBLISHED"; publishedVersion?: number; draftJson?: unknown } = {},
) {
  const a = doc.agent;
  const base = {
    name: a.name,
    shortName: a.shortName,
    icon: a.icon,
    description: a.description,
    enabled: a.enabled,
    productionReady: a.productionReady,
    displayOrder: a.displayOrder,
    routingJson: a.routing as never,
    modelJson: a.model as never,
    promptJson: a.prompt as never,
    outputJson: a.output as never,
    risks: a.risks,
    playbookJson: a.playbook as never,
    approverRole: a.approverRole,
    executionMode: a.executionMode,
    ...(extra.status ? { status: extra.status } : {}),
    ...(extra.publishedVersion != null ? { publishedVersion: extra.publishedVersion } : {}),
    ...(extra.draftJson !== undefined ? { draftJson: extra.draftJson as never } : {}),
  };
  return prisma.agentDefinition.upsert({
    where: { organizationId_agentKey: { organizationId, agentKey: a.key } },
    create: { organizationId, agentKey: a.key, ...base },
    update: base,
  });
}

/** Replace an agent's knowledge packs from an oKF document (idempotent). */
async function writeKnowledgePacks(organizationId: string, doc: OkfDocument) {
  for (const pack of doc.knowledge) {
    const packRow = await prisma.knowledgePack.upsert({
      where: { organizationId_key: { organizationId, key: pack.key } },
      create: {
        organizationId,
        key: pack.key,
        name: pack.name,
        description: pack.description,
        kind: pack.kind as never,
        agentKey: doc.agent.key,
        status: "PUBLISHED",
        publishedVersion: 1,
      },
      update: { name: pack.name, description: pack.description, kind: pack.kind as never, agentKey: doc.agent.key },
    });
    // Items — upsert by (packId, code); prune codes no longer present.
    const keepCodes = new Set(pack.items.map((i) => i.code));
    const existing = await prisma.knowledgeItem.findMany({ where: { packId: packRow.id }, select: { code: true } });
    for (const e of existing) if (!keepCodes.has(e.code)) await prisma.knowledgeItem.deleteMany({ where: { packId: packRow.id, code: e.code } });
    for (const it of pack.items) {
      await prisma.knowledgeItem.upsert({
        where: { packId_code: { packId: packRow.id, code: it.code } },
        create: { organizationId, packId: packRow.id, code: it.code, kind: it.kind as never, title: it.title, bodyMarkdown: it.bodyMarkdown, dataJson: it.data as never, cohortTags: it.cohortTags, sortOrder: it.sortOrder },
        update: { kind: it.kind as never, title: it.title, bodyMarkdown: it.bodyMarkdown, dataJson: it.data as never, cohortTags: it.cohortTags, sortOrder: it.sortOrder },
      });
    }
    // Cohorts — upsert by (packId, key).
    for (const c of pack.cohorts) {
      await prisma.knowledgeCohort.upsert({
        where: { packId_key: { packId: packRow.id, key: c.key } },
        create: { organizationId, packId: packRow.id, key: c.key, name: c.name, tag: c.tag, selectorJson: c.selector as never, sortOrder: c.sortOrder },
        update: { name: c.name, tag: c.tag, selectorJson: c.selector as never, sortOrder: c.sortOrder },
      });
    }
  }
}

/**
 * Seed / upsert an agent definition + its packs from a static oKF doc.
 * Idempotent: safe to re-run. Marks the def PUBLISHED at version 1 on
 * first seed so the runtime resolves it immediately; leaves an existing
 * (possibly edited) row's published state untouched.
 */
export async function seedAgentDefinition(organizationId: string, rawDoc: unknown): Promise<void> {
  const doc = normalizeDocument(rawDoc);
  const existing = await loadDefRow(organizationId, doc.agent.key);
  await writeKnowledgePacks(organizationId, doc);
  if (existing && existing.publishedVersion > 0) {
    // Already published (and maybe edited) — refresh only the descriptive
    // columns, never clobber a customer's published version.
    await writeAgentColumns(organizationId, doc);
    return;
  }
  await writeAgentColumns(organizationId, doc, { status: "PUBLISHED", publishedVersion: 1, draftJson: {} });
  const spec = serializeDocument(doc);
  const row = await loadDefRow(organizationId, doc.agent.key);
  if (row) {
    await prisma.agentDefinitionVersion.upsert({
      where: { definitionId_version: { definitionId: row.id, version: 1 } },
      create: {
        organizationId,
        definitionId: row.id,
        agentKey: doc.agent.key,
        version: 1,
        specJson: JSON.parse(spec) as never,
        bodyHash: sha256Hex(spec),
        changeLog: "Seeded from code-shipped static definition.",
        createdById: null,
      },
      update: {},
    });
  }
}

// ── Eval suite (AG3) ─────────────────────────────────────────────────

export type EvalAssertionType = "action" | "contains" | "minConfidence";
export interface EvalAssertion { type: EvalAssertionType; value: string }
export interface EvalCase {
  id: string;
  name: string;
  input: { from?: string; dept?: string; type?: string; desc?: string };
  assertion: EvalAssertion;
}
export interface AgentEvals { requirePassing: boolean; cases: EvalCase[] }

/** A recommendation shape eval assertions read (subset of the runtime rec). */
export interface EvalRecommendation { suggestedAction?: string | null; confidence?: number | null; draftedResponse?: string | null }
export interface EvalCaseResult { id: string; name: string; pass: boolean; detail: string }

/** Normalize a stored/posted evals blob into the canonical shape. */
export function normalizeEvals(raw: unknown): AgentEvals {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const cases = Array.isArray(o.cases) ? o.cases : [];
  return {
    requirePassing: o.requirePassing === true,
    cases: cases.slice(0, 50).map((c, i) => {
      const cc = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
      const inp = (cc.input && typeof cc.input === "object" ? cc.input : {}) as Record<string, unknown>;
      const asn = (cc.assertion && typeof cc.assertion === "object" ? cc.assertion : {}) as Record<string, unknown>;
      const type = (["action", "contains", "minConfidence"].includes(String(asn.type)) ? asn.type : "contains") as EvalAssertionType;
      return {
        id: typeof cc.id === "string" && cc.id ? cc.id : `case-${i + 1}`,
        name: typeof cc.name === "string" && cc.name.trim() ? cc.name.trim().slice(0, 120) : `Case ${i + 1}`,
        input: {
          from: typeof inp.from === "string" ? inp.from.slice(0, 120) : undefined,
          dept: typeof inp.dept === "string" ? inp.dept.slice(0, 120) : undefined,
          type: typeof inp.type === "string" ? inp.type.slice(0, 120) : undefined,
          desc: typeof inp.desc === "string" ? inp.desc.slice(0, 4000) : undefined,
        },
        assertion: { type, value: typeof asn.value === "string" ? asn.value.slice(0, 400) : "" },
      };
    }),
  };
}

/** Pure: does a recommendation satisfy a case's assertion? Testable without AI. */
export function evaluateCase(rec: EvalRecommendation, assertion: EvalAssertion): { pass: boolean; detail: string } {
  const action = String(rec.suggestedAction ?? "").toLowerCase();
  const body = String(rec.draftedResponse ?? "").toLowerCase();
  const conf = typeof rec.confidence === "number" ? rec.confidence : null;
  const val = String(assertion.value ?? "").trim();
  if (assertion.type === "action") {
    const want = val.toLowerCase();
    const pass = !!want && (action === want || action.includes(want));
    return { pass, detail: `action "${rec.suggestedAction ?? "—"}" ${pass ? "matches" : "≠"} "${val}"` };
  }
  if (assertion.type === "minConfidence") {
    const min = Number(val);
    const pass = conf != null && Number.isFinite(min) && conf >= min;
    return { pass, detail: `confidence ${conf != null ? Math.round(conf * 100) + "%" : "—"} ${pass ? "≥" : "<"} ${Math.round((Number.isFinite(min) ? min : 0) * 100)}%` };
  }
  // contains — every comma-separated keyword must appear in the drafted response.
  const keywords = val.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
  const missing = keywords.filter((k) => !body.includes(k));
  const pass = keywords.length > 0 && missing.length === 0;
  return { pass, detail: missing.length ? `missing: ${missing.join(", ")}` : keywords.length ? "contains all keywords" : "no keywords set" };
}

export async function getAgentEvals(organizationId: string, agentKey: string): Promise<AgentEvals> {
  const row = await prisma.agentDefinition.findUnique({ where: { organizationId_agentKey: { organizationId, agentKey } }, select: { evalsJson: true } });
  return normalizeEvals(row?.evalsJson);
}

export async function saveAgentEvals(organizationId: string, agentKey: string, raw: unknown, actor: Actor): Promise<AgentEvals> {
  const evals = normalizeEvals(raw);
  await prisma.agentDefinition.update({ where: { organizationId_agentKey: { organizationId, agentKey } }, data: { evalsJson: evals as never } });
  await logAudit({
    organizationId, actorId: actor.id, actorType: actor.type ?? "USER",
    action: "agent.evals.updated", resourceType: "AgentDefinition", resourceId: agentKey,
    afterJson: { agentKey, requirePassing: evals.requirePassing, caseCount: evals.cases.length } as never,
    metadata: { source: "agent-designer" } as never,
  });
  return evals;
}

// ── Create / clone a new agent (AG1) ─────────────────────────────────

/** Slugify a display name into a stable agentKey (letters/digits/hyphens). */
function slugifyAgentKey(name: string): string {
  const s = String(name || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return s || "agent";
}

const DEFAULT_SYSTEM_TEMPLATE = `You are a legal-operations assistant for a General Counsel's office. A new request has arrived:

From: {{ticket.from}} ({{ticket.dept}})
Request: {{ticket.desc}}

{{knowledge}}

Recommend the single next action in plain language, concise, citing the knowledge above where relevant. A human reviewer approves or rejects your recommendation before anything happens.`;

/** AG2 — an AI-authored agent spec (from a natural-language description), used
 *  to seed a new agent. Generated outside the store (preview.ts, via @aegis/ai)
 *  so the store stays AI-free; this is just the plain data shape it accepts. */
export interface AuthoredAgentSpecInput {
  name?: string;
  shortName?: string | null;
  icon?: string | null;
  description?: string;
  routing?: { matchKeyword?: string[]; matchType?: string[]; matchCategory?: string[] };
  systemTemplate?: string;
  risks?: string[];
  knowledge?: { title: string; body: string }[];
}

export interface CreateAgentInput {
  /** Display name for the new agent. */
  name: string;
  /** When set, deep-clone this existing agent's current document. */
  cloneFromKey?: string | null;
  /** When set (and not cloning), seed the new agent from this AI-authored spec. */
  authored?: AuthoredAgentSpecInput | null;
}

/**
 * Create a NEW agent (AG1): a blank oKF skeleton, or a deep clone of an
 * existing agent's current document. New/cloned agents always run
 * executionMode "okf" — they run from their definition, since a cloned "code"
 * agent would reference a built-in process() keyed to the original that the new
 * key has no claim to. Published at v1 so the runtime resolves it immediately;
 * marked productionReady:false so it isn't trusted live until the author says so.
 * Chain-sealed `agent.definition.created`.
 */
export async function createAgentDefinition(
  organizationId: string,
  input: CreateAgentInput,
  actor: Actor,
): Promise<{ agentKey: string; name: string }> {
  const name = String(input.name || "").trim().slice(0, 80);
  if (!name) throw new Error("A name is required.");

  // Unique key within the org.
  const stem = slugifyAgentKey(name);
  let agentKey = stem;
  let n = 2;
  while (await loadDefRow(organizationId, agentKey)) agentKey = `${stem}-${n++}`;

  let doc: OkfDocument;
  if (input.cloneFromKey) {
    const src = await getAgentDocument(organizationId, input.cloneFromKey)
      ?? (staticDefForKey(input.cloneFromKey) ? normalizeDocument(staticDefForKey(input.cloneFromKey)) : null);
    if (!src) throw new Error("Source agent not found.");
    const copy = JSON.parse(JSON.stringify(src)) as OkfDocument;
    doc = normalizeDocument({
      okfVersion: 1,
      // Clone every setting, but take the new identity and force okf + not-ready.
      agent: { ...copy.agent, key: agentKey, name, executionMode: "okf", productionReady: false },
      // Re-key packs so they don't collide with the source's (unique per org).
      knowledge: copy.knowledge.map((p, i) => ({ ...p, key: `${agentKey}-pack-${i + 1}` })),
    });
  } else if (input.authored) {
    // AG2 — seed from an AI-authored spec. Routing is suggested but the agent
    // stays productionReady:false until the author reviews + marks it ready.
    const au = input.authored;
    doc = normalizeDocument({
      okfVersion: 1,
      agent: {
        key: agentKey,
        name,
        shortName: au.shortName ?? null,
        icon: au.icon ?? "✦",
        description: au.description || "Custom agent authored from a description.",
        enabled: true,
        productionReady: false,
        executionMode: "okf",
        routing: {
          matchKeyword: Array.isArray(au.routing?.matchKeyword) ? au.routing!.matchKeyword : [],
          matchType: Array.isArray(au.routing?.matchType) ? au.routing!.matchType : [],
          matchCategory: Array.isArray(au.routing?.matchCategory) ? au.routing!.matchCategory : [],
        },
        prompt: { mode: "text", systemTemplate: au.systemTemplate || DEFAULT_SYSTEM_TEMPLATE },
        risks: Array.isArray(au.risks) ? au.risks : [],
      },
      knowledge: Array.isArray(au.knowledge) && au.knowledge.length
        ? [{
            key: `${agentKey}-pack-1`,
            name: "Authored knowledge",
            kind: "RULE",
            items: au.knowledge.map((k, i) => ({ code: `AUTH.${String(i + 1).padStart(3, "0")}`, kind: "RULE", title: k.title, bodyMarkdown: k.body, data: {}, cohortTags: [], sortOrder: i })),
            cohorts: [],
          }]
        : [],
    });
  } else {
    doc = normalizeDocument({
      okfVersion: 1,
      agent: {
        key: agentKey,
        name,
        description: "Custom agent created in the Agent Designer.",
        enabled: true,
        productionReady: false,
        executionMode: "okf",
        prompt: { mode: "text", systemTemplate: DEFAULT_SYSTEM_TEMPLATE },
      },
      knowledge: [],
    });
  }

  await writeAgentColumns(organizationId, doc, { status: "PUBLISHED", publishedVersion: 1, draftJson: {} });
  await writeKnowledgePacks(organizationId, doc);
  const spec = serializeDocument(doc);
  const row = await loadDefRow(organizationId, agentKey);
  if (row) {
    await prisma.agentDefinitionVersion.create({
      data: {
        organizationId,
        definitionId: row.id,
        agentKey,
        version: 1,
        specJson: JSON.parse(spec) as never,
        bodyHash: sha256Hex(spec),
        changeLog: input.cloneFromKey ? `Cloned from ${input.cloneFromKey}.` : "Created in the Agent Designer.",
        createdById: actor.id,
      },
    });
  }
  await logAudit({
    organizationId,
    actorId: actor.id,
    actorType: actor.type ?? "USER",
    action: "agent.definition.created",
    resourceType: "AgentDefinition",
    resourceId: row?.id ?? agentKey,
    afterJson: { agentKey, name, clonedFrom: input.cloneFromKey ?? null } as never,
    metadata: { source: "agent-designer" } as never,
  });
  return { agentKey, name };
}

/**
 * Delete a CUSTOM agent (AG5). Built-in agents (those with a code-shipped
 * static def) can't be deleted — disable them instead — so a mistaken delete
 * can't remove a platform agent. Cascades its knowledge packs (items/cohorts)
 * and versions. Chain-sealed agent.definition.deleted.
 */
export async function deleteAgentDefinition(organizationId: string, agentKey: string, actor: Actor): Promise<void> {
  if (staticDefForKey(agentKey)) throw new Error("Built-in agents can't be deleted — disable it instead.");
  const row = await loadDefRow(organizationId, agentKey);
  if (!row) throw new Error("Agent not found.");
  await prisma.knowledgePack.deleteMany({ where: { organizationId, agentKey } }); // cascades items/cohorts/versions
  await prisma.agentDefinition.delete({ where: { id: row.id } }); // cascades its versions
  await logAudit({
    organizationId, actorId: actor.id, actorType: actor.type ?? "USER",
    action: "agent.definition.deleted", resourceType: "AgentDefinition", resourceId: row.id,
    beforeJson: { agentKey, name: row.name } as never, metadata: { source: "agent-designer" } as never,
  });
}

// ── Draft + publish (Agent Designer) ─────────────────────────────────

/** Save an in-progress edit to draftJson (no behaviour change until publish).
 *  Persists the knowledge packs/items too so the Designer's Knowledge tab
 *  edits (add/edit/reorder/delete items, cohort tags) are durable — the
 *  full document is the source of truth. Publish then freezes a version. */
export async function saveAgentDraft(organizationId: string, agentKey: string, rawDoc: unknown): Promise<void> {
  const doc = normalizeDocument(rawDoc);
  if (doc.agent.key !== agentKey) throw new Error("agentKey mismatch");
  await writeAgentColumns(organizationId, doc, { status: "DRAFT", draftJson: JSON.parse(serializeDocument(doc)) });
  await writeKnowledgePacks(organizationId, doc);
}

/**
 * Publish the current document as a new immutable version + make it live.
 * Skips a no-op publish (identical canonical spec to the latest version).
 */
export async function publishAgentDefinition(
  organizationId: string,
  agentKey: string,
  changeLog: string | null,
  actor: Actor,
): Promise<{ version: number } | null> {
  const doc = await getAgentDocument(organizationId, agentKey);
  if (!doc) throw new Error("Agent definition not found");
  const row = await loadDefRow(organizationId, agentKey);
  if (!row) throw new Error("Agent definition not found");

  const spec = serializeDocument(doc);
  const hash = sha256Hex(spec);
  const latest = row.versions[0];
  if (latest && latest.bodyHash === hash) return null; // no-op

  const version = row.publishedVersion + 1;
  await prisma.agentDefinitionVersion.create({
    data: {
      organizationId,
      definitionId: row.id,
      agentKey,
      version,
      specJson: JSON.parse(spec) as never,
      bodyHash: hash,
      changeLog,
      createdById: actor.id,
    },
  });
  await prisma.agentDefinition.update({
    where: { id: row.id },
    data: { status: "PUBLISHED", publishedVersion: version, draftJson: {} },
  });
  await logAudit({
    organizationId,
    actorId: actor.id,
    actorType: actor.type ?? "USER",
    action: "agent.definition.published",
    resourceType: "AgentDefinition",
    resourceId: row.id,
    afterJson: { agentKey, version, bodyHash: hash } as never,
    metadata: { source: "agent-designer", changeLog } as never,
  });
  return { version };
}

export interface AgentVersionSummary {
  version: number;
  bodyHash: string;
  changeLog: string | null;
  createdAt: string;
}

export async function listAgentDefinitionVersions(organizationId: string, agentKey: string): Promise<AgentVersionSummary[]> {
  const rows = await prisma.agentDefinitionVersion.findMany({
    where: { organizationId, agentKey },
    orderBy: { version: "desc" },
    select: { version: true, bodyHash: true, changeLog: true, createdAt: true },
  });
  return rows.map((r) => ({ version: r.version, bodyHash: r.bodyHash, changeLog: r.changeLog, createdAt: r.createdAt.toISOString() }));
}

export async function getAgentDefinitionVersion(organizationId: string, agentKey: string, version: number): Promise<OkfDocument | null> {
  const row = await prisma.agentDefinitionVersion.findFirst({ where: { organizationId, agentKey, version } });
  return row ? normalizeDocument(row.specJson) : null;
}

/** Revert: publish the chosen historical spec as a NEW version (append-only). */
export async function revertAgentDefinition(organizationId: string, agentKey: string, toVersion: number, actor: Actor): Promise<{ version: number } | null> {
  const target = await getAgentDefinitionVersion(organizationId, agentKey, toVersion);
  if (!target) throw new Error("Version not found");
  await writeAgentColumns(organizationId, target, { status: "DRAFT" });
  await writeKnowledgePacks(organizationId, target);
  return publishAgentDefinition(organizationId, agentKey, `Reverted to version ${toVersion}.`, actor);
}
