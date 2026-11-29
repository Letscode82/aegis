import { useState, useEffect, useCallback, useMemo } from "react";
import { C, F, M, SR } from "@aegis/ui";
import { ContractDetailModal } from "./contract-detail-modal.jsx";
import { ClauseLibraryModal } from "./clause-library-modal.jsx";
import { PlaybookEditor } from "./playbook-editor.jsx";
import { TemplatesModal } from "./templates-modal.jsx";
import { ImportContractsModal } from "./import-contracts-modal.jsx";
import { CounterpartyMarksModal } from "./counterparty-marks-modal.jsx";
import { ObligationsDashboard } from "./obligations-dashboard.jsx";
import { RenewalsCommandCenter } from "./renewals-command-center.jsx";
import { KeyDatesCalendar } from "./key-dates-calendar.jsx";
import { ContractIntegrityMonitor } from "./contract-integrity.jsx";
import { ContractDigestCard } from "./contract-digest-card.jsx";
import { AuthorContractModal } from "./author-contract-modal.jsx";
import { ReviewThirdPartyModal } from "./review-third-party-modal.jsx";
import { AiDraftModal } from "./ai-draft-modal.jsx";
import { ContractStageDots, CONTRACT_STAGES, stageCounts, stageIndexForStatus } from "./contract-stage-tracker.jsx";
import { ContractReviewCockpit } from "./contract-review-cockpit.jsx";
import { ContractAnalyticsDashboard } from "./contract-analytics.jsx";

// ── Contract repository (CTR-1) ──────────────────────────────────────
//
// The ContractsView mock made real: a searchable registry over persisted
// Contract rows with risk + lifecycle badges, expiry/obligation posture,
// and a drill-in that shows extracted clauses + the shared Obligation
// entity. Data comes from GET /api/contracts/overview (gated
// contracts:read_all). Replaces apps/web/src/views/v72.jsx ContractsView.

const money = (n, ccy) => {
  if (n == null) return "—";
  const v = Number(n) || 0;
  const sym = ccy === "EUR" ? "€" : ccy === "GBP" ? "£" : "$";
  if (Math.abs(v) >= 1_000_000) return `${sym}${(v / 1_000_000).toFixed(2)}M`;
  if (Math.abs(v) >= 1_000) return `${sym}${(v / 1_000).toFixed(1)}k`;
  return `${sym}${v.toFixed(0)}`;
};
const fmtDate = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : "—");
const RISK_COLOR = { HIGH: C.rd, MEDIUM: C.am, LOW: C.gn };
const STATUS_COLOR = {
  DRAFT: C.t3, IN_REVIEW: C.bl, IN_NEGOTIATION: C.am, APPROVED: C.tl,
  EXECUTED: C.gn, ACTIVE: C.gn, EXPIRED: C.t3, TERMINATED: C.rd,
};

