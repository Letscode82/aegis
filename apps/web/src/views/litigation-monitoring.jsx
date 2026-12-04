/**
 * Live Monitoring tab — automated government-portal watchers.
 *
 * Polls the GST / e-way-bill / income-tax / MCA portals and surfaces a notice
 * the day it lands (reference, amount, reply-by) — the "never miss a notice,
 * even the ones nobody forwarded" layer. Detected notices carry the same
 * statutory reply-by clock as the inbound-notice board and can be promoted to
 * it. Renders from the build-time demo dataset; production is a
 * PortalMonitorClient over a GSP / NIC / income-tax API on a scheduled worker
 * (same mock→real pattern as the eCourts + M365 integrations).
 */
import { useState } from "react";
import { C, M, SR } from "@aegis/ui";
import { PORTAL_FEEDS, GST_PORTAL_NOTICES, INCOME_TAX_NOTICES, EWAY_BILLS, monitoringStats, fmtINR, fmtDate, daysUntil, urgency } from "../data/litigation-india.js";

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
function ReplyBy({ iso }) {
  const d = daysUntil(iso); const u = urgency(d, C);
  return <span style={{ whiteSpace: "nowrap" }}><span style={{ fontFamily: SR, fontWeight: 700, color: u.col }}>{fmtDate(iso)}</span> <span style={{ fontSize: 10.5, fontFamily: M, color: u.col }}>· {d < 0 ? `${Math.abs(d)}d overdue` : `${d}d`}</span></span>;
}

