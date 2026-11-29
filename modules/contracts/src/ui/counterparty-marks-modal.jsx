import { useState, useRef } from "react";
import { C, F, M, SR } from "@aegis/ui";

// ── Counterparty marks analyzer (heavily-marked incoming paper) ──────
//
// Third-party drafts arrive full of the other side's tracked changes and
// margin comments. Drop the marked .docx here and AEGIS parses the OOXML
// revisions: it lists every insertion / deletion / comment (with author),
// reconstructs the accept-all ("clean") and reject-all ("original") views,
// and imports the clean version as a contract you can then review.

const readBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] || "");
  r.onerror = reject;
  r.readAsDataURL(file);
});
const btn = (fill, fg) => ({ padding: "7px 13px", background: fill, color: fg, border: `1px solid ${fill === "transparent" ? C.br : fill}`, borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: .8, fontWeight: 700, textTransform: "uppercase", cursor: "pointer" });

export function CounterpartyMarksModal({ onClose, onImported }) {
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef(null);

  const analyze = async (f) => {
    setFile(f); setResult(null); setErr(null); setBusy(true);
    try {
      const dataBase64 = await readBase64(f);
      const r = await fetch("/api/contracts/analyze-marks", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: f.name, mimeType: f.type || undefined, dataBase64 }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setResult(d);
    } catch (e) { setErr(String(e.message || e)); }
    finally { setBusy(false); }
  };

  const importClean = async () => {
    if (!file) return;
    setBusy(true); setErr(null);
    try {
      const dataBase64 = await readBase64(file);
      const r = await fetch("/api/contracts/import", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, mimeType: file.type || undefined, dataBase64, status: "DRAFT", origin: "THIRD_PARTY" }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || `HTTP ${r.status}`);
      onImported?.(d.contractId);
      onClose();
    } catch (e) { setErr(String(e.message || e)); }
    finally { setBusy(false); }
  };

  const ins = (result?.revisions || []).filter((r) => r.type === "insert");
  const del = (result?.revisions || []).filter((r) => r.type === "delete");

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(4,7,15,.72)", zIndex: 1100, display: "flex", justifyContent: "center", alignItems: "flex-start", padding: "5vh 16px", overflowY: "auto" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ fontFamily: F, background: C.bg, border: `1px solid ${C.br}`, borderRadius: 8, width: "min(820px, 100%)" }}>
        <div style={{ padding: "14px 18px", borderBottom: `1px solid ${C.br}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: 10, fontFamily: M, letterSpacing: 2, color: C.bl, textTransform: "uppercase" }}>Third-party paper</div>
            <div style={{ fontSize: 17, fontFamily: SR, color: C.t1 }}>Review counterparty marks</div>
          </div>
          <div onClick={onClose} style={{ cursor: "pointer", fontSize: 10, fontFamily: M, color: C.t3, letterSpacing: 1 }}>✕ CLOSE</div>
        </div>

        <div style={{ padding: "14px 18px" }}>
          <div style={{ fontSize: 11, color: C.t3, marginBottom: 12, lineHeight: 1.5 }}>
            Drop a <b style={{ color: C.t2 }}>marked-up Word document</b> — AEGIS parses the other side's tracked changes and comments, shows exactly what they changed, and imports the <b style={{ color: C.t2 }}>clean (accept-all)</b> version to review.
          </div>

          {err && <div style={{ color: C.rd, fontFamily: M, fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}

          {!result && (
            <div
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files[0]) analyze(e.dataTransfer.files[0]); }}
              onClick={() => inputRef.current?.click()}
              style={{ border: `2px dashed ${drag ? C.bl : C.br}`, borderRadius: 8, padding: "28px 16px", textAlign: "center", cursor: "pointer", background: drag ? `${C.bl}11` : C.cd }}
            >
              <div style={{ fontSize: 13, color: C.t2 }}>{busy ? "Analyzing…" : <>Drop a marked <b style={{ color: C.bl }}>.docx</b>, or browse</>}</div>
              <div style={{ fontSize: 10, color: C.t4, fontFamily: M, marginTop: 4 }}>Reads tracked changes &amp; comments from Word</div>
              <input ref={inputRef} type="file" accept=".docx" style={{ display: "none" }} onChange={(e) => e.target.files[0] && analyze(e.target.files[0])} />
            </div>
          )}

          {result && (
            <>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
                <div style={{ fontSize: 12, color: C.t1, fontFamily: M }}>{result.filename}</div>
                {result.hasMarks ? (
                  <div style={{ display: "flex", gap: 8, fontFamily: M, fontSize: 10 }}>
                    <span style={{ color: C.gn, border: `1px solid ${C.gn}55`, borderRadius: 4, padding: "2px 8px" }}>+{result.counts.insertions} inserted</span>
                    <span style={{ color: C.rd, border: `1px solid ${C.rd}55`, borderRadius: 4, padding: "2px 8px" }}>−{result.counts.deletions} deleted</span>
                    <span style={{ color: C.am, border: `1px solid ${C.am}55`, borderRadius: 4, padding: "2px 8px" }}>💬 {result.counts.comments} comments</span>
                  </div>
                ) : <span style={{ fontSize: 11, color: C.t3 }}>No tracked changes or comments — this is a clean document.</span>}
                <div style={{ flex: 1 }} />
                <button style={btn("transparent", C.t3)} onClick={() => { setResult(null); setFile(null); }}>↺ Another file</button>
                <button style={btn(C.bl, "#fff")} disabled={busy} onClick={importClean}>⇪ Import clean version</button>
              </div>

              {result.hasMarks && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  <div>
                    <div style={{ fontSize: 9, fontFamily: M, color: C.gn, letterSpacing: 1, marginBottom: 6 }}>THEIR INSERTIONS</div>
                    <div style={{ maxHeight: 280, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
                      {ins.length === 0 ? <div style={{ fontSize: 11, color: C.t4 }}>None.</div> : ins.map((r, i) => (
                        <div key={i} style={{ fontSize: 11, lineHeight: 1.45, padding: "6px 9px", background: `${C.gn}0e`, border: `1px solid ${C.gn}44`, borderRadius: 5 }}>
                          <ins style={{ textDecoration: "underline", textDecorationColor: C.gn, color: C.t1 }}>{r.text}</ins>
                          {r.author && <div style={{ fontSize: 8.5, fontFamily: M, color: C.t4, marginTop: 3 }}>{r.author}</div>}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 9, fontFamily: M, color: C.rd, letterSpacing: 1, marginBottom: 6 }}>THEIR DELETIONS</div>
                    <div style={{ maxHeight: 280, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
                      {del.length === 0 ? <div style={{ fontSize: 11, color: C.t4 }}>None.</div> : del.map((r, i) => (
                        <div key={i} style={{ fontSize: 11, lineHeight: 1.45, padding: "6px 9px", background: `${C.rd}0e`, border: `1px solid ${C.rd}44`, borderRadius: 5 }}>
                          <del style={{ textDecoration: "line-through", textDecorationColor: C.rd, color: C.t2 }}>{r.text}</del>
                          {r.author && <div style={{ fontSize: 8.5, fontFamily: M, color: C.t4, marginTop: 3 }}>{r.author}</div>}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {result.comments?.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 9, fontFamily: M, color: C.am, letterSpacing: 1, marginBottom: 6 }}>THEIR COMMENTS</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {result.comments.map((c, i) => (
                      <div key={i} style={{ fontSize: 11, lineHeight: 1.45, padding: "6px 9px", background: `${C.am}0e`, border: `1px solid ${C.am}44`, borderRadius: 5 }}>
                        <span style={{ color: C.t1 }}>{c.text}</span>
                        {c.author && <span style={{ fontSize: 8.5, fontFamily: M, color: C.t4, marginLeft: 6 }}>— {c.author}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ marginTop: 12, fontSize: 9.5, fontFamily: M, color: C.t4, lineHeight: 1.5 }}>
                Importing takes the <b style={{ color: C.t3 }}>accept-all</b> view (their changes applied) as the contract body — then run the Redline workspace to grade their marks against your playbook.
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
