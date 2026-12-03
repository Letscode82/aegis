/**
 * Tracked Cases tab — the GC's saved litigation portfolio + dashboard.
 *
 * Renders from the saved tracked-cases store (localStorage) — cases synced
 * from eCourts once, then worked from here with no repeated API calls. Shows
 * a portfolio dashboard (upcoming hearings, stale / no-movement, disposed) and
 * opens each case's saved detail without re-fetching (a per-case Refresh is
 * user-initiated).
 */
import { useState, useCallback, useEffect } from "react";
import { C, M, SR } from "@aegis/ui";
import { fmtINR, fmtDate } from "../data/litigation-india.js";
import { getTracked, removeTracked, trackedDashboard, upcomingHearings, caseHealth, daysUntil } from "../data/tracked-cases.js";
import { CaseLookup, CaseDetail } from "./litigation-case-lookup.jsx";

const COL = { rd: C.rd, am: C.am, gn: C.gn, t4: C.t4, cy: C.cy, bl: C.bl };
const th = { padding: "9px 12px" };
const td = { padding: "9px 12px", verticalAlign: "top" };

function Tile({ label, val, sub, col, onClick, active }) {
  return (
    <div onClick={onClick} style={{ cursor: onClick ? "pointer" : "default", background: active ? `${col}14` : C.s1, border: `1px solid ${active ? col : C.br}`, borderRadius: 10, padding: "14px 16px", minWidth: 140, flex: "1 1 140px" }}>
      <div style={{ fontSize: 24, fontWeight: 700, fontFamily: SR, color: col || C.t1, lineHeight: 1 }}>{val}</div>
      <div style={{ fontSize: 10.5, fontFamily: M, color: C.t3, letterSpacing: .5, textTransform: "uppercase", marginTop: 4 }}>{label}</div>
      {sub && <div style={{ fontSize: 11, color: C.t4, marginTop: 2 }}>{sub}</div>}
    </div>
  );
}
function Chip({ children, col }) {
  return <span style={{ display: "inline-flex", padding: "2px 8px", borderRadius: 20, fontSize: 10.5, fontFamily: M, color: col || C.t2, border: `1px solid ${(col || C.t3)}55`, background: `${(col || C.t3)}14`, whiteSpace: "nowrap" }}>{children}</span>;
}

