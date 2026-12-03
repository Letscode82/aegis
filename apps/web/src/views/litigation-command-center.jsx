/**
 * Litigation & Notices — GC Command Center (India).
 *
 * One pane for the three things a listed-company GC must never miss:
 *   • Portfolio & hearings — every live matter, next date, limitation-at-risk.
 *   • Inbound notices — statutory reply-by countdown + mandatory dual routing
 *     (internal owner AND external counsel) + escalation.
 *   • GC dashboard — exposure by forum/BU, outside-counsel scorecard, and the
 *     SEBI LODR Reg 30 disclosure radar (materiality + related-matter
 *     aggregation).
 *
 * Renders from the build-time India demo dataset (litigation-india.js) so the
 * surface is live on onelegal.si with no DB dependency. Persistence is the
 * documented follow-on; the data shapes here are the contract.
 */
import { useState, useMemo } from "react";
import { C, F, M, SR } from "@aegis/ui";
import {
  LITIGATION_MATTERS, INBOUND_NOTICES, STATUTORY_WINDOWS,
  statutoryWindow, replyByFor, daysUntil, fmtDate, fmtINR, urgency,
  portfolioStats, hearingCalendar, disclosureRadar, counselScorecard,
  contingentLiability, PROVISION_LABEL,
  COURT_SOURCES, runCourtSync, IP_ENFORCEMENT,
  RESPONSE_PLAYBOOKS, playbookStats,
} from "../data/litigation-india.js";

const MATERIALITY_COL = { material: C.rd, watch: C.am, immaterial: C.t4 };

