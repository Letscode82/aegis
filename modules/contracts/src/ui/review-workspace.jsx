import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { C, F, M, SR } from "@aegis/ui";
import { buildRedline } from "../internal/redline-review";

// ── Review Workspace — document-centric redline review (CLM flagship UX) ──
//
// The Legora-class surface: the contract renders as a readable document on the
// left with AI/playbook redlines shown INLINE as word-level tracked changes;
// the right rail lists the playbook-graded suggestions, anchored to their span.
// Click a suggestion → the document scrolls to and highlights it. Accept / Edit
// / Reject each one (the human gate); every decision and the final Apply write
// chain-sealed audit through the existing review endpoints — no new backend.
//
// Keyboard: J / K move between findings · A accept · E edit · R reject.

const GRADE = {
  STANDARD: { c: C.gn, label: "Standard" },
  FALLBACK: { c: C.am, label: "Fallback" },
  ESCALATE: { c: C.rd, label: "Escalate" },
  MISSING: { c: C.rd, label: "Missing" },
};
const btn = (fill, fg) => ({ padding: "6px 11px", background: fill, color: fg, border: `1px solid ${fill === "transparent" ? C.br : fill}`, borderRadius: 5, fontFamily: M, fontSize: 9.5, letterSpacing: 0.5, textTransform: "uppercase", fontWeight: 700, cursor: "pointer" });
// Small in-document accept/reject control (appears on the active change, Word-style).
const inDocBtn = (col) => ({ width: 18, height: 18, lineHeight: "16px", textAlign: "center", padding: 0, background: "#fff", color: col, border: `1px solid ${col}`, borderRadius: 4, fontFamily: M, fontSize: 11, fontWeight: 700, cursor: "pointer" });

