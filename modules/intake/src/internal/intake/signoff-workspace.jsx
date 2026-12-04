import { useState, useMemo, useCallback } from "react";
import { C, F, M, SR } from "@aegis/ui";
import { diffToSegments, applySuggestion, applyAcceptedSuggestions } from "./signoff-redline";

// ── Legal sign-off document workspace ────────────────────────────────
//
// The review/edit surface at Legal Sign-off. The reviewer directs the AI
// in a Legora/Harvey-style assistant: ask for a change (optionally after
// selecting a section) and the AI returns discrete SUGGESTION CARDS —
// each with a severity, a before→after redline, and a rationale — which
// the reviewer accepts or rejects one by one. Applying writes only the
// accepted edits. The reviewer can also edit the document directly, fill
// the bracketed placeholders, see what's still missing before sign-off,
// and export a client-ready .docx. Signing off stays the governed Approve
// step in the cockpit.

const FILL_FIELDS = [
  { key: "companyName", label: "Our company — legal name", tokens: ["[OUR COMPANY NAME]"] },
  { key: "entityType", label: "Entity type (e.g. corporation / LLC)", tokens: ["[ENTITY TYPE]"] },
  { key: "stateOfInc", label: "Our state of incorporation", tokens: ["[STATE OF INCORPORATION]"] },
  { key: "ourAddress", label: "Our principal address", tokens: ["[OUR COMPANY ADDRESS]", "[OUR ADDRESS]"] },
  { key: "cpState", label: "Counterparty state of formation", tokens: ["[STATE OF FORMATION]"] },
  { key: "cpAddress", label: "Counterparty address", tokens: ["[COUNTERPARTY ADDRESS]"] },
  { key: "effectiveDate", label: "Effective date", tokens: ["[EFFECTIVE DATE]"] },
];

/** Distinct [BRACKETED] placeholders still present in the text. */
export function remainingPlaceholders(text) {
  const set = new Set();
  for (const m of String(text || "").matchAll(/\[[A-Z][A-Z0-9 ./_-]{1,48}\]/g)) set.add(m[0]);
  return [...set];
}

/** Replace each field's tokens with its value. Pure. */
export function applyPlaceholderFill(text, fill) {
  let next = String(text || "");
  for (const f of FILL_FIELDS) {
    const v = (fill[f.key] || "").trim();
    if (!v) continue;
    for (const tok of f.tokens) next = next.split(tok).join(v);
  }
  return next;
}

const SEV_COLOR = { high: C.rd, medium: C.am, low: C.t3 };

