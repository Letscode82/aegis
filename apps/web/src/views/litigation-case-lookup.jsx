/**
 * Case lookup & enrichment workflow (Litigation & Notices).
 *
 * The full "skeleton from eCourts, flesh from your documents" flow:
 *   By party name → AI suggests entity name variations → select → eCourts
 *   case-search → list of cases → open one → court metadata (eCourts) →
 *   upload / paste the client document → AI extracts the business facts
 *   eCourts can't give (claim value, exposure, Ind AS 37, materiality) →
 *   the completed case.
 * Plus a direct "By CNR" mode.
 *
 * Self-contained: calls /api/litigation/{name-variations,case-search,
 * cnr-lookup,enrich-case}. Every live call degrades to demo data so the
 * workflow never dead-ends.
 */
import { useState, useEffect } from "react";
import { C, F, M, SR } from "@aegis/ui";
import { fmtINR, fmtDate } from "../data/litigation-india.js";
import { saveTracked, enrichTracked, isTracked } from "../data/tracked-cases.js";

const box = { background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "14px 16px", marginBottom: 14 };
const inp = { padding: "8px 11px", background: C.bg, border: `1px solid ${C.br}`, borderRadius: 7, color: C.t1, fontFamily: M, fontSize: 12.5, width: "100%", boxSizing: "border-box" };
const btn = (bg, fg) => ({ padding: "8px 14px", background: bg, color: fg, border: bg === "transparent" ? `1px solid ${fg}` : "none", borderRadius: 7, fontFamily: F, fontSize: 12.5, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" });
const lbl = { fontSize: 10, fontFamily: M, color: C.t3, letterSpacing: .6, textTransform: "uppercase", marginBottom: 5, display: "block" };
const MAT_COL = { material: C.rd, watch: C.am, immaterial: C.t4 };
// Session cache of fetched court records, keyed by CNR — avoids re-charging
// eCourts credits when a case is re-opened.
const CNR_CACHE = new Map();

function Chip({ children, col, onClick, active }) {
  return <span onClick={onClick} style={{ cursor: onClick ? "pointer" : "default", display: "inline-flex", alignItems: "center", gap: 5, padding: "4px 10px", borderRadius: 20, fontSize: 11.5, fontFamily: M, color: active ? C.bg : (col || C.t2), background: active ? (col || C.tl) : `${(col || C.t3)}14`, border: `1px solid ${(col || C.t3)}${active ? "" : "55"}`, fontWeight: active ? 700 : 400 }}>{children}</span>;
}

export function CaseLookup() {
  const [mode, setMode] = useState("party"); // "party" | "cnr"
  const [detail, setDetail] = useState(null); // selected case detail (cnr-lookup result)

  return (
    <div style={{ ...box, borderLeft: `3px solid ${C.tl}` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
        <span style={{ fontFamily: M, fontSize: 11, letterSpacing: .8, color: C.tl, textTransform: "uppercase", fontWeight: 600 }}>🔎 Case lookup &amp; enrichment</span>
        <div style={{ display: "flex", gap: 6 }}>
          <span onClick={() => setMode("party")} style={{ ...btn(mode === "party" ? C.tl : "transparent", mode === "party" ? C.bg : C.t3), padding: "5px 11px", fontSize: 11.5 }}>By party name</span>
          <span onClick={() => setMode("cnr")} style={{ ...btn(mode === "cnr" ? C.tl : "transparent", mode === "cnr" ? C.bg : C.t3), padding: "5px 11px", fontSize: 11.5 }}>By CNR</span>
        </div>
      </div>
      {mode === "party" ? <PartyFlow onOpen={setDetail} /> : <CnrFlow onOpen={setDetail} />}
      {detail && <CaseDetail detail={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}

// ── Party-name flow ──────────────────────────────────────────────────
function PartyFlow({ onOpen }) {
  const [name, setName] = useState("");
  const [vars, setVars] = useState(null);    // [{name,note}]
  const [sel, setSel] = useState({});        // name -> true
  const [loadingV, setLoadingV] = useState(false);
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [err, setErr] = useState("");

  async function suggest() {
    if (name.trim().length < 2) { setErr("Enter a party / company name."); return; }
    setLoadingV(true); setErr(""); setVars(null); setResults(null);
    try {
      const r = await fetch("/api/litigation/name-variations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || "Failed");
      setVars(d.variations);
      setSel(Object.fromEntries(d.variations.map((v) => [v.name, true])));
    } catch (e) { setErr(String(e?.message || e)); } finally { setLoadingV(false); }
  }

  async function search() {
    const chosen = (vars || []).filter((v) => sel[v.name]).map((v) => v.name);
    if (chosen.length === 0) { setErr("Select at least one name."); return; }
    setSearching(true); setErr(""); setResults(null);
    try {
      const all = [];
      let live = false;
      for (const p of chosen) {
        const r = await fetch(`/api/litigation/case-search?party=${encodeURIComponent(p)}`);
        const d = await r.json();
        if (d.ok) { if (d.source === "live") live = true; for (const row of d.results) all.push({ ...row, _q: p }); }
      }
      // de-dupe by CNR
      const seen = new Set(); const merged = [];
      for (const row of all) { const k = row.cnr || row.title; if (k && !seen.has(k)) { seen.add(k); merged.push(row); } }
      setResults({ rows: merged, live });
    } catch (e) { setErr(String(e?.message || e)); } finally { setSearching(false); }
  }

  return (
    <div>
      <label style={lbl}>Company / party name</label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && suggest()} placeholder="e.g. Marico, EY, HUL" style={{ ...inp, flex: 1, minWidth: 200 }} />
        <button onClick={suggest} disabled={loadingV} style={btn(C.pp, C.bg)}>{loadingV ? "Thinking…" : "✦ Suggest name variations"}</button>
      </div>

      {vars && (
        <div style={{ marginTop: 12 }}>
          <label style={lbl}>AI-suggested entity variations — select which to search</label>
          <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
            {vars.map((v) => (
              <span key={v.name} title={v.note}><Chip col={C.tl} active={!!sel[v.name]} onClick={() => setSel((s) => ({ ...s, [v.name]: !s[v.name] }))}>{sel[v.name] ? "✓ " : ""}{v.name}</Chip></span>
            ))}
          </div>
          <button onClick={search} disabled={searching} style={{ ...btn(C.tl, C.bg), marginTop: 10 }}>{searching ? "Searching eCourts…" : "Search cases →"}</button>
        </div>
      )}

      {err && <div style={{ color: "#f87171", fontSize: 12, marginTop: 8 }}>{err}</div>}

      {results && (
        <div style={{ marginTop: 12, borderTop: `1px solid ${C.br}`, paddingTop: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <Chip col={results.live ? C.gn : C.am}>{results.live ? "● LIVE · eCourts" : "demo data"}</Chip>
            <span style={{ fontSize: 11.5, color: C.t3, fontFamily: M }}>{results.rows.length} case(s)</span>
          </div>
          {results.rows.length === 0 ? <div style={{ fontSize: 12, color: C.t3 }}>No cases found. Connect the eCourts key to search live records.</div> : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {results.rows.map((row, i) => (
                <div key={i} onClick={() => row.cnr && onOpen({ result: { cnr: row.cnr, title: row.title, court: row.court, stage: row.type || null, nextHearing: null, orders: [] }, source: results.live ? "live" : "demo", needsFetch: true })}
                  style={{ cursor: row.cnr ? "pointer" : "default", display: "flex", justifyContent: "space-between", gap: 10, background: C.bg, border: `1px solid ${C.br}`, borderRadius: 7, padding: "9px 12px", flexWrap: "wrap" }}>
                  <div style={{ minWidth: 220, flex: 1 }}>
                    <div style={{ fontSize: 12.5, color: C.t1 }}>{row.title || "(untitled case)"}</div>
                    <div style={{ fontSize: 10.5, color: C.t4, fontFamily: M }}>{row.cnr || "no CNR"}{row.court ? ` · ${row.court}` : ""}{row.type ? ` · ${row.type}` : ""}</div>
                  </div>
                  {row.cnr && <span style={{ fontSize: 11, color: C.tl, fontFamily: M }}>open ▸</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── CNR flow ─────────────────────────────────────────────────────────
function CnrFlow({ onOpen }) {
  const [cnr, setCnr] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  async function go() {
    if (!cnr.trim()) { setErr("Enter a CNR."); return; }
    setLoading(true); setErr("");
    try {
      const r = await fetch(`/api/litigation/cnr-lookup?cnr=${encodeURIComponent(cnr.trim())}`);
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || "Lookup failed");
      onOpen(d);
    } catch (e) { setErr(String(e?.message || e)); } finally { setLoading(false); }
  }
  return (
    <div>
      <label style={lbl}>CNR number</label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input value={cnr} onChange={(e) => setCnr(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} placeholder="e.g. DLHC010001232024" style={{ ...inp, flex: 1, minWidth: 220 }} />
        <button onClick={go} disabled={loading} style={btn(C.tl, C.bg)}>{loading ? "Looking up…" : "Fetch case status"}</button>
      </div>
      {err && <div style={{ color: "#f87171", fontSize: 12, marginTop: 8 }}>{err}</div>}
    </div>
  );
}

// ── Case detail + enrichment ─────────────────────────────────────────
export function CaseDetail({ detail, onClose, onTracked }) {
  const [d, setD] = useState(detail);
  const [fetching, setFetching] = useState(false);
  const [enr, setEnr] = useState(detail.result?.enrichment || null);
  const [orderView, setOrderView] = useState(null);
  const [tracked, setTracked] = useState(() => (detail.result?.cnr ? isTracked(detail.result.cnr) : false));
  const r = d.result || {};
  const live = d.source === "live";

  // If opened from a search row, fetch the full eCourts detail once — cached
  // per CNR for the session so re-opening a case never re-charges credits.
  useEffect(() => {
    const cnr = detail.needsFetch && detail.result?.cnr;
    if (!cnr) return;
    if (CNR_CACHE.has(cnr)) { setD({ ...CNR_CACHE.get(cnr), source: "live" }); return; }
    let alive = true;
    setFetching(true);
    (async () => {
      try {
        const resp = await fetch(`/api/litigation/cnr-lookup?cnr=${encodeURIComponent(cnr)}`);
        const j = await resp.json();
        if (j.ok) { CNR_CACHE.set(cnr, j); if (alive) setD(j); }
      } catch { /* keep the summary row */ } finally { if (alive) setFetching(false); }
    })();
    return () => { alive = false; };
  }, [detail]);

  async function refreshFromEcourts() {
    const cnr = r.cnr; if (!cnr) return;
    setFetching(true);
    try {
      const resp = await fetch(`/api/litigation/cnr-lookup?cnr=${encodeURIComponent(cnr)}`);
      const j = await resp.json();
      if (j.ok) { CNR_CACHE.set(cnr, j); setD(j); if (tracked) { saveTracked(j.result); onTracked?.(); } }
    } catch { /* keep current */ } finally { setFetching(false); }
  }

  const courtRows = [
    ["Parties", r.parties || r.title], ["Court", r.court], ["Type", r.caseType],
    ["Stage", r.stage], ["Next hearing", r.nextHearing ? fmtDate(r.nextHearing) : null],
    ["Filed", r.filedAt ? fmtDate(r.filedAt) : null],
  ].filter(([, v]) => v);

  return (
    <div style={{ marginTop: 14, borderTop: `2px solid ${C.tl}`, paddingTop: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Chip col={live ? C.gn : C.am}>{live ? "● LIVE · eCourts" : "demo data"}</Chip>
          <span style={{ fontFamily: M, fontSize: 11, color: C.t4 }}>{r.cnr}</span>
          {fetching && <span style={{ fontSize: 11, color: C.t4, fontFamily: M }}>loading court record…</span>}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {r.cnr && tracked && <button onClick={refreshFromEcourts} disabled={fetching} style={{ ...btn("transparent", C.cy), padding: "4px 10px", fontSize: 11 }}>↻ Refresh</button>}
          {r.cnr && (tracked
            ? <span style={{ ...btn("transparent", C.gn), padding: "4px 12px", fontSize: 11, cursor: "default" }}>✓ Tracked</span>
            : <button onClick={() => { saveTracked(r); if (enr) enrichTracked(r.cnr, enr); setTracked(true); onTracked?.(); }} style={{ ...btn(C.tl, C.bg), padding: "4px 12px", fontSize: 11 }}>+ Track this case</button>)}
          <span onClick={onClose} style={{ ...btn("transparent", C.t3), padding: "4px 10px", fontSize: 11 }}>✕ close</span>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(280px,1fr))", gap: 14 }}>
        {/* Court record (eCourts) */}
        <div>
          <div style={{ fontSize: 10, fontFamily: M, color: C.t3, textTransform: "uppercase", letterSpacing: .6, marginBottom: 8 }}>Court record · from eCourts</div>
          {courtRows.length ? courtRows.map(([k, v]) => (
            <div key={k} style={{ display: "flex", gap: 10, padding: "5px 0", borderBottom: `1px solid ${C.br}` }}>
              <span style={{ fontSize: 10.5, fontFamily: M, color: C.t3, minWidth: 100, textTransform: "uppercase", letterSpacing: .4 }}>{k}</span>
              <span style={{ fontSize: 12.5, color: C.t1 }}>{v}</span>
            </div>
          )) : <div style={{ fontSize: 12, color: C.t3 }}>{fetching ? "Loading court record…" : "No court-record fields returned for this case."}</div>}
          {r.orders?.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 10, fontFamily: M, color: C.t3, textTransform: "uppercase", marginBottom: 5 }}>Orders &amp; judgments · {r.orders.length}</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 220, overflow: "auto" }}>
                {r.orders.map((o, i) => (
                  <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, background: C.bg, border: `1px solid ${C.br}`, borderRadius: 6, padding: "6px 9px" }}>
                    <span style={{ fontFamily: M, fontSize: 10.5, color: C.cy, minWidth: 74 }}>{o.date ? fmtDate(o.date) : "—"}</span>
                    <span style={{ fontSize: 11.5, color: C.t2, flex: 1, minWidth: 0 }}>{o.summary || "Order"}</span>
                    {o.file ? <button onClick={() => setOrderView({ cnr: r.cnr, file: o.file, date: o.date, summary: o.summary })} style={{ ...btn(C.tl, C.bg), padding: "3px 10px", fontSize: 10.5 }}>view</button>
                      : <span style={{ fontSize: 10, color: C.t4, fontFamily: M }}>no file</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Business facts (your documents + AI) */}
        <div>
          <div style={{ fontSize: 10, fontFamily: M, color: C.t3, textTransform: "uppercase", letterSpacing: .6, marginBottom: 8 }}>Business facts · your documents + AI</div>
          {!enr ? (
            <EnrichPanel caseTitle={r.title} court={r.court} stage={r.stage} onDone={(e) => { setEnr(e); if (r.cnr && isTracked(r.cnr)) enrichTracked(r.cnr, e); }} />
          ) : (
            <EnrichResult enr={enr} onRedo={() => setEnr(null)} />
          )}
        </div>
      </div>
      <div style={{ fontSize: 10.5, color: C.t4, fontFamily: M, marginTop: 12 }}>eCourts provides the court record; it has no claim value or exposure. Those come from your documents — AI proposes, you confirm before saving to the matter.</div>
      {orderView && <OrderViewer {...orderView} onClose={() => setOrderView(null)} />}
    </div>
  );
}

function OrderViewer({ cnr, file, date, summary, onClose }) {
  const [state, setState] = useState("loading"); // loading | ok | error
  const [md, setMd] = useState("");
  const [pdf, setPdf] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch(`/api/litigation/order-doc?cnr=${encodeURIComponent(cnr)}&file=${encodeURIComponent(file)}`);
        const j = await r.json();
        if (!alive) return;
        if (!j.ok) { setErr(j.error || "Could not fetch the order."); setState("error"); return; }
        setMd(j.markdown || ""); setPdf(j.pdfBase64 || null); setState("ok");
      } catch (e) { if (alive) { setErr(String(e?.message || e)); setState("error"); } }
    })();
    return () => { alive = false; };
  }, [cnr, file]);
  function download() {
    if (!pdf) return;
    try {
      const bin = atob(pdf); const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      const a = document.createElement("a"); a.href = url; a.download = `ecourts-${cnr}-${file}`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch { /* ignore */ }
  }
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.55)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "5vh 16px", zIndex: 60, overflowY: "auto" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "min(820px,100%)", background: C.s1, border: `1px solid ${C.br}`, borderRadius: 12, padding: 20, boxSizing: "border-box" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 4, flexWrap: "wrap" }}>
          <div style={{ fontFamily: SR, fontSize: 16, fontWeight: 600 }}>Court order · {date ? fmtDate(date) : file}</div>
          <div style={{ display: "flex", gap: 8 }}>
            {pdf && <button onClick={download} style={{ ...btn(C.tl, C.bg), padding: "6px 12px", fontSize: 11.5 }}>⬇ Download PDF</button>}
            <button onClick={onClose} style={{ ...btn("transparent", C.t3), padding: "6px 12px", fontSize: 11.5 }}>Close</button>
          </div>
        </div>
        <div style={{ fontSize: 11, color: C.t4, fontFamily: M, marginBottom: 12 }}>{summary || "Certified true copy from eCourts"} · {cnr}</div>
        {state === "loading" && <div style={{ fontSize: 12.5, color: C.t3, padding: "20px 0" }}>Fetching the certified copy from the court server… (can take 10–60s)</div>}
        {state === "error" && <div style={{ fontSize: 12.5, color: C.rd, padding: "12px 0" }}>{err}</div>}
        {state === "ok" && (
          md ? <div style={{ maxHeight: "62vh", overflow: "auto", background: C.bg, border: `1px solid ${C.br}`, borderRadius: 8, padding: "14px 18px", fontFamily: SR, fontSize: 13, lineHeight: 1.6, color: C.t1, whiteSpace: "pre-wrap" }}>{md}</div>
            : <div style={{ fontSize: 12.5, color: C.t3, padding: "12px 0" }}>Text extraction wasn&apos;t available for this order{pdf ? " — download the PDF above." : "."}</div>
        )}
      </div>
    </div>
  );
}

function EnrichPanel({ caseTitle, court, stage, onDone }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function readFile(e) {
    const f = e.target.files?.[0]; if (!f) return;
    try { setText(await f.text()); } catch { setErr("Could not read that file — paste the text instead (PDFs: copy the text)."); }
  }
  async function run() {
    if (text.trim().length < 30) { setErr("Paste or upload the client document (plaint / claim / demand / memo)."); return; }
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/litigation/enrich-case", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ caseTitle, court, stage, documentText: text }) });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || "Enrichment failed");
      onDone({ ...d.enrichment, degraded: d.degraded });
    } catch (e) { setErr(String(e?.message || e)); } finally { setBusy(false); }
  }
  return (
    <div>
      <label style={{ ...lbl, display: "inline-block", marginRight: 8 }}>Upload / paste the client document</label>
      <input type="file" accept=".txt,.md,.text" onChange={readFile} style={{ fontSize: 11, color: C.t3, marginBottom: 6 }} />
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} placeholder="Paste the plaint / statement of claim / demand notice / internal memo — the AI pulls the claim value, exposure and materiality from it." style={{ ...inp, fontFamily: M, fontSize: 11.5, resize: "vertical" }} />
      <button onClick={run} disabled={busy} style={{ ...btn(C.pp, C.bg), marginTop: 8 }}>{busy ? "Analyzing…" : "✦ Complete case from document"}</button>
      {err && <div style={{ color: "#f87171", fontSize: 12, marginTop: 8 }}>{err}</div>}
    </div>
  );
}

function EnrichResult({ enr, onRedo }) {
  const rows = [
    ["Claim value", enr.claimValueINR ? fmtINR(enr.claimValueINR) : "—"],
    ["Exposure", enr.exposureINR ? fmtINR(enr.exposureINR) : "—"],
    ["Ind AS 37", enr.provision || "—"],
    ["Materiality", enr.materiality || "—"],
    ["Business unit", enr.businessUnit || "—"],
    ["Counterparty", enr.counterparty || "—"],
  ];
  return (
    <div>
      {enr.degraded && <div style={{ fontSize: 11, color: C.am, fontFamily: M, marginBottom: 6 }}>AI unavailable — capture values manually.</div>}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, marginBottom: 8 }}>
        {rows.map(([k, v]) => (
          <div key={k} style={{ background: C.bg, border: `1px solid ${C.br}`, borderRadius: 6, padding: "7px 9px" }}>
            <div style={{ fontSize: 9.5, fontFamily: M, color: C.t3, textTransform: "uppercase", letterSpacing: .4 }}>{k}</div>
            <div style={{ fontSize: 13, fontFamily: SR, color: k === "Materiality" ? (MAT_COL[v] || C.t1) : (k === "Exposure" || k === "Claim value") ? C.rd : C.t1 }}>{v}</div>
          </div>
        ))}
      </div>
      {enr.summary && <div style={{ fontSize: 12, color: C.t2, marginBottom: 6 }}>{enr.summary}</div>}
      {enr.suggestedAction && <div style={{ fontSize: 11.5, color: C.t3 }}><b style={{ color: C.cy }}>Next:</b> {enr.suggestedAction}</div>}
      {enr.keyDeadlines?.length > 0 && (
        <div style={{ marginTop: 6 }}>
          {enr.keyDeadlines.map((dd, i) => <div key={i} style={{ fontSize: 11, color: C.t3, fontFamily: M }}>⏱ {dd.date} — {dd.what}</div>)}
        </div>
      )}
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <button onClick={() => { /* demo: confirm into matter */ }} style={{ ...btn(C.gn, C.bg), padding: "6px 12px", fontSize: 11.5 }}>✓ Confirm &amp; save to matter</button>
        <button onClick={onRedo} style={{ ...btn("transparent", C.t3), padding: "6px 12px", fontSize: 11.5 }}>Redo</button>
      </div>
    </div>
  );
}