function Tile({ label, val, sub, col }) {
  return (
    <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "14px 16px", minWidth: 150, flex: "1 1 150px" }}>
      <div style={{ fontSize: 26, fontWeight: 700, fontFamily: SR, color: col || C.t1, fontVariantNumeric: "tabular-nums", lineHeight: 1 }}>{val}</div>
      <div style={{ fontSize: 10.5, fontFamily: M, color: C.t3, letterSpacing: .5, textTransform: "uppercase", marginTop: 4 }}>{label}</div>
      {sub && <div style={{ fontSize: 11, color: C.t4, marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

function Chip({ children, col }) {
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 20, fontSize: 10.5, fontFamily: M, color: col || C.t2, border: `1px solid ${(col || C.t3)}55`, background: `${(col || C.t3)}14`, whiteSpace: "nowrap" }}>{children}</span>;
}

function Countdown({ iso, basis }) {
  const d = daysUntil(iso);
  const u = urgency(d, C);
  return (
    <span title={basis || ""} style={{ whiteSpace: "nowrap" }}>
      <span style={{ fontFamily: SR, fontWeight: 700, fontSize: 15, color: u.col }}>{d < 0 ? `${Math.abs(d)}d` : `${d}d`}</span>
      <span style={{ fontSize: 10.5, fontFamily: M, color: u.col, marginLeft: 5 }}>{d < 0 ? "OVERDUE" : "left"}</span>
    </span>
  );
}

// ── Portfolio & Hearings ─────────────────────────────────────────────
function PortfolioTab({ matters }) {
  const [forum, setForum] = useState("ALL");
  const [sync, setSync] = useState(null);
  const [syncing, setSyncing] = useState(false);
  async function doSync() {
    setSyncing(true);
    await new Promise((r) => setTimeout(r, 650)); // the feel of a network sync
    setSync(runCourtSync(matters));
    setSyncing(false);
  }
  const cal = useMemo(() => hearingCalendar(matters), [matters]);
  const atRisk = matters.filter((m) => { const d = daysUntil(m.limitationDate); return d != null && d <= 7; });
  const forums = ["ALL", ...Array.from(new Set(matters.map((m) => m.forumType)))];
  const rows = forum === "ALL" ? matters : matters.filter((m) => m.forumType === forum);

  return (
    <div>
      <CourtSyncBar sync={sync} syncing={syncing} onSync={doSync} />
      <CnrLookup />
      {atRisk.length > 0 && (
        <div style={{ background: `${C.rd}12`, border: `1px solid ${C.rd}55`, borderRadius: 10, padding: "12px 16px", marginBottom: 18 }}>
          <div style={{ fontFamily: M, fontSize: 11, letterSpacing: .8, color: C.rd, textTransform: "uppercase", fontWeight: 700, marginBottom: 8 }}>⚠ Limitation / filing deadlines at risk ({atRisk.length})</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {atRisk.map((m) => (
              <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <Countdown iso={m.limitationDate} basis={m.limitationNote} />
                <span style={{ fontSize: 12.5, color: C.t1 }}>{m.title}</span>
                <span style={{ fontSize: 11, color: C.t3, fontFamily: M }}>· {m.limitationNote}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 18 }}>
        <section>
          <SectionTitle>Hearing calendar · next dates</SectionTitle>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 20 }}>
            {cal.slice(0, 6).map((m) => {
              const u = urgency(m.days, C);
              return (
                <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 14, background: C.s1, border: `1px solid ${C.br}`, borderLeft: `3px solid ${u.col}`, borderRadius: 8, padding: "10px 14px" }}>
                  <div style={{ textAlign: "center", minWidth: 58 }}>
                    <div style={{ fontFamily: SR, fontSize: 18, fontWeight: 700, color: u.col, lineHeight: 1 }}>{m.days}d</div>
                    <div style={{ fontSize: 9.5, fontFamily: M, color: C.t4 }}>{fmtDate(m.nextHearing).replace(/,.*/, "")}</div>
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, color: C.t1, fontWeight: 500 }}>{m.title}</div>
                    <div style={{ fontSize: 11, color: C.t3, fontFamily: M, marginTop: 2 }}>{m.forum} · {m.stage} · {m.ownerName}</div>
                  </div>
                  <Chip col={C.tl}>{m.firmName}</Chip>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
        <SectionTitle noMargin>Matter portfolio · {rows.length}</SectionTitle>
        <select value={forum} onChange={(e) => setForum(e.target.value)} style={selStyle}>
          {forums.map((f) => <option key={f} value={f}>{f === "ALL" ? "All forums" : f}</option>)}
        </select>
      </div>
      <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, overflow: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, minWidth: 860 }}>
          <thead>
            <tr style={{ textAlign: "left", color: C.t3, fontFamily: M, fontSize: 9.5, letterSpacing: .5, textTransform: "uppercase", background: C.bg }}>
              <th style={th}>CNR / Matter</th><th style={th}>Forum</th><th style={th}>Next date</th>
              <th style={th}>Limitation</th><th style={th}>Exposure</th><th style={th}>Owner · Firm</th><th style={th}>Mat.</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const hd = urgency(daysUntil(m.nextHearing), C);
              return (
                <tr key={m.id} style={{ borderTop: `1px solid ${C.br}` }}>
                  <td style={{ ...td, maxWidth: 320 }}>
                    <div style={{ color: C.t1, fontWeight: 500 }}>{m.title}</div>
                    <div style={{ fontSize: 10.5, color: C.t4, fontFamily: M, marginTop: 2 }}>{m.cnr} · {m.matterType} · {m.stage}</div>
                  </td>
                  <td style={{ ...td, color: C.t2, fontFamily: M, fontSize: 11 }}>{m.forum}</td>
                  <td style={{ ...td, whiteSpace: "nowrap" }}><span style={{ color: hd.col, fontWeight: 600 }}>{fmtDate(m.nextHearing)}</span><div style={{ fontSize: 10, color: hd.col, fontFamily: M }}>{hd.label}</div></td>
                  <td style={{ ...td, whiteSpace: "nowrap" }}>{m.limitationDate ? <Countdown iso={m.limitationDate} basis={m.limitationNote} /> : <span style={{ color: C.t4 }}>—</span>}</td>
                  <td style={{ ...td, fontFamily: SR, color: C.t1, whiteSpace: "nowrap" }}>{fmtINR(m.exposureINR)}</td>
                  <td style={{ ...td, color: C.t2, fontSize: 11 }}>{m.ownerName}<div style={{ color: C.t4, fontFamily: M, fontSize: 10 }}>{m.firmName}</div></td>
                  <td style={td}><Chip col={MATERIALITY_COL[m.materiality]}>{m.materiality}</Chip></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Inbound Notices ──────────────────────────────────────────────────
function NoticesTab({ notices, onLog, onFieldCapture }) {
  const [loc, setLoc] = useState("ALL");
  const [ov, setOv] = useState({});       // per-notice status overrides (demo-session)
  const [drill, setDrill] = useState(null);
  const [draftFor, setDraftFor] = useState(null);
  const applyOv = (n) => ({ ...n, ...(ov[n.id] || {}) });
  const all = useMemo(() => notices.map((n) => applyOv({ ...n, replyBy: replyByFor(n), days: daysUntil(replyByFor(n)) }))
    .sort((a, b) => a.days - b.days), [notices, ov]); // eslint-disable-line react-hooks/exhaustive-deps
  const locations = ["ALL", ...Array.from(new Set(all.map((n) => n.affectedEntity).filter((x) => x && x !== "—")))];
  const enriched = loc === "ALL" ? all : all.filter((n) => n.affectedEntity === loc);
  const overdue = enriched.filter((n) => n.days < 0).length;
  const due7 = enriched.filter((n) => n.days >= 0 && n.days <= 7).length;

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <Tile label="Overdue" val={overdue} col={C.rd} />
          <Tile label="Due ≤ 7d" val={due7} col={C.am} />
          <Tile label="Tracked" val={enriched.length} col={C.bl} />
          <Tile label="Escalated" val={enriched.filter((n) => n.escalated).length} col={C.pp} />
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <select value={loc} onChange={(e) => setLoc(e.target.value)} style={selStyle}>
            {locations.map((l) => <option key={l} value={l}>{l === "ALL" ? "All locations" : l}</option>)}
          </select>
          <button onClick={onFieldCapture} style={{ ...primaryBtn, background: "transparent", color: C.cy, border: `1px solid ${C.cy}` }}>📱 Field capture</button>
          <button onClick={onLog} style={primaryBtn}>+ Log inbound notice</button>
        </div>
      </div>

      <div style={{ fontSize: 12, color: C.t3, marginBottom: 14, maxWidth: "80ch" }}>
        Every inbound notice carries a <b style={{ color: C.t2 }}>statutory reply-by clock</b> and is <b style={{ color: C.t2 }}>dual-routed</b> to the internal business owner <i>and</i> external counsel — no single-inbox failure. The countdown is computed from the notice type's named Indian statute.
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {enriched.map((n) => {
          const w = statutoryWindow(n.type);
          const u = urgency(n.days, C);
          return (
            <div key={n.id} onClick={() => setDrill(n)} style={{ cursor: "pointer", background: C.s1, border: `1px solid ${C.br}`, borderLeft: `3px solid ${u.col}`, borderRadius: 10, padding: "14px 16px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
                <div style={{ flex: 1, minWidth: 260 }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 4 }}>
                    <Chip col={C.tl}>{w.label}</Chip>
                    <span style={{ fontSize: 10.5, fontFamily: M, color: C.t4 }}>{n.ref}</span>
                    {n.escalated && <Chip col={C.pp}>⚠ escalated</Chip>}
                    {n.capturedViaMobile && <Chip col={C.cy}>📱 field-captured</Chip>}
                    {n.promotedMatterId && <Chip col={C.em}>→ matter opened</Chip>}
                  </div>
                  <div style={{ fontSize: 13.5, color: C.t1, fontWeight: 500 }}>{n.subject}</div>
                  <div style={{ fontSize: 11.5, color: C.t3, fontFamily: M, marginTop: 3 }}>From {n.issuer} · {n.forum} · received {fmtDate(n.receivedDate)}</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                    <Chip col={C.bl}>⬤ internal: {n.internalOwner}</Chip>
                    <Chip col={n.externalCounsel.includes("Pending") ? C.am : C.cy}>⚖ counsel: {n.externalCounsel}</Chip>
                    {n.exposureINR > 0 && <Chip col={C.t2}>exposure {fmtINR(n.exposureINR)}</Chip>}
                    <Chip col={C.t3}>{n.affectedEntity}</Chip>
                  </div>
                </div>
                <div style={{ textAlign: "right", minWidth: 150 }}>
                  <div style={{ fontSize: 9.5, fontFamily: M, color: C.t4, textTransform: "uppercase", letterSpacing: .8 }}>Reply by</div>
                  <div style={{ fontSize: 13, color: u.col, fontWeight: 600 }}>{fmtDate(n.replyBy)}</div>
                  <div style={{ marginTop: 4 }}><Countdown iso={n.replyBy} basis={w.basis} /></div>
                  <div style={{ fontSize: 10, color: C.t4, fontFamily: M, marginTop: 6, maxWidth: 190 }}>{w.basis}</div>
                  <div style={{ fontSize: 10.5, color: C.t3, marginTop: 6 }}>stage: {n.stage}</div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {drill && <NoticeDrillModal
        notice={drill}
        onClose={() => setDrill(null)}
        onDraft={() => { setDraftFor(drill); setDrill(null); }}
        onAct={(patch) => { setOv((x) => ({ ...x, [drill.id]: { ...(x[drill.id] || {}), ...patch } })); setDrill((d) => d ? { ...d, ...patch } : d); }}
      />}
      {draftFor && <DraftResponseModal
        playbook={{ title: `Response — ${statutoryWindow(draftFor.type).label}`, body: NOTICE_REPLY_TEMPLATE }}
        presetContext={`Inbound notice ${draftFor.ref} from ${draftFor.issuer} (${draftFor.forum}). Subject: ${draftFor.subject}. Affected: ${draftFor.affectedEntity}. Statutory basis: ${statutoryWindow(draftFor.type).basis}.`}
        onClose={() => setDraftFor(null)} />}
    </div>
  );
}

const NOTICE_REPLY_TEMPLATE = "Without admission of liability, the Company acknowledges receipt of your notice and is examining the matter. The contents are denied save as expressly admitted. The Company reserves all rights and contentions. A substantive response will be provided within the statutory timeline. {{next}}";

function NoticeDrillModal({ notice, onClose, onDraft, onAct }) {
  const w = statutoryWindow(notice.type);
  const replyBy = replyByFor(notice);
  const rows = [
    ["Reference", notice.ref], ["Type", w.label], ["Issuer", notice.issuer], ["Forum", notice.forum],
    ["Received", fmtDate(notice.receivedDate)], ["Reply by", `${fmtDate(replyBy)} · ${daysUntil(replyBy)}d`],
    ["Statutory basis", w.basis], ["Internal owner", notice.internalOwner], ["External counsel", notice.externalCounsel],
    ["Affected entity", notice.affectedEntity], ["Exposure", notice.exposureINR > 0 ? fmtINR(notice.exposureINR) : "—"], ["Stage", notice.stage],
  ];
  return (
    <div onClick={onClose} style={modalScrim}>
      <div onClick={(e) => e.stopPropagation()} style={{ ...modalBox, width: "min(720px,100%)" }}>
        <div style={{ fontFamily: SR, fontSize: 17, fontWeight: 600, marginBottom: 2 }}>{notice.subject}</div>
        <div style={{ fontSize: 11, color: C.t4, fontFamily: M, marginBottom: 12 }}>Chain-sealed · dual-routed · every action audited</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          {notice.escalated && <Chip col={C.pp}>⚠ escalated</Chip>}
          {notice.capturedViaMobile && <Chip col={C.cy}>📱 field-captured</Chip>}
          {notice.promotedMatterId && <Chip col={C.em}>→ matter opened</Chip>}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 1, marginBottom: 14 }}>
          {rows.map(([k, v]) => (
            <div key={k} style={{ display: "flex", gap: 12, padding: "6px 0", borderBottom: `1px solid ${C.br}` }}>
              <span style={{ fontSize: 10.5, fontFamily: M, color: C.t3, textTransform: "uppercase", letterSpacing: .5, minWidth: 130 }}>{k}</span>
              <span style={{ fontSize: 12.5, color: C.t1 }}>{v || "—"}</span>
            </div>
          ))}
        </div>
        <div style={{ fontSize: 10, fontFamily: M, color: C.t3, textTransform: "uppercase", letterSpacing: .6, marginBottom: 8 }}>Actions</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button onClick={onDraft} style={{ ...primaryBtn, background: C.pp }}>✦ Draft response</button>
          <button onClick={() => onAct({ stage: "Responded" })} style={ghostBtn}>✓ Mark responded</button>
          {!notice.escalated && <button onClick={() => onAct({ escalated: true })} style={{ ...ghostBtn, color: C.rd, borderColor: `${C.rd}66` }}>↑ Escalate</button>}
          {!notice.promotedMatterId && <button onClick={() => onAct({ promotedMatterId: `m-${Date.now()}`, stage: "Matter opened" })} style={{ ...ghostBtn, color: C.em, borderColor: `${C.em}66` }}>→ Promote to matter</button>}
          <button onClick={onClose} style={ghostBtn}>Close</button>
        </div>
      </div>
    </div>
  );
}

// ── GC Dashboard & SEBI Radar ────────────────────────────────────────
function DashboardTab({ matters }) {
  const stats = useMemo(() => portfolioStats(matters, INBOUND_NOTICES), [matters]);
  const radar = useMemo(() => disclosureRadar(matters), [matters]);
  const scorecard = useMemo(() => counselScorecard(matters), [matters]);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 18 }}>
      {/* SEBI disclosure radar */}
      <section style={{ gridColumn: "1 / -1" }}>
        <SectionTitle>SEBI LODR Reg 30 · disclosure radar</SectionTitle>
        <div style={{ background: radar.triggered ? `${C.rd}10` : `${C.gn}10`, border: `1px solid ${radar.triggered ? C.rd : C.gn}55`, borderRadius: 10, padding: "14px 16px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: radar.triggered ? 12 : 0, flexWrap: "wrap" }}>
            <span style={{ fontFamily: SR, fontSize: 16, fontWeight: 700, color: radar.triggered ? C.rd : C.gn }}>
              {radar.triggered ? "⚠ Disclosure trigger crossed" : "✓ Within materiality threshold"}
            </span>
            <span style={{ fontSize: 11.5, color: C.t3, fontFamily: M }}>threshold {fmtINR(radar.threshold)} (board-approved materiality policy)</span>
          </div>
          {radar.individuallyMaterial.length > 0 && (
            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 10.5, fontFamily: M, color: C.t3, textTransform: "uppercase", letterSpacing: .6, marginBottom: 6 }}>Individually material</div>
              {radar.individuallyMaterial.map((m) => (
                <div key={m.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "4px 0", flexWrap: "wrap" }}>
                  <span style={{ fontFamily: SR, color: C.t1, minWidth: 90 }}>{fmtINR(m.exposureINR)}</span>
                  <span style={{ fontSize: 12.5, color: C.t2 }}>{m.title}</span>
                </div>
              ))}
            </div>
          )}
          {radar.aggregated.length > 0 && (
            <div>
              <div style={{ fontSize: 10.5, fontFamily: M, color: C.t3, textTransform: "uppercase", letterSpacing: .6, marginBottom: 6 }}>Aggregated related matters (the trap incumbents miss)</div>
              {radar.aggregated.map((g) => (
                <div key={g.group} style={{ padding: "4px 0" }}>
                  <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ fontFamily: SR, color: C.rd, minWidth: 90, fontWeight: 700 }}>{fmtINR(g.total)}</span>
                    <span style={{ fontSize: 12.5, color: C.t1 }}>“{g.group}” group · {g.matters.length} related matters aggregate past threshold</span>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div style={{ fontSize: 11, color: C.t4, fontFamily: M, marginTop: 10 }}>One-click material-litigation schedule for the exchange filing / DRHP is generated from this set.</div>
        </div>
      </section>

      {/* Exposure by forum */}
      <section>
        <SectionTitle>Exposure &amp; mix</SectionTitle>
        <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "14px 16px" }}>
          <div style={{ fontFamily: SR, fontSize: 28, fontWeight: 700, color: C.t1 }}>{fmtINR(stats.totalExposure)}</div>
          <div style={{ fontSize: 11, fontFamily: M, color: C.t3, marginBottom: 12 }}>total tracked exposure · {stats.liveMatters} live matters</div>
          <BarList rows={stats.byForum} total={stats.liveMatters} col={C.bl} />
        </div>
      </section>

      {/* By business unit */}
      <section>
        <SectionTitle>By business unit</SectionTitle>
        <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "14px 16px" }}>
          <BarList rows={stats.byBU} total={stats.liveMatters} col={C.pp} />
        </div>
      </section>

      {/* Outside-counsel scorecard */}
      <section style={{ gridColumn: "1 / -1" }}>
        <SectionTitle>Outside-counsel scorecard · responsiveness</SectionTitle>
        <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, overflow: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, minWidth: 620 }}>
            <thead><tr style={{ textAlign: "left", color: C.t3, fontFamily: M, fontSize: 9.5, letterSpacing: .5, textTransform: "uppercase", background: C.bg }}>
              <th style={th}>Firm</th><th style={th}>Partner(s)</th><th style={th}>Matters</th><th style={th}>Exposure</th><th style={th}>Last update</th><th style={th}>Responsiveness</th>
            </tr></thead>
            <tbody>
              {scorecard.map((f) => {
                const col = f.responsiveness === "high" ? C.gn : f.responsiveness === "medium" ? C.am : C.rd;
                return (
                  <tr key={f.firm} style={{ borderTop: `1px solid ${C.br}` }}>
                    <td style={{ ...td, color: C.t1, fontWeight: 500 }}>{f.firm}</td>
                    <td style={{ ...td, color: C.t3, fontSize: 11 }}>{f.partners.join(", ") || "—"}</td>
                    <td style={td}>{f.matters}</td>
                    <td style={{ ...td, fontFamily: SR }}>{fmtINR(f.exposure)}</td>
                    <td style={{ ...td, color: C.t2 }}>{f.lastUpdateDays === Infinity ? "—" : `${f.lastUpdateDays}d ago`}</td>
                    <td style={td}><Chip col={col}>{f.responsiveness}</Chip></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function BarList({ rows, col }) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      {rows.map(([label, n]) => (
        <div key={label} style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 11.5, color: C.t2, minWidth: 110, fontFamily: M }}>{label}</span>
          <div style={{ flex: 1, height: 8, background: C.bg, borderRadius: 4, overflow: "hidden" }}>
            <div style={{ width: `${(n / max) * 100}%`, height: "100%", background: col, borderRadius: 4 }} />
          </div>
          <span style={{ fontSize: 11.5, color: C.t3, fontFamily: SR, minWidth: 22, textAlign: "right" }}>{n}</span>
        </div>
      ))}
    </div>
  );
}

