import { useState, useRef } from "react";
import { C, F, M, SR } from "@aegis/ui";

// ── Bulk legacy contract import (CLM onboarding) ─────────────────────
//
// Drag in a folder of existing contracts (.txt / .docx / .pdf). Each file is
// uploaded to POST /api/contracts/import, which extracts the text, auto-
// abstracts metadata (title, type, parties, dates, value, governing law) and
// clauses/obligations, and creates a chain-sealed Contract. Processed one file
// at a time with live per-file status, so it stays within serverless limits.

const STATUS_OPTS = [["EXECUTED", "Executed (legacy book)"], ["ACTIVE", "Active"], ["DRAFT", "Draft"]];
const ORIGIN_OPTS = [["THIRD_PARTY", "Third-party paper"], ["OUR_PAPER", "Our paper"]];
const RISK_COLOR = { HIGH: C.rd, MEDIUM: C.am, LOW: C.gn, UNSCORED: C.t4 };
const money = (n, ccy) => {
  if (n == null) return null;
  const sym = ccy === "EUR" ? "€" : ccy === "GBP" ? "£" : ccy === "INR" ? "₹" : "$";
  return Math.abs(n) >= 1_000_000 ? `${sym}${(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1000 ? `${sym}${(n / 1e3).toFixed(0)}k` : `${sym}${n}`;
};
const readBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] || "");
  r.onerror = reject;
  r.readAsDataURL(file);
});

export function ImportContractsModal({ onClose, onImported }) {
  const [files, setFiles] = useState([]);
  const [status, setStatus] = useState("EXECUTED");
  const [origin, setOrigin] = useState("THIRD_PARTY");
  const [rows, setRows] = useState([]); // { name, state:'pending'|'ok'|'err', ... }
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef(null);

  const addFiles = (list) => {
    const picked = Array.from(list).filter((f) => /\.(txt|md|docx|pdf)$/i.test(f.name));
    setFiles((prev) => [...prev, ...picked].slice(0, 100));
  };

  const run = async () => {
    if (files.length === 0 || busy) return;
    setBusy(true); setDone(false);
    const out = [];
    for (const file of files) {
      const row = { name: file.name, state: "pending" };
      out.push(row); setRows([...out]);
      try {
        const dataBase64 = await readBase64(file);
        const r = await fetch("/api/contracts/import", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: file.name, mimeType: file.type || undefined, dataBase64, status, origin }),
        });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.error || `HTTP ${r.status}`);
        Object.assign(row, { state: "ok", title: d.title, type: d.type, clauseCount: d.clauseCount, obligationCount: d.obligationCount, riskBand: d.riskBand, value: d.value, currency: d.currency, counterpartyMatched: d.counterpartyMatched });
      } catch (e) {
        Object.assign(row, { state: "err", error: String(e.message || e) });
      }
      setRows([...out]);
    }
    setBusy(false); setDone(true);
  };

  const okCount = rows.filter((r) => r.state === "ok").length;
  const errCount = rows.filter((r) => r.state === "err").length;

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(4,7,15,.72)", zIndex: 1100, display: "flex", justifyContent: "center", alignItems: "flex-start", padding: "5vh 16px", overflowY: "auto" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ fontFamily: F, background: C.bg, border: `1px solid ${C.br}`, borderRadius: 8, width: "min(760px, 100%)" }}>
        <div style={{ padding: "14px 18px", borderBottom: `1px solid ${C.br}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: 10, fontFamily: M, letterSpacing: 2, color: C.bl, textTransform: "uppercase" }}>Repository</div>
            <div style={{ fontSize: 17, fontFamily: SR, color: C.t1 }}>Import existing contracts</div>
          </div>
          <div onClick={onClose} style={{ cursor: "pointer", fontSize: 10, fontFamily: M, color: C.t3, letterSpacing: 1 }}>✕ CLOSE</div>
        </div>

        <div style={{ padding: "14px 18px" }}>
          <div style={{ fontSize: 11, color: C.t3, marginBottom: 12, lineHeight: 1.5 }}>
            Drag in a folder of existing contracts. AEGIS auto-abstracts each one — <b style={{ color: C.t2 }}>type, parties, dates, value, governing law, clauses &amp; obligations</b> — into the repository and analytics. Supports <b style={{ color: C.t2 }}>.txt · .docx · .pdf</b>.
          </div>

          {!busy && !done && (
            <>
              <div style={{ display: "flex", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
                <div><div style={lbl}>Import as</div><select value={status} onChange={(e) => setStatus(e.target.value)} style={input}>{STATUS_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
                <div><div style={lbl}>Paper</div><select value={origin} onChange={(e) => setOrigin(e.target.value)} style={input}>{ORIGIN_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
              </div>

              <div
                onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}
                onClick={() => inputRef.current?.click()}
                style={{ border: `2px dashed ${drag ? C.bl : C.br}`, borderRadius: 8, padding: "26px 16px", textAlign: "center", cursor: "pointer", background: drag ? `${C.bl}11` : C.cd }}
              >
                <div style={{ fontSize: 13, color: C.t2 }}>Drop files here, or <b style={{ color: C.bl }}>browse</b></div>
                <div style={{ fontSize: 10, color: C.t4, fontFamily: M, marginTop: 4 }}>.txt · .docx · .pdf · up to 100 files</div>
                <input ref={inputRef} type="file" multiple accept=".txt,.md,.docx,.pdf" style={{ display: "none" }} onChange={(e) => addFiles(e.target.files)} />
              </div>

              {files.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 10, fontFamily: M, color: C.t3, marginBottom: 6 }}>{files.length} file{files.length === 1 ? "" : "s"} ready</div>
                  <div style={{ maxHeight: 160, overflowY: "auto", border: `1px solid ${C.br}`, borderRadius: 5 }}>
                    {files.map((f, i) => (
                      <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 10px", borderBottom: `1px solid ${C.br}22`, fontSize: 11 }}>
                        <span style={{ color: C.t2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{f.name}</span>
                        <span onClick={() => setFiles(files.filter((_, j) => j !== i))} style={{ cursor: "pointer", color: C.rd, fontFamily: M, fontSize: 10 }}>remove</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ display: "flex", gap: 8, marginTop: 14, justifyContent: "flex-end" }}>
                <button onClick={onClose} style={ghost(C.t3)}>Cancel</button>
                <button disabled={files.length === 0} onClick={run} style={{ ...btn(C.bl, "#fff"), opacity: files.length === 0 ? .5 : 1 }}>⇪ Import {files.length || ""}</button>
              </div>
            </>
          )}

          {(busy || done) && (
            <>
              <div style={{ fontSize: 11, fontFamily: M, color: C.t2, marginBottom: 8 }}>
                {busy ? `Importing… ${rows.length}/${files.length}` : `Done · ${okCount} imported${errCount ? ` · ${errCount} failed` : ""}`}
              </div>
              <div style={{ maxHeight: 320, overflowY: "auto", border: `1px solid ${C.br}`, borderRadius: 5 }}>
                {rows.map((r, i) => (
                  <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 10px", borderBottom: `1px solid ${C.br}22`, fontSize: 11 }}>
                    <span style={{ width: 16, flex: "none", color: r.state === "ok" ? C.gn : r.state === "err" ? C.rd : C.t4 }}>{r.state === "ok" ? "✓" : r.state === "err" ? "✗" : "…"}</span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ color: C.t1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.state === "ok" ? r.title : r.name}</div>
                      {r.state === "ok" && <div style={{ fontSize: 9.5, fontFamily: M, color: C.t4 }}>{r.type} · {r.clauseCount} clauses · {r.obligationCount} obligations{r.value != null ? ` · ${money(r.value, r.currency)}` : ""}{r.counterpartyMatched ? " · ✓ counterparty" : ""}</div>}
                      {r.state === "err" && <div style={{ fontSize: 9.5, fontFamily: M, color: C.rd }}>{r.error}</div>}
                    </div>
                    {r.state === "ok" && <span style={{ fontSize: 8.5, fontFamily: M, fontWeight: 700, color: RISK_COLOR[r.riskBand] || C.t4, border: `1px solid ${(RISK_COLOR[r.riskBand] || C.t4)}55`, borderRadius: 3, padding: "1px 6px" }}>{r.riskBand}</span>}
                  </div>
                ))}
              </div>
              {done && (
                <div style={{ display: "flex", gap: 8, marginTop: 14, justifyContent: "flex-end" }}>
                  <button onClick={() => { onImported?.(okCount); onClose(); }} style={btn(C.gn, C.bg)}>View in repository →</button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const lbl = { fontSize: 8.5, fontFamily: M, letterSpacing: .8, textTransform: "uppercase", color: C.t3, marginBottom: 3 };
const input = { background: C.bg, border: `1px solid ${C.br}`, borderRadius: 4, color: C.t1, fontFamily: F, fontSize: 11, padding: "6px 8px" };
const btn = (bg, fg) => ({ padding: "7px 14px", background: bg, color: fg, border: "none", borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: .8, fontWeight: 700, textTransform: "uppercase", cursor: "pointer" });
const ghost = (col) => ({ padding: "7px 14px", background: "transparent", color: col, border: `1px solid ${C.br}`, borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: .8, cursor: "pointer", textTransform: "uppercase" });
