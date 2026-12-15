/**
 * Workflow Builder (G1-3) — author a ONE Legal workflow in-app, no code.
 *
 * Name it, give it trigger phrases, and compose an ordered list of governed
 * tool steps (picked from the live tool catalog) with optional dependsOn
 * chaining. Saved workflows run through the same governed gate as the code
 * recipes (ladder + audit + deliverable + reopenable Recent). Gated
 * admin:agents:manage.
 */
import { useState, useEffect, useCallback } from "react";
import { C, F, M, SR } from "@aegis/ui";

const inp = { background: C.cd, border: `1px solid ${C.br}`, borderRadius: 8, color: C.t1, fontFamily: F, fontSize: 13, padding: "8px 10px", outline: "none", width: "100%", boxSizing: "border-box" };
const btn = (bg, fg) => ({ background: bg, color: fg, border: "none", borderRadius: 8, padding: "8px 14px", fontFamily: M, fontSize: 10, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", cursor: "pointer" });
const ghost = { background: "transparent", border: `1px solid ${C.br}`, color: C.t2, borderRadius: 8, padding: "8px 12px", fontFamily: M, fontSize: 10, letterSpacing: 0.5, textTransform: "uppercase", cursor: "pointer" };

const emptyForm = () => ({ id: null, name: "", description: "", triggerKeywords: [], steps: [], isActive: true });

export function WorkflowBuilderShell() {
  const [workflows, setWorkflows] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [builtins, setBuiltins] = useState([]);
  const [openBuiltin, setOpenBuiltin] = useState(null); // key of expanded built-in
  const [form, setForm] = useState(null); // null = nothing selected
  const [kw, setKw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const [w, c, t, b] = await Promise.all([
        fetch("/api/one-legal/workflows").then((r) => r.json()),
        fetch("/api/one-legal/tools-catalog").then((r) => r.json()),
        fetch("/api/one-legal/workflow-templates").then((r) => r.json()),
        fetch("/api/one-legal/spine-recipes").then((r) => r.json()),
      ]);
      if (w.ok) setWorkflows(w.workflows);
      if (w.ok === false) setError(w.error);
      if (c.ok) setCatalog(c.tools);
      if (t.ok) setTemplates(t.templates);
      if (b.ok) setBuiltins(b.recipes);
    } catch { setError("Could not load the Workflow Builder."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // G2 — pre-fill the form from a built-in template (as a new, unsaved draft).
  const startFromTemplate = (key) => {
    const t = templates.find((x) => x.key === key);
    if (!t) return;
    setForm({ id: null, name: t.name, description: t.description, triggerKeywords: [...t.triggerKeywords], steps: t.steps.map((s) => ({ toolId: s.toolId, title: s.title, dependsOn: s.dependsOn ?? null })), isActive: true });
    setError(null);
  };

  // Fork a built-in recipe into a new editable draft — so a GC extends what
  // already ships instead of rebuilding it. Trigger phrases start empty on
  // purpose: the author picks a distinct phrase so the fork doesn't shadow the
  // built-in (which keeps firing automatically on its own trigger).
  const duplicateBuiltin = (key) => {
    const r = builtins.find((x) => x.key === key);
    if (!r) return;
    setForm({ id: null, name: `Copy of ${r.label}`, description: `Customized from the built-in "${r.label}" workflow.`, triggerKeywords: [], steps: r.steps.map((s) => ({ toolId: s.toolId, title: s.title, dependsOn: s.dependsOn ?? null })), isActive: true });
    setError(null);
  };

  const toolLabel = (id) => catalog.find((t) => t.id === id)?.label || id;

  const addKw = () => { const v = kw.trim().toLowerCase(); if (v && !form.triggerKeywords.includes(v)) setForm((f) => ({ ...f, triggerKeywords: [...f.triggerKeywords, v] })); setKw(""); };
  const removeKw = (k) => setForm((f) => ({ ...f, triggerKeywords: f.triggerKeywords.filter((x) => x !== k) }));
  const addStep = () => setForm((f) => ({ ...f, steps: [...f.steps, { toolId: catalog[0]?.id || "", title: "", dependsOn: null }] }));
  const setStep = (i, patch) => setForm((f) => ({ ...f, steps: f.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const removeStep = (i) => setForm((f) => ({ ...f, steps: f.steps.filter((_, j) => j !== i).map((s) => ({ ...s, dependsOn: s.dependsOn != null && s.dependsOn >= i ? (s.dependsOn === i ? null : s.dependsOn - 1) : s.dependsOn })) }));
  const moveStep = (i, dir) => setForm((f) => { const j = i + dir; if (j < 0 || j >= f.steps.length) return f; const steps = [...f.steps]; [steps[i], steps[j]] = [steps[j], steps[i]]; return { ...f, steps: steps.map((s) => ({ ...s, dependsOn: null })) }; });

  const save = async () => {
    if (!form) return;
    setBusy(true); setError(null);
    const body = { name: form.name, description: form.description, triggerKeywords: form.triggerKeywords, steps: form.steps.map((s) => ({ toolId: s.toolId, title: s.title, dependsOn: s.dependsOn })), isActive: form.isActive };
    try {
      const url = form.id ? `/api/one-legal/workflows/${encodeURIComponent(form.id)}` : "/api/one-legal/workflows";
      const d = await fetch(url, { method: form.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
      if (!d.ok) { setError(d.error || "Could not save."); return; }
      await load(); setForm({ ...d.workflow });
    } catch { setError("Could not save."); } finally { setBusy(false); }
  };
  const del = async () => {
    if (!form?.id) { setForm(null); return; }
    setBusy(true); setError(null);
    try {
      const d = await fetch(`/api/one-legal/workflows/${encodeURIComponent(form.id)}`, { method: "DELETE" }).then((r) => r.json());
      if (!d.ok) { setError(d.error || "Could not delete."); return; }
      await load(); setForm(null);
    } catch { setError("Could not delete."); } finally { setBusy(false); }
  };

  const valid = form && form.name.trim() && form.triggerKeywords.length > 0 && form.steps.length > 0 && form.steps.every((s) => s.toolId);

  return (
    <div style={{ fontFamily: F, color: C.t1 }}>
      <div style={{ fontFamily: SR, fontSize: 22, marginBottom: 2 }}>Workflow Builder</div>
      <div style={{ fontSize: 12.5, color: C.t3, marginBottom: 6 }}>Compose a governed ONE Legal workflow from the available actions. A request matching one of its trigger phrases fans out into these steps — each still human-approved and chain-sealed.</div>
      <div style={{ fontSize: 11.5, color: C.t4, marginBottom: 16, lineHeight: 1.5 }}>This builds <strong style={{ color: C.t3 }}>what gets done</strong> (the actions a request runs). It&rsquo;s distinct from a governance ladder under <em>Intake → Workflows</em>, which defines <strong style={{ color: C.t3 }}>how a request is approved</strong> (the sign-off stages). A workflow step that routes for approval hands off to a ladder.</div>
      {error && <div style={{ color: C.rd, fontFamily: M, fontSize: 11.5, background: C.rdG, border: `1px solid ${C.rd}44`, borderRadius: 8, padding: "8px 10px", marginBottom: 12 }}>⚠ {error}</div>}

      <div style={{ display: "grid", gridTemplateColumns: "280px 1fr", gap: 18 }}>
        {/* Left — list */}
        <div style={{ borderRight: `1px solid ${C.br}`, paddingRight: 16 }}>
          <button type="button" onClick={() => setForm(emptyForm())} style={{ ...btn(C.em, C.bg), width: "100%", marginBottom: 8 }}>+ New workflow</button>
          {templates.length > 0 && (
            <select value="" onChange={(e) => { if (e.target.value) startFromTemplate(e.target.value); e.target.value = ""; }} style={{ ...inp, marginBottom: 12, fontFamily: M, fontSize: 11 }} title="Start from a ready-made recipe, then edit it">
              <option value="">↳ Start from a template…</option>
              {templates.map((t) => <option key={t.key} value={t.key}>{t.name} · {t.practiceArea}</option>)}
            </select>
          )}
          {workflows.length === 0 ? (
            <div style={{ fontSize: 12, color: C.t4, lineHeight: 1.5 }}>No workflows yet. Create one — e.g. "NDA fast path" that drafts → reviews → routes → signs.</div>
          ) : workflows.map((w) => (
            <button key={w.id} type="button" onClick={() => setForm({ ...w })} style={{ width: "100%", textAlign: "left", background: form?.id === w.id ? C.emG : "transparent", border: `1px solid ${form?.id === w.id ? C.em : C.br}`, borderRadius: 10, padding: "9px 11px", marginBottom: 6, cursor: "pointer" }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: C.t1 }}>{w.name}{!w.isActive && <span style={{ color: C.t4, fontWeight: 400 }}> · off</span>}</div>
              <div style={{ fontSize: 10, fontFamily: M, color: C.t4, marginTop: 2 }}>{w.steps.length} step{w.steps.length === 1 ? "" : "s"} · {w.triggerKeywords.length} trigger{w.triggerKeywords.length === 1 ? "" : "s"}</div>
            </button>
          ))}

          {/* Built-in workflows — what already ships with ONE Legal and fires
              automatically on a matching request. Read-only, so a GC sees
              what's there instead of recreating it; Duplicate forks one into an
              editable draft. */}
          {builtins.length > 0 && (
            <div style={{ marginTop: 18, borderTop: `1px solid ${C.br}`, paddingTop: 14 }}>
              <div style={{ fontSize: 9, fontFamily: M, color: C.t3, letterSpacing: 1.2, textTransform: "uppercase", marginBottom: 2 }}>Built-in workflows · {builtins.length}</div>
              <div style={{ fontSize: 10.5, color: C.t4, marginBottom: 10, lineHeight: 1.5 }}>Ship with ONE Legal — these run automatically when a request matches. No need to rebuild them.</div>
              {builtins.map((r) => {
                const open = openBuiltin === r.key;
                return (
                  <div key={r.key} style={{ marginBottom: 6, border: `1px solid ${C.br}`, borderRadius: 10, overflow: "hidden" }}>
                    <button type="button" onClick={() => setOpenBuiltin(open ? null : r.key)} aria-expanded={open} style={{ width: "100%", textAlign: "left", background: open ? C.s1 : "transparent", border: "none", padding: "8px 11px", cursor: "pointer" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ fontSize: 9, width: 10, flexShrink: 0, transition: "transform .12s", transform: open ? "rotate(90deg)" : "none", color: C.t4 }} aria-hidden="true">▸</span>
                        <span style={{ fontSize: 12.5, fontWeight: 600, color: C.t1, flex: 1, minWidth: 0 }}>{r.label}</span>
                      </div>
                      <div style={{ fontSize: 10, fontFamily: M, color: C.t4, marginTop: 2, paddingLeft: 16 }}>{r.steps.length} step{r.steps.length === 1 ? "" : "s"} · runs automatically</div>
                    </button>
                    {open && (
                      <div style={{ padding: "4px 11px 11px 27px", background: C.s1 }}>
                        <ol style={{ margin: "4px 0 10px", paddingLeft: 16 }}>
                          {r.steps.map((s, i) => (
                            <li key={i} style={{ fontSize: 11.5, color: C.t2, marginBottom: 3 }}>{s.title}{s.dependsOn != null && <span style={{ color: C.t4 }}> · targets step {s.dependsOn + 1}</span>}</li>
                          ))}
                        </ol>
                        <button type="button" onClick={() => duplicateBuiltin(r.key)} style={{ ...ghost, fontSize: 9.5 }}>Duplicate to customize →</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right — editor */}
        <div style={{ minWidth: 0 }}>
          {!form ? (
            <div style={{ color: C.t4, fontSize: 13, marginTop: 40, textAlign: "center" }}>Select a workflow, or create one, to edit it.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <div style={{ fontSize: 9, fontFamily: M, color: C.t3, letterSpacing: 1.2, textTransform: "uppercase", marginBottom: 4 }}>Name</div>
                <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. NDA fast path" style={inp} />
              </div>
              <div>
                <div style={{ fontSize: 9, fontFamily: M, color: C.t3, letterSpacing: 1.2, textTransform: "uppercase", marginBottom: 4 }}>Description</div>
                <input value={form.description || ""} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="What this workflow does" style={inp} />
              </div>

              {/* Triggers */}
              <div>
                <div style={{ fontSize: 9, fontFamily: M, color: C.t3, letterSpacing: 1.2, textTransform: "uppercase", marginBottom: 4 }}>Trigger phrases <span style={{ color: C.t4 }}>— a request containing any of these fans out into the steps</span></div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
                  {form.triggerKeywords.map((k) => (
                    <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, fontFamily: M, color: C.t2, background: C.s1, border: `1px solid ${C.br}`, borderRadius: 6, padding: "3px 8px" }}>{k}<span onClick={() => removeKw(k)} style={{ cursor: "pointer", color: C.t4 }}>✕</span></span>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <input value={kw} onChange={(e) => setKw(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addKw(); } }} placeholder="Add a phrase, press Enter…" style={{ ...inp, flex: 1 }} />
                  <button type="button" onClick={addKw} style={ghost}>Add</button>
                </div>
              </div>

              {/* Steps */}
              <div>
                <div style={{ fontSize: 9, fontFamily: M, color: C.t3, letterSpacing: 1.2, textTransform: "uppercase", marginBottom: 6 }}>Steps</div>
                {form.steps.map((s, i) => (
                  <div key={i} style={{ border: `1px solid ${C.br}`, borderRadius: 10, padding: 10, marginBottom: 8, background: C.s1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                      <span style={{ fontSize: 10, fontFamily: M, color: C.t4, width: 18 }}>{i + 1}</span>
                      <select value={s.toolId} onChange={(e) => setStep(i, { toolId: e.target.value })} style={{ ...inp, flex: 1, width: "auto" }}>
                        {catalog.map((t) => <option key={t.id} value={t.id}>{t.label} · {t.kind}{t.needsTarget ? ` · needs ${t.needsTarget.label}` : ""}</option>)}
                      </select>
                      <button type="button" onClick={() => moveStep(i, -1)} disabled={i === 0} style={{ ...ghost, padding: "6px 9px", opacity: i === 0 ? 0.4 : 1 }}>↑</button>
                      <button type="button" onClick={() => moveStep(i, 1)} disabled={i === form.steps.length - 1} style={{ ...ghost, padding: "6px 9px", opacity: i === form.steps.length - 1 ? 0.4 : 1 }}>↓</button>
                      <button type="button" onClick={() => removeStep(i)} style={{ ...ghost, padding: "6px 9px", color: C.rd, borderColor: C.rd }}>✕</button>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <input value={s.title} onChange={(e) => setStep(i, { title: e.target.value })} placeholder={`Step title (defaults to "${toolLabel(s.toolId)}")`} style={{ ...inp, flex: 1, minWidth: 180 }} />
                      <select value={s.dependsOn ?? ""} onChange={(e) => setStep(i, { dependsOn: e.target.value === "" ? null : Number(e.target.value) })} style={{ ...inp, width: "auto" }} title="Target the resource an earlier step produced">
                        <option value="">No dependency</option>
                        {form.steps.slice(0, i).map((_, j) => <option key={j} value={j}>Targets step {j + 1}</option>)}
                      </select>
                    </div>
                  </div>
                ))}
                <button type="button" onClick={addStep} disabled={catalog.length === 0} style={{ ...ghost, opacity: catalog.length === 0 ? 0.5 : 1 }}>+ Add step</button>
              </div>

              {/* Footer */}
              <div style={{ display: "flex", alignItems: "center", gap: 12, borderTop: `1px solid ${C.br}`, paddingTop: 12 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 11, color: C.t2, fontFamily: M, cursor: "pointer" }}>
                  <input type="checkbox" checked={form.isActive} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} style={{ accentColor: C.em }} /> Active
                </label>
                <button type="button" onClick={save} disabled={busy || !valid} style={{ ...btn(C.em, C.bg), marginLeft: "auto", opacity: busy || !valid ? 0.5 : 1 }}>{busy ? "Saving…" : form.id ? "Save changes" : "Create workflow"}</button>
                <button type="button" onClick={del} disabled={busy} style={{ ...ghost, color: C.rd, borderColor: C.rd }}>{form.id ? "Delete" : "Discard"}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
