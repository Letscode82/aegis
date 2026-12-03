/**
 * Counsel & Spend tab — outside-counsel management for the GC command center.
 *
 * Closes the two biggest operational gaps vs incumbents (Provakil/Legistify/
 * Komlit): (1) matter budget vs actual + invoice approval (e-billing), and
 * (2) counsel performance analytics (win-rate, avg disposal, cost per matter)
 * on top of our existing responsiveness scorecard. Feeds the Ind AS 37 accrual
 * picture. Renders from the build-time demo dataset.
 */
import { useState, useMemo } from "react";
import { C, M, SR } from "@aegis/ui";
import { litigationSpend, counselPerformance, INVOICES, LITIGATION_MATTERS, fmtINR } from "../data/litigation-india.js";

const th = { padding: "9px 12px" };
const td = { padding: "9px 12px", verticalAlign: "top" };
const matterTitle = (id) => (LITIGATION_MATTERS.find((m) => m.id === id)?.title) || id;

function Tile({ label, val, sub, col }) {
  return (
    <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "14px 16px", minWidth: 150, flex: "1 1 150px" }}>
      <div style={{ fontSize: 24, fontWeight: 700, fontFamily: SR, color: col || C.t1, lineHeight: 1 }}>{val}</div>
      <div style={{ fontSize: 10.5, fontFamily: M, color: C.t3, letterSpacing: .5, textTransform: "uppercase", marginTop: 4 }}>{label}</div>
      {sub && <div style={{ fontSize: 11, color: C.t4, marginTop: 2 }}>{sub}</div>}
    </div>
  );
}
function Chip({ children, col }) {
  return <span style={{ display: "inline-flex", padding: "2px 8px", borderRadius: 20, fontSize: 10.5, fontFamily: M, color: col || C.t2, border: `1px solid ${(col || C.t3)}55`, background: `${(col || C.t3)}14`, whiteSpace: "nowrap" }}>{children}</span>;
}
function SectionTitle({ children }) {
  return <div style={{ fontFamily: M, fontSize: 11, letterSpacing: .8, color: C.t2, textTransform: "uppercase", fontWeight: 600, margin: "4px 0 10px" }}>{children}</div>;
}

const STATUS_COL = { pending: C.am, approved: C.bl, paid: C.gn };