// ── Audit · Contingent Liability (Ind AS 37) ─────────────────────────
function ContingentLiabilityTab({ matters }) {
  const cl = useMemo(() => contingentLiability(matters), [matters]);
  const [bucket, setBucket] = useState("ALL");
  const BUCKETS = [
    { key: "probable", col: C.rd, note: "outflow likely → reserve recognised" },
    { key: "possible", col: C.am, note: "disclosed as contingent liability" },
    { key: "remote", col: C.t4, note: "neither provided nor disclosed" },
  ];
  const rows = bucket === "ALL" ? cl.rows : cl.rows.filter((r) => r.bucket === bucket);

  return (
    <div>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 18 }}>
        <Tile label="Provision recognised" val={fmtINR(cl.totalProvision)} sub="probable · balance-sheet reserve" col={C.rd} />
        <Tile label="Contingent liability disclosed" val={fmtINR(cl.contingentDisclosed)} sub="possible + unprovided probable" col={C.am} />
        <Tile label="Disputes assessed" val={cl.rows.length} col={C.bl} />
      </div>

      <div style={{ fontSize: 12, color: C.t3, marginBottom: 14, maxWidth: "82ch" }}>
        Every dispute is classified <b style={{ color: C.rd }}>Probable</b> / <b style={{ color: C.am }}>Possible</b> / <b style={{ color: C.t4 }}>Remote</b> (Ind AS 37) — the input the board, the statutory auditor and the quarterly SEBI disclosure all need. Probable matters carry a recognised reserve; possible matters are disclosed as contingent liabilities; remote matters are neither.
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 12, marginBottom: 18 }}>
        {BUCKETS.map((b) => {
          const d = cl.buckets[b.key];
          return (
            <button key={b.key} onClick={() => setBucket(bucket === b.key ? "ALL" : b.key)} style={{
              textAlign: "left", cursor: "pointer", background: bucket === b.key ? `${b.col}14` : C.s1,
              border: `1px solid ${bucket === b.key ? b.col : C.br}`, borderLeft: `3px solid ${b.col}`, borderRadius: 10, padding: "12px 14px",
            }}>
              <div style={{ fontFamily: M, fontSize: 11, letterSpacing: .6, textTransform: "uppercase", color: b.col, fontWeight: 700 }}>{b.key}</div>
              <div style={{ fontFamily: SR, fontSize: 20, fontWeight: 700, color: C.t1, marginTop: 4 }}>{fmtINR(d.exposure)}</div>
              <div style={{ fontSize: 10.5, color: C.t3, marginTop: 2 }}>{d.matters.length} matters · {b.note}</div>
              {b.key === "probable" && <div style={{ fontSize: 10.5, color: C.rd, fontFamily: M, marginTop: 3 }}>reserve {fmtINR(d.provision)}</div>}
            </button>
          );
        })}
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
        <SectionTitle noMargin>Contingent-liability schedule {bucket !== "ALL" ? `· ${bucket}` : ""}</SectionTitle>
        <span style={{ fontSize: 11, color: C.t4, fontFamily: M }}>one-click export for the audit / SEBI filing</span>
      </div>
      <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, overflow: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, minWidth: 760 }}>
          <thead><tr style={{ textAlign: "left", color: C.t3, fontFamily: M, fontSize: 9.5, letterSpacing: .5, textTransform: "uppercase", background: C.bg }}>
            <th style={th}>Matter</th><th style={th}>Forum</th><th style={th}>Exposure</th><th style={th}>Classification</th><th style={th}>Provision</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => {
              const col = r.bucket === "probable" ? C.rd : r.bucket === "possible" ? C.am : C.t4;
              return (
                <tr key={r.id} style={{ borderTop: `1px solid ${C.br}` }}>
                  <td style={{ ...td, maxWidth: 300 }}><div style={{ color: C.t1 }}>{r.title}</div><div style={{ fontSize: 10, color: C.t4, fontFamily: M }}>{r.cnr}</div></td>
                  <td style={{ ...td, color: C.t2, fontSize: 11, fontFamily: M }}>{r.forum}</td>
                  <td style={{ ...td, fontFamily: SR, whiteSpace: "nowrap" }}>{fmtINR(r.exposure)}</td>
                  <td style={td}><Chip col={col}>{PROVISION_LABEL[r.bucket]}</Chip></td>
                  <td style={{ ...td, fontFamily: SR, color: r.provisionAmount ? C.rd : C.t4, whiteSpace: "nowrap" }}>{r.provisionAmount ? fmtINR(r.provisionAmount) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Log inbound notice modal (deterministic statutory compute) ───────
function LogNoticeModal({ onClose, onCreate, fieldCapture }) {
  const [issuer, setIssuer] = useState("");
  const [subject, setSubject] = useState("");
  const [type, setType] = useState("S138_NI_ACT");
  const [received, setReceived] = useState(new Date().toISOString().slice(0, 10));
  const [exposure, setExposure] = useState("");
  const [owner, setOwner] = useState("");
  const [counsel, setCounsel] = useState("");
  const [err, setErr] = useState("");
  const [paste, setPaste] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [aiNote, setAiNote] = useState(null); // {reasoning, confidence, degraded, explicit}

  const w = statutoryWindow(type);
  const replyBy = new Date(new Date(received).getTime() + w.days * 86_400_000).toISOString();

  async function analyze() {
    if (paste.trim().length < 20) { setErr("Paste the notice text first (a couple of lines)."); return; }
    setAnalyzing(true); setErr(""); setAiNote(null);
    try {
      const r = await fetch("/api/litigation/extract-notice", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: paste }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || "Extraction failed");
      const x = d.extracted;
      if (STATUTORY_WINDOWS[x.noticeType]) setType(x.noticeType);
      if (x.issuer) setIssuer(x.issuer);
      if (x.subject) setSubject(x.subject);
      if (x.receivedDate) setReceived(x.receivedDate);
      if (x.exposureINR) setExposure(String(x.exposureINR));
      if (x.suggestedInternalOwner) setOwner(x.suggestedInternalOwner);
      if (x.suggestedCounsel && !x.suggestedCounsel.includes("Pending")) setCounsel(x.suggestedCounsel);
      setAiNote({ reasoning: x.reasoning, confidence: x.confidence, degraded: d.degraded, explicit: d.explicitDatesFound || [] });
    } catch (e) { setErr(String(e?.message || e)); } finally { setAnalyzing(false); }
  }

  function submit() {
    if (!subject.trim()) { setErr("A subject is required."); return; }
    if (!owner.trim() || !counsel.trim()) { setErr("Dual routing is mandatory — set both an internal owner and external counsel."); return; }
    onCreate({
      id: `n-new-${Date.now()}`, ref: `NTC-2026-${String(Math.floor(Math.random() * 9000) + 1000)}`,
      type, issuer: issuer || "Unspecified issuer", subject,
      forum: w.label, receivedDate: new Date(received).toISOString(),
      exposureINR: Number(exposure.replace(/[^0-9]/g, "")) || 0,
      businessUnit: "—", affectedEntity: "—", internalOwner: owner, externalCounsel: counsel,
      routing: "both", stage: "Logged", escalated: daysUntil(replyBy) <= 7, promotedMatterId: null,
    });
  }

  return (
    <div onClick={onClose} style={modalScrim}>
      <div onClick={(e) => e.stopPropagation()} style={modalBox}>
        <div style={{ fontFamily: SR, fontSize: 18, fontWeight: 600, marginBottom: 4 }}>{fieldCapture ? "📱 Field capture — inbound notice" : "Log inbound notice"}</div>
        {fieldCapture && <div style={{ fontSize: 11.5, color: C.cy, fontFamily: M, background: `${C.cy}10`, border: `1px solid ${C.cy}44`, borderRadius: 7, padding: "8px 10px", marginBottom: 10 }}>A plant or sales head snapped a photo of an inspector's notice (Weights &amp; Measures, FSSAI, pollution). Paste the text below → AI reads it → it reaches GC triage with a live statutory clock.</div>}
        <div style={{ fontSize: 11.5, color: C.t3, marginBottom: 14 }}>Paste the notice and let AI read it, or fill the fields below. Either way the statutory reply-by clock is computed from the named Indian statute, and dual routing (internal owner + external counsel) is enforced.</div>

        <div style={{ border: `1px solid ${C.pp}44`, background: `${C.pp}0c`, borderRadius: 9, padding: "11px 12px", marginBottom: 14 }}>
          <label style={{ ...lbl, color: C.pp }}>✦ Paste notice text → extract with AI</label>
          <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={4} placeholder="Paste the body of the inbound notice (e.g. a §138 demand, a GST DRC-01, a SEBI show-cause)…" style={{ ...inp, marginBottom: 8, fontFamily: M, fontSize: 12, resize: "vertical" }} />
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <button onClick={analyze} disabled={analyzing} style={{ padding: "7px 14px", background: analyzing ? C.s2 : C.pp, color: analyzing ? C.t3 : C.bg, border: "none", borderRadius: 7, fontFamily: F, fontSize: 12.5, fontWeight: 600, cursor: analyzing ? "default" : "pointer" }}>{analyzing ? "Reading…" : "✦ Analyze with AI"}</button>
            {aiNote && (
              <span style={{ fontSize: 11, color: aiNote.degraded ? C.am : C.gn, fontFamily: M }}>
                {aiNote.degraded ? "deterministic fallback (no model key)" : `extracted${typeof aiNote.confidence === "number" ? ` · ${Math.round(aiNote.confidence * 100)}% conf` : ""}`}
              </span>
            )}
          </div>
          {aiNote?.reasoning && <div style={{ fontSize: 11, color: C.t3, marginTop: 7 }}>{aiNote.reasoning}</div>}
          {aiNote?.explicit?.length > 0 && <div style={{ fontSize: 10.5, color: C.cy, fontFamily: M, marginTop: 5 }}>Explicit date(s) in text (deterministic check): {aiNote.explicit.join(" · ")}</div>}
          <div style={{ fontSize: 10, color: C.t4, fontFamily: M, marginTop: 7 }}>AI proposes the fields; it never sets the deadline — the reply-by is computed from the statute. Confirm / edit below before tracking.</div>
        </div>

        <label style={lbl}>Notice type</label>
        <select value={type} onChange={(e) => setType(e.target.value)} style={inp}>
          {Object.entries(STATUTORY_WINDOWS).map(([k, v]) => <option key={k} value={k}>{v.label} — {v.days}d</option>)}
        </select>
        <div style={{ background: `${C.tl}12`, border: `1px solid ${C.tl}44`, borderRadius: 8, padding: "9px 12px", margin: "0 0 12px" }}>
          <div style={{ fontSize: 11, fontFamily: M, color: C.tl }}>{w.basis}</div>
          <div style={{ fontSize: 12, color: C.t2, marginTop: 4 }}>Reply by <b style={{ color: C.t1 }}>{fmtDate(replyBy)}</b> · <span style={{ color: urgency(daysUntil(replyBy), C).col }}>{daysUntil(replyBy)} days</span></div>
        </div>
        <label style={lbl}>Subject</label>
        <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Statutory demand — dishonour of cheque no. 004512" style={inp} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div><label style={lbl}>Issuer</label><input value={issuer} onChange={(e) => setIssuer(e.target.value)} placeholder="e.g. CGST Mumbai" style={inp} /></div>
          <div><label style={lbl}>Received date</label><input type="date" value={received} onChange={(e) => setReceived(e.target.value)} style={inp} /></div>
          <div><label style={lbl}>Exposure (₹)</label><input value={exposure} onChange={(e) => setExposure(e.target.value)} placeholder="e.g. 11500000" style={inp} /></div>
          <div />
          <div><label style={lbl}>Internal owner *</label><input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="e.g. Vikram Shah (Finance)" style={inp} /></div>
          <div><label style={lbl}>External counsel *</label><input value={counsel} onChange={(e) => setCounsel(e.target.value)} placeholder="e.g. L&S — R. Subramaniam" style={inp} /></div>
        </div>
        {err && <div style={{ color: "#f87171", fontSize: 12.5, marginBottom: 10 }}>{err}</div>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 4 }}>
          <button onClick={onClose} style={ghostBtn}>Cancel</button>
          <button onClick={submit} style={primaryBtn}>Track notice</button>
        </div>
      </div>
    </div>
  );
}

// ── Live CNR lookup (real eCourts aggregator, server-side) ───────────
function CnrLookup() {
  const [cnr, setCnr] = useState("");
  const [res, setRes] = useState(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  async function lookup() {
    const q = cnr.trim();
    if (!q) { setErr("Enter a CNR number."); return; }
    setLoading(true); setErr(""); setRes(null);
    try {
      const r = await fetch(`/api/litigation/cnr-lookup?cnr=${encodeURIComponent(q)}`);
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || "Lookup failed");
      setRes(d);
    } catch (e) { setErr(String(e?.message || e)); } finally { setLoading(false); }
  }
  const live = res?.source === "live";
  const r = res?.result;
  return (
    <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "12px 14px", marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontFamily: M, fontSize: 10.5, letterSpacing: .6, color: C.t3, textTransform: "uppercase" }}>🔎 Live CNR lookup</span>
        <input value={cnr} onChange={(e) => setCnr(e.target.value)} onKeyDown={(e) => e.key === "Enter" && lookup()} placeholder="e.g. DLCT01-004512-2026"
          style={{ flex: 1, minWidth: 220, padding: "7px 10px", background: C.bg, border: `1px solid ${C.br}`, borderRadius: 7, color: C.t1, fontFamily: M, fontSize: 12.5 }} />
        <button onClick={lookup} disabled={loading} style={{ padding: "7px 14px", background: loading ? C.s2 : C.tl, color: loading ? C.t3 : C.bg, border: "none", borderRadius: 7, fontFamily: F, fontSize: 12, fontWeight: 600, cursor: loading ? "default" : "pointer", whiteSpace: "nowrap" }}>{loading ? "Looking up…" : "Fetch case status"}</button>
      </div>
      {err && <div style={{ color: "#f87171", fontSize: 12, marginTop: 8 }}>{err}</div>}
      {res && (
        <div style={{ marginTop: 10, borderTop: `1px solid ${C.br}`, paddingTop: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
            <Chip col={live ? C.gn : C.am}>{live ? "● LIVE · eCourts" : "demo data"}</Chip>
            <span style={{ fontFamily: M, fontSize: 10.5, color: C.t4 }}>{r?.cnr}</span>
            {!live && res.configured === false && <span style={{ fontSize: 10.5, color: C.t4, fontFamily: M }}>— set ECOURTS_API_KEY to go live</span>}
          </div>
          {r?.title || r?.court || r?.stage || r?.nextHearing ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {[["Case", r.title], ["Court", r.court], ["Stage", r.stage], ["Next hearing", r.nextHearing ? fmtDate(r.nextHearing) : null], ["Parties", r.parties]].filter(([, v]) => v).map(([k, v]) => (
                <div key={k} style={{ display: "flex", gap: 10, padding: "4px 0" }}>
                  <span style={{ fontSize: 10.5, fontFamily: M, color: C.t3, textTransform: "uppercase", letterSpacing: .5, minWidth: 100 }}>{k}</span>
                  <span style={{ fontSize: 12.5, color: C.t1 }}>{v}</span>
                </div>
              ))}
              {r.orders?.length > 0 && (
                <div style={{ marginTop: 6 }}>
                  <div style={{ fontSize: 10, fontFamily: M, color: C.t3, textTransform: "uppercase", marginBottom: 4 }}>Orders</div>
                  {r.orders.map((o, i) => <div key={i} style={{ fontSize: 11.5, color: C.t2 }}><span style={{ fontFamily: M, color: C.cy }}>{o.date}</span> {o.summary}</div>)}
                </div>
              )}
            </div>
          ) : <div style={{ fontSize: 12, color: C.t3 }}>No case found for that CNR on the feed.</div>}
        </div>
      )}
    </div>
  );
}

// ── Court-data sync bar (portfolio) ──────────────────────────────────
function CourtSyncBar({ sync, syncing, onSync }) {
  return (
    <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "12px 14px", marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 7, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontFamily: M, fontSize: 10.5, letterSpacing: .6, color: C.t3, textTransform: "uppercase" }}>Court-data feeds</span>
          {COURT_SOURCES.map((src) => (
            <span key={src.id} title={src.coverage} style={{ fontSize: 10, fontFamily: M, padding: "2px 7px", borderRadius: 5, border: `1px solid ${(src.status === "connected" ? C.gn : C.am)}55`, color: src.status === "connected" ? C.gn : C.am, background: `${(src.status === "connected" ? C.gn : C.am)}10` }}>
              {src.status === "connected" ? "●" : "○"} {src.label}
            </span>
          ))}
        </div>
        <button onClick={onSync} disabled={syncing} style={{ padding: "7px 14px", background: syncing ? C.s2 : C.tl, color: syncing ? C.t3 : C.bg, border: "none", borderRadius: 7, fontFamily: F, fontSize: 12, fontWeight: 600, cursor: syncing ? "default" : "pointer", whiteSpace: "nowrap" }}>{syncing ? "Syncing…" : "⟳ Sync cause lists"}</button>
      </div>
      {sync && (
        <div style={{ marginTop: 10, borderTop: `1px solid ${C.br}`, paddingTop: 10 }}>
          <div style={{ fontSize: 11.5, color: C.gn, fontFamily: M }}>✓ Synced {sync.sourcesPolled} feeds · {sync.updatedDates.length} hearing date(s) updated · {sync.newOrders.length} new order(s) pulled</div>
          {sync.newOrders.length > 0 && (
            <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 5 }}>
              {sync.newOrders.map((o) => (
                <div key={o.id} style={{ fontSize: 11.5, color: C.t2 }}>
                  <span style={{ fontFamily: M, color: C.cy }}>{o.kind}</span> · {o.forum} — {o.summary}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── IP Enforcement & brand protection ────────────────────────────────
const IP_STATUS_COL = { Removed: C.gn, "In progress": C.am, Escalated: C.rd, "Counter-noticed": C.am, Executed: C.gn, Scheduled: C.cy, "Order obtained": C.gn, "Interim granted": C.gn, Drafting: C.am };
function IPEnforcementTab() {
  const [actions, setActions] = useState(IP_ENFORCEMENT.actions);
  const [takedowns, setTakedowns] = useState(IP_ENFORCEMENT.takedowns);
  const [raids, setRaids] = useState(IP_ENFORCEMENT.raids);
  const [addMode, setAddMode] = useState(null); // "takedown" | "raid" | "action"
  const [drill, setDrill] = useState(null);      // { type, item }

  const removed = takedowns.filter((t) => t.status === "Removed");
  const open = takedowns.filter((t) => t.status !== "Removed");
  const avg = removed.length
    ? Math.round(removed.reduce((a, t) => a + (t.resolvedAt && t.requestedAt ? (new Date(t.resolvedAt) - new Date(t.requestedAt)) / 86_400_000 : 2), 0) / removed.length)
    : null;

  function setTakedownStatus(id, status) {
    setTakedowns((xs) => xs.map((t) => t.id === id ? { ...t, status, resolvedAt: status === "Removed" ? new Date().toISOString() : t.resolvedAt } : t));
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 18 }}>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <Tile label="Enforcement actions" val={actions.length} col={C.bl} />
          <Tile label="Takedowns removed" val={`${removed.length}/${takedowns.length}`} col={C.gn} />
          <Tile label="Open takedowns" val={open.length} col={open.length ? C.am : C.gn} />
          <Tile label="Avg removal" val={avg != null ? `${avg}d` : "—"} col={C.cy} />
          <Tile label="Raids" val={raids.length} col={C.pp} />
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button onClick={() => setAddMode("takedown")} style={primaryBtn}>+ Report counterfeit</button>
          <button onClick={() => setAddMode("raid")} style={{ ...primaryBtn, background: "transparent", color: C.pp, border: `1px solid ${C.pp}` }}>+ Log raid</button>
          <button onClick={() => setAddMode("action")} style={{ ...primaryBtn, background: "transparent", color: C.tl, border: `1px solid ${C.tl}` }}>+ Enforcement action</button>
        </div>
      </div>
      <div style={{ fontSize: 12, color: C.t3, marginBottom: 16, maxWidth: "82ch" }}>
        Rapid brand protection: <b style={{ color: C.t2 }}>John Doe / dynamic injunctions</b>, <b style={{ color: C.t2 }}>e-commerce takedowns</b> of counterfeit listings, <b style={{ color: C.t2 }}>social-media defamation</b> removals (IT Rules 2021), and <b style={{ color: C.t2 }}>raid tracking</b> under court-appointed commissioners. <span style={{ color: C.t4 }}>Click any row for detail.</span>
      </div>

      <SectionTitle>Injunctions &amp; John Doe orders</SectionTitle>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 20 }}>
        {actions.map((a) => (
          <div key={a.id} onClick={() => setDrill({ type: "action", item: a })} style={{ cursor: "pointer", background: C.s1, border: `1px solid ${C.br}`, borderLeft: `3px solid ${IP_STATUS_COL[a.status] || C.t3}`, borderRadius: 8, padding: "11px 14px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <div style={{ minWidth: 260, flex: 1 }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <Chip col={C.pp}>{a.kind}</Chip><Chip col={C.tl}>{a.brand}</Chip>
                  <span style={{ fontSize: 11, color: C.t3, fontFamily: M }}>{a.forum}</span>
                </div>
                <div style={{ fontSize: 12.5, color: C.t2, marginTop: 6 }}>{a.note}</div>
              </div>
              <Chip col={IP_STATUS_COL[a.status] || C.t3}>{a.status}</Chip>
            </div>
          </div>
        ))}
      </div>

      <SectionTitle>Digital takedowns</SectionTitle>
      <div style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, overflow: "auto", marginBottom: 20 }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, minWidth: 720 }}>
          <thead><tr style={{ textAlign: "left", color: C.t3, fontFamily: M, fontSize: 9.5, letterSpacing: .5, textTransform: "uppercase", background: C.bg }}>
            <th style={th}>Platform</th><th style={th}>Target</th><th style={th}>Basis</th><th style={th}>Status</th><th style={th}>Action</th>
          </tr></thead>
          <tbody>
            {takedowns.map((t) => (
              <tr key={t.id} style={{ borderTop: `1px solid ${C.br}` }}>
                <td style={{ ...td, color: C.t1, fontWeight: 500, cursor: "pointer" }} onClick={() => setDrill({ type: "takedown", item: t })}>{t.platform}</td>
                <td style={{ ...td, color: C.t2 }}>{t.target}</td>
                <td style={{ ...td, color: C.t3, fontSize: 11, fontFamily: M }}>{t.basis}</td>
                <td style={td}><Chip col={IP_STATUS_COL[t.status] || C.t3}>{t.status}</Chip></td>
                <td style={td}>
                  {t.status !== "Removed" ? (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button onClick={() => setTakedownStatus(t.id, "Removed")} style={miniBtn(C.gn)}>✓ Removed</button>
                      {t.status !== "Escalated" && <button onClick={() => setTakedownStatus(t.id, "Escalated")} style={miniBtn(C.rd)}>↑ Escalate</button>}
                    </div>
                  ) : <span style={{ fontSize: 10.5, color: C.t4, fontFamily: M }}>closed</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <SectionTitle>Raids &amp; seizures</SectionTitle>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {raids.map((r) => (
          <div key={r.id} onClick={() => setDrill({ type: "raid", item: r })} style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: 12, background: C.s1, border: `1px solid ${C.br}`, borderRadius: 8, padding: "10px 14px", flexWrap: "wrap" }}>
            <Chip col={IP_STATUS_COL[r.status] || C.t3}>{r.status}</Chip>
            <span style={{ fontSize: 12.5, color: C.t1, fontWeight: 500 }}>{r.location}</span>
            <span style={{ fontSize: 11.5, color: C.t3 }}>{r.note}</span>
            {r.seized !== "—" && <Chip col={C.am}>seized {r.seized}</Chip>}
          </div>
        ))}
      </div>

      {addMode && <IPAddModal mode={addMode} onClose={() => setAddMode(null)} onAdd={(item) => {
        if (addMode === "takedown") setTakedowns((xs) => [item, ...xs]);
        else if (addMode === "raid") setRaids((xs) => [item, ...xs]);
        else setActions((xs) => [item, ...xs]);
        setAddMode(null);
      }} />}
      {drill && <IPDrillModal type={drill.type} item={drill.item} onClose={() => setDrill(null)} />}
    </div>
  );
}

const miniBtn = (col) => ({ padding: "3px 8px", background: "transparent", color: col, border: `1px solid ${col}66`, borderRadius: 5, fontSize: 10, fontFamily: M, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" });

function IPAddModal({ mode, onClose, onAdd }) {
  const [f, setF] = useState({});
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const now = new Date().toISOString();
  const title = mode === "takedown" ? "Report counterfeit / takedown" : mode === "raid" ? "Log a raid" : "New enforcement action";
  function submit() {
    if (mode === "takedown") onAdd({ id: `td-${Date.now()}`, platform: f.platform || "Amazon", target: f.target || "Counterfeit listings", status: "In progress", requestedAt: now, resolvedAt: null, basis: f.basis || "IP complaint" });
    else if (mode === "raid") onAdd({ id: `rd-${Date.now()}`, location: f.location || "—", status: "Scheduled", date: now, note: f.note || "Raid logged.", seized: "—" });
    else onAdd({ id: `ip-${Date.now()}`, kind: f.kind || "Injunction (filing)", brand: f.brand || "—", forum: f.forum || "—", status: "Drafting", filedAt: now, note: f.note || "New enforcement action logged.", exposure: "Brand" });
  }
  return (
    <div onClick={onClose} style={modalScrim}>
      <div onClick={(e) => e.stopPropagation()} style={modalBox}>
        <div style={{ fontFamily: SR, fontSize: 18, fontWeight: 600, marginBottom: 14 }}>{title}</div>
        {mode === "takedown" && <>
          <label style={lbl}>Platform</label>
          <select value={f.platform || "Amazon"} onChange={set("platform")} style={inp}>{["Amazon", "Flipkart", "Meesho", "Instagram", "YouTube", "Facebook", "Other"].map((p) => <option key={p}>{p}</option>)}</select>
          <label style={lbl}>What to take down (counterfeit listings / infringing content)</label>
          <input value={f.target || ""} onChange={set("target")} placeholder="e.g. 14 counterfeit 'ProMax' listings" style={inp} />
          <label style={lbl}>Basis</label>
          <input value={f.basis || ""} onChange={set("basis")} placeholder="e.g. Brand Registry + John Doe order" style={inp} />
        </>}
        {mode === "raid" && <>
          <label style={lbl}>Location</label>
          <input value={f.location || ""} onChange={set("location")} placeholder="e.g. Bhiwandi, MH" style={inp} />
          <label style={lbl}>Note</label>
          <input value={f.note || ""} onChange={set("note")} placeholder="e.g. Commissioner raid pending; counterfeit stock identified." style={inp} />
        </>}
        {mode === "action" && <>
          <label style={lbl}>Kind</label>
          <select value={f.kind || "Injunction (filing)"} onChange={set("kind")} style={inp}>{["John Doe order", "Injunction", "Injunction (filing)", "Dynamic injunction", "Criminal complaint"].map((k) => <option key={k}>{k}</option>)}</select>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div><label style={lbl}>Brand</label><input value={f.brand || ""} onChange={set("brand")} placeholder="e.g. ProMax" style={inp} /></div>
            <div><label style={lbl}>Forum</label><input value={f.forum || ""} onChange={set("forum")} placeholder="e.g. Delhi High Court" style={inp} /></div>
          </div>
          <label style={lbl}>Note</label>
          <input value={f.note || ""} onChange={set("note")} placeholder="e.g. Ex-parte John Doe against unknown counterfeiters." style={inp} />
        </>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 4 }}>
          <button onClick={onClose} style={ghostBtn}>Cancel</button>
          <button onClick={submit} style={primaryBtn}>Add</button>
        </div>
      </div>
    </div>
  );
}

function IPDrillModal({ type, item, onClose }) {
  const rows = type === "takedown"
    ? [["Platform", item.platform], ["Target", item.target], ["Legal basis", item.basis], ["Status", item.status], ["Requested", item.requestedAt ? fmtDate(item.requestedAt) : "—"], ["Resolved", item.resolvedAt ? fmtDate(item.resolvedAt) : "—"]]
    : type === "raid"
      ? [["Location", item.location], ["Status", item.status], ["Date", item.date ? fmtDate(item.date) : "—"], ["Seized", item.seized], ["Note", item.note]]
      : [["Kind", item.kind], ["Brand", item.brand], ["Forum", item.forum], ["Status", item.status], ["Filed", item.filedAt ? fmtDate(item.filedAt) : "—"], ["Exposure", item.exposure], ["Note", item.note]];
  return (
    <div onClick={onClose} style={modalScrim}>
      <div onClick={(e) => e.stopPropagation()} style={modalBox}>
        <div style={{ fontFamily: SR, fontSize: 18, fontWeight: 600, marginBottom: 4 }}>{type === "takedown" ? "Takedown" : type === "raid" ? "Raid" : "Enforcement action"} detail</div>
        <div style={{ fontSize: 11, color: C.t4, fontFamily: M, marginBottom: 14 }}>Chain-sealed · every status change is audited</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {rows.map(([k, v]) => (
            <div key={k} style={{ display: "flex", gap: 12, padding: "7px 0", borderBottom: `1px solid ${C.br}` }}>
              <span style={{ fontSize: 10.5, fontFamily: M, color: C.t3, textTransform: "uppercase", letterSpacing: .5, minWidth: 110 }}>{k}</span>
              <span style={{ fontSize: 12.5, color: C.t1 }}>{v || "—"}</span>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
          <button onClick={onClose} style={ghostBtn}>Close</button>
        </div>
      </div>
    </div>
  );
}

// ── Playbooks (pre-approved response templates + AI tailoring) ───────
function PlaybooksTab() {
  const s = playbookStats();
  const [active, setActive] = useState(null); // playbook being drafted
  return (
    <div>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 18 }}>
        <Tile label="Pre-approved templates" val={s.templates} col={C.bl} />
        <Tile label="Avg auto-resolution" val={`${s.avgResolution}%`} sub="routine matters, in-house" col={C.gn} />
        <Tile label="Est. external-fee saving" val={fmtINR(s.estAnnualSaving)} sub="per year" col={C.em} />
      </div>
      <div style={{ fontSize: 12, color: C.t3, marginBottom: 16, maxWidth: "82ch" }}>
        Junior in-house counsel resolve routine, low-value notices from a <b style={{ color: C.t2 }}>pre-approved template</b> the AI tailors to the specific matter — closing the bulk of consumer complaints and cease-and-desist letters <b style={{ color: C.t2 }}>without an external law firm</b>. The template is the guardrail; a human reviews and sends.
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {RESPONSE_PLAYBOOKS.map((p) => (
          <div key={p.id} style={{ background: C.s1, border: `1px solid ${C.br}`, borderRadius: 10, padding: "13px 15px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
              <div style={{ minWidth: 260, flex: 1 }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 5 }}>
                  <span style={{ fontSize: 13.5, color: C.t1, fontWeight: 600 }}>{p.title}</span>
                  <Chip col={p.tier === "Routine" ? C.gn : C.am}>{p.tier}</Chip>
                  {p.appliesTo.map((t) => <Chip key={t} col={C.tl}>{statutoryWindow(t).label}</Chip>)}
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <div style={{ width: 120, height: 6, background: C.bg, borderRadius: 3, overflow: "hidden" }}>
                    <div style={{ width: `${Math.round(p.resolutionRate * 100)}%`, height: "100%", background: C.gn }} />
                  </div>
                  <span style={{ fontSize: 11, color: C.t3, fontFamily: M }}>{Math.round(p.resolutionRate * 100)}% resolved in-house · approved by {p.approvedBy}</span>
                </div>
              </div>
              <button onClick={() => setActive(p)} style={primaryBtn}>✦ Draft response</button>
            </div>
          </div>
        ))}
      </div>
      {active && <DraftResponseModal playbook={active} onClose={() => setActive(null)} />}
    </div>
  );
}

function DraftResponseModal({ playbook, onClose, presetContext }) {
  const [context, setContext] = useState(presetContext || "");
  const [draft, setDraft] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [degraded, setDegraded] = useState(false);
  const [err, setErr] = useState("");

  async function run() {
    if (context.trim().length < 10) { setErr("Add a line of context about this specific matter."); return; }
    setDrafting(true); setErr("");
    try {
      const r = await fetch("/api/litigation/draft-response", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playbookTitle: playbook.title, playbookBody: playbook.body, context }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || "Draft failed");
      setDraft(d.draft); setDegraded(!!d.degraded);
    } catch (e) { setErr(String(e?.message || e)); } finally { setDrafting(false); }
  }

  return (
    <div onClick={onClose} style={modalScrim}>
      <div onClick={(e) => e.stopPropagation()} style={{ ...modalBox, width: "min(760px,100%)" }}>
        <div style={{ fontFamily: SR, fontSize: 18, fontWeight: 600, marginBottom: 2 }}>{playbook.title}</div>
        <div style={{ fontSize: 11.5, color: C.t3, marginBottom: 14 }}>Pre-approved template · tailored by AI to your matter. Review before sending.</div>
        <label style={lbl}>Matter context (what happened, names, dates, the specific concern)</label>
        <textarea value={context} onChange={(e) => setContext(e.target.value)} rows={3} placeholder="e.g. Complainant Mr. R. Rao, consumer complaint NTC-0107 about a warranty claim on a blender; we are willing to offer a replacement on goodwill." style={{ ...inp, resize: "vertical" }} />
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
          <button onClick={run} disabled={drafting} style={{ padding: "8px 14px", background: drafting ? C.s2 : C.pp, color: drafting ? C.t3 : C.bg, border: "none", borderRadius: 7, fontFamily: F, fontSize: 12.5, fontWeight: 600, cursor: drafting ? "default" : "pointer" }}>{drafting ? "Drafting…" : "✦ Draft with AI"}</button>
          {degraded && <span style={{ fontSize: 11, color: C.am, fontFamily: M }}>template fallback (no model key)</span>}
        </div>
        {err && <div style={{ color: "#f87171", fontSize: 12.5, marginBottom: 10 }}>{err}</div>}
        {draft && (
          <>
            <label style={lbl}>Draft response (editable)</label>
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={12} style={{ ...inp, resize: "vertical", fontFamily: SR, fontSize: 13, lineHeight: 1.6 }} />
          </>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 4 }}>
          <button onClick={onClose} style={ghostBtn}>Close</button>
          {draft && <button onClick={() => { navigator.clipboard?.writeText(draft); }} style={primaryBtn}>Copy</button>}
        </div>
      </div>
    </div>
  );
}

// ── shell ────────────────────────────────────────────────────────────
const TABS = [
  { id: "portfolio", label: "Portfolio & Hearings" },
  { id: "notices", label: "Inbound Notices" },
  { id: "ip", label: "IP Enforcement" },
  { id: "playbooks", label: "Playbooks" },
  { id: "audit", label: "Audit · Contingent Liability" },
  { id: "dashboard", label: "GC Dashboard & SEBI Radar" },
];

export function LitigationCommandCenter() {
  const [tab, setTab] = useState("portfolio");
  const [extraNotices, setExtraNotices] = useState([]);
  const [showLog, setShowLog] = useState(false);
  const [fieldMode, setFieldMode] = useState(false);
  const matters = LITIGATION_MATTERS;
  const notices = useMemo(() => [...extraNotices, ...INBOUND_NOTICES], [extraNotices]);
  const stats = useMemo(() => portfolioStats(matters, notices), [matters, notices]);
  const radar = useMemo(() => disclosureRadar(matters), [matters]);

  return (
    <div style={{ padding: "26px 32px", fontFamily: F, color: C.t1, maxWidth: 1480, margin: "0 auto" }}>
      <div style={{ marginBottom: 6, fontFamily: M, fontSize: 10.5, letterSpacing: 1.4, color: C.tl, textTransform: "uppercase" }}>Litigation &amp; notices · GC command center</div>
      <div style={{ fontFamily: SR, fontSize: 28, fontWeight: 600, marginBottom: 4 }}>Never miss a date, a notice, or a disclosure</div>
      <div style={{ fontSize: 13.5, color: C.t3, marginBottom: 20, maxWidth: "80ch" }}>
        Every live matter, every inbound notice on a statutory clock, and the SEBI materiality picture — one pane, chain-sealed. Built on the AEGIS intake→matter spine for an Indian listed, consumer-facing company.
      </div>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 20 }}>
        <Tile label="Live matters" val={stats.liveMatters} col={C.bl} />
        <Tile label="Hearings ≤ 7d" val={stats.hearings7} col={C.cy} />
        <Tile label="Limitation at-risk" val={stats.limitationAtRisk} col={stats.limitationAtRisk ? C.rd : C.gn} />
        <Tile label="Notices due ≤ 7d" val={stats.noticesDue7} sub={stats.noticesOverdue ? `${stats.noticesOverdue} overdue` : ""} col={stats.noticesDue7 ? C.am : C.gn} />
        <Tile label="Total exposure" val={fmtINR(stats.totalExposure)} col={C.t1} />
        <Tile label="SEBI disclosure" val={radar.triggered ? "TRIGGER" : "Clear"} col={radar.triggered ? C.rd : C.gn} />
      </div>

      <div style={{ display: "flex", gap: 6, borderBottom: `1px solid ${C.br}`, marginBottom: 20 }}>
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} style={{
            padding: "9px 16px", background: "transparent", border: "none", borderBottom: `2px solid ${tab === t.id ? C.tl : "transparent"}`,
            color: tab === t.id ? C.t1 : C.t3, fontFamily: F, fontSize: 13, fontWeight: tab === t.id ? 600 : 400, cursor: "pointer", marginBottom: -1,
          }}>{t.label}</button>
        ))}
      </div>

      {tab === "portfolio" && <PortfolioTab matters={matters} />}
      {tab === "notices" && <NoticesTab notices={notices} onLog={() => { setFieldMode(false); setShowLog(true); }} onFieldCapture={() => { setFieldMode(true); setShowLog(true); }} />}
      {tab === "ip" && <IPEnforcementTab />}
      {tab === "playbooks" && <PlaybooksTab />}
      {tab === "audit" && <ContingentLiabilityTab matters={matters} />}
      {tab === "dashboard" && <DashboardTab matters={matters} />}

      {showLog && <LogNoticeModal fieldCapture={fieldMode} onClose={() => setShowLog(false)} onCreate={(n) => { setExtraNotices((x) => [{ ...n, capturedViaMobile: fieldMode || n.capturedViaMobile }, ...x]); setShowLog(false); setTab("notices"); }} />}
    </div>
  );
}