export function TrackedCasesTab() {
  const [cases, setCases] = useState([]);
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState(null); // saved case being viewed
  const refresh = useCallback(() => setCases(getTracked()), []);
  useEffect(() => { refresh(); }, [refresh]);

  const dash = trackedDashboard(cases);
  const upcoming = upcomingHearings(cases);
  const shown = filter === "all" ? cases : cases.filter((c) => caseHealth(c).key === filter);

  if (cases.length === 0) {
    return (
      <div>
        <div style={{ background: C.s1, border: `1px dashed ${C.br}`, borderRadius: 12, padding: "28px 24px", textAlign: "center", marginBottom: 18 }}>
          <div style={{ fontFamily: SR, fontSize: 18, color: C.t1, marginBottom: 6 }}>No cases tracked yet</div>
          <div style={{ fontSize: 13, color: C.t3, maxWidth: "60ch", margin: "0 auto 14px" }}>
            Search a company by party name below, open a case, and hit <b style={{ color: C.tl }}>+ Track this case</b>. It&apos;s saved here — the portfolio and dashboard run off the saved data, so eCourts is never re-queried for the same case.
          </div>
        </div>
        <CaseLookup />
      </div>
    );
  }

  return (
    <div>
      {/* Dashboard */}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
        <Tile label="Tracked cases" val={dash.total} col={C.bl} onClick={() => setFilter("all")} active={filter === "all"} />
        <Tile label="Hearing ≤ 7d" val={dash.hearing7} col={C.rd} onClick={() => setFilter("hearing7")} active={filter === "hearing7"} />
        <Tile label="Hearing ≤ 30d" val={dash.hearing30} col={C.am} onClick={() => setFilter("hearing30")} active={filter === "hearing30"} />
        <Tile label="Stale · no movement" val={dash.stale} sub="needs attention" col={dash.stale ? C.rd : C.gn} onClick={() => setFilter("stale")} active={filter === "stale"} />
        <Tile label="No next date" val={dash.nonext} col={dash.nonext ? C.am : C.gn} onClick={() => setFilter("nonext")} active={filter === "nonext"} />
        <Tile label="Disposed" val={dash.disposed} col={C.t4} onClick={() => setFilter("disposed")} active={filter === "disposed"} />
        {dash.withExposure > 0 && <Tile label="Tracked exposure" val={fmtINR(dash.totalExposure)} sub={`${dash.withExposure} enriched`} col={C.t1} />}
      </div>

      {/* Upcoming hearings strip */}
      {upcoming.length > 0 && (
        <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "12px 14px", marginBottom: 16 }}>
          <div style={{ fontFamily: M, fontSize: 10.5, letterSpacing: .6, color: C.t3, textTransform: "uppercase", marginBottom: 8 }}>Next hearings</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {upcoming.slice(0, 6).map((c) => {
              const col = c.days <= 7 ? C.rd : c.days <= 30 ? C.am : C.gn;
              return (
                <div key={c.cnr} onClick={() => setOpen(c)} style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <span style={{ fontFamily: SR, fontSize: 15, fontWeight: 700, color: col, minWidth: 46 }}>{c.days}d</span>
                  <span style={{ fontSize: 11, color: C.t4, fontFamily: M, minWidth: 80 }}>{fmtDate(c.nextHearing)}</span>
                  <span style={{ fontSize: 12.5, color: C.t1 }}>{c.parties || c.cnr}</span>
                  <span style={{ fontSize: 11, color: C.t3, fontFamily: M }}>· {(c.court || "").split(",")[0]}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tracked table */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
        <div style={{ fontFamily: M, fontSize: 11, letterSpacing: .8, color: C.t2, textTransform: "uppercase", fontWeight: 600 }}>Portfolio {filter !== "all" ? `· ${filter}` : ""} ({shown.length})</div>
        {filter !== "all" && <button onClick={() => setFilter("all")} style={{ padding: "4px 10px", background: "transparent", color: C.t3, border: `1px solid ${C.br}`, borderRadius: 6, fontSize: 11, fontFamily: M, cursor: "pointer" }}>clear filter</button>}
      </div>
      <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, overflow: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, minWidth: 880 }}>
          <thead><tr style={{ textAlign: "left", color: C.t3, fontFamily: M, fontSize: 9.5, letterSpacing: .5, textTransform: "uppercase", background: C.bg }}>
            <th style={th}>Parties / CNR</th><th style={th}>Court</th><th style={th}>Type</th><th style={th}>Stage</th><th style={th}>Next hearing</th><th style={th}>Last movement</th><th style={th}>Health</th><th style={th}></th>
          </tr></thead>
          <tbody>
            {shown.map((c) => {
              const h = caseHealth(c); const col = COL[h.col] || C.t3;
              const d = daysUntil(c.nextHearing);
              return (
                <tr key={c.cnr} style={{ borderTop: `1px solid ${C.br}` }}>
                  <td style={{ ...td, maxWidth: 300, cursor: "pointer" }} onClick={() => setOpen(c)}>
                    <div style={{ color: C.t1 }}>{c.parties || "(case)"}</div>
                    <div style={{ fontSize: 10, color: C.t4, fontFamily: M }}>{c.cnr}{c.enrichment?.exposureINR ? ` · exposure ${fmtINR(c.enrichment.exposureINR)}` : ""}</div>
                  </td>
                  <td style={{ ...td, color: C.t2, fontSize: 11 }}>{(c.court || "—").split(",")[0]}</td>
                  <td style={{ ...td, color: C.t3, fontSize: 11 }}>{c.caseType || "—"}</td>
                  <td style={{ ...td, color: C.t2, fontSize: 11 }}>{c.stage || "—"}</td>
                  <td style={{ ...td, whiteSpace: "nowrap" }}>{c.nextHearing ? <span style={{ color: d != null && d < 0 ? C.t4 : col }}>{fmtDate(c.nextHearing)}{d != null && d >= 0 ? ` · ${d}d` : ""}</span> : <span style={{ color: C.t4 }}>—</span>}</td>
                  <td style={{ ...td, color: C.t3, whiteSpace: "nowrap" }}>{c.lastMovement ? fmtDate(c.lastMovement) : "—"}</td>
                  <td style={td}><Chip col={col}>{h.label}</Chip></td>
                  <td style={td}><span onClick={() => { removeTracked(c.cnr); refresh(); }} title="Stop tracking" style={{ cursor: "pointer", color: C.t4, fontSize: 13 }}>✕</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div style={{ fontSize: 10.5, color: C.t4, fontFamily: M, marginTop: 8 }}>Saved locally — no eCourts call on open. "Stale" = no future hearing and no movement in 120+ days. Use ↻ Refresh inside a case to re-sync on demand.</div>

      {/* Add more */}
      <div style={{ marginTop: 20 }}>
        <div style={{ fontFamily: M, fontSize: 11, letterSpacing: .8, color: C.t2, textTransform: "uppercase", fontWeight: 600, marginBottom: 8 }}>+ Track more cases</div>
        <CaseLookup />
      </div>

      {open && <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "4px 16px 16px", marginTop: 16 }}>
        <CaseDetail detail={{ result: open, source: "live", needsFetch: false }} onClose={() => { setOpen(null); refresh(); }} onTracked={refresh} />
      </div>}
    </div>
  );
}
