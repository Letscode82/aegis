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
function StackedWaitWork({ workMs, waitMs }) {
  const total = Math.max(1, workMs + waitMs);
  const workPct = Math.round((workMs / total) * 100);
  const waitPct = 100 - workPct;
  return (
    <div>
      <div style={{ display: "flex", height: 26, borderRadius: 4, overflow: "hidden", border: `1px solid ${C.br}` }}>
        <div style={{ width: `${workPct}%`, background: C.gn, display: "flex", alignItems: "center", justifyContent: "center" }} title={`Hands-on work: ${fmtDur(workMs)}`}>
          {workPct >= 12 && <span style={{ fontSize: 9.5, fontFamily: M, color: C.bg, fontWeight: 700 }}>{workPct}%</span>}
        </div>
        <div style={{ width: `${waitPct}%`, background: C.rd, display: "flex", alignItems: "center", justifyContent: "center" }} title={`Queue / wait: ${fmtDur(waitMs)}`}>
          {waitPct >= 12 && <span style={{ fontSize: 9.5, fontFamily: M, color: C.bg, fontWeight: 700 }}>{waitPct}%</span>}
        </div>
      </div>
      <div style={{ display: "flex", gap: 16, marginTop: 8, fontSize: 10, fontFamily: M, color: C.t3 }}>
        <span><span style={{ display: "inline-block", width: 8, height: 8, background: C.gn, borderRadius: 2, marginRight: 5 }} />Hands-on work · {fmtDur(workMs)}</span>
        <span><span style={{ display: "inline-block", width: 8, height: 8, background: C.rd, borderRadius: 2, marginRight: 5 }} />Queue / waiting · {fmtDur(waitMs)}</span>
      </div>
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
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <div style={{ display: "flex", gap: 5 }}>
            {[7, 30, 90].map((h) => (
              <span key={h} onClick={() => setHorizon(h)} style={{ cursor: "pointer", fontSize: 10, fontFamily: M, padding: "4px 10px", borderRadius: 4, border: `1px solid ${horizon === h ? C.cy : C.br}`, color: horizon === h ? C.cy : C.t3, fontWeight: horizon === h ? 700 : 400 }}>{h}d</span>
            ))}
          </div>
          <div style={{ display: "flex", gap: 5 }}>
            <a href={`/api/intake/process-mining/scorecard?horizon=${horizon}&format=csv`} style={{ textDecoration: "none", fontSize: 10, fontFamily: M, padding: "4px 10px", borderRadius: 4, border: `1px solid ${C.br}`, color: C.t2 }} title="Department coaching scorecard (CSV)">⬇ CSV</a>
            <a href={`/api/intake/process-mining/scorecard?horizon=${horizon}&format=json`} target="_blank" rel="noreferrer" style={{ textDecoration: "none", fontSize: 10, fontFamily: M, padding: "4px 10px", borderRadius: 4, border: `1px solid ${C.br}`, color: C.t2 }} title="Department coaching scorecard (JSON)">⬇ JSON</a>
          </div>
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
            {d.effort && d.effort.loggedTickets > 0 && (
              <Tile k="Time in queue" v={`${Math.round(d.effort.waitRatio * 100)}%`} sub={`of cycle · ${d.effort.loggedTickets} w/ logged effort`} color={C.rd} />
            )}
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

          {d.effort && d.effort.loggedTickets > 0 && (
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 12 }}>
              <Panel title="Where the time goes — wait vs work" hint={`Ticket-level, across ${d.effort.loggedTickets} request${d.effort.loggedTickets === 1 ? "" : "s"} with logged effort`}>
                <StackedWaitWork workMs={d.effort.totalWorkMs} waitMs={d.effort.totalWaitMs} />
                <div style={{ marginTop: 10, fontSize: 10.5, fontFamily: M, color: C.t3 }}>
                  Median per request: {fmtDur(d.effort.medianWorkMs)} hands-on · {fmtDur(d.effort.medianWaitMs)} waiting
                </div>
              </Panel>
              <Panel title="Wait ratio by request type" hint="Share of cycle spent in queue — target the worst">
                {d.byType.filter((g) => g.medianWorkMs > 0 || g.waitRatio > 0).length === 0
                  ? <div style={{ fontSize: 11, color: C.t4 }}>No logged effort yet.</div>
                  : d.byType.map((g) => <Bar key={g.key} name={g.key} value={Math.round(g.waitRatio * 100)} max={100} right={`${Math.round(g.waitRatio * 100)}% queue`} color={C.rd} />)}
              </Panel>
            </div>
          )}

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

          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 12 }}>
            <Panel title="Workload — who's carrying what" hint="Open queue depth per assignee · capacity view, not a speed ranking">
              {(d.workload || []).length === 0 ? <div style={{ fontSize: 11, color: C.t4 }}>No assigned requests in range.</div> :
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 8.5, fontFamily: M, color: C.t4, letterSpacing: 1, textTransform: "uppercase", paddingBottom: 5, borderBottom: `1px solid ${C.br}` }}>
                    <span>Assignee</span><span>Open · total · median cycle</span>
                  </div>
                  {d.workload.slice(0, 10).map((w) => (
                    <div key={w.userId} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, padding: "5px 0", borderBottom: `1px solid ${C.br}22` }}>
                      <span style={{ color: C.t2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 150 }} title={w.name}>{w.name}</span>
                      <span style={{ fontFamily: M, color: C.t3 }}>
                        <span style={{ color: w.openCount >= 5 ? C.am : C.t2, fontWeight: 700 }}>{w.openCount}</span> open · {w.totalCount} · {fmtDur(w.medianCycleMs)}
                      </span>
                    </div>
                  ))}
                </>}
            </Panel>
            <Panel title="Department coaching scorecard" hint="Normalize by volume — a coaching signal, not a verdict. Export ↑">
              {(d.departmentScorecard || []).length === 0 ? <div style={{ fontSize: 11, color: C.t4 }}>No department data.</div> :
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "1.4fr .6fr .8fr .7fr .9fr", fontSize: 8.5, fontFamily: M, color: C.t4, letterSpacing: .5, textTransform: "uppercase", paddingBottom: 5, borderBottom: `1px solid ${C.br}`, gap: 4 }}>
                    <span>Dept</span><span style={{ textAlign: "right" }}>Vol</span><span style={{ textAlign: "right" }}>Cycle</span><span style={{ textAlign: "right" }}>Queue</span><span style={{ textAlign: "right" }}>Incompl.</span>
                  </div>
                  {d.departmentScorecard.map((r) => (
                    <div key={r.department} style={{ display: "grid", gridTemplateColumns: "1.4fr .6fr .8fr .7fr .9fr", fontSize: 11, padding: "5px 0", borderBottom: `1px solid ${C.br}22`, gap: 4, alignItems: "center" }}>
                      <span style={{ color: C.t2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={r.department}>{r.department}</span>
                      <span style={{ textAlign: "right", fontFamily: M, color: C.t3 }}>{r.volume}</span>
                      <span style={{ textAlign: "right", fontFamily: M, color: C.t3 }}>{fmtDur(r.medianCycleMs)}</span>
                      <span style={{ textAlign: "right", fontFamily: M, color: r.waitRatio >= 0.7 ? C.rd : C.t3 }}>{Math.round(r.waitRatio * 100)}%</span>
                      <span style={{ textAlign: "right", fontFamily: M, color: r.neededMoreInfoRate >= 0.5 ? C.am : C.t3 }}>{Math.round(r.neededMoreInfoRate * 100)}%</span>
                    </div>
                  ))}
                  <div style={{ fontSize: 9, fontFamily: M, color: C.t4, marginTop: 6 }}>“Incompl.” = share that needed a follow-up info request — a filed-incomplete signal.</div>
                </>}
            </Panel>
          </div>

          <div style={{ marginTop: 12, fontSize: 9.5, fontFamily: M, color: C.t4, lineHeight: 1.5 }}>
            Dwell time is mostly time-in-queue, not time-in-hand — read it as a process signal for coaching, not an individual performance score. Normalize by volume and complexity before acting. The wait-vs-work split is ticket-level and covers only requests with logged effort, so it reads the shape of the delay, not a timesheet. The workload view is capacity (who holds how much), not a speed ranking.
          </div>
        </>
      )}
    </div>
  );
}