// ── shared styles ────────────────────────────────────────────────────
function SectionTitle({ children, noMargin }) {
  return <div style={{ fontFamily: M, fontSize: 11, letterSpacing: .8, color: C.t2, textTransform: "uppercase", fontWeight: 600, marginBottom: noMargin ? 0 : 10 }}>{children}</div>;
}
const th = { padding: "9px 12px" };
const td = { padding: "10px 12px", verticalAlign: "top" };
const selStyle = { padding: "7px 10px", background: C.bg, border: `1px solid ${C.br}`, borderRadius: 7, color: C.t1, fontFamily: F, fontSize: 12.5 };
const lbl = { fontSize: 11, fontFamily: M, color: C.t3, letterSpacing: .5, textTransform: "uppercase", display: "block", marginBottom: 4 };
const inp = { width: "100%", padding: "8px 10px", background: C.bg, border: `1px solid ${C.br}`, borderRadius: 7, color: C.t1, fontFamily: F, fontSize: 13, marginBottom: 12, boxSizing: "border-box" };
const primaryBtn = { flex: "none", padding: "10px 16px", background: C.tl, color: C.bg, border: "none", borderRadius: 8, fontFamily: F, fontSize: 13, fontWeight: 600, cursor: "pointer" };
const ghostBtn = { padding: "9px 16px", background: "transparent", color: C.t2, border: `1px solid ${C.br}`, borderRadius: 8, fontFamily: F, fontSize: 13, cursor: "pointer" };
const modalScrim = { position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "6vh 16px", zIndex: 50, overflowY: "auto" };
const modalBox = { width: "min(680px,100%)", background: C.s1, border: `1px solid ${C.br}`, borderRadius: 12, padding: 22, boxSizing: "border-box" };