function Kpi({ label, value, sub, color }) {
  return (
    <div style={{ flex: 1, minWidth: 140, padding: "13px 15px", background: C.cd, border: `1px solid ${C.br}`, borderRadius: 6 }}>
      <div style={{ fontSize: 9, fontFamily: M, color: C.t3, letterSpacing: 1.4, textTransform: "uppercase", fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 24, fontFamily: SR, color: color || C.t1, marginTop: 4, lineHeight: 1 }}>{value}</div>
      {sub && <div style={{ fontSize: 9.5, color: C.t3, fontFamily: M, marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

const STATUS_FILTERS = ["ALL", "DRAFT", "IN_REVIEW", "IN_NEGOTIATION", "APPROVED", "EXECUTED", "ACTIVE", "EXPIRED", "TERMINATED"];

export function ContractsRepository() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [stageFilter, setStageFilter] = useState(null); // null = all stages (CTR-7 pipeline strip)
  const [canManage, setCanManage] = useState(false);
  const [showPlaybook, setShowPlaybook] = useState(false);
  const [showPlaybookEditor, setShowPlaybookEditor] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showAuthor, setShowAuthor] = useState(false);
  const [showReview, setShowReview] = useState(false);
  const [showAiDraft, setShowAiDraft] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showMarks, setShowMarks] = useState(false);
  const [tab, setTab] = useState("contracts"); // "contracts" | "obligations"
  const [reviewCockpit, setReviewCockpit] = useState(false);

  const load = useCallback(() => {
    fetch("/api/contracts/overview")
      .then((r) => (r.ok ? r.json() : r.json().then((d) => Promise.reject(d.error || `HTTP ${r.status}`))))
      .then((d) => setData(d.overview))
      .catch((e) => setError(String(e)));
  }, []);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    fetch("/api/auth/current-user")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const perms = d?.user?.permissions || [];
        setCanManage(perms.includes("contracts:create") || perms.includes("contracts:approve"));
      })
      .catch(() => {});
  }, []);

  // Deep-link the open contract via ?contract=<id> so refresh + the browser
  // Back button work (matter-module pattern: window.history, no next/router).
  useEffect(() => {
    const sync = () => setOpen(new URLSearchParams(window.location.search).get("contract"));
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const openContract = (id) => {
    const u = new URL(window.location.href);
    u.searchParams.set("contract", id);
    window.history.pushState({}, "", u);
    setOpen(id);
  };
  const backToList = () => {
    const u = new URL(window.location.href);
    u.searchParams.delete("contract");
    window.history.pushState({}, "", u);
    setOpen(null);
  };

  const filtered = useMemo(() => {
    if (!data) return [];
    const needle = q.trim().toLowerCase();
    return data.contracts.filter((c) => {
      if (statusFilter !== "ALL" && c.status !== statusFilter) return false;
      if (stageFilter != null && stageIndexForStatus(c.status) !== stageFilter) return false;
      if (!needle) return true;
      return (
        c.title.toLowerCase().includes(needle) ||
        (c.counterpartyName || "").toLowerCase().includes(needle) ||
        (c.type || "").toLowerCase().includes(needle)
      );
    });
  }, [data, q, statusFilter, stageFilter]);

  const counts = useMemo(() => (data ? stageCounts(data.contracts) : []), [data]);

  // Full-page contract workspace (Phase 6a) — takes over the content area with
  // a Back button, instead of a modal/slide-over overlay.
  if (open) {
    return (
      <ContractDetailModal
        contractId={open}
        canManage={canManage}
        onClose={backToList}
        onChanged={load}
      />
    );
  }

  if (error) return <div style={{ padding: 24, color: C.rd, fontFamily: M, fontSize: 12 }}>⚠ {error}</div>;
  if (!data) return <div style={{ padding: 40, textAlign: "center", color: C.t3, fontFamily: M, fontSize: 12, letterSpacing: 1 }}>◎ Loading contracts…</div>;

  const t = data.totals;

  return (
    <div style={{ fontFamily: F, color: C.t1 }}>
      {reviewCockpit && (
        <ContractReviewCockpit
          contracts={data.contracts.filter((c) => c.status === "IN_REVIEW" || c.status === "IN_NEGOTIATION")}
          startIndex={0}
          onClose={() => setReviewCockpit(false)}
          onChanged={load}
        />
      )}
      <div style={{ marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 10, fontFamily: M, letterSpacing: 2, color: C.bl, textTransform: "uppercase" }}>Legal · Contract Lifecycle Management</div>
          <div style={{ fontSize: 24, fontFamily: SR, color: C.t1, lineHeight: 1.2 }}>The contract <em style={{ color: C.bl, fontStyle: "italic" }}>system of record</em></div>
        </div>
        <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
          {canManage && <button onClick={() => setReviewCockpit(true)} style={{ padding: "7px 13px", background: "transparent", color: C.gn, border: `1px solid ${C.gn}`, borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: 1, fontWeight: 600, textTransform: "uppercase", cursor: "pointer" }}>▶ Review queue</button>}
          <button onClick={() => setShowPlaybookEditor(true)} style={{ padding: "7px 13px", background: "transparent", color: C.bl, border: `1px solid ${C.bl}`, borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: 1, fontWeight: 600, textTransform: "uppercase", cursor: "pointer" }}>📖 Playbook</button>
          <button onClick={() => setShowPlaybook(true)} style={{ padding: "7px 13px", background: "transparent", color: C.t2, border: `1px solid ${C.br}`, borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: 1, fontWeight: 600, textTransform: "uppercase", cursor: "pointer" }}>🗂 Clause library</button>
          <button onClick={() => setShowTemplates(true)} style={{ padding: "7px 13px", background: "transparent", color: C.tl, border: `1px solid ${C.tl}`, borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: 1, fontWeight: 600, textTransform: "uppercase", cursor: "pointer" }}>📄 Templates</button>
          {canManage && <button onClick={() => setShowAiDraft(true)} style={{ padding: "7px 13px", background: "transparent", color: C.pp || C.bl, border: `1px solid ${C.pp || C.bl}`, borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: 1, fontWeight: 600, textTransform: "uppercase", cursor: "pointer" }}>✨ Draft with AI</button>}
          {canManage && <button onClick={() => setShowReview(true)} style={{ padding: "7px 13px", background: "transparent", color: C.am, border: `1px solid ${C.am}`, borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: 1, fontWeight: 600, textTransform: "uppercase", cursor: "pointer" }}>⇤ Review 3rd-party</button>}
          {canManage && <button onClick={() => setShowImport(true)} style={{ padding: "7px 13px", background: "transparent", color: C.t2, border: `1px solid ${C.br}`, borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: 1, fontWeight: 600, textTransform: "uppercase", cursor: "pointer" }}>⇪ Import</button>}
          {canManage && <button onClick={() => setShowMarks(true)} style={{ padding: "7px 13px", background: "transparent", color: C.am, border: `1px solid ${C.am}`, borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: 1, fontWeight: 600, textTransform: "uppercase", cursor: "pointer" }}>⚑ Review marks</button>}
          {canManage && <button onClick={() => setShowAuthor(true)} style={{ padding: "7px 13px", background: C.bl, color: "#fff", border: `1px solid ${C.bl}`, borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: 1, fontWeight: 700, textTransform: "uppercase", cursor: "pointer" }}>✎ New contract</button>}
        </div>
      </div>

      {/* Contracts | Obligations tab toggle (CLM Phase 2b) */}
      <div style={{ display: "flex", gap: 4, marginBottom: 16, borderBottom: `1px solid ${C.br}` }}>
        {[["contracts", "▤ Contracts"], ["analytics", "📊 Analytics"], ["obligations", "◷ Obligations"], ["renewals", "⟳ Renewals"], ["keydates", "▦ Key Dates"], ["integrity", "🛡 Integrity"]].map(([id, label]) => {
          const active = tab === id;
          return (
            <span key={id} onClick={() => setTab(id)} style={{ cursor: "pointer", fontSize: 11, fontFamily: M, letterSpacing: .8, textTransform: "uppercase", fontWeight: 600, padding: "8px 14px", color: active ? C.bl : C.t3, borderBottom: `2px solid ${active ? C.bl : "transparent"}`, marginBottom: -1 }}>
              {label}
            </span>
          );
        })}
      </div>

      {tab === "analytics" ? (
        <ContractAnalyticsDashboard />
      ) : tab === "obligations" ? (
        <ObligationsDashboard canManage={canManage} />
      ) : tab === "renewals" ? (
        <>
          <ContractDigestCard onOpenContract={openContract} />
          <RenewalsCommandCenter canManage={canManage} onOpenContract={openContract} />
        </>
      ) : tab === "keydates" ? (
        <KeyDatesCalendar onOpenContract={openContract} />
      ) : tab === "integrity" ? (
        <ContractIntegrityMonitor onOpenContract={openContract} />
      ) : (
      <>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
        <Kpi label="Total" value={t.total} sub={`${money(t.totalValue)} value`} />
        <Kpi label="Active" value={t.active} sub="executed / live" color={C.gn} />
        <Kpi label="In flight" value={t.inFlight} sub="draft → approval" color={C.am} />
        <Kpi label="High risk" value={t.highRisk} sub="needs attention" color={t.highRisk > 0 ? C.rd : C.t3} />
        <Kpi label="Expiring 90d" value={t.expiringSoon} sub="renewal window" color={t.expiringSoon > 0 ? C.am : C.t3} />
        <Kpi label="Obligations" value={t.openObligations} sub={t.overdueObligations > 0 ? `${t.overdueObligations} overdue` : "on track"} color={t.overdueObligations > 0 ? C.rd : C.tl} />
      </div>

      {/* 7-stage CLM lifecycle pipeline — Icertis/Ironclad-style journey,
          visible the moment Contracts opens. Click a stage to filter. (CTR-7) */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 7 }}>
          <div style={{ fontSize: 9, fontFamily: M, letterSpacing: 1.4, color: C.t3, textTransform: "uppercase", fontWeight: 600 }}>Lifecycle pipeline · 7 stages</div>
          {stageFilter != null && <span onClick={() => setStageFilter(null)} style={{ cursor: "pointer", fontSize: 9, fontFamily: M, color: C.bl, textTransform: "uppercase", letterSpacing: .5 }}>✕ clear stage filter</span>}
        </div>
        <div style={{ display: "flex", gap: 4, overflowX: "auto" }}>
          {CONTRACT_STAGES.map((st, i) => {
            const active = stageFilter === i;
            const n = counts[i] || 0;
            return (
              <div key={st.key} onClick={() => setStageFilter(active ? null : i)} title={st.hint}
                style={{ flex: "1 1 0", minWidth: 96, cursor: "pointer", padding: "9px 10px", borderRadius: 6,
                  background: active ? `${C.bl}22` : C.cd, border: `1px solid ${active ? C.bl : C.br}`,
                  position: "relative" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ width: 16, height: 16, borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 8.5, fontFamily: M, fontWeight: 700, color: n > 0 ? C.bg : C.t3, background: n > 0 ? C.bl : "transparent", border: `1px solid ${n > 0 ? C.bl : C.br}` }}>{i + 1}</span>
                  <span style={{ fontSize: 20, fontFamily: SR, color: n > 0 ? C.t1 : C.t4, lineHeight: 1 }}>{n}</span>
                </div>
                <div style={{ fontSize: 9.5, fontFamily: M, letterSpacing: .3, color: active ? C.bl : C.t2, marginTop: 5, fontWeight: active ? 700 : 500 }}>{st.label}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Search + status filter */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title / counterparty / type…"
          style={{ flex: 1, minWidth: 200, padding: "8px 12px", background: C.cd, border: `1px solid ${C.br}`, borderRadius: 5, color: C.t1, fontFamily: F, fontSize: 12, outline: "none" }} />
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          {STATUS_FILTERS.map((s) => {
            const n = s === "ALL" ? data.contracts.length : (data.byStatus[s] || 0);
            const active = statusFilter === s;
            return (
              <span key={s} onClick={() => setStatusFilter(s)} style={{ cursor: "pointer", fontSize: 9.5, fontFamily: M, letterSpacing: .5, padding: "5px 9px", borderRadius: 4, textTransform: "uppercase", color: active ? C.bg : (STATUS_COLOR[s] || C.t2), background: active ? (STATUS_COLOR[s] || C.t2) : "transparent", border: `1px solid ${active ? (STATUS_COLOR[s] || C.t2) : C.br}`, opacity: n === 0 && s !== "ALL" ? .4 : 1 }}>
                {s.replace(/_/g, " ")} {n}
              </span>
            );
          })}
        </div>
      </div>

      {/* Table */}
      <div style={{ background: C.cd, border: `1px solid ${C.br}`, borderRadius: 6, padding: 14 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1.7fr 1.05fr 100px 158px 82px 94px 0.85fr", gap: 8, fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 1, textTransform: "uppercase", padding: "0 4px 8px", borderBottom: `1px solid ${C.br}` }}>
          <span>Contract</span><span>Counterparty</span><span>Value</span><span>Stage</span><span>Risk</span><span>Expiry</span><span>Signals</span>
        </div>
        {filtered.length === 0 ? (
          <div style={{ padding: 24, textAlign: "center", color: C.t4, fontFamily: M, fontSize: 11 }}>No contracts match.</div>
        ) : filtered.map((c) => (
          <div key={c.id} onClick={() => openContract(c.id)} style={{ display: "grid", gridTemplateColumns: "1.7fr 1.05fr 100px 158px 82px 94px 0.85fr", gap: 8, fontSize: 11, alignItems: "center", padding: "10px 4px", borderBottom: `1px solid ${C.br}33`, cursor: "pointer" }} onMouseEnter={(e) => (e.currentTarget.style.background = C.s1)} onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}>
            <span style={{ color: C.t1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {c.title}
              <span style={{ color: C.t4, fontFamily: M, fontSize: 9, marginLeft: 6 }}>{c.type}</span>
            </span>
            <span style={{ color: C.t2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.counterpartyName || "—"}</span>
            <span style={{ fontFamily: M, color: C.t1 }}>{money(c.value, c.currency)}</span>
            <ContractStageDots status={c.status} />
            <span
              title={c.riskScore?.score != null
                ? `Clause-derived risk ${c.riskScore.score}/100 (${c.riskScore.band}) · ${c.riskScore.deviationCount} deviation${c.riskScore.deviationCount === 1 ? "" : "s"}`
                : "No clauses extracted yet — unscored"}
              style={{ fontFamily: M, fontSize: 9.5, fontWeight: 700, color: RISK_COLOR[c.riskScore?.band] || RISK_COLOR[c.risk] || C.t3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
            >
              {c.riskScore?.score != null ? c.riskScore.score : "—"}
              <span style={{ fontSize: 8, color: C.t4, marginLeft: 4, fontWeight: 600 }}>{c.riskScore?.band && c.riskScore.band !== "UNSCORED" ? c.riskScore.band : c.risk}</span>
            </span>
            <span style={{ fontFamily: M, fontSize: 10, color: c.daysToExpiry != null && c.daysToExpiry < 0 ? C.rd : c.daysToExpiry != null && c.daysToExpiry <= 90 ? C.am : C.t3 }}>{fmtDate(c.expiryDate)}</span>
            <span style={{ fontFamily: M, fontSize: 9.5, color: C.t3, display: "flex", gap: 8, flexWrap: "wrap" }}>
              {c.clauseCount > 0 && <span title="clauses">📋 {c.clauseCount}{c.deviationCount > 0 && <span style={{ color: C.rd }}> ⚠{c.deviationCount}</span>}</span>}
              {c.obligationCount > 0 && <span title="obligations" style={{ color: c.overdueObligationCount > 0 ? C.rd : C.tl }}>◷ {c.openObligationCount}/{c.obligationCount}</span>}
              {c.autoRenew && <span title="auto-renew" style={{ color: C.am }}>⟳</span>}
            </span>
          </div>
        ))}
      </div>

      <div style={{ fontSize: 9.5, color: C.t4, fontFamily: M, marginTop: 12, letterSpacing: .3 }}>
        Click a contract to see extracted clauses and obligations. Obligations are the shared entity — the same rows Company Brain, Regulatory, and Governance query. Every obligation transition is chain-sealed.
      </div>
      </>
      )}

      {showPlaybook && <ClauseLibraryModal canManage={canManage} onClose={() => setShowPlaybook(false)} />}
      {showPlaybookEditor && (
        <div
          onClick={() => setShowPlaybookEditor(false)}
          style={{ position: "fixed", inset: 0, zIndex: 50, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "24px 16px" }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ position: "relative", width: "100%", maxWidth: 1160, background: C.bg, border: `1px solid ${C.br}`, borderRadius: 12, boxShadow: "0 24px 64px rgba(0,0,0,0.45)" }}
          >
            <button
              onClick={() => setShowPlaybookEditor(false)}
              style={{ position: "absolute", top: 14, right: 16, zIndex: 1, padding: "5px 11px", background: "transparent", color: C.t3, border: `1px solid ${C.br}`, borderRadius: 5, fontFamily: M, fontSize: 10, letterSpacing: 1, fontWeight: 600, textTransform: "uppercase", cursor: "pointer" }}
            >
              ✕ Close
            </button>
            <PlaybookEditor />
          </div>
        </div>
      )}
      {showTemplates && <TemplatesModal canManage={canManage} onClose={() => setShowTemplates(false)} />}
      {showImport && <ImportContractsModal onClose={() => setShowImport(false)} onImported={() => load()} />}
      {showMarks && <CounterpartyMarksModal onClose={() => setShowMarks(false)} onImported={(id) => { load(); if (id) openContract(id); }} />}
      {showAuthor && (
        <AuthorContractModal
          onClose={() => setShowAuthor(false)}
          onCreated={(contractId) => { setShowAuthor(false); load(); openContract(contractId); }}
        />
      )}
      {showReview && (
        <ReviewThirdPartyModal
          onClose={() => setShowReview(false)}
          onCreated={(contractId) => { setShowReview(false); load(); openContract(contractId); }}
        />
      )}
      {showAiDraft && (
        <AiDraftModal
          onClose={() => setShowAiDraft(false)}
          onCreated={(contractId) => { setShowAiDraft(false); load(); openContract(contractId); }}
        />
      )}
    </div>
  );
}
