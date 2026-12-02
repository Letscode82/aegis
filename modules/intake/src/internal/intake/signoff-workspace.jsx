import { useState, useMemo, useCallback } from "react";
import { C, F, M, SR } from "@aegis/ui";
import { diffToSegments, applySegments, changeCount } from "./signoff-redline";

// ── Legal sign-off document workspace ────────────────────────────────
//
// The Word-like review/edit surface at the Legal Sign-off step. The
// reviewer sees the AI-drafted instrument on a document "page", can edit
// anything inline, fill the bracketed placeholders (our legal name,
// address, effective date, …) with a quick form, see which placeholders
// still remain (the client-ready safety check), save the edited draft,
// and download a CLIENT-READY .docx (the instrument only — no AI
// recommendation / concerns / risk sections). Signing off stays the
// governed Approve action in the cockpit.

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

export function SignoffWorkspace({ ticket, store, onClose, onSaved }) {
  const rec = ticket?.agentRecommendation;
  const [text, setText] = useState(rec?.draftedResponse || "");
  const [fill, setFill] = useState({});
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState(null);
  const remaining = useMemo(() => remainingPlaceholders(text), [text]);

  // AI-assisted redline: mode "edit" (free editing) ↔ "redline" (review the
  // AI's proposed changes, accept/reject each). `accepted` maps change-id → bool.
  const [mode, setMode] = useState("edit");
  const [instruction, setInstruction] = useState("");
  const [segments, setSegments] = useState([]);
  const [accepted, setAccepted] = useState({});
  const [aiBusy, setAiBusy] = useState(false);
  const nChanges = useMemo(() => changeCount(segments), [segments]);

  const askAI = useCallback(async () => {
    const inst = instruction.trim();
    if (!inst) { setNote("Tell the AI what to change first."); return; }
    setAiBusy(true); setNote(null);
    try {
      const r = await fetch(`/api/intake/tickets/${encodeURIComponent(ticket.id)}/ai-edit`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ instruction: inst, text }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || `AI edit failed (HTTP ${r.status})`);
      const segs = diffToSegments(text, d.revised);
      const n = changeCount(segs);
      if (n === 0) { setNote("The AI returned no changes for that — try rephrasing."); return; }
      const acc = {}; segs.forEach((s) => { if (s.type === "change") acc[s.id] = true; });
      setSegments(segs); setAccepted(acc); setMode("redline"); setInstruction("");
    } catch (e) { setNote(String(e.message || e)); }
    finally { setAiBusy(false); }
  }, [instruction, text, ticket]);

  const toggleChange = (id) => setAccepted((a) => ({ ...a, [id]: !a[id] }));
  const acceptAll = () => setAccepted(() => { const a = {}; segments.forEach((s) => { if (s.type === "change") a[s.id] = true; }); return a; });
  const rejectAll = () => setAccepted(() => { const a = {}; segments.forEach((s) => { if (s.type === "change") a[s.id] = false; }); return a; });
  const applyRedline = useCallback(() => {
    setText(applySegments(segments, accepted)); setDirty(true); setMode("edit"); setSegments([]); setNote("Applied the accepted changes — review, then save.");
  }, [segments, accepted]);
  const discardRedline = () => { setMode("edit"); setSegments([]); setNote("Discarded the AI's proposal."); };

  const onFill = (k, v) => setFill((f) => ({ ...f, [k]: v }));

  const applyFill = useCallback(() => {
    const next = applyPlaceholderFill(text, fill);
    if (next !== text) { setText(next); setDirty(true); setNote("Applied — review the document, then save."); }
    else setNote("Nothing to fill — enter values above first.");
  }, [text, fill]);

  const save = useCallback(async () => {
    if (!store || !ticket) return false;
    setBusy(true); setNote(null);
    try {
      await store.updateTicket(ticket.id, {
        agentRecommendation: { ...rec, draftedResponse: text, edited: true, editedAt: Date.now() },
      });
      setDirty(false); onSaved?.(text); setNote("✓ Saved.");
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
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", borderBottom: `1px solid ${C.br}`, background: C.cd }}>
          <div>
            <div style={{ fontSize: 10, fontFamily: M, letterSpacing: 1.5, color: C.cy, textTransform: "uppercase", fontWeight: 700 }}>⚖ Legal sign-off · edit &amp; finalize</div>
            <div style={{ fontSize: 13, fontFamily: SR, color: C.t1, marginTop: 2 }}>{ticket.id} · {ticket.type}</div>
          </div>
          <div onClick={onClose} style={{ fontSize: 11, fontFamily: M, color: C.t2, cursor: "pointer", padding: "6px 12px", border: `1px solid ${C.br}`, borderRadius: 4 }}>Close · Esc</div>
        </div>

        <div style={{ display: "flex", gap: 0, flex: 1, minHeight: 0 }}>
          {/* Document pane — edit (textarea) or redline (accept/reject) */}
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", background: "#6b7280" }}>
            {mode === "redline" && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 14px", background: C.cd, borderBottom: `1px solid ${C.br}`, flexWrap: "wrap" }}>
                <span style={{ fontSize: 10, fontFamily: M, color: C.tl, letterSpacing: 1, textTransform: "uppercase", fontWeight: 700 }}>✎ AI redline · {nChanges} change{nChanges === 1 ? "" : "s"}</span>
                <span style={{ fontSize: 9.5, fontFamily: M, color: C.t4 }}>accept or reject each; then apply</span>
                <div style={{ flex: 1 }} />
                <div onClick={acceptAll} style={{ ...btn(C.gn + "22", C.gn, `1px solid ${C.gn}`), padding: "5px 10px" }}>✓ Accept all</div>
                <div onClick={rejectAll} style={{ ...btn(C.s1, C.t2, `1px solid ${C.br}`), padding: "5px 10px" }}>↩ Reject all</div>
                <div onClick={applyRedline} style={{ ...btn(C.cy, C.bg), padding: "5px 12px" }}>Apply →</div>
                <div onClick={discardRedline} style={{ ...btn("transparent", C.rd, `1px solid ${C.rd}`), padding: "5px 10px" }}>Discard</div>
              </div>
            )}
            <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "20px", display: "flex", justifyContent: "center" }}>
              <div style={{ width: "100%", maxWidth: 820, background: "#fff", boxShadow: "0 2px 18px rgba(0,0,0,.35)", borderRadius: 2 }}>
                {mode === "redline" ? (
                  <div style={{ padding: "56px 64px", fontFamily: "Georgia, 'Times New Roman', serif", fontSize: 13.5, lineHeight: 1.7, color: "#111", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                    {segments.map((s, idx) => {
                      if (s.type === "equal") return <span key={idx}>{s.text}</span>;
                      const on = !!accepted[s.id];
                      return (
                        <span key={idx} style={{ borderBottom: "1px dotted #c7c7c7" }}>
                          {s.before && <del style={{ color: "#b42318", textDecoration: "line-through", opacity: on ? 0.55 : 1, background: on ? "transparent" : "#fde8e6" }}>{s.before}</del>}
                          {s.after && <ins style={{ color: "#067647", textDecoration: "none", borderBottom: "1px solid #067647", opacity: on ? 1 : 0.4, background: on ? "#e7f6ee" : "transparent" }}>{s.after}</ins>}
                          <button type="button" onClick={() => toggleChange(s.id)} title={on ? "Accepted — click to reject" : "Rejected — click to accept"} style={{ fontFamily: "ui-monospace, monospace", fontSize: 9, margin: "0 2px", padding: "0 5px", borderRadius: 3, border: "none", cursor: "pointer", verticalAlign: "middle", background: on ? "#067647" : "#9ca3af", color: "#fff" }}>{on ? "✓AI" : "↩orig"}</button>
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <textarea
                    value={text}
                    onChange={(e) => { setText(e.target.value); setDirty(true); }}
                    spellCheck={false}
                    style={{ width: "100%", minHeight: 520, border: "none", outline: "none", resize: "vertical", padding: "56px 64px", fontFamily: "Georgia, 'Times New Roman', serif", fontSize: 13.5, lineHeight: 1.7, color: "#111", background: "transparent", boxSizing: "border-box" }}
                  />
                )}
              </div>
            </div>
            {/* AI command bar */}
            <div style={{ display: "flex", gap: 8, padding: "10px 14px", background: C.cd, borderTop: `1px solid ${C.br}` }}>
              <input
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !aiBusy && mode === "edit") askAI(); }}
                disabled={mode === "redline" || aiBusy}
                placeholder={mode === "redline" ? "Apply or discard the current redline first…" : "Ask the AI to revise — e.g. “make the term 3 years”, “add a mutual indemnity cap”…"}
                style={{ flex: 1, background: C.s1, border: `1px solid ${C.br}`, borderRadius: 4, color: C.t1, fontFamily: F, fontSize: 12, padding: "9px 11px" }}
              />
              <div onClick={aiBusy || mode === "redline" ? undefined : askAI} style={btn(C.tl, C.bg)}>{aiBusy ? "Drafting…" : "✎ Redline with AI"}</div>
            </div>
          </div>

          {/* Finalize rail */}
          <div style={{ width: 320, flexShrink: 0, borderLeft: `1px solid ${C.br}`, background: C.cd, overflow: "auto", padding: 16 }}>
            <div style={{ fontSize: 10, fontFamily: M, letterSpacing: 1.2, color: C.t2, textTransform: "uppercase", fontWeight: 700, marginBottom: 4 }}>Finalize for client</div>
            <div style={{ fontSize: 10, color: C.t4, fontFamily: M, marginBottom: 12 }}>Fill the blanks, then apply — or edit the document directly on the left.</div>

            {FILL_FIELDS.map((f) => (
              <div key={f.key} style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 9, fontFamily: M, color: C.t3, letterSpacing: .6, textTransform: "uppercase", marginBottom: 2 }}>{f.label}</div>
                <input value={fill[f.key] || ""} onChange={(e) => onFill(f.key, e.target.value)} style={{ width: "100%", background: C.s1, border: `1px solid ${C.br}`, borderRadius: 4, color: C.t1, fontFamily: F, fontSize: 11.5, padding: "6px 8px", boxSizing: "border-box" }} />
              </div>
            ))}
            <div onClick={busy ? undefined : applyFill} style={{ ...btn(C.tl + "22", C.tl, `1px solid ${C.tl}`), marginTop: 6 }}>Apply to document →</div>

            {/* Remaining-placeholder safety check */}
            <div style={{ marginTop: 16, padding: "10px 12px", background: remaining.length ? C.amG : C.gnG, border: `1px solid ${remaining.length ? C.am : C.gn}55`, borderRadius: 5 }}>
              <div style={{ fontSize: 9.5, fontFamily: M, letterSpacing: 1, textTransform: "uppercase", fontWeight: 700, color: remaining.length ? C.am : C.gn }}>
                {remaining.length ? `⚠ ${remaining.length} placeholder${remaining.length === 1 ? "" : "s"} left` : "✓ No placeholders left"}
              </div>
              {remaining.length > 0 && <div style={{ fontSize: 10, color: C.t2, fontFamily: M, marginTop: 5, lineHeight: 1.6 }}>{remaining.join("  ·  ")}</div>}
              {remaining.length === 0 && <div style={{ fontSize: 10, color: C.t2, marginTop: 3 }}>Document reads client-ready.</div>}
            </div>

            {note && <div style={{ fontSize: 10, fontFamily: M, color: /^✓/.test(note) ? C.gn : C.t3, marginTop: 10 }}>{note}</div>}

            {/* Actions */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 16 }}>
              <div onClick={busy ? undefined : save} style={btn(dirty ? C.cy : C.s1, dirty ? C.bg : C.t3, dirty ? "none" : `1px solid ${C.br}`)}>{busy ? "Saving…" : dirty ? "Save draft" : "Saved"}</div>
              <div onClick={busy ? undefined : downloadClient} style={btn(C.gn, C.bg)}>⬇ Client-ready .docx</div>
              <a href={`/api/intake/tickets/${encodeURIComponent(ticket.id)}/deliverable`} target="_blank" rel="noreferrer" style={btn("transparent", C.pp, `1px solid ${C.pp}`)}>⬇ Full deliverable (annotated)</a>
            </div>
            <div style={{ fontSize: 9, color: C.t4, fontFamily: M, marginTop: 12, lineHeight: 1.6 }}>
              Save your edits, then sign off with <b style={{ color: C.t2 }}>Approve step</b> in the cockpit. The client-ready file is the instrument only — no AI notes.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
