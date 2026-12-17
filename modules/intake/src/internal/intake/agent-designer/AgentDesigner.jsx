import { useState, useEffect, useCallback } from "react";
import { C, F, M, SR } from "@aegis/ui";
import { useToast } from "@aegis/ui";
import { diffAgentDocuments } from "../../agents/okf/diff";

// ── Agent Designer (oKF-2) ───────────────────────────────────────────
//
// The super-designer surface: a full-screen editor where every aspect of
// an agent's working — identity, routing, model, prompt, knowledge,
// output thresholds, approver risks — is editable and versioned. Draft →
// Preview (dry-run against a sample ticket) → Publish (new immutable
// version, goes live) → revert. Import / export the Open Knowledge Format
// JSON. All writes go through /api/admin/agents (gated admin:agents:manage,
// chain-sealed). It configures WHAT the agent does; the human-approval
// gate is never one of the knobs.

const TABS = ["Identity", "Routing", "Model", "Prompt", "Knowledge", "Output", "Risks", "Governance", "Evals", "Versions"];

const lbl = { fontSize: 9.5, fontFamily: M, color: C.t3, letterSpacing: 0.6, textTransform: "uppercase", display: "block", marginBottom: 4 };
const inputStyle = { width: "100%", background: C.bg, border: `1px solid ${C.br}`, borderRadius: 4, color: C.t1, fontFamily: F, fontSize: 12, padding: "7px 9px", boxSizing: "border-box" };
const mono = { ...inputStyle, fontFamily: M, fontSize: 11, lineHeight: 1.5 };

function Field({ label, children, hint }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <label style={lbl}>{label}</label>
      {children}
      {hint && <div style={{ fontSize: 9, fontFamily: M, color: C.t4, marginTop: 3, lineHeight: 1.4 }}>{hint}</div>}
    </div>
  );
}

function Toggle({ on, onClick }) {
  return (
    <div onClick={onClick} style={{ width: 34, height: 18, borderRadius: 10, background: on ? C.gn : C.br, position: "relative", cursor: "pointer", flexShrink: 0 }}>
      <div style={{ position: "absolute", top: 2, left: on ? 18 : 2, width: 14, height: 14, borderRadius: "50%", background: C.bg, transition: "left .12s" }} />
    </div>
  );
}

const csv = (arr) => (Array.isArray(arr) ? arr.join(", ") : "");
const fromCsv = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);

