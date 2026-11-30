import { useState, useEffect, useCallback } from "react";
import { C, F, M, SR } from "@aegis/ui";

// ── Time & Motion (process-mining) dashboard — the GC's "where does the time
// go" view. Reads /api/intake/process-mining (aggregation over the intake event
// log). Stage + request-type + department level; frames dwell as process signal
// (mostly queue time), not individual performance.

const fmtDur = (ms) => {
  if (!ms || ms < 0) return "—";
  const h = ms / 3_600_000;
  if (h < 1) return `${Math.round(ms / 60_000)}m`;
  if (h < 24) return `${h % 1 === 0 ? h : h.toFixed(1)}h`;
  const d = h / 24;
  return `${d < 10 ? d.toFixed(1) : Math.round(d)}d`;
};
const STAGE_LABEL = { new: "Intake", triage: "Triage", assigned: "Assignment", review: "Review", complete: "Complete" };
const label = (s) => STAGE_LABEL[s] || s.replace(/_/g, " ");

function Tile({ k, v, sub, color = C.t1 }) {
  return (
    <div style={{ background: C.cd, border: `1px solid ${C.br}`, borderRadius: 10, padding: 14, minWidth: 150, flex: "1 1 150px" }}>
      <div style={{ fontSize: 9, fontFamily: M, letterSpacing: 1.2, color: C.t3, textTransform: "uppercase" }}>{k}</div>
      <div style={{ fontSize: 24, fontFamily: SR, color, lineHeight: 1.1, marginTop: 4 }}>{v}</div>
      {sub != null && <div style={{ fontSize: 9.5, fontFamily: M, color: C.t4, marginTop: 3 }}>{sub}</div>}
    </div>
  );
}
function Bar({ name, value, max, right, color = C.cy }) {
  const w = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
      <div style={{ width: 120, fontSize: 11, fontFamily: M, color: C.t2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={name}>{name}</div>
      <div style={{ flex: 1, height: 14, background: C.s1, borderRadius: 3, overflow: "hidden" }}><div style={{ width: `${w}%`, height: "100%", background: color }} /></div>
      <div style={{ width: 64, textAlign: "right", fontSize: 10.5, fontFamily: M, color: C.t3 }}>{right}</div>
    </div>
  );
}
function Panel({ title, hint, children }) {
  return (
    <div style={{ background: C.cd, border: `1px solid ${C.br}`, borderRadius: 10, padding: 14, flex: "1 1 320px", minWidth: 300 }}>
      <div style={{ fontSize: 10, fontFamily: M, letterSpacing: 1.2, color: C.t2, textTransform: "uppercase", fontWeight: 600 }}>{title}</div>
      {hint && <div style={{ fontSize: 9, fontFamily: M, color: C.t4, marginTop: 2, marginBottom: 8 }}>{hint}</div>}
      <div style={{ marginTop: hint ? 0 : 10 }}>{children}</div>
    </div>
  );
}

export function OperationsTab() {
  const [horizon, setHorizon] = useState(30);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const r = await fetch(`/api/intake/process-mining?horizon=${horizon}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setData(await r.json());
    } catch (e) { setErr(String(e.message || e)); }
  }, [horizon]);
  useEffect(() => { load(); }, [load]);

  const d = data;
  const maxBottleneck = Math.max(1, ...(d?.bottlenecks || []).map((b) => b.totalMs));
  const maxType = Math.max(1, ...(d?.byType || []).map((g) => g.medianCycleMs));
  const maxDept = Math.max(1, ...(d?.byDepartment || []).map((g) => g.medianCycleMs));

  return (
    <div style={{ fontFamily: F, color: C.t1, padding: "4px 2px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 16, fontFamily: SR }}>Time &amp; Motion</div>
          <div style={{ fontSize: 11, color: C.t3 }}>Where requests spend time — stage, type, and department. Dwell is mostly queue time, not a performance score.</div>
        </div>
        <div style={{ display: "flex", gap: 5 }}>
          {[7, 30, 90].map((h) => (
            <span key={h} onClick={() => setHorizon(h)} style={{ cursor: "pointer", fontSize: 10, fontFamily: M, padding: "4px 10px", borderRadius: 4, border: `1px solid ${horizon === h ? C.cy : C.br}`, color: horizon === h ? C.cy : C.t3, fontWeight: horizon === h ? 700 : 400 }}>{h}d</span>
          ))}
        </div>
      </div>

      {err && <div style={{ color: C.rd, fontFamily: M, fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}
      {!d && !err && <div style={{ color: C.t3, fontSize: 12 }}>Loading…</div>}

      {d && (
        <>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
            <Tile k="Requests" v={d.totalTickets} sub={`last ${d.horizonDays} days`} />
            <Tile k="Median cycle time" v={fmtDur(d.cycleTime.medianMs)} sub={`p90 ${fmtDur(d.cycleTime.p90Ms)}`} color={C.cy} />
            <Tile k="Slowest stage" v={d.bottlenecks[0] ? label(d.bottlenecks[0].stage) : "—"} sub={d.bottlenecks[0] ? `${fmtDur(d.bottlenecks[0].totalMs)} total` : ""} color={C.am} />
            <Tile k="AI-triaged" v={`${Math.round((d.deflection.rate || 0) * 100)}%`} sub={`${d.deflection.aiTriaged} of ${d.deflection.total}`} color={C.gn} />
          </div>

          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <Panel title="Bottlenecks" hint="Stages ranked by total delay contributed">
              {d.bottlenecks.length === 0 ? <div style={{ fontSize: 11, color: C.t4 }}>No stage data yet.</div> :
                d.bottlenecks.map((b) => <Bar key={b.stage} name={label(b.stage)} value={b.totalMs} max={maxBottleneck} right={fmtDur(b.totalMs)} color={C.am} />)}
            </Panel>
            <Panel title="Per-stage dwell" hint="Median · p90 time spent in each stage">
              {d.byStage.length === 0 ? <div style={{ fontSize: 11, color: C.t4 }}>No stage data yet.</div> :
                d.byStage.map((s) => (
                  <div key={s.stage} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, padding: "4px 0", borderBottom: `1px solid ${C.br}22` }}>
                    <span style={{ color: C.t2 }}>{label(s.stage)}</span>
                    <span style={{ fontFamily: M, color: C.t3 }}>{fmtDur(s.medianMs)} · <span style={{ color: C.t4 }}>p90 {fmtDur(s.p90Ms)}</span> · {s.count}</span>
                  </div>
                ))}
            </Panel>
          </div>

          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 12 }}>
            <Panel title="By request type" hint="Median cycle time">
              {d.byType.length === 0 ? <div style={{ fontSize: 11, color: C.t4 }}>No data.</div> :
                d.byType.map((g) => <Bar key={g.key} name={g.key} value={g.medianCycleMs} max={maxType} right={`${fmtDur(g.medianCycleMs)} · ${g.count}`} color={C.cy} />)}
            </Panel>
            <Panel title="By requesting department" hint="Median cycle time — coaching signal, normalize by volume">
              {d.byDepartment.length === 0 ? <div style={{ fontSize: 11, color: C.t4 }}>No department data on these requests.</div> :
                d.byDepartment.map((g) => <Bar key={g.key} name={g.key} value={g.medianCycleMs} max={maxDept} right={`${fmtDur(g.medianCycleMs)} · ${g.count}`} color={C.pp || C.cy} />)}
            </Panel>
          </div>

          <div style={{ marginTop: 12, fontSize: 9.5, fontFamily: M, color: C.t4, lineHeight: 1.5 }}>
            Dwell time is mostly time-in-queue, not time-in-hand — read it as a process signal for coaching, not an individual performance score. Normalize by volume and complexity before acting.
          </div>
        </>
      )}
    </div>
  );
}