function NoticeRow({ n, onAdd, added }) {
  return (
    <div style={{ borderTop: `1px solid ${C.br}`, padding: "11px 0", display: "flex", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
      <div style={{ flex: 1, minWidth: 260 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, color: C.t1, fontWeight: 500 }}>{n.form}: {n.title}</span>
          {n.status === "new" && <Chip col={C.rd}>● new</Chip>}
        </div>
        <div style={{ fontSize: 11, color: C.t3, fontFamily: M, marginTop: 3 }}>Ref {n.ref} · issued {fmtDate(n.issued)}{n.reason ? ` · ${n.reason}` : ""}</div>
        <div style={{ fontSize: 11, color: C.t4, marginTop: 3 }}>Routed to {n.owner}</div>
      </div>
      <div style={{ textAlign: "right", minWidth: 150 }}>
        <div style={{ fontFamily: SR, fontSize: 14, color: C.t1 }}>{fmtINR(n.amountINR)}</div>
        <div style={{ fontSize: 10, fontFamily: M, color: C.t4, textTransform: "uppercase", letterSpacing: .6, marginTop: 4 }}>Reply by</div>
        <div><ReplyBy iso={n.replyBy} /></div>
        <button onClick={() => onAdd(n)} disabled={added} style={{ marginTop: 7, padding: "4px 11px", background: added ? "transparent" : C.tl, color: added ? C.gn : C.bg, border: added ? `1px solid ${C.gn}` : "none", borderRadius: 6, fontSize: 10.5, fontFamily: M, fontWeight: 700, cursor: added ? "default" : "pointer" }}>{added ? "✓ On board" : "→ Add to notices"}</button>
      </div>
    </div>
  );
}

export function LiveMonitoringTab() {
  const [checkedAt, setCheckedAt] = useState(PORTAL_FEEDS.find((f) => f.lastChecked)?.lastChecked || null);
  const [checking, setChecking] = useState(false);
  const [added, setAdded] = useState({});
  const s = monitoringStats();

  async function checkNow() {
    setChecking(true);
    await new Promise((r) => setTimeout(r, 700));
    setCheckedAt(new Date().toISOString());
    setChecking(false);
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 6 }}>
        <div>
          <div style={{ fontFamily: M, fontSize: 10.5, letterSpacing: 1.4, color: C.tl, textTransform: "uppercase" }}>Live monitoring · government portals</div>
          <div style={{ fontFamily: SR, fontSize: 22, fontWeight: 600, marginTop: 2 }}>A notice, seen the day it lands.</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <button onClick={checkNow} disabled={checking} style={{ padding: "7px 14px", background: checking ? C.s2 : C.tl, color: checking ? C.t3 : C.bg, border: "none", borderRadius: 7, fontFamily: M, fontSize: 12, fontWeight: 700, cursor: checking ? "default" : "pointer" }}>{checking ? "Checking…" : "⟳ Check portals now"}</button>
          <div style={{ fontSize: 10.5, color: C.t4, fontFamily: M, marginTop: 5 }}>{checkedAt ? `Last checked ${new Date(checkedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "—"}</div>
        </div>
      </div>
      <div style={{ fontSize: 12.5, color: C.t3, marginBottom: 18, maxWidth: "80ch" }}>
        AEGIS watches the GST, e-way-bill, income-tax and MCA portals for you and surfaces every new notice with its <b style={{ color: C.t2 }}>reference, amount and statutory reply-by</b> — no waiting for a notice to be forwarded from a plant or inbox.
      </div>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 18 }}>
        <Tile label="Portals connected" val={s.connected} col={C.gn} />
        <Tile label="New notices detected" val={s.newNotices} col={s.newNotices ? C.rd : C.gn} />
        <Tile label="Replies due ≤ 7d" val={s.gstDue} col={s.gstDue ? C.am : C.gn} />
        <Tile label="Unbooked e-way bills" val={s.unbooked} sub={fmtINR(s.unbookedValue)} col={s.unbooked ? C.am : C.gn} />
      </div>

      {/* Connected portals */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 20 }}>
        {PORTAL_FEEDS.map((f) => (
          <div key={f.id} title={f.coverage} style={{ background: C.s1, border: `1px solid ${f.status === "connected" ? C.gn : C.am}44`, borderRadius: 8, padding: "9px 12px", minWidth: 180, flex: "1 1 180px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <span style={{ color: f.status === "connected" ? C.gn : C.am }}>{f.status === "connected" ? "●" : "○"}</span>
              <span style={{ fontSize: 12, color: C.t1, fontWeight: 500 }}>{f.label}</span>
              {f.newCount > 0 && <span style={{ marginLeft: "auto", fontSize: 10, fontFamily: M, color: C.bg, background: C.rd, borderRadius: 10, padding: "1px 7px", fontWeight: 700 }}>{f.newCount} new</span>}
            </div>
            <div style={{ fontSize: 10, color: C.t4, fontFamily: M, marginTop: 4 }}>{f.scope} · {f.lastChecked ? `checked ${fmtDate(f.lastChecked)}` : "not connected"}</div>
          </div>
        ))}
      </div>

      {/* GST notices */}
      <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "14px 16px", marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 2 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: C.t1 }}>🔔 GST notices</span>
          <span style={{ fontSize: 11, color: C.t3, fontFamily: M }}>{GST_PORTAL_NOTICES.length} on the portal · {GST_PORTAL_NOTICES.filter((n) => n.status === "new").length} new</span>
          <Chip col={C.rd}>Action</Chip>
        </div>
        {GST_PORTAL_NOTICES.map((n) => <NoticeRow key={n.id} n={n} added={!!added[n.id]} onAdd={(x) => setAdded((a) => ({ ...a, [x.id]: true }))} />)}
      </div>

      {/* Income-tax notices */}
      <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "14px 16px", marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: C.t1 }}>🔔 Income-tax e-Proceedings</span>
          <span style={{ fontSize: 11, color: C.t3, fontFamily: M }}>{INCOME_TAX_NOTICES.length} new</span>
        </div>
        {INCOME_TAX_NOTICES.map((n) => <NoticeRow key={n.id} n={n} added={!!added[n.id]} onAdd={(x) => setAdded((a) => ({ ...a, [x.id]: true }))} />)}
      </div>

      {/* E-way bills */}
      <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "14px 16px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 2 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: C.t1 }}>🚚 E-way bills raised on us</span>
          <span style={{ fontSize: 11, color: C.t3, fontFamily: M }}>{EWAY_BILLS.length} recent · {s.unbooked} not booked</span>
          <Chip col={s.unbooked ? C.am : C.gn}>{s.unbooked ? "Review" : "OK"}</Chip>
        </div>
        <div style={{ fontSize: 10.5, color: C.t4, fontFamily: M, marginBottom: 4 }}>Movements billed to us by suppliers — unbooked ones may signal a missing invoice or a fraudulent e-way bill.</div>
        {EWAY_BILLS.map((b, i) => (
          <div key={i} style={{ borderTop: `1px solid ${C.br}`, padding: "8px 0", display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            <div>
              <div style={{ fontSize: 12.5, color: C.t1 }}>{b.supplier}</div>
              <div style={{ fontSize: 10.5, color: C.t4, fontFamily: M }}>{b.number} · {fmtDate(b.date)}</div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontFamily: SR, fontSize: 13, color: C.t1 }}>{fmtINR(b.amountINR)}</span>
              <Chip col={b.booked ? C.gn : C.am}>{b.booked ? "Booked" : "Not booked"}</Chip>
            </div>
          </div>
        ))}
      </div>

      <div style={{ fontSize: 10.5, color: C.t4, fontFamily: M, marginTop: 12, lineHeight: 1.6 }}>
        Demo data. Production connects your GSTINs / PAN / CIN to the live portals via a GST Suvidha Provider + the NIC e-way-bill and income-tax e-Proceedings APIs, polled on a schedule — detected notices flow straight to the inbound-notice board with their statutory clocks.
      </div>
    </div>
  );
}