async function api(url, opts) {
  const r = await fetch(url, { headers: { "Content-Type": "application/json" }, ...opts });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

// Locate a clause's verbatim text inside the document body, tolerant of
// whitespace normalisation introduced by extraction. Returns [start, end] or null.
function findSpan(haystack, needle) {
  if (!haystack || !needle) return null;
  const n = needle.trim();
  if (n.length < 8) return null;
  const exact = haystack.indexOf(n);
  if (exact >= 0) return [exact, exact + n.length];
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  try {
    const m = new RegExp(esc(n)).exec(haystack);
    if (m) return [m.index, m.index + m[0].length];
    const head = new RegExp(esc(n.slice(0, 48))).exec(haystack);
    if (head) return [head.index, Math.min(haystack.length, head.index + n.length)];
  } catch { /* regex too large — fall through */ }
  return null;
}

// Inline word-level track-changes for one clause: original → suggested.
function InlineRedline({ base, revised, state }) {
  const ops = useMemo(() => buildRedline(base || "", revised || ""), [base, revised]);
  const rejected = state === "REJECTED";
  const accepted = state === "ACCEPTED" || state === "EDITED";
  const delStyle = { textDecoration: "line-through", color: rejected ? C.t3 : C.rd, textDecorationColor: C.rd, opacity: rejected ? 0.6 : 1 };
  const insStyle = { textDecoration: accepted ? "none" : "underline", textDecorationColor: C.gn, color: C.gn, background: accepted ? "transparent" : `${C.gn}14`, fontWeight: 600 };

  // Noisy-redline guard (the #1 lawyer complaint): when the suggestion is a
  // near-total rewrite, a word-level diff interleaves into unreadable soup.
  // Detect low word-overlap and render a clean block replace (whole old struck,
  // whole new inserted) instead. Targeted edits keep the precise word diff.
  if (changeKind(ops) === "rewrite" && base && revised) {
    return (
      <>
        {!accepted && <del style={delStyle}>{base}</del>}
        {!accepted && !rejected && " "}
        {!rejected && <ins style={insStyle}>{revised}</ins>}
      </>
    );
  }
  return (
    <>
      {ops.map((op, i) => {
        if (op.kind === "equal") return <span key={i}>{op.text}</span>;
        // rejected → keep original only; accepted → keep revised only; pending → show both
        return (
          <span key={i}>
            {op.del && !accepted && <del style={delStyle}>{op.del}</del>}
            {op.ins && !rejected && <ins style={insStyle}>{op.ins}</ins>}
          </span>
        );
      })}
    </>
  );
}

// Classify a change as a surgical "targeted" edit or a near-total "rewrite",
// from the share of text left unchanged by the word diff.
function changeKind(ops) {
  let eq = 0, ch = 0;
  for (const o of ops) { if (o.kind === "equal") eq += o.text.length; else ch += Math.max(o.del.length, o.ins.length); }
  const total = eq + ch;
  return total > 0 && eq / total < 0.4 ? "rewrite" : "targeted";
}

export function ReviewWorkspace({ contractId, contractTitle = "Contract", draftText = "", canManage = true, onClose, onApplied }) {
  const [review, setReview] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [paperType, setPaperType] = useState("THEIR_PAPER");
  const [perspective, setPerspective] = useState("OUR_SIDE");
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [editing, setEditing] = useState(null); // {id, text}
  const [commenting, setCommenting] = useState(null); // {id, text, visibility}
  const [commented, setCommented] = useState({}); // findingId -> true
  const [showMemo, setShowMemo] = useState(false);
  const [filter, setFilter] = useState("UNRESOLVED"); // ALL | UNRESOLVED | DEVIATIONS | HIGH
  const docRef = useRef(null);
  const spanRefs = useRef({});

  const loadOne = useCallback(async (rid) => {
    const d = await api(`/api/contracts/${contractId}/reviews/${rid}`); setReview(d.review);
  }, [contractId]);
  const loadList = useCallback(async () => {
    try { const d = await api(`/api/contracts/${contractId}/reviews`); setReviews(d.reviews || []); if (d.reviews?.[0]) await loadOne(d.reviews[0].id); }
    catch (e) { setErr(String(e.message || e)); }
  }, [contractId, loadOne]);
  useEffect(() => { loadList(); }, [loadList]);

  const run = async (fn) => { setBusy(true); setErr(null); try { await fn(); } catch (e) { setErr(String(e.message || e)); } finally { setBusy(false); } };
  const start = () => run(async () => { const d = await api(`/api/contracts/${contractId}/reviews`, { method: "POST", body: JSON.stringify({ paperType, perspective, instruction: instruction.trim() || null }) }); setReview(d.review); await loadList(); });
  const decide = (fid, verdict, editedText) => run(async () => {
    await api(`/api/contracts/${contractId}/reviews/${review.id}/findings/${fid}`, { method: "POST", body: JSON.stringify({ verdict, editedText }) });
    setEditing(null); await loadOne(review.id);
  });
  const acceptAllSafe = () => run(async () => {
    const safe = (review.findings || []).filter((f) => f.grade === "FALLBACK" && f.decision === "PENDING");
    for (const f of safe) await api(`/api/contracts/${contractId}/reviews/${review.id}/findings/${f.id}`, { method: "POST", body: JSON.stringify({ verdict: "accept" }) });
    await loadOne(review.id);
  });
  const apply = () => run(async () => {
    const d = await api(`/api/contracts/${contractId}/reviews/${review.id}`, { method: "POST", body: JSON.stringify({ action: "apply" }) });
    setReview(d.review); onApplied?.();
  });
  // Comment, don't redline — leave a note/question on an issue for the deal
  // team (INTERNAL) or the counterparty (SHARED) instead of (or besides) an edit.
  const postComment = (f) => run(async () => {
    const note = (commenting?.text || "").trim();
    if (!note) { setCommenting(null); return; }
    const body = `[${f.clauseType.replace(/_/g, " ")}] ${note}`;
    await api(`/api/contracts/${contractId}/comments`, { method: "POST", body: JSON.stringify({ body, visibility: commenting?.visibility === "SHARED" ? "SHARED" : "INTERNAL" }) });
    setCommented((m) => ({ ...m, [f.id]: true }));
    setCommenting(null);
  });

  const s = review?.summary;
  const editable = canManage && (review?.status === "IN_PROGRESS" || review?.status === "READY");
  const actionable = useMemo(() => (review?.findings || []).filter((f) => f.grade !== "STANDARD"), [review]);
  const accepted = actionable.filter((f) => f.decision === "ACCEPTED" || f.decision === "EDITED").length;
  const resolved = actionable.filter((f) => f.decision !== "PENDING").length;

  // Anchor actionable REPLACEMENT findings to spans in the document.
  const anchored = useMemo(() => {
    const out = [];
    for (const f of actionable) {
      if (!f.theirPosition || !f.suggestedText) continue;
      const span = findSpan(draftText, f.theirPosition);
      if (span) out.push({ f, start: span[0], end: span[1] });
    }
    out.sort((a, b) => a.start - b.start);
    const kept = [];
    let lastEnd = -1;
    for (const a of out) { if (a.start >= lastEnd) { kept.push(a); lastEnd = a.end; } }
    return kept;
  }, [actionable, draftText]);
  const anchoredIds = useMemo(() => new Set(anchored.map((a) => a.f.id)), [anchored]);
  // Document-order change number for each anchored finding (ties an in-document
  // marker to its rail card, like a Word reviewing pane).
  const anchorNo = useMemo(() => { const m = {}; anchored.forEach((a, i) => { m[a.f.id] = i + 1; }); return m; }, [anchored]);

  // Build the document as plain segments + anchored redline spans.
  const docSegments = useMemo(() => {
    if (!draftText) return [];
    const segs = [];
    let cursor = 0;
    for (const a of anchored) {
      if (a.start > cursor) segs.push({ type: "text", text: draftText.slice(cursor, a.start), key: `t${cursor}` });
      segs.push({ type: "anchor", a, base: draftText.slice(a.start, a.end), key: `a${a.f.id}` });
      cursor = a.end;
    }
    if (cursor < draftText.length) segs.push({ type: "text", text: draftText.slice(cursor), key: `t${cursor}` });
    return segs;
  }, [draftText, anchored]);

  const focusFinding = useCallback((id) => {
    setActiveId(id);
    const el = spanRefs.current[id];
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  // Keyboard review: J/K move, A accept, E edit, R reject.
  useEffect(() => {
    const visible = actionable.filter((f) => filter === "ALL" || (filter === "UNRESOLVED" ? f.decision === "PENDING" : filter === "HIGH" ? f.grade === "ESCALATE" || f.grade === "MISSING" : f.editKind !== "NONE"));
    const onKey = (e) => {
      if (editing || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (visible.length === 0) return;
      const idx = visible.findIndex((f) => f.id === activeId);
      if (e.key === "j" || e.key === "J") { e.preventDefault(); focusFinding(visible[Math.min(visible.length - 1, idx + 1)]?.id ?? visible[0].id); }
      else if (e.key === "k" || e.key === "K") { e.preventDefault(); focusFinding(visible[Math.max(0, idx - 1)]?.id ?? visible[0].id); }
      else if (editable && activeId && (e.key === "a" || e.key === "A")) { e.preventDefault(); decide(activeId, "accept"); }
      else if (editable && activeId && (e.key === "r" || e.key === "R")) { e.preventDefault(); decide(activeId, "reject"); }
      else if (editable && activeId && (e.key === "e" || e.key === "E")) { const f = actionable.find((x) => x.id === activeId); if (f) { e.preventDefault(); setEditing({ id: f.id, text: f.suggestedText || "" }); } }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [actionable, activeId, editable, editing, filter, focusFinding]); // eslint-disable-line react-hooks/exhaustive-deps

  // When the review carries a focus instruction, surface the findings it names
  // first (works even in the deterministic engine, where the instruction can't
  // reshape grading). Keyword overlap between the instruction and the finding.
  const focusTokens = useMemo(() => {
    const txt = (s?.instruction || "").toLowerCase();
    if (!txt) return [];
    return [...new Set(txt.split(/[^a-z]+/).filter((w) => w.length >= 4))];
  }, [s?.instruction]);
  const focusMatch = useCallback((f) => {
    if (focusTokens.length === 0) return false;
    const hay = `${f.clauseType} ${f.rationale || ""} ${f.theirPosition || ""}`.toLowerCase();
    return focusTokens.some((t) => hay.includes(t));
  }, [focusTokens]);
  const railFindings = actionable
    .filter((f) => filter === "ALL" || (filter === "UNRESOLVED" ? f.decision === "PENDING" : filter === "HIGH" ? f.grade === "ESCALATE" || f.grade === "MISSING" : f.editKind !== "NONE"))
    .slice()
    .sort((a, b) => (focusMatch(b) ? 1 : 0) - (focusMatch(a) ? 1 : 0));
  const applied = review?.status === "APPLIED" || review?.status === "EXPORTED";

  // Partner-facing issues memo — the deliverable a GC forwards. Built from the
  // loaded review; copy to clipboard or download as text (pastes into Word/email).
  const buildMemoText = () => {
    if (!review) return "";
    const sm = review.summary || {};
    const order = { ESCALATE: 0, MISSING: 1, FALLBACK: 2, STANDARD: 3 };
    const items = actionable.slice().sort((a, b) => (order[a.grade] ?? 9) - (order[b.grade] ?? 9));
    const L = [];
    L.push("CONTRACT REVIEW — ISSUES SUMMARY", contractTitle, "");
    L.push(`Date: ${new Date().toISOString().slice(0, 10)}`);
    L.push(`Posture: ${review.paperType === "OUR_PAPER_THEIR_MARKS" ? "Our paper, counterparty's marks" : "Counterparty's paper"} · ${review.perspective || "OUR_SIDE"}`);
    if (sm.instruction) L.push(`Focus: ${sm.instruction}`);
    L.push(`Graded by: ${sm.engine === "ai" ? "AI (whole document), gated by playbook" : "Playbook rules (deterministic)"}`);
    L.push(`Overall: ${sm.verdict || "—"}${sm.weightedScore != null && sm.scored !== false ? ` · score ${sm.weightedScore}/100` : ""} · risk ${sm.riskBand || "—"}`);
    L.push(`Issues: ${sm.escalate || 0} escalate · ${sm.fallback || 0} fallback · ${sm.missing || 0} missing`, "", "ISSUES", "");
    items.forEach((f, idx) => {
      L.push(`${idx + 1}. [${((GRADE[f.grade] || {}).label || f.grade).toUpperCase()}] ${f.clauseType.replace(/_/g, " ")}`);
      if (f.theirPosition) L.push(`   Their position: ${f.theirPosition.replace(/\s+/g, " ").slice(0, 320)}`);
      if (f.rationale) L.push(`   Concern: ${f.rationale}`);
      const rec = f.suggestedText || f.ourPosition;
      if (rec) L.push(`   Recommendation: ${rec.replace(/\s+/g, " ").slice(0, 420)}`);
      L.push(`   Grounding: ${f.playbookRuleId ? "Playbook rule" : "Model judgment (no playbook rule on file)"}`, "");
    });
    if (items.length === 0) L.push("No actionable issues — every clause is on our positions.", "");
    L.push("Prepared in ONE Legal. Every decision on these items is recorded in the chain-sealed audit ledger.");
    return L.join("\n");
  };
  const copyMemo = async () => { try { await navigator.clipboard.writeText(buildMemoText()); } catch { /* clipboard blocked */ } };
  const downloadMemo = () => {
    const blob = new Blob([buildMemoText()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `Issues-memo-${contractTitle.replace(/[^\w]+/g, "-").slice(0, 40)}.txt`;
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: C.bg, zIndex: 1200, display: "flex", flexDirection: "column", fontFamily: F, color: C.t1 }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "10px 18px", borderBottom: `1px solid ${C.br}`, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 9, fontFamily: M, letterSpacing: 2, color: C.bl, textTransform: "uppercase" }}>Contract review</div>
          <div style={{ fontSize: 15, fontFamily: SR }}>Redline workspace</div>
        </div>
        {s && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "4px 12px", borderRadius: 8, border: `1px solid ${s.riskBand === "HIGH" ? C.rd : s.riskBand === "MEDIUM" ? C.am : C.gn}` }}>
            <div style={{ fontSize: 20, fontFamily: SR, color: s.riskBand === "HIGH" ? C.rd : s.riskBand === "MEDIUM" ? C.am : C.gn }}>{s.scored === false ? "—" : <>{s.weightedScore}<span style={{ fontSize: 10, color: C.t3 }}>/100</span></>}</div>
            <div style={{ fontSize: 9, fontFamily: M, color: C.t4, lineHeight: 1.4 }}>
              <div style={{ color: C.gn }}>{s.standard} std</div>
              <div style={{ color: C.am }}>{s.fallback} fb · <span style={{ color: C.rd }}>{s.escalate} esc</span></div>
            </div>
          </div>
        )}
        {s && <div title={s.engine === "ai" ? "Graded by AI reading the whole document, then gated by your playbook." : "Graded deterministically against your playbook rules — no model in the loop."} style={{ fontSize: 8.5, fontFamily: M, color: C.t3, border: `1px solid ${C.br}`, borderRadius: 4, padding: "2px 7px", letterSpacing: 0.3 }}>⚑ {s.engine === "ai" ? "AI-graded" : "Playbook-graded"}{s.confidence === "low" ? " · low confidence" : ""}</div>}
        <div style={{ flex: 1 }} />
        {s && <div style={{ fontSize: 10, fontFamily: M, color: C.t3 }}>{resolved}/{actionable.length} resolved · {accepted} accepted</div>}
        {review && actionable.length > 0 && <button style={btn("transparent", C.t2)} onClick={() => setShowMemo(true)} title="Open a partner-facing issues summary you can copy or download">📄 Issues memo</button>}
        {review && actionable.length > 0 && <a href={`/api/contracts/${contractId}/reviews/${review.id}/redline-docx?mode=all`} title="Download the proposed redline as a tracked-changes Word document — open in Word and accept/reject each change" style={{ ...btn("transparent", C.bl), textDecoration: "none", display: "inline-block" }}>⬇ Redline (Word)</a>}
        {editable && <button style={btn("transparent", C.am)} disabled={busy} onClick={acceptAllSafe} title="Accept every fallback-level clause">Accept all safe</button>}
        {editable && <button style={btn(C.gn, "#fff")} disabled={busy || accepted === 0} onClick={apply} title="Apply accepted redlines into a new chain-sealed version">✓ Apply {accepted || ""}</button>}
        <button style={btn("transparent", C.t3)} onClick={onClose}>✕ Close</button>
      </div>

      {err && <div style={{ color: C.rd, fontFamily: M, fontSize: 11, padding: "6px 18px", background: `${C.rd}0e` }}>⚠ {err}</div>}
      {applied && <div style={{ color: C.gn, fontFamily: M, fontSize: 11, padding: "8px 18px", background: `${C.gn}0e`, borderBottom: `1px solid ${C.br}` }}>✓ {accepted} redline{accepted === 1 ? "" : "s"} applied into a new chain-sealed version. Close to see it in the contract.</div>}

      {/* Directed-review command bar — tell AEGIS what matters, in plain English */}
      {canManage && !applied && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 18px", borderBottom: `1px solid ${C.br}`, background: C.cd, flexWrap: "wrap" }}>
          <select value={perspective} onChange={(e) => setPerspective(e.target.value)} title="Whose side are we on?" style={{ ...btn("transparent", C.t2), textTransform: "none", letterSpacing: 0, cursor: "pointer" }}>
            <option value="OUR_SIDE">We're one side</option>
            <option value="MUTUAL">Mutual / even-handed</option>
            <option value="THEIR_SIDE">Counterparty's side</option>
          </select>
          <select value={paperType} onChange={(e) => setPaperType(e.target.value)} style={{ ...btn("transparent", C.t2), textTransform: "none", letterSpacing: 0, cursor: "pointer" }}>
            <option value="THEIR_PAPER">Their paper</option>
            <option value="OUR_PAPER_THEIR_MARKS">Our paper, their marks</option>
          </select>
          <input
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !busy) start(); }}
            placeholder="Tell AEGIS what to focus on — e.g. “We're the buyer; tighten liability, indemnity and IP, and push payment to Net 45.”"
            style={{ flex: 1, minWidth: 220, background: C.bg, border: `1px solid ${C.br}`, borderRadius: 6, color: C.t1, fontFamily: F, fontSize: 12, padding: "8px 11px" }}
          />
          <button style={btn(C.bl, "#fff")} disabled={busy} onClick={start}>{review ? "↻ Re-review" : "⟐ Review"}</button>
        </div>
      )}
      {s?.instruction && (
        <div style={{ padding: "6px 18px", borderBottom: `1px solid ${C.br}`, fontSize: 11, color: C.t2, background: `${C.bl}08` }}>
          <span style={{ fontFamily: M, fontSize: 8.5, color: C.bl, letterSpacing: 0.5, marginRight: 6 }}>FOCUS</span>{s.instruction}
        </div>
      )}

      {/* Two-pane body */}
      <div style={{ flex: 1, display: "grid", gridTemplateColumns: "minmax(0,1fr) 400px", minHeight: 0 }}>
        {/* Document */}
        <div ref={docRef} style={{ overflowY: "auto", padding: "28px 24px", borderRight: `1px solid ${C.br}`, background: "#e9ebf0" }}>
          {!draftText ? (
            <div style={{ color: C.t3, fontSize: 12 }}>No document body on file for this contract.</div>
          ) : (
            <div style={{ maxWidth: 816, margin: "0 auto", background: "#ffffff", color: "#1b1b1b", boxShadow: "0 1px 5px rgba(0,0,0,.14)", borderRadius: 2, padding: "68px 76px", fontSize: 14, lineHeight: 1.85, whiteSpace: "pre-wrap", fontFamily: "'Times New Roman','Liberation Serif',Georgia,serif" }}>
              {docSegments.map((seg) => seg.type === "text" ? (
                <span key={seg.key}>{seg.text}</span>
              ) : (() => {
                const f = seg.a.f;
                const active = activeId === f.id;
                const gc = (GRADE[f.grade] || GRADE.ESCALATE).c;
                const pending = f.decision === "PENDING";
                return (
                  <span
                    key={seg.key}
                    ref={(el) => { spanRefs.current[f.id] = el; }}
                    onClick={() => focusFinding(f.id)}
                    title={`#${anchorNo[f.id]} · ${f.clauseType.replace(/_/g, " ")} — ${(GRADE[f.grade] || {}).label}${f.rationale ? `\n${f.rationale}` : ""}`}
                    style={{ cursor: "pointer", borderRadius: 3, padding: "1px 2px", background: active ? `${C.bl}22` : "transparent", boxShadow: active ? `0 0 0 2px ${C.bl}66` : `inset 0 -2px 0 ${gc}55`, transition: "background .15s" }}
                  >
                    <sup style={{ fontFamily: M, fontSize: 8, fontWeight: 700, color: "#fff", background: gc, borderRadius: 7, padding: "0 4px", marginRight: 2, verticalAlign: "super", userSelect: "none" }}>{anchorNo[f.id]}</sup>
                    <InlineRedline base={seg.base} revised={f.decision === "EDITED" && f.editedText ? f.editedText : f.suggestedText} state={f.decision} />
                    {active && editable && pending && (
                      <span contentEditable={false} style={{ userSelect: "none", whiteSpace: "nowrap", marginLeft: 4, display: "inline-flex", gap: 3, verticalAlign: "middle" }}>
                        <button onClick={(e) => { e.stopPropagation(); decide(f.id, "accept"); }} title="Accept this change" style={inDocBtn(C.gn)}>✓</button>
                        <button onClick={(e) => { e.stopPropagation(); decide(f.id, "reject"); }} title="Reject this change" style={inDocBtn(C.rd)}>✗</button>
                      </span>
                    )}
                  </span>
                );
              })())}
            </div>
          )}
        </div>

        {/* Suggestions rail */}
        <div style={{ overflowY: "auto", background: C.cd, display: "flex", flexDirection: "column" }}>
          <div style={{ position: "sticky", top: 0, background: C.cd, borderBottom: `1px solid ${C.br}`, padding: "10px 14px", zIndex: 2 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontSize: 12, fontFamily: SR }}>Suggestions</div>
              <div style={{ fontSize: 9, fontFamily: M, color: C.t4 }}>J/K move · A accept · E edit · R reject</div>
            </div>
            <div style={{ display: "flex", gap: 5, marginTop: 8, flexWrap: "wrap" }}>
              {[["UNRESOLVED", "Unresolved"], ["ALL", "All"], ["HIGH", "High-risk"], ["DEVIATIONS", "Changes"]].map(([id, label]) => (
                <span key={id} onClick={() => setFilter(id)} style={{ cursor: "pointer", fontSize: 9.5, fontFamily: M, padding: "3px 9px", borderRadius: 4, border: `1px solid ${filter === id ? C.bl : C.br}`, color: filter === id ? C.bl : C.t3, fontWeight: filter === id ? 700 : 400 }}>{label}</span>
              ))}
            </div>
          </div>

          <div style={{ padding: 12, display: "flex", flexDirection: "column", gap: 9 }}>
            {!review && !busy && (
              <div style={{ fontSize: 12, color: C.t2, lineHeight: 1.5, padding: 6 }}>
                {canManage ? "Tell AEGIS what matters in the bar above (perspective + what to focus on), then Review — it grades every clause against the playbook, weights your instruction, and drafts our-position redlines directly on the document." : "No playbook review has been run yet."}
              </div>
            )}
            {review && railFindings.length === 0 && s && (
              <div style={{ fontSize: 12, color: C.gn, padding: 6 }}>✓ Nothing {filter === "UNRESOLVED" ? "left to resolve" : "to show in this filter"}.</div>
            )}
            {railFindings.map((f) => {
              const g = GRADE[f.grade] || GRADE.ESCALATE;
              const active = activeId === f.id;
              const decided = f.decision !== "PENDING";
              const kind = f.theirPosition && f.suggestedText ? changeKind(buildRedline(f.theirPosition, f.suggestedText)) : null;
              return (
                <div
                  key={f.id}
                  onClick={() => focusFinding(f.id)}
                  style={{ background: C.bg, border: `1px solid ${active ? C.bl : C.br}`, borderLeft: `3px solid ${g.c}`, borderRadius: 8, padding: 11, cursor: "pointer", boxShadow: active ? `0 0 0 2px ${C.bl}33` : "none" }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <div style={{ display: "flex", gap: 7, alignItems: "center" }}>
                      {anchorNo[f.id] && <span title="Change number in the document" style={{ fontSize: 8.5, fontFamily: M, color: "#fff", background: g.c, borderRadius: 8, minWidth: 15, textAlign: "center", padding: "1px 4px", fontWeight: 700 }}>{anchorNo[f.id]}</span>}
                      <span style={{ fontSize: 8.5, fontFamily: M, color: "#fff", background: g.c, borderRadius: 4, padding: "2px 6px", letterSpacing: 0.5 }}>{g.label}</span>
                      <span style={{ fontSize: 12, fontWeight: 600 }}>{f.clauseType.replace(/_/g, " ")}</span>
                      {focusMatch(f) && <span title="Matches your review focus" style={{ fontSize: 8, fontFamily: M, color: C.bl, background: `${C.bl}1a`, borderRadius: 3, padding: "1px 4px", fontWeight: 700 }}>★ FOCUS</span>}
                      {kind && <span title={kind === "rewrite" ? "A near-total rewrite of this clause" : "A surgical, targeted edit"} style={{ fontSize: 8, fontFamily: M, color: kind === "rewrite" ? C.am : C.bl, border: `1px solid ${kind === "rewrite" ? C.am : C.bl}66`, borderRadius: 3, padding: "1px 4px" }}>{kind === "rewrite" ? "REWRITE" : "TARGETED"}</span>}
                      {!anchoredIds.has(f.id) && f.editKind !== "NONE" && <span title="Not located in the document text — review from here" style={{ fontSize: 8, fontFamily: M, color: C.t4, border: `1px solid ${C.br}`, borderRadius: 3, padding: "1px 4px" }}>{f.editKind === "INSERTION" ? "INSERT" : "UNANCHORED"}</span>}
                    </div>
                    {decided && <span style={{ fontSize: 8.5, fontFamily: M, color: f.decision === "REJECTED" ? C.t4 : C.gn, border: `1px solid ${f.decision === "REJECTED" ? C.t4 : C.gn}`, borderRadius: 4, padding: "1px 6px" }}>{f.decision}</span>}
                  </div>

                  {f.theirPosition && <div style={{ marginTop: 7, fontSize: 10.5, lineHeight: 1.4 }}><span style={{ fontFamily: M, fontSize: 8, color: C.rd }}>THEIRS</span><div style={{ color: C.t3 }}>{f.theirPosition.length > 180 ? f.theirPosition.slice(0, 180) + "…" : f.theirPosition}</div></div>}
                  {f.rationale && <div style={{ marginTop: 5, fontSize: 10, color: C.t4, fontStyle: "italic" }}>{f.rationale}</div>}
                  {f.ourPosition && f.ourPosition !== f.suggestedText && <div style={{ marginTop: 5, fontSize: 9.5, lineHeight: 1.4 }}><span style={{ fontFamily: M, fontSize: 8, color: C.bl }}>PLAYBOOK STANDARD</span><div style={{ color: C.t3 }}>{f.ourPosition.length > 160 ? f.ourPosition.slice(0, 160) + "…" : f.ourPosition}</div></div>}
                  <div style={{ marginTop: 6, fontSize: 8.5, fontFamily: M, letterSpacing: 0.2, color: f.playbookRuleId ? C.gn : C.am }} title={f.playbookRuleId ? "This position comes from a rule in your playbook — auditable, not the model's own judgment." : "No playbook rule covers this clause — this is the model's own judgment. Add a playbook position to ground it."}>{f.playbookRuleId ? `⚖ Grounded in your playbook · ${f.clauseType.replace(/_/g, " ")}` : "◇ Model judgment — no playbook rule on file"}</div>

                  {editing?.id === f.id ? (
                    <div style={{ marginTop: 8 }} onClick={(e) => e.stopPropagation()}>
                      <textarea value={editing.text} onChange={(e) => setEditing({ id: f.id, text: e.target.value })} rows={4} style={{ width: "100%", boxSizing: "border-box", background: C.bg, border: `1px solid ${C.br}`, borderRadius: 5, color: C.t1, fontFamily: F, fontSize: 11.5, padding: 8, resize: "vertical" }} />
                      <div style={{ display: "flex", gap: 6, marginTop: 6, justifyContent: "flex-end" }}>
                        <button style={btn("transparent", C.t3)} onClick={() => setEditing(null)}>Cancel</button>
                        <button style={btn(C.bl, "#fff")} disabled={busy} onClick={() => decide(f.id, "edit", editing.text)}>Accept edited</button>
                      </div>
                    </div>
                  ) : f.suggestedText && (
                    <div style={{ marginTop: 8, padding: "7px 9px", background: `${C.gn}0e`, border: `1px dashed ${C.gn}66`, borderRadius: 6, fontSize: 11, lineHeight: 1.5 }}>
                      <span style={{ fontFamily: M, fontSize: 8, color: C.gn }}>OUR REDLINE</span>
                      <div style={{ marginTop: 2 }}>{f.theirPosition ? <InlineRedline base={f.theirPosition} revised={f.suggestedText} state={f.decision} /> : <span style={{ color: C.gn }}>{f.suggestedText}</span>}</div>
                    </div>
                  )}

                  {editable && !decided && editing?.id !== f.id && (
                    <div style={{ display: "flex", gap: 5, marginTop: 8, justifyContent: "flex-end" }} onClick={(e) => e.stopPropagation()}>
                      <button style={btn(C.gn, "#fff")} disabled={busy} onClick={() => decide(f.id, "accept")}>Accept</button>
                      <button style={btn("transparent", C.bl)} disabled={busy} onClick={() => setEditing({ id: f.id, text: f.suggestedText || "" })}>Edit</button>
                      <button style={btn("transparent", C.rd)} disabled={busy} onClick={() => decide(f.id, "reject")}>Reject</button>
                    </div>
                  )}

                  {/* Comment, don't redline — leave a note/question for the deal team or counterparty */}
                  {canManage && editing?.id !== f.id && (commenting?.id === f.id ? (
                    <div style={{ marginTop: 8 }} onClick={(e) => e.stopPropagation()}>
                      <textarea value={commenting.text} onChange={(e) => setCommenting({ ...commenting, text: e.target.value })} rows={3} placeholder="Leave a note or question on this issue…" style={{ width: "100%", boxSizing: "border-box", background: C.bg, border: `1px solid ${C.br}`, borderRadius: 5, color: C.t1, fontFamily: F, fontSize: 11.5, padding: 8, resize: "vertical" }} />
                      <div style={{ display: "flex", gap: 6, marginTop: 6, alignItems: "center", justifyContent: "flex-end" }}>
                        <select value={commenting.visibility} onChange={(e) => setCommenting({ ...commenting, visibility: e.target.value })} style={{ ...btn("transparent", C.t2), textTransform: "none", letterSpacing: 0, cursor: "pointer", marginRight: "auto" }}>
                          <option value="INTERNAL">Internal · deal team</option>
                          <option value="SHARED">Shared · counterparty</option>
                        </select>
                        <button style={btn("transparent", C.t3)} onClick={() => setCommenting(null)}>Cancel</button>
                        <button style={btn(C.bl, "#fff")} disabled={busy} onClick={() => postComment(f)}>Post comment</button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ marginTop: 6, display: "flex", justifyContent: "flex-end" }} onClick={(e) => e.stopPropagation()}>
                      <button style={{ ...btn("transparent", commented[f.id] ? C.gn : C.t3), border: "none", padding: "4px 6px" }} onClick={() => setCommenting({ id: f.id, text: "", visibility: "INTERNAL" })} title="Leave a note or question instead of (or besides) a redline">💬 {commented[f.id] ? "Commented · add another" : "Comment"}</button>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          <div style={{ flex: 1 }} />
          <div style={{ padding: "8px 14px", borderTop: `1px solid ${C.br}`, fontSize: 9, fontFamily: M, color: C.t4 }}>Every accept, edit & apply is chain-sealed to the audit ledger.</div>
        </div>
      </div>

      {showMemo && (
        <div onClick={() => setShowMemo(false)} style={{ position: "fixed", inset: 0, background: "rgba(4,7,15,.72)", zIndex: 1300, display: "flex", justifyContent: "center", alignItems: "flex-start", padding: "6vh 16px", overflowY: "auto" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.bg, border: `1px solid ${C.br}`, borderRadius: 8, width: "min(760px, 100%)" }}>
            <div style={{ padding: "12px 16px", borderBottom: `1px solid ${C.br}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontSize: 14, fontFamily: SR }}>Issues summary memo</div>
              <div style={{ display: "flex", gap: 6 }}>
                <button style={btn("transparent", C.bl)} onClick={copyMemo}>⧉ Copy</button>
                <button style={btn(C.bl, "#fff")} onClick={downloadMemo}>⬇ Download</button>
                <button style={btn("transparent", C.t3)} onClick={() => setShowMemo(false)}>✕ Close</button>
              </div>
            </div>
            <pre style={{ margin: 0, padding: "16px 18px", maxHeight: "70vh", overflowY: "auto", whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: M, fontSize: 11.5, lineHeight: 1.6, color: C.t1 }}>{buildMemoText()}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