export function CounselSpendTab() {
  const spend = useMemo(() => litigationSpend(), []);
  const perf = useMemo(() => counselPerformance(), []);
  const [invStatus, setInvStatus] = useState(() => Object.fromEntries(INVOICES.map((i) => [i.id, i.status])));
  const setStatus = (id, s) => setInvStatus((x) => ({ ...x, [id]: s }));
  const pending = INVOICES.filter((i) => invStatus[i.id] === "pending");
  const pendingVal = pending.reduce((a, i) => a + i.amountINR, 0);

  return (
    <div>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 18 }}>
        <Tile label="Total budget" val={fmtINR(spend.totalBudget)} col={C.bl} />
        <Tile label="Billed" val={fmtINR(spend.totalBilled)} sub={`${Math.round((spend.totalBilled / spend.totalBudget) * 100)}% of budget`} col={C.t1} />
        <Tile label="Paid" val={fmtINR(spend.totalPaid)} col={C.gn} />
        <Tile label="Over budget" val={spend.overBudget} sub="matters" col={spend.overBudget ? C.rd : C.gn} />
        <Tile label="Pending approval" val={fmtINR(pendingVal)} sub={`${pending.length} invoice(s)`} col={pending.length ? C.am : C.gn} />
      </div>
      <div style={{ fontSize: 12, color: C.t3, marginBottom: 16, maxWidth: "82ch" }}>
        Outside-counsel <b style={{ color: C.t2 }}>budget vs actual</b>, <b style={{ color: C.t2 }}>invoice approval</b>, and <b style={{ color: C.t2 }}>panel performance</b> — the operational layer a GC runs on. Over-budget matters feed the Ind AS 37 accrual view.
      </div>

      {/* Budget vs actual */}
      <SectionTitle>Matter budget vs actual</SectionTitle>
      <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, overflow: "auto", marginBottom: 20 }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, minWidth: 760 }}>
          <thead><tr style={{ textAlign: "left", color: C.t3, fontFamily: M, fontSize: 9.5, letterSpacing: .5, textTransform: "uppercase", background: C.bg }}>
            <th style={th}>Matter</th><th style={th}>Firm</th><th style={th}>Budget</th><th style={th}>Billed</th><th style={th}>Utilization</th><th style={th}>Variance</th>
          </tr></thead>
          <tbody>
            {spend.rows.map((r) => {
              const pct = Math.min(140, Math.round(r.utilization * 100));
              const col = r.overrun ? C.rd : pct > 85 ? C.am : C.gn;
              return (
                <tr key={r.id} style={{ borderTop: `1px solid ${C.br}` }}>
                  <td style={{ ...td, color: C.t1, maxWidth: 300 }}>{r.title}</td>
                  <td style={{ ...td, color: C.t3, fontSize: 11 }}>{r.firm}</td>
                  <td style={{ ...td, fontFamily: SR }}>{fmtINR(r.budget)}</td>
                  <td style={{ ...td, fontFamily: SR, color: r.overrun ? C.rd : C.t1 }}>{fmtINR(r.billed)}</td>
                  <td style={td}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <div style={{ width: 90, height: 7, background: C.bg, borderRadius: 4, overflow: "hidden" }}>
                        <div style={{ width: `${Math.min(100, pct)}%`, height: "100%", background: col }} />
                      </div>
                      <span style={{ fontSize: 11, color: col, fontFamily: M }}>{pct}%</span>
                      {r.overrun && <Chip col={C.rd}>over</Chip>}
                    </div>
                  </td>
                  <td style={{ ...td, fontFamily: SR, color: r.variance < 0 ? C.rd : C.gn }}>{r.variance < 0 ? "−" : ""}{fmtINR(Math.abs(r.variance))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Invoices */}
      <SectionTitle>Invoices &amp; approvals</SectionTitle>
      <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, overflow: "auto", marginBottom: 20 }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, minWidth: 760 }}>
          <thead><tr style={{ textAlign: "left", color: C.t3, fontFamily: M, fontSize: 9.5, letterSpacing: .5, textTransform: "uppercase", background: C.bg }}>
            <th style={th}>Invoice</th><th style={th}>Firm</th><th style={th}>Matter</th><th style={th}>Period</th><th style={th}>Amount</th><th style={th}>Status</th><th style={th}>Action</th>
          </tr></thead>
          <tbody>
            {INVOICES.map((i) => {
              const st = invStatus[i.id];
              return (
                <tr key={i.id} style={{ borderTop: `1px solid ${C.br}` }}>
                  <td style={{ ...td, fontFamily: M, color: C.t2, fontSize: 11 }}>{i.id}</td>
                  <td style={{ ...td, color: C.t1 }}>{i.firm}</td>
                  <td style={{ ...td, color: C.t3, fontSize: 11, maxWidth: 220 }}>{matterTitle(i.matterId)}</td>
                  <td style={{ ...td, color: C.t3 }}>{i.period}</td>
                  <td style={{ ...td, fontFamily: SR }}>{fmtINR(i.amountINR)}{i.flags?.includes("over-budget") && <Chip col={C.rd}> over-budget</Chip>}</td>
                  <td style={td}><Chip col={STATUS_COL[st]}>{st}</Chip></td>
                  <td style={td}>
                    {st === "pending" ? (
                      <div style={{ display: "flex", gap: 6 }}>
                        <button onClick={() => setStatus(i.id, "approved")} style={{ padding: "3px 9px", background: "transparent", color: C.gn, border: `1px solid ${C.gn}66`, borderRadius: 5, fontSize: 10, fontFamily: M, fontWeight: 700, cursor: "pointer" }}>✓ Approve</button>
                        <button onClick={() => setStatus(i.id, "rejected")} style={{ padding: "3px 9px", background: "transparent", color: C.rd, border: `1px solid ${C.rd}66`, borderRadius: 5, fontSize: 10, fontFamily: M, fontWeight: 700, cursor: "pointer" }}>✕ Reject</button>
                      </div>
                    ) : <span style={{ fontSize: 10.5, color: C.t4, fontFamily: M }}>{st}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Performance */}
      <SectionTitle>Outside-counsel performance · panel ranking</SectionTitle>
      <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, overflow: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, minWidth: 820 }}>
          <thead><tr style={{ textAlign: "left", color: C.t3, fontFamily: M, fontSize: 9.5, letterSpacing: .5, textTransform: "uppercase", background: C.bg }}>
            <th style={th}>Firm</th><th style={th}>Matters</th><th style={th}>Win rate</th><th style={th}>W/L/S</th><th style={th}>Avg disposal</th><th style={th}>Cost / matter</th><th style={th}>Responsiveness</th><th style={th}>Rating</th>
          </tr></thead>
          <tbody>
            {perf.map((f) => {
              const wr = f.winRate != null ? Math.round(f.winRate * 100) : null;
              const wrCol = wr == null ? C.t4 : wr >= 70 ? C.gn : wr >= 55 ? C.am : C.rd;
              const rCol = f.responsiveness === "high" ? C.gn : f.responsiveness === "medium" ? C.am : C.rd;
              return (
                <tr key={f.firm} style={{ borderTop: `1px solid ${C.br}` }}>
                  <td style={{ ...td, color: C.t1, fontWeight: 500 }}>{f.firm}</td>
                  <td style={td}>{f.matters}</td>
                  <td style={td}><span style={{ fontFamily: SR, fontSize: 15, color: wrCol, fontWeight: 700 }}>{wr != null ? `${wr}%` : "—"}</span></td>
                  <td style={{ ...td, fontFamily: M, fontSize: 11, color: C.t3 }}>{f.won}/{f.lost}/{f.settled}</td>
                  <td style={{ ...td, color: C.t2 }}>{f.avgDisposalDays}d</td>
                  <td style={{ ...td, fontFamily: SR }}>{fmtINR(f.costPerMatter)}</td>
                  <td style={td}><Chip col={rCol}>{f.responsiveness}</Chip></td>
                  <td style={{ ...td, color: C.am, fontFamily: SR }}>★ {f.satisfaction}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div style={{ fontSize: 10.5, color: C.t4, fontFamily: M, marginTop: 8 }}>Win rate counts settlements at half-weight. Panel sorted by win rate; use cost/matter + disposal speed to rationalize the panel.</div>
    </div>
  );
}
