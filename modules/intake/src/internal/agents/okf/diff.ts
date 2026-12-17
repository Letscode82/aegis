/**
 * AG4 — pure field-level diff between two oKF agent documents. Powers the Agent
 * Designer's "compare version to current" view: the transparency Harvey's
 * black-box agents can't show. No DB, no AI — fully unit-testable.
 */
export interface OkfFieldChange { label: string; from: string; to: string }

const fmt = (v: unknown): string => {
  if (v == null || v === "") return "—";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "—";
  if (typeof v === "boolean") return v ? "yes" : "no";
  const s = String(v);
  return s.length > 240 ? s.slice(0, 240) + "…" : s;
};
const eqArr = (x: unknown, y: unknown): boolean =>
  JSON.stringify(Array.isArray(x) ? x : []) === JSON.stringify(Array.isArray(y) ? y : []);

/** code → body map across every knowledge pack (for item-level diffing). */
function itemBodies(doc: unknown): Map<string, string> {
  const m = new Map<string, string>();
  const packs = (doc && typeof doc === "object" ? (doc as Record<string, unknown>).knowledge : null);
  if (Array.isArray(packs)) {
    for (const p of packs) {
      const items = p && typeof p === "object" ? (p as Record<string, unknown>).items : null;
      if (Array.isArray(items)) for (const it of items) {
        if (it && typeof it === "object") {
          const code = String((it as Record<string, unknown>).code ?? "");
          if (code) m.set(code, String((it as Record<string, unknown>).bodyMarkdown ?? ""));
        }
      }
    }
  }
  return m;
}

export function diffAgentDocuments(from: unknown, to: unknown): OkfFieldChange[] {
  const a = (from && typeof from === "object" ? (from as Record<string, unknown>).agent : {}) as Record<string, unknown> || {};
  const b = (to && typeof to === "object" ? (to as Record<string, unknown>).agent : {}) as Record<string, unknown> || {};
  const ao = (k: string) => (a[k] && typeof a[k] === "object" ? a[k] as Record<string, unknown> : {});
  const bo = (k: string) => (b[k] && typeof b[k] === "object" ? b[k] as Record<string, unknown> : {});
  const changes: OkfFieldChange[] = [];
  const scalar = (label: string, x: unknown, y: unknown) => { if (String(x ?? "") !== String(y ?? "")) changes.push({ label, from: fmt(x), to: fmt(y) }); };
  const arr = (label: string, x: unknown, y: unknown) => { if (!eqArr(x, y)) changes.push({ label, from: fmt(x), to: fmt(y) }); };

  scalar("Name", a.name, b.name);
  scalar("Description", a.description, b.description);
  scalar("Execution mode", a.executionMode, b.executionMode);
  scalar("Approver role", a.approverRole, b.approverRole);
  scalar("Production ready", a.productionReady, b.productionReady);
  scalar("Enabled", a.enabled, b.enabled);

  scalar("Prompt · mode", ao("prompt").mode, bo("prompt").mode);
  scalar("Prompt · system template", ao("prompt").systemTemplate, bo("prompt").systemTemplate);

  for (const k of ["model", "maxTokens", "timeout", "temperature", "maxDocChars"]) scalar(`Model · ${k}`, ao("model")[k], bo("model")[k]);
  for (const k of ["autoSendAtConfidence", "degradedConfidence", "defaultAction", "autoSendAction"]) scalar(`Output · ${k}`, ao("output")[k], bo("output")[k]);
  for (const k of ["matchCategory", "matchType", "matchKeyword", "excludeKeyword"]) arr(`Routing · ${k}`, ao("routing")[k], bo("routing")[k]);
  arr("Risks", a.risks, b.risks);

  // Knowledge — added / removed / changed items by clause code.
  const fromItems = itemBodies(from);
  const toItems = itemBodies(to);
  for (const [code, body] of toItems) {
    if (!fromItems.has(code)) changes.push({ label: `Knowledge · ${code}`, from: "—", to: "added" });
    else if (fromItems.get(code) !== body) changes.push({ label: `Knowledge · ${code}`, from: "changed", to: "changed" });
  }
  for (const code of fromItems.keys()) if (!toItems.has(code)) changes.push({ label: `Knowledge · ${code}`, from: "present", to: "removed" });

  return changes;
}