/** Compact before→after redline for a suggestion card. */
function CardRedline({ before, after }) {
  const segs = useMemo(() => diffToSegments(before, after), [before, after]);
  return (
    <div style={{ fontFamily: "Georgia, serif", fontSize: 11.5, lineHeight: 1.6, color: "#111", background: "#fff", borderRadius: 4, padding: "8px 10px", maxHeight: 160, overflow: "auto", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
      {segs.map((s, i) => s.type === "equal"
        ? <span key={i}>{s.text}</span>
        : <span key={i}>{s.before && <del style={{ color: "#b42318" }}>{s.before}</del>}{s.after && <ins style={{ color: "#067647", textDecoration: "none", borderBottom: "1px solid #067647" }}>{s.after}</ins>}</span>)}
    </div>
  );
}

export function SignoffWorkspace({ ticket, store, onClose, onSaved }) {
  const rec = ticket?.agentRecommendation;
  const [text, setText] = useState(rec?.draftedResponse || "");
  const [fill, setFill] = useState({});
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState(null);
  const remaining = useMemo(() => remainingPlaceholders(text), [text]);

  const [tab, setTab] = useState("assistant");
  const [sel, setSel] = useState(null); // { start, end, text }
  const [chat, setChat] = useState([]); // [{ role, content, scope? }]
  const [instruction, setInstruction] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  // AI suggestion cards: [{ id, title, severity, before, after, rationale, accepted }]
  const [suggestions, setSuggestions] = useState([]);
  const [showWhy, setShowWhy] = useState({});

  const activeSel = sel && sel.text && text.slice(sel.start, sel.end) === sel.text ? sel : null;

  const askAI = useCallback(async () => {
    const inst = instruction.trim();
    if (!inst) return;
    const useSel = sel && sel.text && text.slice(sel.start, sel.end) === sel.text ? sel : null;
    setAiBusy(true); setInstruction(""); setSuggestions([]);
    setChat((c) => [...c, { role: "user", content: inst, scope: useSel ? "selection" : "document" }]);
    try {
      const r = await fetch(`/api/intake/tickets/${encodeURIComponent(ticket.id)}/ai-suggest`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ instruction: inst, text, selection: useSel ? useSel.text : "" }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || `AI failed (HTTP ${r.status})`);
      const list = (d.suggestions || []).map((s) => ({ ...s, accepted: true }));
      if (list.length === 0) { setChat((c) => [...c, { role: "ai", content: "No changes needed for that — the document already covers it." }]); return; }
      setSuggestions(list);
      setChat((c) => [...c, { role: "ai", content: `Proposed ${list.length} change${list.length === 1 ? "" : "s"}${useSel ? " in the selected section" : ""}. Hit ✓ Apply on a card to change the document, or ✕ Dismiss.` }]);
    } catch (e) { setChat((c) => [...c, { role: "ai", content: "⚠ " + String(e.message || e) }]); }
    finally { setAiBusy(false); }
  }, [instruction, text, ticket, sel]);

  // Apply a single suggestion immediately to the document (clear, one-click).
  const applyOne = useCallback((s) => {
    const { text: next, applied } = applySuggestion(text, s.before, s.after);
    if (applied) {
      setText(next); setDirty(true); setSel(null);
      setSuggestions((ss) => ss.filter((x) => x.id !== s.id));
      setChat((c) => [...c, { role: "ai", content: `✓ Applied — ${s.title}. The document and saved draft now reflect this change.` }]);
    } else {
      setChat((c) => [...c, { role: "ai", content: `⚠ Couldn't locate the original text for “${s.title}” — it may already have changed. Edit the document directly, or re-ask.` }]);
    }
  }, [text]);
  const applyAll = useCallback(() => {
    const all = suggestions.map((s) => ({ ...s, accepted: true }));
    const { text: next, applied, missed } = applyAcceptedSuggestions(text, all);
    if (applied) { setText(next); setDirty(true); setSel(null); }
    setSuggestions([]);
    setChat((c) => [...c, { role: "ai", content: `Applied ${applied} change${applied === 1 ? "" : "s"}${missed.length ? ` · ${missed.length} couldn't be located` : ""}.` }]);
  }, [text, suggestions]);
  const dismissOne = (id) => setSuggestions((ss) => ss.filter((s) => s.id !== id));
  const dismissSug = () => { setSuggestions([]); setChat((c) => [...c, { role: "ai", content: "Dismissed those suggestions." }]); };

  const onFill = (k, v) => setFill((f) => ({ ...f, [k]: v }));
  const applyFill = useCallback(() => {
    const next = applyPlaceholderFill(text, fill);
    if (next !== text) { setText(next); setDirty(true); setNote("Filled — review the document, then save."); }
    else setNote("Enter values above first.");
  }, [text, fill]);

  const save = useCallback(async () => {
    if (!store || !ticket) return false;
    setBusy(true); setNote(null);
    try {
      await store.updateTicket(ticket.id, { agentRecommendation: { ...rec, draftedResponse: text, edited: true, editedAt: Date.now() } });
      setDirty(false); onSaved?.(text); setNote("✓ Saved — the draft now reflects your edits across the cockpit and downloads.");
      return true;
    } catch (e) { setNote("Couldn't save — " + String(e?.message || e)); return false; }
    finally { setBusy(false); }
  }, [store, ticket, rec, text, onSaved]);

  const downloadClient = useCallback(async () => {
    if (dirty) { const ok = await save(); if (!ok) return; }
    window.open(`/api/intake/tickets/${encodeURIComponent(ticket.id)}/deliverable?variant=client`, "_blank", "noopener");
  }, [dirty, save, ticket]);

  const btn = (bg, color, border) => ({
    padding: "9px 14px", background: bg, color, border: border || "none", borderRadius: 4,
    fontSize: 10, fontFamily: M, letterSpacing: 1, textTransform: "uppercase", fontWeight: 700,
    cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1, textAlign: "center", textDecoration: "none",
  });

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(11,16,32,.92)", zIndex: 200, display: "flex", padding: 20, overflow: "auto" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ margin: "auto", width: "100%", maxWidth: 1180, background: C.bg, border: `1px solid ${C.br}`, borderRadius: 10, overflow: "hidden", display: "flex", flexDirection: "column", maxHeight: "94vh" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", borderBottom: `1px solid ${C.br}`, background: C.cd }}>
          <div>
            <div style={{ fontSize: 10, fontFamily: M, letterSpacing: 1.5, color: C.cy, textTransform: "uppercase", fontWeight: 700 }}>⚖ Legal sign-off · edit &amp; finalize</div>
            <div style={{ fontSize: 13, fontFamily: SR, color: C.t1, marginTop: 2 }}>{ticket.id} · {ticket.type}</div>
          </div>
          <div onClick={onClose} style={{ fontSize: 11, fontFamily: M, color: C.t2, cursor: "pointer", padding: "6px 12px", border: `1px solid ${C.br}`, borderRadius: 4 }}>Close · Esc</div>
        </div>

        <div style={{ display: "flex", gap: 0, flex: 1, minHeight: 0 }}>
          {/* Document pane (editable) */}
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", background: "#6b7280" }}>
            <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "20px", display: "flex", justifyContent: "center" }}>
              <div style={{ width: "100%", maxWidth: 820, background: "#fff", boxShadow: "0 2px 18px rgba(0,0,0,.35)", borderRadius: 2 }}>
                <textarea
                  value={text}
                  onChange={(e) => { setText(e.target.value); setDirty(true); setSel(null); }}
                  onSelect={(e) => { const t = e.target; if (t.selectionEnd > t.selectionStart) setSel({ start: t.selectionStart, end: t.selectionEnd, text: text.slice(t.selectionStart, t.selectionEnd) }); }}
                  spellCheck={false}
                  style={{ width: "100%", minHeight: 540, border: "none", outline: "none", resize: "vertical", padding: "56px 64px", fontFamily: "Georgia, 'Times New Roman', serif", fontSize: 13.5, lineHeight: 1.7, color: "#111", background: "transparent", boxSizing: "border-box" }}
                />
              </div>
            </div>
          </div>

          {/* Right rail — tabbed: AI assistant + Finalize */}
          <div style={{ width: 400, flexShrink: 0, borderLeft: `1px solid ${C.br}`, background: C.cd, display: "flex", flexDirection: "column", minHeight: 0 }}>
            <div style={{ display: "flex", borderBottom: `1px solid ${C.br}` }}>
              {[["assistant", "✨ AI assistant"], ["finalize", "✓ Finalize"]].map(([k, label]) => (
                <div key={k} onClick={() => setTab(k)} style={{ flex: 1, textAlign: "center", padding: "10px 8px", fontSize: 10, fontFamily: M, letterSpacing: 1, textTransform: "uppercase", fontWeight: 700, cursor: "pointer", color: tab === k ? C.cy : C.t3, borderBottom: `2px solid ${tab === k ? C.cy : "transparent"}` }}>
                  {label}{k === "finalize" && remaining.length > 0 ? ` · ${remaining.length}` : ""}
                </div>
              ))}
            </div>

            {tab === "assistant" ? (
              <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
                <div style={{ padding: "9px 14px", borderBottom: `1px solid ${C.br}33`, fontSize: 10, fontFamily: M, color: activeSel ? C.tl : C.t4, lineHeight: 1.5 }}>
                  {activeSel ? `✎ Targeting the selected section (${activeSel.text.length} chars)` : "Select text to target a section — or just ask about the whole document."}
                </div>
                <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
                  {chat.length === 0 && suggestions.length === 0 && <div style={{ fontSize: 11, color: C.t4, fontFamily: F, lineHeight: 1.6 }}>Tell me what to change — e.g. “make the term 3 years”, “add a mutual indemnity cap of $1M”, or <b style={{ color: C.t3 }}>select clause 6</b> and say “soften the non-solicit to 6 months”. I’ll propose changes — hit ✓ Apply on each to update the document.</div>}
                  {chat.map((m, i) => (
                    <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "92%", background: m.role === "user" ? C.cy : C.s1, color: m.role === "user" ? C.bg : C.t1, borderRadius: 8, padding: "7px 10px", fontSize: 11.5, fontFamily: F, lineHeight: 1.5 }}>
                      {m.scope === "selection" && <div style={{ fontSize: 8.5, fontFamily: M, letterSpacing: .5, textTransform: "uppercase", opacity: .8, marginBottom: 2 }}>↳ on selected section</div>}
                      {m.content}
                    </div>
                  ))}
                  {aiBusy && <div style={{ alignSelf: "flex-start", fontSize: 11, color: C.tl, fontFamily: M }}>✦ thinking…</div>}

                  {/* Suggestion cards */}
                  {suggestions.map((s) => (
                    <div key={s.id} style={{ border: `1px solid ${C.br}`, borderLeft: `3px solid ${SEV_COLOR[s.severity] || C.t3}`, borderRadius: 6, background: C.s1, padding: 10 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                        <div style={{ fontSize: 11.5, fontFamily: F, color: C.t1, fontWeight: 600, lineHeight: 1.35 }}>{s.title}</div>
                        <span style={{ flexShrink: 0, fontSize: 8, fontFamily: M, letterSpacing: .6, textTransform: "uppercase", fontWeight: 700, color: C.bg, background: SEV_COLOR[s.severity] || C.t3, borderRadius: 3, padding: "2px 6px" }}>{s.severity}</span>
                      </div>
                      <div style={{ marginTop: 7 }}><CardRedline before={s.before} after={s.after} /></div>
                      {showWhy[s.id] && <div style={{ fontSize: 10.5, color: C.t2, fontFamily: F, lineHeight: 1.5, marginTop: 7, paddingLeft: 8, borderLeft: `2px solid ${C.br}` }}>{s.rationale}</div>}
                      <div style={{ display: "flex", gap: 7, marginTop: 9, alignItems: "center" }}>
                        <div onClick={() => applyOne(s)} style={{ ...btn(C.gn, C.bg, "none"), padding: "5px 12px" }}>✓ Apply</div>
                        <div onClick={() => dismissOne(s.id)} style={{ ...btn("transparent", C.t3, `1px solid ${C.br}`), padding: "5px 11px" }}>✕ Dismiss</div>
                        {s.rationale && <div onClick={() => setShowWhy((w) => ({ ...w, [s.id]: !w[s.id] }))} style={{ fontSize: 9.5, fontFamily: M, color: C.t3, letterSpacing: .5, textTransform: "uppercase", cursor: "pointer", marginLeft: "auto" }}>{showWhy[s.id] ? "Hide" : "Why?"}</div>}
                      </div>
                    </div>
                  ))}
                </div>

                {suggestions.length > 1 && (
                  <div style={{ display: "flex", gap: 7, padding: "9px 14px", borderTop: `1px solid ${C.br}`, alignItems: "center" }}>
                    <div style={{ flex: 1, fontSize: 9.5, fontFamily: M, color: C.t4 }}>{suggestions.length} suggestions</div>
                    <div onClick={dismissSug} style={{ ...btn("transparent", C.t3, `1px solid ${C.br}`), padding: "6px 10px" }}>Dismiss all</div>
                    <div onClick={applyAll} style={{ ...btn(C.cy, C.bg), padding: "6px 12px" }}>✓ Apply all</div>
                  </div>
                )}

                <div style={{ display: "flex", gap: 7, padding: "10px 14px", borderTop: `1px solid ${C.br}` }}>
                  <input value={instruction} onChange={(e) => setInstruction(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !aiBusy) askAI(); }} disabled={aiBusy} placeholder="Tell the AI what to change…" style={{ flex: 1, background: C.s1, border: `1px solid ${C.br}`, borderRadius: 4, color: C.t1, fontFamily: F, fontSize: 12, padding: "8px 10px" }} />
                  <div onClick={aiBusy ? undefined : askAI} style={{ ...btn(C.tl, C.bg), padding: "8px 14px" }}>{aiBusy ? "…" : "Send"}</div>
                </div>
              </div>
            ) : (
              <div style={{ flex: 1, overflow: "auto", padding: 16 }}>
                {/* What's missing — the client-ready safety check, up top */}
                <div style={{ padding: "11px 13px", background: remaining.length ? C.amG : C.gnG, border: `1px solid ${remaining.length ? C.am : C.gn}55`, borderRadius: 6 }}>
                  <div style={{ fontSize: 10, fontFamily: M, letterSpacing: 1, textTransform: "uppercase", fontWeight: 700, color: remaining.length ? C.am : C.gn }}>
                    {remaining.length ? `⚠ ${remaining.length} item${remaining.length === 1 ? "" : "s"} to complete before sign-off` : "✓ Nothing left to complete"}
                  </div>
                  {remaining.length > 0
                    ? <div style={{ fontSize: 10.5, color: C.t2, fontFamily: M, marginTop: 6, lineHeight: 1.7 }}>{remaining.join("  ·  ")}</div>
                    : <div style={{ fontSize: 10.5, color: C.t2, marginTop: 3 }}>Document reads client-ready.</div>}
                </div>

                {/* Fill our details (collapsible) — the AI can also do these on request */}
                {remaining.length > 0 && (
                  <details style={{ marginTop: 12 }}>
                    <summary style={{ fontSize: 10, fontFamily: M, color: C.t2, letterSpacing: .8, textTransform: "uppercase", cursor: "pointer", fontWeight: 600 }}>Fill our company details →</summary>
                    <div style={{ marginTop: 8 }}>
                      {FILL_FIELDS.map((f) => (
                        <div key={f.key} style={{ marginBottom: 8 }}>
                          <div style={{ fontSize: 9, fontFamily: M, color: C.t3, letterSpacing: .6, textTransform: "uppercase", marginBottom: 2 }}>{f.label}</div>
                          <input value={fill[f.key] || ""} onChange={(e) => onFill(f.key, e.target.value)} style={{ width: "100%", background: C.s1, border: `1px solid ${C.br}`, borderRadius: 4, color: C.t1, fontFamily: F, fontSize: 11.5, padding: "6px 8px", boxSizing: "border-box" }} />
                        </div>
                      ))}
                      <div onClick={busy ? undefined : applyFill} style={{ ...btn(C.tl + "22", C.tl, `1px solid ${C.tl}`), marginTop: 4 }}>Apply to document →</div>
                      <div style={{ fontSize: 9.5, color: C.t4, fontFamily: M, marginTop: 7, lineHeight: 1.5 }}>Or just ask the assistant: “fill in our details — OneLegal Inc., a Delaware corporation at …”.</div>
                    </div>
                  </details>
                )}

                {note && <div style={{ fontSize: 10, fontFamily: M, color: /^✓/.test(note) ? C.gn : C.t3, marginTop: 12 }}>{note}</div>}

                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 16 }}>
                  <div onClick={busy ? undefined : save} style={btn(dirty ? C.cy : C.s1, dirty ? C.bg : C.t3, dirty ? "none" : `1px solid ${C.br}`)}>{busy ? "Saving…" : dirty ? "Save draft" : "Saved"}</div>
                  <div onClick={busy ? undefined : downloadClient} style={btn(C.gn, C.bg)}>⬇ Client-ready .docx</div>
                  <a href={`/api/intake/tickets/${encodeURIComponent(ticket.id)}/deliverable`} target="_blank" rel="noreferrer" style={btn("transparent", C.pp, `1px solid ${C.pp}`)}>⬇ Full deliverable (annotated)</a>
                </div>
                <div style={{ fontSize: 9, color: C.t4, fontFamily: M, marginTop: 12, lineHeight: 1.6 }}>
                  Save your edits, then sign off with <b style={{ color: C.t2 }}>Approve step</b> in the cockpit. The client-ready file is the instrument only — no AI notes.
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