export function AgentDesigner({ agentKey, agentName, onClose }) {
  const toast = useToast();
  const [doc, setDoc] = useState(null);
  const [versions, setVersions] = useState([]);
  const [tab, setTab] = useState("Identity");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewTicket, setPreviewTicket] = useState({ from: "Dana Lee", dept: "Engineering", type: "", desc: "" });
  // Knowledge-item body edited in a large full-screen editor. Holds {pi, ii}.
  const [bodyModal, setBodyModal] = useState(null);
  // AG3 — eval suite: {requirePassing, cases[]} + last run results.
  const [evals, setEvals] = useState({ requirePassing: false, cases: [] });
  const [evalRun, setEvalRun] = useState(null); // {loading}|{results,passed,total,allPass}|{error}
  // AG4 — a version compared to the current draft, and 30-day performance.
  const [diffView, setDiffView] = useState(null); // {version, changes[]}
  const [perf, setPerf] = useState(null);

  useEffect(() => {
    fetch(`/api/admin/agents/${agentKey}/evals`).then((r) => r.json())
      .then((d) => { if (d?.ok && d.evals) setEvals({ requirePassing: !!d.evals.requirePassing, cases: Array.isArray(d.evals.cases) ? d.evals.cases : [] }); })
      .catch(() => {});
    fetch(`/api/intake/agent-metrics?days=30`).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.agents) setPerf(d.agents.find((x) => x.agentId === agentKey) || null); })
      .catch(() => {});
  }, [agentKey]);

  // AG4 — field-level diff of a historical version against the current draft.
  const compareVersion = async (v) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/admin/agents/${agentKey}/versions?version=${v}`);
      const d = await r.json();
      if (!r.ok || !d.ok || !d.document) throw new Error(d.error || "Could not load that version");
      setDiffView({ version: v, changes: diffAgentDocuments(d.document, doc) });
    } catch (e) { toast.error(String(e.message || e)); } finally { setBusy(false); }
  };

  const addCase = () => setEvals((e) => ({ ...e, cases: [...e.cases, { id: `case-${Date.now()}`, name: `Case ${e.cases.length + 1}`, input: { type: "", desc: "" }, assertion: { type: "contains", value: "" } }] }));
  const setCase = (i, patch) => setEvals((e) => ({ ...e, cases: e.cases.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  const removeCase = (i) => setEvals((e) => ({ ...e, cases: e.cases.filter((_, j) => j !== i) }));
  const saveEvals = async () => {
    setBusy(true);
    try {
      const r = await fetch(`/api/admin/agents/${agentKey}/evals`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ evals }) });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || "save failed");
      if (d.evals) setEvals({ requirePassing: !!d.evals.requirePassing, cases: d.evals.cases || [] });
      toast.success("Evals saved.");
    } catch (e) { toast.error(String(e.message || e)); } finally { setBusy(false); }
  };
  const runEvals = async () => {
    await saveEvals();
    setEvalRun({ loading: true });
    try {
      const r = await fetch(`/api/admin/agents/${agentKey}/evals/run`, { method: "POST" });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || "run failed");
      setEvalRun({ results: d.results, passed: d.passed, total: d.total, allPass: d.allPass });
    } catch (e) { setEvalRun({ error: String(e.message || e) }); }
  };

  const load = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    fetch(`/api/admin/agents/${agentKey}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.ok || !d.document) throw new Error(d.error || `Couldn't load (HTTP ${r.status})`);
        return d;
      })
      .then((d) => { setDoc(d.document); setVersions(d.versions || []); if (!previewTicket.type) setPreviewTicket((t) => ({ ...t, type: d.document?.agent?.name || "" })); })
      .catch((e) => { setLoadError(String(e.message || e)); toast.error("Could not load this agent."); })
      .finally(() => setLoading(false));
  }, [agentKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);

  // Update a nested path on the agent doc, e.g. set(["agent","model","maxTokens"], 1800).
  const set = (path, value) => setDoc((prev) => {
    const next = structuredClone(prev);
    let node = next;
    for (let i = 0; i < path.length - 1; i++) node = node[path[i]];
    node[path[path.length - 1]] = value;
    return next;
  });
  const a = doc?.agent;

  // Knowledge-item helpers (Knowledge tab).
  const addItem = (pi) => set(["knowledge", pi, "items"], [...doc.knowledge[pi].items, { code: `ITEM.${doc.knowledge[pi].items.length + 1}`, kind: "RULE", title: "", bodyMarkdown: "", data: {}, cohortTags: [], sortOrder: doc.knowledge[pi].items.length }]);
  const removeItem = (pi, ii) => set(["knowledge", pi, "items"], doc.knowledge[pi].items.filter((_, j) => j !== ii));
  const aiDraftItem = async (pi, packName) => {
    const instruction = window.prompt("Describe the knowledge item to draft (e.g. 'when is a DPA required'):", "");
    if (!instruction) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/admin/agents/${agentKey}/draft-item`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ instruction, packName, kind: "RULE" }) });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || "draft failed");
      const items = doc.knowledge[pi].items;
      const code = `AI.${String(items.length + 1).padStart(3, "0")}`;
      set(["knowledge", pi, "items"], [...items, { code, kind: "RULE", title: d.title, bodyMarkdown: d.body, data: {}, cohortTags: [], sortOrder: items.length }]);
      toast.success("Drafted — review, edit, then Publish.");
    } catch (e) { toast.error(String(e.message || e)); }
    finally { setBusy(false); }
  };

  const saveDraft = async () => {
    setBusy(true);
    try {
      const r = await fetch(`/api/admin/agents/${agentKey}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ document: doc }) });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || "save failed");
      toast.success("Draft saved.");
    } catch (e) { toast.error(String(e.message || e)); }
    finally { setBusy(false); }
  };

  const publish = async () => {
    const changeLog = window.prompt("Describe this change (optional):", "");
    if (changeLog === null) return;
    setBusy(true);
    try {
      await fetch(`/api/admin/agents/${agentKey}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ document: doc }) });
      const r = await fetch(`/api/admin/agents/${agentKey}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ changeLog }) });
      const d = await r.json();
      // AG3 — eval gate blocked the publish. Show the failures; offer override.
      if (r.status === 409 && d.blocked) {
        if (d.suite) { setEvalRun({ results: d.suite.results, passed: d.suite.passed, total: d.suite.total, allPass: false }); setTab("Evals"); }
        const force = window.confirm(`${d.error}\n\nPublish anyway, overriding the eval gate?`);
        if (!force) { toast.error("Publish blocked by failing evals."); return; }
        const r2 = await fetch(`/api/admin/agents/${agentKey}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ changeLog, force: true }) });
        const d2 = await r2.json();
        if (!r2.ok || !d2.ok) throw new Error(d2.error || "publish failed");
        toast.success(`Published v${d2.version} — live now (eval gate overridden).`);
        load();
        return;
      }
      if (!r.ok || !d.ok) throw new Error(d.error || "publish failed");
      (d.published ? toast.success(`Published v${d.version} — live now.`) : toast.info("No changes to publish."));
      load();
    } catch (e) { toast.error(String(e.message || e)); }
    finally { setBusy(false); }
  };

  const runPreview = async () => {
    setBusy(true); setPreview({ loading: true });
    try {
      await fetch(`/api/admin/agents/${agentKey}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ document: doc }) });
      const r = await fetch(`/api/admin/agents/${agentKey}/preview`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket: previewTicket }) });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || "preview failed");
      setPreview({ rec: d.recommendation });
    } catch (e) { setPreview({ error: String(e.message || e) }); }
    finally { setBusy(false); }
  };

  const revert = async (v) => {
    if (!window.confirm(`Revert to version ${v}? This republishes it as a new version.`)) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/admin/agents/${agentKey}/revert`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ toVersion: v }) });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || "revert failed");
      toast.success(`Reverted — published as v${d.version}.`);
      load();
    } catch (e) { toast.error(String(e.message || e)); }
    finally { setBusy(false); }
  };

  const doExport = () => { window.open(`/api/admin/agents/${agentKey}/export`, "_blank"); };

  const doImport = (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const document = JSON.parse(String(reader.result));
        const r = await fetch(`/api/admin/agents/${agentKey}/import`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ document }) });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error((d.errors && d.errors.join("; ")) || d.error || "import failed");
        toast.success("Imported into draft — review, then Publish.");
        load();
      } catch (err) { toast.error(String(err.message || err)); }
    };
    reader.readAsText(file);
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 1000, display: "flex", justifyContent: "center", alignItems: "flex-start", overflow: "auto", padding: "24px 16px" }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.cd, border: `1px solid ${C.br}`, borderRadius: 8, width: "min(920px, 100%)", boxShadow: "0 20px 60px rgba(0,0,0,0.5)" }}>
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 18px", borderBottom: `1px solid ${C.br}` }}>
          <div>
            <div style={{ fontSize: 15, fontFamily: SR, color: C.t1 }}>⚙ Agent Designer</div>
            <div style={{ fontSize: 10, fontFamily: M, color: C.t3, marginTop: 1 }}>{agentName || agentKey} · <span style={{ color: C.t4 }}>{agentKey}</span></div>
            {perf && perf.produced > 0 && (
              <div style={{ fontSize: 9.5, fontFamily: M, color: C.t4, marginTop: 2 }}>
                30d · {perf.produced} rec{perf.produced === 1 ? "" : "s"} · {Math.round((perf.acceptRate || 0) * 100)}% accepted{perf.avgConfidence != null ? ` · ${Math.round(perf.avgConfidence * 100)}% avg conf` : ""}{perf.degradedRate ? ` · ${Math.round(perf.degradedRate * 100)}% degraded` : ""}
              </div>
            )}
          </div>
          <button onClick={onClose} style={{ background: "transparent", border: "none", color: C.t3, fontSize: 20, cursor: "pointer", lineHeight: 1 }}>×</button>
        </div>

        {loading ? (
          <div style={{ padding: 40, textAlign: "center", color: C.t3, fontFamily: M, fontSize: 12 }}>Loading…</div>
        ) : loadError || !a ? (
          <div style={{ padding: 32, textAlign: "center" }}>
            <div style={{ fontSize: 12, color: C.rd, fontFamily: M, marginBottom: 6 }}>Couldn't open the Agent Designer</div>
            <div style={{ fontSize: 11, color: C.t3, fontFamily: F, marginBottom: 16, lineHeight: 1.5 }}>{loadError || "This agent has no definition."} {loadError && /403|denied|permission/i.test(loadError) ? "You may not have the admin:agents:manage permission." : ""}</div>
            <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
              <button onClick={load} style={{ background: "transparent", border: `1px solid ${C.tl}`, color: C.tl, fontFamily: M, fontSize: 10.5, fontWeight: 700, padding: "7px 14px", borderRadius: 3, cursor: "pointer" }}>Retry</button>
              <button onClick={onClose} style={{ background: "transparent", border: `1px solid ${C.br}`, color: C.t3, fontFamily: M, fontSize: 10.5, padding: "7px 14px", borderRadius: 3, cursor: "pointer" }}>Close</button>
            </div>
          </div>
        ) : (
          <>
            {/* Tabs */}
            <div style={{ display: "flex", gap: 2, padding: "0 12px", borderBottom: `1px solid ${C.br}`, flexWrap: "wrap" }}>
              {TABS.map((t) => (
                <button key={t} onClick={() => setTab(t)} style={{ background: "transparent", border: "none", borderBottom: `2px solid ${tab === t ? C.cy : "transparent"}`, color: tab === t ? C.t1 : C.t3, fontFamily: M, fontSize: 10.5, letterSpacing: 0.5, padding: "10px 10px", cursor: "pointer", fontWeight: tab === t ? 700 : 400 }}>{t}</button>
              ))}
            </div>

            {/* Body */}
            <div style={{ padding: 18, maxHeight: "58vh", overflow: "auto" }}>
              {tab === "Identity" && (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                    <Field label="Name"><input style={inputStyle} value={a.name} onChange={(e) => set(["agent", "name"], e.target.value)} /></Field>
                    <Field label="Short name"><input style={inputStyle} value={a.shortName || ""} onChange={(e) => set(["agent", "shortName"], e.target.value)} /></Field>
                    <Field label="Icon"><input style={inputStyle} value={a.icon || ""} onChange={(e) => set(["agent", "icon"], e.target.value)} /></Field>
                    <Field label="Display order"><input type="number" style={inputStyle} value={a.displayOrder} onChange={(e) => set(["agent", "displayOrder"], Number(e.target.value))} /></Field>
                  </div>
                  <Field label="Description"><textarea rows={2} style={inputStyle} value={a.description || ""} onChange={(e) => set(["agent", "description"], e.target.value)} /></Field>
                  <div style={{ display: "flex", gap: 24, marginTop: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}><Toggle on={a.enabled} onClick={() => set(["agent", "enabled"], !a.enabled)} /><span style={{ fontSize: 11, color: C.t2, fontFamily: M }}>Enabled</span></div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}><Toggle on={a.productionReady} onClick={() => set(["agent", "productionReady"], !a.productionReady)} /><span style={{ fontSize: 11, color: C.t2, fontFamily: M }}>Production-ready</span></div>
                  </div>
                </>
              )}

              {tab === "Routing" && (
                <>
                  <div style={{ fontSize: 10, color: C.t3, fontFamily: F, marginBottom: 12, lineHeight: 1.5 }}>Comma-separated. The agent claims a ticket when its category / type / description matches any term (and no exclude term hits). Preferred per-request-type bindings still win over this.</div>
                  <Field label="Match category"><input style={inputStyle} value={csv(a.routing.matchCategory)} onChange={(e) => set(["agent", "routing", "matchCategory"], fromCsv(e.target.value))} /></Field>
                  <Field label="Match type"><input style={inputStyle} value={csv(a.routing.matchType)} onChange={(e) => set(["agent", "routing", "matchType"], fromCsv(e.target.value))} /></Field>
                  <Field label="Match keyword (in description)"><input style={inputStyle} value={csv(a.routing.matchKeyword)} onChange={(e) => set(["agent", "routing", "matchKeyword"], fromCsv(e.target.value))} /></Field>
                  <Field label="Exclude keyword (veto)"><input style={inputStyle} value={csv(a.routing.excludeKeyword)} onChange={(e) => set(["agent", "routing", "excludeKeyword"], fromCsv(e.target.value))} /></Field>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}><Toggle on={a.routing.requiresDocument} onClick={() => set(["agent", "routing", "requiresDocument"], !a.routing.requiresDocument)} /><span style={{ fontSize: 11, color: C.t2, fontFamily: M }}>Requires an attached document</span></div>
                </>
              )}

              {tab === "Model" && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                  <Field label="Model override" hint="Blank = platform default."><input style={inputStyle} value={a.model.model || ""} onChange={(e) => set(["agent", "model", "model"], e.target.value || null)} /></Field>
                  <Field label="Max tokens"><input type="number" style={inputStyle} value={a.model.maxTokens} onChange={(e) => set(["agent", "model", "maxTokens"], Number(e.target.value))} /></Field>
                  <Field label="Timeout (ms)"><input type="number" style={inputStyle} value={a.model.timeout} onChange={(e) => set(["agent", "model", "timeout"], Number(e.target.value))} /></Field>
                  <Field label="Max document chars" hint="Token-budget guard on long docs."><input type="number" style={inputStyle} value={a.model.maxDocChars} onChange={(e) => set(["agent", "model", "maxDocChars"], Number(e.target.value))} /></Field>
                  <Field label="Temperature" hint="Blank = model default."><input type="number" step="0.1" style={inputStyle} value={a.model.temperature ?? ""} onChange={(e) => set(["agent", "model", "temperature"], e.target.value === "" ? null : Number(e.target.value))} /></Field>
                </div>
              )}

              {tab === "Prompt" && (
                <>
                  <Field label="Mode">
                    <select style={inputStyle} value={a.prompt.mode} onChange={(e) => set(["agent", "prompt", "mode"], e.target.value)}>
                      <option value="json">json (structured extraction, with text fallback)</option>
                      <option value="text">text (prose only)</option>
                    </select>
                  </Field>
                  <Field label="System template" hint="Supports {{ticket.from}}, {{ticket.dept}}, {{ticket.firstName}}, {{ticket.desc}}, {{knowledge}}."><textarea rows={8} style={mono} value={a.prompt.systemTemplate} onChange={(e) => set(["agent", "prompt", "systemTemplate"], e.target.value)} /></Field>
                  {a.prompt.mode === "json" && <Field label="JSON contract" hint="Appended to the prompt; defines the required response object."><textarea rows={4} style={mono} value={a.prompt.jsonContract || ""} onChange={(e) => set(["agent", "prompt", "jsonContract"], e.target.value || null)} /></Field>}
                  <Field label="Plain-text fallback template" hint="Used when the JSON call fails (the reliability ladder)."><textarea rows={4} style={mono} value={a.prompt.fallbackTemplate || ""} onChange={(e) => set(["agent", "prompt", "fallbackTemplate"], e.target.value || null)} /></Field>
                </>
              )}

              {tab === "Knowledge" && (
                <>
                  <div style={{ fontSize: 10, color: C.t3, fontFamily: F, marginBottom: 12, lineHeight: 1.5 }}>The knowledge this agent reads, addressable by clause code. Edit an item and Publish — the agent applies it on the next request. Cohort tags scope an item to a slice of work (e.g. <span style={{ fontFamily: M, color: C.t2 }}>type:PB-LICENSING</span>).</div>
                  {doc.knowledge.length === 0 && <div style={{ color: C.t4, fontFamily: M, fontSize: 11 }}>No knowledge packs bound.</div>}
                  {doc.knowledge.map((pack, pi) => (
                    <div key={pack.key} style={{ border: `1px solid ${C.br}`, borderRadius: 6, marginBottom: 12 }}>
                      <div style={{ padding: "8px 12px", borderBottom: `1px solid ${C.br}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 12, color: C.t1, fontWeight: 600 }}>{pack.name} <span style={{ fontSize: 9, fontFamily: M, color: C.t3, fontWeight: 400 }}>· {pack.kind} · {pack.items.length} items{pack.cohorts?.length ? ` · ${pack.cohorts.length} cohorts` : ""}</span></span>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button onClick={() => aiDraftItem(pi, pack.name)} disabled={busy} style={{ background: "transparent", border: `1px solid ${C.pp}`, color: C.pp, fontFamily: M, fontSize: 9, fontWeight: 700, padding: "3px 8px", borderRadius: 3, cursor: "pointer" }}>✨ AI draft</button>
                          <button onClick={() => addItem(pi)} style={{ background: "transparent", border: `1px solid ${C.br}`, color: C.t3, fontFamily: M, fontSize: 9, padding: "3px 8px", borderRadius: 3, cursor: "pointer" }}>+ Item</button>
                        </div>
                      </div>
                      <div style={{ padding: "8px 12px" }}>
                        {pack.items.length === 0 && <div style={{ fontSize: 10, color: C.t4, fontFamily: M }}>No items yet.</div>}
                        {pack.items.map((it, ii) => (
                          <div key={ii} style={{ padding: "8px 0", borderBottom: `1px solid ${C.br}33` }}>
                            <div style={{ display: "flex", gap: 6, marginBottom: 5 }}>
                              <input value={it.code} onChange={(e) => set(["knowledge", pi, "items", ii, "code"], e.target.value)} placeholder="CODE" style={{ ...inputStyle, width: 130, fontFamily: M, fontSize: 10, padding: "4px 6px", color: C.cy }} />
                              <select value={it.kind} onChange={(e) => set(["knowledge", pi, "items", ii, "kind"], e.target.value)} style={{ ...inputStyle, width: 105, fontSize: 10, padding: "4px 6px" }}>
                                {["CLAUSE", "RULE", "QA", "TEMPLATE", "REFERENCE"].map((k) => <option key={k} value={k}>{k}</option>)}
                              </select>
                              <input value={it.title} onChange={(e) => set(["knowledge", pi, "items", ii, "title"], e.target.value)} placeholder="Title" style={{ ...inputStyle, flex: 1, fontSize: 11, padding: "4px 6px" }} />
                              <button onClick={() => removeItem(pi, ii)} title="Delete item" style={{ background: "transparent", border: `1px solid ${C.rd}44`, color: C.rd, borderRadius: 3, cursor: "pointer", fontSize: 11, padding: "0 7px" }}>×</button>
                            </div>
                            <div style={{ position: "relative" }}>
                              <button onClick={() => setBodyModal({ pi, ii })} title="Open large editor" style={{ position: "absolute", top: 4, right: 4, zIndex: 1, background: C.s2, border: `1px solid ${C.br}`, color: C.t2, fontFamily: M, fontSize: 9, fontWeight: 700, padding: "2px 7px", borderRadius: 3, cursor: "pointer" }}>⛶ Expand</button>
                              <textarea rows={Math.min(16, Math.max(6, (it.bodyMarkdown || "").split("\n").length + 1))} value={it.bodyMarkdown} onChange={(e) => set(["knowledge", pi, "items", ii, "bodyMarkdown"], e.target.value)} placeholder="Guidance / body — click ⛶ Expand for a large editor" style={{ ...mono, resize: "vertical", minHeight: 96 }} />
                            </div>
                            <input value={csv(it.cohortTags)} onChange={(e) => set(["knowledge", pi, "items", ii, "cohortTags"], fromCsv(e.target.value))} placeholder="cohort tags (comma-separated, optional)" style={{ ...inputStyle, marginTop: 4, fontSize: 9.5, fontFamily: M, padding: "4px 6px", color: C.t3 }} />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </>
              )}

              {tab === "Output" && (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                    <Field label="Auto-send at confidence ≥" hint="0–1. At/above → the auto-send action."><input type="number" step="0.01" style={inputStyle} value={a.output.autoSendAtConfidence} onChange={(e) => set(["agent", "output", "autoSendAtConfidence"], Number(e.target.value))} /></Field>
                    <Field label="Degraded confidence" hint="Used when both Claude calls fail."><input type="number" step="0.01" style={inputStyle} value={a.output.degradedConfidence} onChange={(e) => set(["agent", "output", "degradedConfidence"], Number(e.target.value))} /></Field>
                    <Field label="Default action (below threshold)"><input style={inputStyle} value={a.output.defaultAction} onChange={(e) => set(["agent", "output", "defaultAction"], e.target.value)} /></Field>
                    <Field label="Auto-send action (at/above)"><input style={inputStyle} value={a.output.autoSendAction} onChange={(e) => set(["agent", "output", "autoSendAction"], e.target.value)} /></Field>
                  </div>
                  <div style={{ marginTop: 4, padding: "8px 10px", background: C.am + "12", border: `1px solid ${C.am}44`, borderRadius: 4, fontSize: 10, fontFamily: M, color: C.t2, lineHeight: 1.5 }}>
                    ⚖ Governance: regardless of these thresholds, every recommendation still writes a PENDING decision and requires the reviewer's approve keystroke. These tune the <em>suggested</em> action, not whether a human signs off.
                  </div>
                </>
              )}

              {tab === "Risks" && (
                <>
                  <div style={{ fontSize: 10, color: C.t3, fontFamily: F, marginBottom: 12 }}>The "risks to weigh before approving" checklist shown to the reviewer on every recommendation.</div>
                  {(a.risks || []).map((r, i) => (
                    <div key={i} style={{ display: "flex", gap: 6, marginBottom: 8 }}>
                      <textarea rows={2} style={{ ...inputStyle, flex: 1 }} value={r} onChange={(e) => { const risks = [...a.risks]; risks[i] = e.target.value; set(["agent", "risks"], risks); }} />
                      <button onClick={() => set(["agent", "risks"], a.risks.filter((_, j) => j !== i))} style={{ background: "transparent", border: `1px solid ${C.rd}55`, color: C.rd, borderRadius: 4, cursor: "pointer", fontSize: 12, padding: "0 8px" }}>×</button>
                    </div>
                  ))}
                  <button onClick={() => set(["agent", "risks"], [...(a.risks || []), ""])} style={{ background: "transparent", border: `1px dashed ${C.br}`, color: C.t3, fontFamily: M, fontSize: 10, padding: "6px 12px", borderRadius: 4, cursor: "pointer" }}>+ Add risk</button>
                </>
              )}

              {tab === "Governance" && (
                <>
                  <div style={{ fontSize: 10, color: C.t3, fontFamily: F, marginBottom: 12, lineHeight: 1.5 }}>How this agent runs and who signs off. These do not weaken the human gate — every recommendation still needs a reviewer's approval regardless.</div>
                  <Field label="Execution engine" hint="Determines whether this agent runs from its definition or its code.">
                    <select style={inputStyle} value={a.executionMode} onChange={(e) => set(["agent", "executionMode"], e.target.value)}>
                      <option value="code">code — run the built-in process() (tool-augmented)</option>
                      <option value="okf">okf — run entirely from this definition (pure-prompt)</option>
                    </select>
                  </Field>
                  {a.executionMode === "okf" ? (
                    <div style={{ padding: "8px 10px", background: C.cy + "12", border: `1px solid ${C.cy}44`, borderRadius: 4, fontSize: 10, fontFamily: M, color: C.t2, lineHeight: 1.5, marginBottom: 12 }}>
                      ✓ This agent runs from the definition — your prompt, threshold, and knowledge edits drive its live output on the next request.
                    </div>
                  ) : (
                    <div style={{ padding: "8px 10px", background: C.am + "12", border: `1px solid ${C.am}55`, borderRadius: 4, fontSize: 10, fontFamily: M, color: C.t2, lineHeight: 1.5, marginBottom: 12 }}>
                      ⚠ Switching to <b>okf</b> makes the agent run <em>prompt-only</em>. Safe only when its work is a Claude call over knowledge. Agents that do deterministic work — counterparty lookups, sanctions screening, deadline computation, or retrieval that drives routing — will LOSE that behavior if run prompt-only. Leave on <b>code</b> unless you know this agent is pure-prompt.
                    </div>
                  )}
                  <Field label="Approver role" hint="RBAC hint for who reviews this agent's recommendations. Optional."><input style={inputStyle} value={a.approverRole || ""} onChange={(e) => set(["agent", "approverRole"], e.target.value || null)} /></Field>

                  <Field label="Tools (oKF-7)" hint="Deterministic context providers resolved into {{tool.*}} in the prompt — context only, never a gate. Comma-separated. Available: counterparty."><input style={inputStyle} value={csv(a.tools)} onChange={(e) => set(["agent", "tools"], fromCsv(e.target.value))} /></Field>

                  <div style={{ marginTop: 8 }}>
                    <label style={lbl}>Always-on concerns</label>
                    <div style={{ fontSize: 9, fontFamily: M, color: C.t4, marginBottom: 6, lineHeight: 1.4 }}>Concerns prepended to EVERY recommendation — they survive even the degraded path (e.g. &ldquo;must consider a legal-hold trigger&rdquo;).</div>
                    {(a.output.alwaysConcerns || []).map((c, i) => (
                      <div key={i} style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                        <textarea rows={2} style={{ ...inputStyle, flex: 1 }} value={c} onChange={(e) => { const arr = [...(a.output.alwaysConcerns || [])]; arr[i] = e.target.value; set(["agent", "output", "alwaysConcerns"], arr); }} />
                        <button onClick={() => set(["agent", "output", "alwaysConcerns"], (a.output.alwaysConcerns || []).filter((_, j) => j !== i))} style={{ background: "transparent", border: `1px solid ${C.rd}55`, color: C.rd, borderRadius: 4, cursor: "pointer", fontSize: 12, padding: "0 8px" }}>×</button>
                      </div>
                    ))}
                    <button onClick={() => set(["agent", "output", "alwaysConcerns"], [...(a.output.alwaysConcerns || []), ""])} style={{ background: "transparent", border: `1px dashed ${C.br}`, color: C.t3, fontFamily: M, fontSize: 10, padding: "6px 12px", borderRadius: 4, cursor: "pointer" }}>+ Add concern</button>
                  </div>

                  <div style={{ marginTop: 10, padding: "8px 10px", background: C.am + "12", border: `1px solid ${C.am}44`, borderRadius: 4, fontSize: 10, fontFamily: M, color: C.t2, lineHeight: 1.5 }}>
                    ⚖ The human-approval gate is not configurable. Whatever you set here, every AI recommendation writes a PENDING decision and requires a reviewer's approve keystroke before it can act.
                  </div>
                </>
              )}

              {tab === "Evals" && (
                <>
                  <div style={{ fontSize: 10, color: C.t3, fontFamily: F, marginBottom: 12, lineHeight: 1.5 }}>
                    Sample tickets + expected outcomes. Run the suite to see how the current draft behaves. Turn on <b>Require passing evals</b> to block Publish until every case passes — eval-gated, auditable agent releases.
                  </div>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14, fontSize: 11, color: C.t2, fontFamily: M, cursor: "pointer" }}>
                    <Toggle on={evals.requirePassing} onClick={() => setEvals((e) => ({ ...e, requirePassing: !e.requirePassing }))} /> Require passing evals before publish
                  </label>
                  {evals.cases.length === 0 && <div style={{ color: C.t4, fontFamily: M, fontSize: 11, marginBottom: 10 }}>No eval cases yet — add one to start regression-testing this agent.</div>}
                  {evals.cases.map((c, i) => {
                    const res = evalRun?.results?.find((r) => r.id === c.id);
                    return (
                      <div key={c.id} style={{ border: `1px solid ${res ? (res.pass ? C.gn : C.rd) : C.br}`, borderRadius: 6, padding: 10, marginBottom: 8 }}>
                        <div style={{ display: "flex", gap: 6, marginBottom: 6, alignItems: "center" }}>
                          {res && <span style={{ fontSize: 11, color: res.pass ? C.gn : C.rd }}>{res.pass ? "✓" : "✕"}</span>}
                          <input value={c.name} onChange={(e) => setCase(i, { name: e.target.value })} placeholder="Case name" style={{ ...inputStyle, flex: 1, fontSize: 11, padding: "4px 6px" }} />
                          <button onClick={() => removeCase(i)} title="Delete case" style={{ background: "transparent", border: `1px solid ${C.rd}44`, color: C.rd, borderRadius: 3, cursor: "pointer", fontSize: 11, padding: "0 7px" }}>×</button>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginBottom: 6 }}>
                          <input value={c.input?.type || ""} onChange={(e) => setCase(i, { input: { ...c.input, type: e.target.value } })} placeholder="Sample ticket type" style={{ ...inputStyle, fontSize: 11, padding: "4px 6px" }} />
                          <input value={c.input?.dept || ""} onChange={(e) => setCase(i, { input: { ...c.input, dept: e.target.value } })} placeholder="Dept (optional)" style={{ ...inputStyle, fontSize: 11, padding: "4px 6px" }} />
                        </div>
                        <textarea rows={2} value={c.input?.desc || ""} onChange={(e) => setCase(i, { input: { ...c.input, desc: e.target.value } })} placeholder="Sample request description" style={{ ...inputStyle, fontSize: 11, padding: "4px 6px", marginBottom: 6 }} />
                        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                          <span style={{ fontSize: 9, fontFamily: M, color: C.t4 }}>Expect</span>
                          <select value={c.assertion?.type || "contains"} onChange={(e) => setCase(i, { assertion: { ...c.assertion, type: e.target.value } })} style={{ ...inputStyle, width: 160, fontSize: 10, padding: "4px 6px" }}>
                            <option value="contains">response contains</option>
                            <option value="action">suggested action is</option>
                            <option value="minConfidence">confidence ≥</option>
                          </select>
                          <input value={c.assertion?.value || ""} onChange={(e) => setCase(i, { assertion: { ...c.assertion, value: e.target.value } })} placeholder={c.assertion?.type === "minConfidence" ? "0.8" : c.assertion?.type === "action" ? "approve-and-send" : "keyword, keyword"} style={{ ...inputStyle, flex: 1, fontSize: 11, padding: "4px 6px" }} />
                        </div>
                        {res && <div style={{ fontSize: 9.5, fontFamily: M, color: res.pass ? C.gn : C.rd, marginTop: 5 }}>{res.detail}</div>}
                      </div>
                    );
                  })}
                  <div style={{ display: "flex", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
                    <button onClick={addCase} style={{ background: "transparent", border: `1px dashed ${C.br}`, color: C.t3, fontFamily: M, fontSize: 10, padding: "6px 12px", borderRadius: 4, cursor: "pointer" }}>+ Add case</button>
                    <button onClick={runEvals} disabled={busy || evals.cases.length === 0} style={{ background: "transparent", border: `1px solid ${C.cy}`, color: C.cy, fontFamily: M, fontSize: 10, fontWeight: 700, padding: "6px 12px", borderRadius: 4, cursor: busy || evals.cases.length === 0 ? "default" : "pointer", opacity: evals.cases.length === 0 ? 0.5 : 1 }}>▷ Run suite</button>
                    <button onClick={saveEvals} disabled={busy} style={{ background: "transparent", border: `1px solid ${C.tl}`, color: C.tl, fontFamily: M, fontSize: 10, fontWeight: 700, padding: "6px 12px", borderRadius: 4, cursor: "pointer" }}>Save evals</button>
                  </div>
                  {evalRun?.loading && <div style={{ fontSize: 11, fontFamily: M, color: C.t3, marginTop: 10 }}>Running suite…</div>}
                  {evalRun?.error && <div style={{ fontSize: 11, fontFamily: M, color: C.rd, marginTop: 10 }}>{evalRun.error}</div>}
                  {evalRun && !evalRun.loading && !evalRun.error && typeof evalRun.passed === "number" && (
                    <div style={{ marginTop: 10, fontSize: 11.5, fontFamily: M, color: evalRun.allPass ? C.gn : C.am }}>{evalRun.passed}/{evalRun.total} passed{evalRun.allPass ? " · all green" : " · fix failures or override on publish"}</div>
                  )}
                </>
              )}

              {tab === "Versions" && (
                <>
                  <div style={{ fontSize: 10, color: C.t3, fontFamily: F, marginBottom: 12 }}>Every publish is an immutable version. Reverting republishes a prior spec as a new version (append-only).</div>
                  {versions.length === 0 && <div style={{ color: C.t4, fontFamily: M, fontSize: 11 }}>No versions yet.</div>}
                  {versions.map((v) => (
                    <div key={v.version} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: `1px solid ${C.br}44` }}>
                      <div>
                        <span style={{ fontSize: 12, fontFamily: SR, color: C.t1 }}>v{v.version}</span>
                        <span style={{ fontSize: 10, fontFamily: M, color: C.t3, marginLeft: 8 }}>{new Date(v.createdAt).toLocaleString()}</span>
                        {v.changeLog && <div style={{ fontSize: 10, color: C.t3, fontFamily: F }}>{v.changeLog}</div>}
                        <div style={{ fontSize: 8.5, color: C.t4, fontFamily: M }}>{v.bodyHash.slice(0, 16)}…</div>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                        <button onClick={() => compareVersion(v.version)} disabled={busy} title="See what changed vs the current draft" style={{ background: "transparent", border: `1px solid ${C.cy}`, color: C.cy, fontFamily: M, fontSize: 9.5, padding: "5px 10px", borderRadius: 3, cursor: "pointer" }}>Compare</button>
                        <button onClick={() => revert(v.version)} disabled={busy} style={{ background: "transparent", border: `1px solid ${C.tl}`, color: C.tl, fontFamily: M, fontSize: 9.5, padding: "5px 10px", borderRadius: 3, cursor: "pointer" }}>Revert to this</button>
                      </div>
                    </div>
                  ))}
                  {diffView && (
                    <div style={{ marginTop: 12, border: `1px solid ${C.br}`, borderRadius: 6, padding: "10px 12px", background: C.bg }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                        <span style={{ fontSize: 11, fontFamily: M, color: C.t2 }}>v{diffView.version} → current draft · {diffView.changes.length} change{diffView.changes.length === 1 ? "" : "s"}</span>
                        <button onClick={() => setDiffView(null)} style={{ background: "transparent", border: "none", color: C.t4, cursor: "pointer", fontSize: 14 }}>×</button>
                      </div>
                      {diffView.changes.length === 0 ? (
                        <div style={{ fontSize: 11, fontFamily: M, color: C.t4 }}>No differences — the current draft matches v{diffView.version}.</div>
                      ) : diffView.changes.map((c, i) => (
                        <div key={i} style={{ padding: "6px 0", borderBottom: `1px solid ${C.br}33` }}>
                          <div style={{ fontSize: 10, fontFamily: M, color: C.cy, marginBottom: 2 }}>{c.label}</div>
                          <div style={{ fontSize: 10.5, fontFamily: M, color: C.rd, whiteSpace: "pre-wrap" }}>− {c.from}</div>
                          <div style={{ fontSize: 10.5, fontFamily: M, color: C.gn, whiteSpace: "pre-wrap" }}>+ {c.to}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Preview panel */}
            {preview && (
              <div style={{ borderTop: `1px solid ${C.br}`, padding: "12px 18px", background: C.bg }}>
                <div style={{ fontSize: 10, fontFamily: M, color: C.t3, letterSpacing: 0.6, textTransform: "uppercase", marginBottom: 8 }}>Preview (dry-run — nothing saved, no approval consumed)</div>
                {preview.loading && <div style={{ color: C.t3, fontFamily: M, fontSize: 11 }}>Running…</div>}
                {preview.error && <div style={{ color: C.rd, fontFamily: M, fontSize: 11 }}>{preview.error}</div>}
                {preview.rec && (
                  <div style={{ fontSize: 11, fontFamily: F, color: C.t2, lineHeight: 1.5 }}>
                    <div style={{ marginBottom: 4 }}><b style={{ color: C.t1 }}>Action:</b> {preview.rec.suggestedAction} · <b style={{ color: C.t1 }}>Confidence:</b> {Math.round((preview.rec.confidence || 0) * 100)}%</div>
                    <div style={{ whiteSpace: "pre-wrap", background: C.cd, border: `1px solid ${C.br}`, borderRadius: 4, padding: 10, maxHeight: 180, overflow: "auto" }}>{preview.rec.draftedResponse || "(no draft)"}</div>
                  </div>
                )}
              </div>
            )}

            {/* Footer actions */}
            <div style={{ borderTop: `1px solid ${C.br}`, padding: "12px 18px", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flex: 1, minWidth: 220 }}>
                <input placeholder="Sample ticket type…" value={previewTicket.type} onChange={(e) => setPreviewTicket({ ...previewTicket, type: e.target.value })} style={{ ...inputStyle, width: 150, padding: "5px 8px", fontSize: 11 }} />
                <input placeholder="Sample description…" value={previewTicket.desc} onChange={(e) => setPreviewTicket({ ...previewTicket, desc: e.target.value })} style={{ ...inputStyle, flex: 1, padding: "5px 8px", fontSize: 11 }} />
                <button onClick={runPreview} disabled={busy} style={{ background: "transparent", border: `1px solid ${C.cy}`, color: C.cy, fontFamily: M, fontSize: 10, fontWeight: 700, letterSpacing: 0.5, padding: "6px 12px", borderRadius: 3, cursor: "pointer", whiteSpace: "nowrap" }}>▷ Preview</button>
              </div>
              <label style={{ background: "transparent", border: `1px solid ${C.br}`, color: C.t3, fontFamily: M, fontSize: 10, padding: "6px 10px", borderRadius: 3, cursor: "pointer" }}>Import<input type="file" accept="application/json" onChange={doImport} style={{ display: "none" }} /></label>
              <button onClick={doExport} style={{ background: "transparent", border: `1px solid ${C.br}`, color: C.t3, fontFamily: M, fontSize: 10, padding: "6px 10px", borderRadius: 3, cursor: "pointer" }}>Export</button>
              <button onClick={saveDraft} disabled={busy} style={{ background: "transparent", border: `1px solid ${C.tl}`, color: C.tl, fontFamily: M, fontSize: 10, fontWeight: 700, padding: "6px 14px", borderRadius: 3, cursor: "pointer" }}>Save draft</button>
              <button onClick={publish} disabled={busy} style={{ background: C.gn, border: `1px solid ${C.gn}`, color: C.bg, fontFamily: M, fontSize: 10, fontWeight: 700, letterSpacing: 0.5, padding: "6px 16px", borderRadius: 3, cursor: "pointer" }}>Publish · goes live</button>
            </div>
          </>
        )}
      </div>

      {/* Large full-screen editor for a knowledge-item body (templates,
          long clauses). Edits write straight through to the draft, same
          as the inline field. */}
      {bodyModal && doc?.knowledge?.[bodyModal.pi]?.items?.[bodyModal.ii] && (() => {
        const it = doc.knowledge[bodyModal.pi].items[bodyModal.ii];
        return (
          <div onClick={() => setBodyModal(null)} style={{ position: "fixed", inset: 0, background: "rgba(4,7,15,.8)", zIndex: 2000, display: "flex", justifyContent: "center", alignItems: "center", padding: "4vh 4vw" }}>
            <div onClick={(e) => e.stopPropagation()} style={{ background: C.bg, border: `1px solid ${C.br}`, borderRadius: 8, width: "min(1000px, 100%)", height: "100%", display: "flex", flexDirection: "column" }}>
              <div style={{ padding: "12px 16px", borderBottom: `1px solid ${C.br}`, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 10, fontFamily: M, letterSpacing: 1.5, color: C.cy, textTransform: "uppercase" }}>Edit body · {it.kind}</div>
                  <div style={{ fontSize: 15, fontFamily: SR, color: C.t1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{it.title || it.code}</div>
                </div>
                <button onClick={() => setBodyModal(null)} style={{ background: C.gn, border: "none", color: C.bg, fontFamily: M, fontSize: 10, fontWeight: 700, letterSpacing: 0.5, padding: "7px 16px", borderRadius: 4, cursor: "pointer", whiteSpace: "nowrap" }}>✓ Done</button>
              </div>
              <textarea
                autoFocus
                value={it.bodyMarkdown}
                onChange={(e) => set(["knowledge", bodyModal.pi, "items", bodyModal.ii, "bodyMarkdown"], e.target.value)}
                placeholder="Body — full template / clause text. Supports {{variables}}."
                style={{ flex: 1, width: "100%", background: C.bg, border: "none", outline: "none", color: C.t1, fontFamily: M, fontSize: 13, lineHeight: 1.6, padding: "16px 18px", resize: "none", boxSizing: "border-box" }}
              />
              <div style={{ padding: "8px 16px", borderTop: `1px solid ${C.br}`, fontSize: 10, fontFamily: M, color: C.t4, display: "flex", justifyContent: "space-between" }}>
                <span>{(it.bodyMarkdown || "").length} chars · {(it.bodyMarkdown || "").split("\n").length} lines</span>
                <span>Changes save to the draft — remember to Publish to go live.</span>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
