import { useState, useEffect, useRef, useCallback } from "react";
import { C, F, M, SR, ThinkingOrb, useTheme, useToast } from "@aegis/ui";
import { friendlyAIError } from "@aegis/ai";
import { SKILLS, SKILL_CATEGORIES, resolveSkillTarget } from "../lib/one-legal/skills";
import { wantsQuickDraft, contractCreationType, looksLikeReviewCommand } from "../lib/one-legal/creation-routing";
import { buildRedline, applyRedline, countChanges } from "../lib/one-legal/redline";
import { describeIntent } from "../lib/one-legal/intent";
import { detectSpineRecipe } from "../lib/one-legal/spine";

// ConsoleOrb — the thinking-orbs "thinking" indicator wired to the live
// Aurora theme (the toggle mutates tokens in place rather than setting a
// DOM class, so the orb's `auto` detection can't see it — pass it through).
// Each AI working state maps to the orb animation that reads it best.
function ConsoleOrb({ state = "working", size = 20 }) {
  const { theme } = useTheme();
  return <ThinkingOrb state={state} size={size} theme={theme === "dark" ? "dark" : "light"} ink={C.em} />;
}

// Markdown — a small, dependency-free renderer for the model's output so answers
// read as clean formatted text (headings, bold, bullets, rules) instead of raw
// `###` / `**` source. Handles the subset the AI actually emits; anything it
// doesn't recognise falls through as plain text, so it can never throw on odd
// input. Styled with the Aurora tokens to match the console.
function mdInline(s, kp) {
  // Split a line into bold / italic / inline-code / link spans. Order matters:
  // `**` before `*` so bold isn't eaten by the italic rule.
  const out = [];
  const re = /(\*\*([^*]+?)\*\*|__([^_]+?)__|`([^`]+?)`|\*([^*\n]+?)\*|_([^_\n]+?)_|\[([^\]]+?)\]\((https?:\/\/[^)\s]+?)\))/;
  let rest = String(s), k = 0;
  while (rest) {
    const m = re.exec(rest);
    if (!m) { out.push(rest); break; }
    if (m.index > 0) out.push(rest.slice(0, m.index));
    const key = kp + "-" + k++;
    if (m[2] != null || m[3] != null) out.push(<strong key={key} style={{ fontWeight: 600, color: C.t1 }}>{m[2] ?? m[3]}</strong>);
    else if (m[4] != null) out.push(<code key={key} style={{ fontFamily: M, fontSize: "0.9em", background: C.s1, border: `1px solid ${C.br}`, borderRadius: 3, padding: "0 4px" }}>{m[4]}</code>);
    else if (m[5] != null || m[6] != null) out.push(<em key={key}>{m[5] ?? m[6]}</em>);
    else if (m[7] != null) out.push(<a key={key} href={m[8]} target="_blank" rel="noreferrer" style={{ color: C.em, textDecoration: "underline" }}>{m[7]}</a>);
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}
// Split a pipe-delimited table row into trimmed cells. Tolerates optional
// leading/trailing pipes (`| a | b |` and `a | b` both work).
function tableCells(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((c) => c.trim());
}
// A GFM separator row: every cell is dashes with optional leading/trailing
// colons for alignment (`---`, `:--`, `--:`, `:-:`).
function isTableSeparator(line) {
  if (!/\|/.test(line)) return false;
  const cells = tableCells(line);
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c));
}
function Markdown({ text, style }) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let list = null; // { ordered, items: [] }
  const flushList = () => { if (list) { blocks.push({ type: "list", ...list }); list = null; } };
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const line = raw.replace(/\s+$/, "");
    // Table: a header row with pipes, immediately followed by a separator row.
    // Consume subsequent pipe rows as the body. Detecting on the separator keeps
    // ordinary prose that happens to contain a `|` from being mis-parsed.
    if (/\|/.test(line) && idx + 1 < lines.length && isTableSeparator(lines[idx + 1])) {
      flushList();
      const header = tableCells(line);
      const align = tableCells(lines[idx + 1]).map((c) =>
        c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : null,
      );
      const rows = [];
      let j = idx + 2;
      for (; j < lines.length; j++) {
        const r = lines[j].trim();
        if (!r || !/\|/.test(r)) break;
        rows.push(tableCells(lines[j]));
      }
      blocks.push({ type: "table", header, align, rows });
      idx = j - 1;
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line);
    const ol = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    const quote = /^\s*>\s?(.*)$/.exec(line);
    const hr = /^\s*([-*_])\1{2,}\s*$/.test(line);
    if (hr) { flushList(); blocks.push({ type: "hr" }); continue; }
    if (h) { flushList(); blocks.push({ type: "h", level: h[1].length, text: h[2] }); continue; }
    if (ul) { if (!list || list.ordered) { flushList(); list = { ordered: false, items: [] }; } list.items.push(ul[1]); continue; }
    if (ol) { if (!list || !list.ordered) { flushList(); list = { ordered: true, items: [] }; } list.items.push(ol[2]); continue; }
    flushList();
    if (quote) { blocks.push({ type: "quote", text: quote[1] }); continue; }
    if (line.trim() === "") { blocks.push({ type: "gap" }); continue; }
    blocks.push({ type: "p", text: line });
  }
  flushList();
  const H = { 1: 19, 2: 16, 3: 14, 4: 13, 5: 12.5, 6: 12 };
  return (
    <div style={{ fontSize: 13.5, color: C.t1, lineHeight: 1.7, ...style }}>
      {blocks.map((b, i) => {
        if (b.type === "hr") return <div key={i} style={{ height: 1, background: C.br, margin: "12px 0" }} />;
        if (b.type === "gap") return <div key={i} style={{ height: 6 }} />;
        if (b.type === "h") return <div key={i} style={{ fontFamily: SR, fontWeight: b.level <= 2 ? 500 : 600, fontSize: H[b.level] || 13, color: C.t1, margin: i ? "14px 0 6px" : "0 0 6px", lineHeight: 1.3 }}>{mdInline(b.text, "h" + i)}</div>;
        if (b.type === "quote") return <div key={i} style={{ borderLeft: `2px solid ${C.em}`, padding: "2px 0 2px 10px", margin: "6px 0", color: C.t2, fontStyle: "italic" }}>{mdInline(b.text, "q" + i)}</div>;
        if (b.type === "table") return (
          <div key={i} style={{ margin: "10px 0", overflowX: "auto", border: `1px solid ${C.br}`, borderRadius: 6 }}>
            <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 12.5 }}>
              <thead>
                <tr>
                  {b.header.map((c, k) => (
                    <th key={k} style={{ textAlign: b.align[k] || "left", padding: "7px 10px", background: C.s1, borderBottom: `1px solid ${C.br}`, fontFamily: SR, fontWeight: 600, color: C.t1, whiteSpace: "nowrap" }}>{mdInline(c, "th" + i + "-" + k)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={ri} style={{ background: ri % 2 ? C.s1 + "55" : "transparent" }}>
                    {b.header.map((_, ci) => (
                      <td key={ci} style={{ textAlign: b.align[ci] || "left", padding: "6px 10px", borderBottom: ri < b.rows.length - 1 ? `1px solid ${C.br}` : "none", color: C.t2, verticalAlign: "top" }}>{mdInline(r[ci] ?? "", "td" + i + "-" + ri + "-" + ci)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        if (b.type === "list") return (
          <div key={i} style={{ margin: "6px 0", display: "grid", gap: 4 }}>
            {b.items.map((it, j) => (
              <div key={j} style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                <span style={{ color: C.em, fontFamily: M, fontSize: 11, flexShrink: 0, minWidth: b.ordered ? 16 : 10, textAlign: b.ordered ? "right" : "left" }}>{b.ordered ? (j + 1) + "." : "•"}</span>
                <span style={{ flex: 1 }}>{mdInline(it, "li" + i + "-" + j)}</span>
              </div>
            ))}
          </div>
        );
        return <div key={i} style={{ margin: "6px 0" }}>{mdInline(b.text, "p" + i)}</div>;
      })}
    </div>
  );
}

// Command Console (WS-1, agentic) — "ONE Legal", the full-page front door,
// built to feel like a first-class AI workspace (Harvey / Legora / Claude).
//
// It is intent-aware. A REQUEST ("create an NDA for Acme") is planned into
// steps that stream from the real /api/intake/request-stream pipeline and
// ends in a routed ticket card that deep-links to the ticket. A QUESTION
// ("what can you do?", "how does a legal hold work?") is ANSWERED — it does
// NOT file a ticket. Capability questions get a built-in overview; other
// questions are answered via @aegis/ai (routes through /api/claude), with a
// graceful fallback when the model is unavailable.
//
// Renders two ways: as a nav destination (`embedded`, filling the content
// area) and as a full-screen overlay opened from the header omnibox.

const wait = (ms) => new Promise((res) => setTimeout(res, ms));
let TURN_SEQ = 0;

// Example prompts for the empty landing — one-click starts across the modules.
const EXAMPLES = [
  { icon: "✎", text: "Create a mutual NDA for Acme Corp" },
  { icon: "⇤", text: "Review a third-party MSA before signing" },
  { icon: "⚖", text: "Start a legal hold on the Snowflake matter" },
  { icon: "◎", text: "Flag a new vendor for sanctions screening" },
  { icon: "◷", text: "File a privacy DSAR for a data subject" },
  { icon: "▤", text: "Draft an SOW for outside counsel" },
  { icon: "✎", text: "Draft a memo summarizing our data-retention policy" },
];

// US-first jurisdiction options for the review toggle (US first; kept in sync
// with REVIEW_JURISDICTIONS in lib/one-legal/review-playbook.ts, the server
// side that turns the code into a US/EU/UK/IN baseline directive).
const JURISDICTIONS = [
  { code: "US", label: "United States" },
  { code: "EU", label: "European Union" },
  { code: "UK", label: "United Kingdom" },
  { code: "IN", label: "India" },
  { code: "GLOBAL", label: "Jurisdiction-neutral" },
];

// Rotating one-liner shown as a pinned tip above the composer on the landing.
const TIPS = [
  "Describe a whole situation — “we’re being sued by Acme” — and I’ll break it into tasks.",
  "Ask a question and I’ll answer it; only real requests get filed and routed.",
  "I can open a matter, draft a contract, file a DSAR, or start a legal hold — you approve each action.",
  "Every action I take is logged to the chain-sealed audit ledger and needs your approval.",
];

// What OneLegal can take on — the capability answer.
const CAPABILITIES = [
  { k: "Intake & routing", v: "File any legal request in plain language — I classify it, apply your routing rules, and send it to the right desk." },
  { k: "Contracts", v: "Draft or review NDAs, MSAs, SOWs, DPAs, and run third-party paper through the clause playbook." },
  { k: "Matters & Legal Hold", v: "Open a matter, issue or release a legal hold, and track custodians." },
  { k: "Privacy", v: "File and track DSARs and flag privacy incidents." },
  { k: "Risk & vendors", v: "Screen vendors for sanctions and flag regulatory obligations." },
  { k: "Ask anything", v: "Or just ask a question about a matter, a policy, or how something works — I'll answer, not file a ticket." },
];

// ── Intent classification (client-side, deterministic) ────────────────
// A QUESTION is answered; anything else is filed. Imperative phrasing
// ("can you draft an NDA?") is still a request even though it ends in "?".
const CAPABILITY_RE = /(what can (you|aegis|i)|what do you do|how does (this|aegis|it) work|what is this|who are you|what are you|your capabilities|^help$|^help me$|^hi$|^hey$|^hello$)/i;
const QUESTION_RE = /\?\s*$|^(what|whats|what's|how|why|who|whom|whose|when|where|which|can|could|do|does|did|is|are|am|should|would|will|tell me|explain|show me|list|help)\b/i;
const IMPERATIVE_RE = /^(please\s+)?(create|draft|review|file|start|open|prepare|set ?up|renew|terminate|flag|screen|onboard|redline|negotiate|raise|issue|log|submit|make|generate|build)\b|^(i|we)\s+(need|want|would like|require)\b|\b(can|could|please)\s+you\s+(create|draft|review|file|start|prepare|renew|flag|screen|set ?up|make|open|handle|generate|build)\b/i;

// Operational / analytical queries about EXISTING module data ("total open
// contracts", "open matters", "active holds", "overdue invoices") are questions
// to answer from the Contracts / Matter / Spend / … modules — NOT new requests
// to file. They often arrive as a bare noun phrase with no leading question
// word, so QUESTION_RE misses them and they fall through to "file". Mirror the
// server's looksOperational (apps/web/lib/one-legal/org-snapshot.ts).
const OPS_AGG_RE = /\b(total|open|pending|overdue|outstanding|active|all|how many|number of|count|breakdown|summary|overview|status|due)\b/i;
const OPS_MODULE_RE = /\b(contracts?|matters?|tickets?|intake|invoices?|spend|budgets?|holds?|legal holds?|custodians?|dsars?|privacy|obligations?|renewals?|vendors?|counterpart(?:y|ies)|cases?)\b/i;
// A real filing imperative names a NEW thing to open ("open a matter", "create
// an NDA", "file a new request") — a verb immediately followed by an article.
// This keeps "open a matter for Acme" on the file path while "open matters"
// (no article) is read as an operational question.
const IMPERATIVE_WITH_OBJECT_RE = /^(please\s+)?(create|draft|review|file|start|open|prepare|set ?up|renew|terminate|flag|screen|onboard|redline|negotiate|raise|issue|log|submit|make|generate|build)\s+(a|an|the|new|me)\b/i;
function looksOperationalQuery(t) {
  return OPS_AGG_RE.test(t) && OPS_MODULE_RE.test(t);
}

function classifyIntent(text) {
  const t = text.trim().toLowerCase();
  if (CAPABILITY_RE.test(t)) return "capability";
  // Aggregate/analytical queries over existing module data are questions even
  // without a leading question word — unless they're a clear filing imperative
  // ("open a matter …") or a tool-y request.
  if (looksOperationalQuery(t) && !IMPERATIVE_WITH_OBJECT_RE.test(t) && !looksToolish(t)) return "ask";
  if (QUESTION_RE.test(t) && !IMPERATIVE_RE.test(t)) return "ask";
  return "file";
}

// C1 — "draft a memo / email / clause / summary …" opens the editable canvas.
// Formal instruments (NDA, MSA, agreement, …) stay on the governed
// contracts.draft tool path, so those are explicitly excluded here.
const CANVAS_DRAFT_RE = /^\s*(draft|write|compose|prepare|create|make)\s+(me\s+)?(a|an|the)?\s*(memo|e-?mail|letter|note|clause|summary|outline|talking[ -]points|brief|blurb|paragraph|response|reply|statement)\b/i;
const CONTRACT_NOUN_RE = /\b(nda|non-disclosure|agreement|contract|msa|sow|dpa|terms of service|tos)\b/i;
function looksLikeCanvasDraft(text) {
  const t = text.trim();
  return CANVAS_DRAFT_RE.test(t) && !CONTRACT_NOUN_RE.test(t);
}

// The hybrid creation model (what Harsha chose): a real contract/NDA that
// needs an approval ladder + tracking files through Intake (Tracked); a
// throwaway draft stays a quick canvas draft that files nothing (Assistance).
// The routing decision lives in lib/one-legal/creation-routing.ts so it's
// unit-tested; see that file for wantsQuickDraft + contractCreationType.

// Conservative check for whether a request might contain several asks — used
// to decide when to pay the /plan round-trip. Simple requests skip it.
function looksCompound(text) {
  const t = text.trim();
  if (/\n/.test(t)) return true;
  if (/(^|\s)(?:\d+[.)]|[-*•])\s/.test(t)) return true;
  if (/;/.test(t)) return true;
  if (t.length > 60 && /\b(and also|and then|then|plus|also)\b/i.test(t)) return true;
  if (t.length > 80 && /\band\b/i.test(t)) return true;
  return false;
}

// Mirrors the server tool selectors so single tool-y requests also route
// through /plan (to surface a governed tool proposal), while pure intake
// requests stay on the instant path.
function looksToolish(text) {
  const t = text.trim().toLowerCase();
  // A recognised governed spine is tool-y by definition — keep this in sync
  // with the server so a lifecycle/compound request classifies as "file"
  // (and plans) rather than being read as an operational question.
  if (detectSpineRecipe(text)) return true;
  return /\b(open|start|create|file|spin up)\b[^.]*\bmatter\b/.test(t) || /\bmatter\b[^.]*\b(for|on)\b/.test(t) || /\b(sued|lawsuit|litigation matter)\b/.test(t)
    || /\b(draft|create|prepare|author|generate|write|new)\b[^.]*\b(nda|msa|sow|dpa|contract|agreement|licen[cs]e)\b/.test(t)
    || /\bdsar\b|data subject (access|request|erasure)|right to (be forgotten|erasure|access)|(access|erasure|deletion) request/.test(t)
    || /\b(legal hold|litigation hold|preservation hold)\b|\bput\b[^.]*\bon hold\b|\bpreserve\b[^.]*\b(documents|evidence|data)\b/.test(t)
    || /\b(invoice|bill|legal spend)\b[^.]*\b(review|audit|check|scrub)\b|\breview\b[^.]*\b(invoice|bill)\b/.test(t);
}

function baseSteps() {
  return [
    { key: "read", label: "Reading your request", state: "pending", detail: null },
    { key: "classify", label: "Classifying the matter", state: "pending", detail: null },
    { key: "route", label: "Applying routing rules", state: "pending", detail: null },
    { key: "file", label: "Filing the intake ticket", state: "pending", detail: null },
    { key: "done", label: "Ready for triage", state: "pending", detail: null },
  ];
}

function StepRow({ step }) {
  const { state, label, detail } = step;
  const done = state === "done";
  const active = state === "active";
  const err = state === "error";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "5px 0", opacity: state === "pending" ? 0.5 : 1 }}>
      <span style={{ width: 16, height: 16, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center" }} aria-hidden="true">
        {done ? <span style={{ color: C.gn, fontSize: 13 }}>✓</span>
          : err ? <span style={{ color: C.rd, fontSize: 13 }}>✕</span>
          : active ? <span style={{ width: 12, height: 12, borderRadius: "50%", border: `2px solid ${C.br}`, borderTopColor: C.em, display: "inline-block", animation: "sp .7s linear infinite" }} />
          : <span style={{ width: 9, height: 9, borderRadius: "50%", border: `1.5px solid ${C.br}`, display: "inline-block" }} />}
      </span>
      <span style={{ fontSize: 12.5, color: done ? C.t3 : err ? C.rd : C.t1, textDecoration: done ? "line-through" : "none", textDecorationColor: C.t4 }}>{label}</span>
      {detail && <span style={{ fontSize: 11.5, fontFamily: M, color: done ? C.tl : C.t3 }}>{detail}</span>}
    </div>
  );
}

function ResultCard({ result, onOpenTicket, onOpenCockpit, onFollowUp }) {
  const c = result.classification;
  const matters = result.spawned?.matters || [];
  const contracts = result.spawned?.contracts || [];
  const spawnN = matters.length + contracts.length;
  const Field = ({ l, v, col }) => (
    <div><div style={{ fontSize: 8.5, fontFamily: M, color: C.t4, letterSpacing: 0.8, textTransform: "uppercase" }}>{l}</div><div style={{ fontSize: 12.5, color: col || C.t1, marginTop: 2 }}>{v}</div></div>
  );
  return (
    <div style={{ marginTop: 12, border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16, boxShadow: "0 1px 2px rgba(16,24,40,.04)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
        <span style={{ fontSize: 15, fontFamily: SR }}>Filed {result.ticketId}</span>
        <span style={{ fontSize: 9, fontFamily: M, color: C.gn, border: `1px solid ${C.gn}`, borderRadius: 4, padding: "1px 7px", letterSpacing: 0.5, textTransform: "uppercase" }}>Tracked · routed</span>
      </div>
      {/* Phase 7 — the Tracked mode signal, symmetric with the Assistance draft's
          "not filed" banner: this one IS on the record. */}
      <div style={{ fontSize: 11.5, color: C.t3, lineHeight: 1.45, marginBottom: 12 }}>On the record with a REQ number and an approval trail — track it in the Cockpit.</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 12, marginBottom: 14 }}>
        <Field l="Category" v={c.category} />
        <Field l="Routed to" v={c.team} />
        <Field l="Priority" v={c.priority} />
        <Field l="SLA" v={c.sla} />
      </div>
      {spawnN > 0 && (
        <div style={{ fontSize: 11.5, color: C.tl, fontFamily: M, marginBottom: 12, background: C.tlG, border: `1px solid ${C.tl}44`, borderRadius: 8, padding: "8px 10px" }}>
          ✦ Auto-spawned {matters.length > 0 ? `${matters.length} matter(s)` : ""}{matters.length > 0 && contracts.length > 0 ? " · " : ""}{contracts.length > 0 ? `${contracts.length} contract(s)` : ""} — already linked to this request.
        </div>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" onClick={() => onOpenTicket(result.ticketId)} style={primaryBtn}>Open ticket {result.ticketId} →</button>
        <button type="button" onClick={onOpenCockpit} style={ghostBtn}>Triage Cockpit</button>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12, alignItems: "center" }}>
        <span style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.8, textTransform: "uppercase" }}>Next</span>
        <button type="button" onClick={onFollowUp} style={chipBtn}>File a related request</button>
      </div>
    </div>
  );
}

// Compound execution window — a request decomposed into several tasks, each
// running the governed pipeline in its own slot (Cowork-style).
function taskDot(task) {
  if (task.error) return <span style={{ color: C.rd, fontSize: 13 }}>✕</span>;
  if (task.result || task.toolResult) return <span style={{ color: C.gn, fontSize: 13 }}>✓</span>;
  if (task.state === "awaiting") return <span style={{ width: 9, height: 9, borderRadius: "50%", background: C.am, display: "inline-block" }} />;
  if (task.state === "running") return <span style={{ width: 12, height: 12, borderRadius: "50%", border: `2px solid ${C.br}`, borderTopColor: C.em, display: "inline-block", animation: "sp .7s linear infinite" }} />;
  return <span style={{ width: 9, height: 9, borderRadius: "50%", border: `1.5px solid ${C.br}`, display: "inline-block" }} />;
}

// Picker for a tool that acts on an existing resource (e.g. choose the matter
// a legal hold attaches to). Fetches options lazily from /targets.
const TARGET_NOUN = { matter: "matter", invoice: "invoice", hold: "legal hold", contract: "contract", incident: "incident" };
function TargetPicker({ kind, value, onChange }) {
  const [opts, setOpts] = useState(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/one-legal/targets?kind=${encodeURIComponent(kind)}`).then((r) => r.json()).then((d) => { if (live) setOpts(d.ok ? (d.items || []) : []); }).catch(() => { if (live) setOpts([]); });
    return () => { live = false; };
  }, [kind]);
  const noun = TARGET_NOUN[kind] || "item";
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ width: "100%", marginBottom: 10, background: C.cd, border: `1px solid ${C.brL}`, borderRadius: 8, color: C.t1, fontFamily: F, fontSize: 12.5, padding: "8px 10px" }}>
      <option value="">{opts === null ? "Loading…" : opts.length ? `Select a ${noun}…` : `No ${noun}s found`}</option>
      {(opts || []).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  );
}

const fieldBox = { width: "100%", background: C.cd, border: `1px solid ${C.brL}`, borderRadius: 7, color: C.t1, fontFamily: F, fontSize: 12.5, padding: "7px 9px", boxSizing: "border-box" };
function ToolProposal({ task, chained, onApprove, onFileInstead }) {
  const [targetId, setTargetId] = useState("");
  const needs = task.tool.needsTarget;
  const fields = Array.isArray(task.tool.fields) ? task.tool.fields : [];
  // Guided inputs — gather what the action needs so the record is complete, not
  // a stub. Pre-filled from the request where we could infer a value.
  const [values, setValues] = useState(() => {
    const v = {}; for (const f of fields) v[f.key] = f.default || ""; return v;
  });
  const setField = (k, val) => setValues((prev) => ({ ...prev, [k]: val }));
  // A spine step (OL-7) takes its target from the prior step's result — no
  // manual picker. It can't be approved until that step has produced it.
  const isChained = !!chained;
  const effectiveTarget = isChained ? (chained.targetId || "") : targetId;
  const waiting = isChained && !chained.ready;
  const targetOk = !needs || !!effectiveTarget;
  const requiredOk = fields.every((f) => !f.required || String(values[f.key] || "").trim());
  const ready = targetOk && requiredOk;
  return (
    <div style={{ border: `1px solid ${C.am}55`, background: C.amG, borderRadius: 10, padding: "10px 12px" }}>
      <div style={{ fontSize: 9, fontFamily: M, color: C.am, letterSpacing: 0.8, textTransform: "uppercase", marginBottom: 5 }}>Proposed action · needs your approval</div>
      <div style={{ fontSize: 12.5, color: C.t1, marginBottom: 10 }}>{task.tool.argsSummary}</div>
      {needs && !isChained && <TargetPicker kind={needs.kind} value={targetId} onChange={setTargetId} />}
      {needs && isChained && (
        <div style={{ fontSize: 11.5, fontFamily: M, color: waiting ? C.t4 : C.em, marginBottom: 10 }}>
          {waiting ? `Waiting for “${chained.title}” to finish…` : `↳ targets ${chained.label}`}
        </div>
      )}
      {fields.length > 0 && !waiting && (
        <div style={{ display: "grid", gap: 8, marginBottom: 10 }}>
          {fields.map((f) => (
            <label key={f.key} style={{ display: "block" }}>
              <div style={{ fontSize: 9.5, fontFamily: M, color: C.t3, letterSpacing: 0.5, textTransform: "uppercase", marginBottom: 3 }}>{f.label}{f.required ? <span style={{ color: C.am }}> *</span> : null}{f.type === "tags" ? <span style={{ color: C.t4, textTransform: "none", letterSpacing: 0 }}> — comma-separated</span> : null}</div>
              {f.type === "select"
                ? <select value={values[f.key] || ""} onChange={(e) => setField(f.key, e.target.value)} style={fieldBox}><option value="">Select…</option>{(f.options || []).map((o) => <option key={o} value={o}>{o}</option>)}</select>
                : <input type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"} value={values[f.key] || ""} placeholder={f.placeholder || ""} onChange={(e) => setField(f.key, e.target.value)} style={fieldBox} />}
            </label>
          ))}
        </div>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" onClick={() => onApprove(task, effectiveTarget, values)} disabled={!ready || waiting} style={{ ...primaryBtn, opacity: (ready && !waiting) ? 1 : 0.5 }}>Approve &amp; run →</button>
        <button type="button" onClick={() => onFileInstead(task)} style={ghostBtn}>File as ticket instead</button>
      </div>
    </div>
  );
}

function CompoundCard({ turn, onOpenTicket, onOpenCockpit, onFollowUp, onApprove, onFileInstead, onOpenNav }) {
  const done = turn.tasks.filter((t) => t.result || t.toolResult || t.error).length;
  return (
    <div>
      <div style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 1, textTransform: "uppercase", marginBottom: 10 }}>Plan{turn.planLabel ? ` · ${turn.planLabel}` : ""} · {done}/{turn.tasks.length} tasks</div>
      <div style={{ display: "grid", gap: 12 }}>
        {turn.tasks.map((task, i) => {
          // OL-7 spine chaining: a step with `dependsOn` takes its target from
          // that earlier step's produced resource, and can't run until it's done.
          const dep = typeof task.dependsOn === "number" ? turn.tasks[task.dependsOn] : null;
          const chained = dep ? { ready: !!dep.toolResult, targetId: dep.toolResult?.resourceId || "", label: dep.toolResult?.resourceLabel || dep.title, title: dep.title } : null;
          return (
          <div key={task.id} style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: "12px 14px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 8 }}>
              <span style={{ width: 16, display: "inline-flex", justifyContent: "center" }} aria-hidden="true">{taskDot(task)}</span>
              <span style={{ fontSize: 9, fontFamily: M, color: C.t4 }}>{i + 1}</span>
              <span style={{ fontSize: 13, fontWeight: 600, color: C.t1 }}>{task.title}</span>
            </div>

            {/* Governed tool proposal — awaits the human Approve keystroke. */}
            {task.tool && task.state === "awaiting" ? (
              <ToolProposal task={task} chained={chained} onApprove={onApprove} onFileInstead={onFileInstead} />
            ) : (
              <div style={{ paddingLeft: 4 }}>{task.steps.map((s) => <StepRow key={s.key} step={s} />)}</div>
            )}

            {task.error && <div style={{ marginTop: 8, color: C.rd, fontFamily: M, fontSize: 12, background: C.rdG, border: `1px solid ${C.rd}44`, borderRadius: 8, padding: "8px 10px" }}>⚠ {task.error}</div>}
            {task.toolResult && (
              <div style={{ marginTop: 10, border: `1px solid ${C.br}`, borderRadius: 10, background: C.bg, padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13, fontFamily: SR }}>Created {task.toolResult.resourceLabel}</span>
                  <span style={{ fontSize: 9, fontFamily: M, color: C.gn, border: `1px solid ${C.gn}`, borderRadius: 4, padding: "1px 7px", letterSpacing: 0.5, textTransform: "uppercase" }}>{task.toolResult.label}</span>
                  {task.toolResult.requestNumber && (
                    <button type="button" onClick={() => onOpenTicket(task.toolResult.requestNumber)} title="Tracked in intake" style={{ ...ghostBtn, fontFamily: M, fontSize: 11 }}>{task.toolResult.requestNumber} ↗</button>
                  )}
                  <button type="button" onClick={() => onOpenNav(task.toolResult.navigate, task.toolResult.navParams)} style={{ ...primaryBtn, marginLeft: "auto" }}>Open →</button>
                </div>
                {task.toolResult.detail && (
                  <div style={{ fontSize: 11.5, color: C.t2, lineHeight: 1.45 }}>{task.toolResult.detail}</div>
                )}
                {task.toolResult.reviewId && <ReviewRedlines reviewId={task.toolResult.reviewId} />}
                {task.toolResult.deliverable && <DeliverableCard deliverable={task.toolResult.deliverable} />}
                {task.toolResult.approvalContractId && <ApprovalLadder contractId={task.toolResult.approvalContractId} />}
              </div>
            )}
            {task.result && <ResultCard result={task.result} onOpenTicket={onOpenTicket} onOpenCockpit={onOpenCockpit} onFollowUp={onFollowUp} />}
          </div>
          );
        })}
      </div>
    </div>
  );
}

// Retrieval sources behind a cited answer (K1.3). Numbered to match the [n]
// citations in the answer text; each opens the owning module where resolvable.
function SourcesList({ sources, grounded, onOpenSource }) {
  if (!sources || sources.length === 0) return null;
  return (
    <div style={{ marginTop: 14, borderTop: `1px solid ${C.br}`, paddingTop: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.8, textTransform: "uppercase" }}>Sources · from your documents</span>
        {grounded && <span style={{ fontSize: 8.5, fontFamily: M, color: C.em, border: `1px solid ${C.em}`, borderRadius: 4, padding: "0 5px", letterSpacing: 0.5, textTransform: "uppercase" }}>grounded</span>}
      </div>
      <div style={{ display: "grid", gap: 6 }}>
        {sources.map((s) => {
          const canOpen = s.navigate && onOpenSource;
          return (
            <button
              key={s.n}
              type="button"
              onClick={canOpen ? () => onOpenSource(s.navigate) : undefined}
              title={s.snippet}
              style={{ textAlign: "left", display: "flex", gap: 9, alignItems: "baseline", padding: "7px 9px", background: C.s1, border: `1px solid ${C.br}`, borderRadius: 8, cursor: canOpen ? "pointer" : "default" }}
            >
              <span style={{ fontSize: 10, fontFamily: M, color: C.em, flexShrink: 0 }}>[{s.n}]</span>
              <span style={{ minWidth: 0, flex: 1 }}>
                <span style={{ fontSize: 12, color: C.t1, fontWeight: 600, display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.name}</span>
                <span style={{ fontSize: 11, color: C.t3, lineHeight: 1.45, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{s.snippet}</span>
              </span>
              <span style={{ fontSize: 8, fontFamily: M, color: C.t4, letterSpacing: 0.5, textTransform: "uppercase", flexShrink: 0 }}>{s.retrieval === "semantic" ? "◆ semantic" : "kw"}{canOpen ? " ·  open →" : ""}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Answer card for a QUESTION turn (capability overview, streamed answer, or
// the graceful fallback) — never files a ticket.
// C-13 — surface the server-side citation-enforcement result in the console.
// `enforceCitations` strips any hallucinated [n] before the text reaches here;
// this banner tells the reader what it did: a "no-citations" answer isn't
// traceable to a retrieved source, and "dropped-citations" means invented
// references were removed. Renders nothing when the answer is clean.
function CitationWarnings({ citations }) {
  const warnings = (citations && citations.warnings) || [];
  if (warnings.length === 0) return null;
  const dropped = (citations && citations.dropped) || 0;
  return (
    <div style={{ marginTop: 10, display: "grid", gap: 4 }}>
      {warnings.includes("no-citations") && (
        <div style={{ color: C.am, fontFamily: M, fontSize: 11, lineHeight: 1.5 }}>⚠ This answer couldn&rsquo;t be traced to a retrieved source — treat it as unverified.</div>
      )}
      {warnings.includes("dropped-citations") && (
        <div style={{ color: C.am, fontFamily: M, fontSize: 11, lineHeight: 1.5 }}>⚠ Removed {dropped} citation{dropped === 1 ? "" : "s"} that didn&rsquo;t match a retrieved authority.</div>
      )}
    </div>
  );
}

function AnswerCard({ turn, onExample, onFileInstead, onOpenSource, onResearch, onResearchLaw, onDeepReview }) {
  if (turn.capability) {
    return (
      <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16 }}>
        <div style={{ fontSize: 13.5, color: C.t1, lineHeight: 1.6, marginBottom: 12 }}>
          I&rsquo;m <strong>OneLegal</strong> — your one front door for legal. Describe what you need and I&rsquo;ll plan it, file it, and route it. Here&rsquo;s what I can take on:
        </div>
        <div style={{ display: "grid", gap: 8, marginBottom: 14 }}>
          {CAPABILITIES.map((cap) => (
            <div key={cap.k} style={{ display: "flex", gap: 10, alignItems: "baseline" }}>
              <span style={{ fontSize: 10.5, fontFamily: M, color: C.tl, letterSpacing: 0.3, minWidth: 148, flexShrink: 0 }}>{cap.k}</span>
              <span style={{ fontSize: 12.5, color: C.t2, lineHeight: 1.5 }}>{cap.v}</span>
            </div>
          ))}
        </div>
        <div style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.8, textTransform: "uppercase", marginBottom: 8 }}>Try one</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {EXAMPLES.slice(0, 4).map((ex) => (
            <button key={ex.text} type="button" onClick={() => onExample(ex.text)} style={chipBtn}><span style={{ color: C.tl, marginRight: 6 }} aria-hidden="true">{ex.icon}</span>{ex.text}</button>
          ))}
        </div>
      </div>
    );
  }
  if (turn.answerLoading) {
    return (
      <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16, display: "flex", alignItems: "center", gap: 10, color: C.t3, fontFamily: M, fontSize: 12 }}>
        <ConsoleOrb state="working" />
        Thinking…
      </div>
    );
  }
  return (
    <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16 }}>
      {turn.answerError ? (
        <div style={{ color: C.t2, fontSize: 13, lineHeight: 1.6 }}>
          <div style={{ color: C.am, fontFamily: M, fontSize: 11.5, marginBottom: 8 }}>⚠ {turn.answerError}</div>
          I couldn&rsquo;t answer that just now — but I can still file it as a request, or run a deeper skill review on it.
        </div>
      ) : (
        <>
          <Markdown text={turn.answer} />
          <CitationWarnings citations={turn.citations} />
          {Array.isArray(turn.nav) && turn.nav.length > 0 && onOpenSource && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
              {turn.nav.map((n) => (
                <button key={n.view} type="button" onClick={() => onOpenSource(n.view)} style={chipBtn}>Open {n.label} →</button>
              ))}
            </div>
          )}
          <SourcesList sources={turn.sources} grounded={turn.grounded} onOpenSource={onOpenSource} />
        </>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14, alignItems: "center" }}>
        <span style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.8, textTransform: "uppercase" }}>Next</span>
        <button type="button" onClick={() => onFileInstead(turn.request)} style={chipBtn}>File this as a request →</button>
        {!turn.answerError && onDeepReview && <button type="button" onClick={() => onDeepReview(turn.request)} style={chipBtn}>⚖ Review against playbook →</button>}
        {!turn.answerError && onResearch && <button type="button" onClick={() => onResearch(turn.request)} style={chipBtn}>🔎 Research across your documents →</button>}
        {!turn.answerError && onResearchLaw && <button type="button" onClick={() => onResearchLaw(turn.request)} style={chipBtn}>⚖ Research the law →</button>}
      </div>
    </div>
  );
}

// Analyze card for an uploaded-document turn (B2) — upload progress, then a
// single-document deep read. The document is persisted + indexed, so it's also
// citable by later questions in the console.
function AnalyzeCard({ turn, onFollowUp, onFileInstead, onDeepReview }) {
  const busy = turn.uploading || turn.analyzeLoading;
  return (
    <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 10, paddingBottom: 10, borderBottom: `1px solid ${C.br}` }}>
        <span style={{ fontSize: 15 }} aria-hidden="true">📄</span>
        <span style={{ fontSize: 13, fontWeight: 600, color: C.t1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{turn.fileName}</span>
        {turn.chars ? <span style={{ fontSize: 9, fontFamily: M, color: C.t4, flexShrink: 0 }}>{turn.chars.toLocaleString()} chars</span> : null}
      </div>
      {busy ? (
        <div style={{ display: "flex", alignItems: "center", gap: 10, color: C.t3, fontFamily: M, fontSize: 12 }}>
          <ConsoleOrb state={turn.uploading ? "searching" : "solving"} />
          {turn.uploading ? "Reading document…" : "Analyzing…"}
        </div>
      ) : turn.error ? (
        <div style={{ color: C.t2, fontSize: 13, lineHeight: 1.6 }}>
          <div style={{ color: C.am, fontFamily: M, fontSize: 11.5, marginBottom: 8 }}>⚠ {turn.error}</div>
          I couldn&rsquo;t analyze that file. Supported: .txt, .md, .docx, .pdf (up to 3 MB).
        </div>
      ) : (
        <Markdown text={turn.analysis} />
      )}
      {!busy && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14, alignItems: "center" }}>
          <span style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.8, textTransform: "uppercase" }}>Next</span>
          {turn.analysis && onFollowUp && <button type="button" onClick={onFollowUp} style={chipBtn}>Ask a follow-up →</button>}
          {turn.analysis && turn.documentId && onDeepReview && <button type="button" onClick={() => onDeepReview(`Review this document (${turn.fileName}) against the right legal playbook.`, { documentId: turn.documentId })} style={chipBtn}>⚖ Review against playbook →</button>}
          {onFileInstead && <button type="button" onClick={() => onFileInstead(`Review the attached document: ${turn.fileName}`)} style={chipBtn}>File as a request →</button>}
        </div>
      )}
    </div>
  );
}

// Research card (A1) — the agent loop's step trace + grounded, cited answer.
function ResearchCard({ turn, onFollowUp, onFileInstead, onOpenSource }) {
  if (turn.researchLoading) {
    return (
      <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16, display: "flex", alignItems: "center", gap: 10, color: C.t3, fontFamily: M, fontSize: 12 }}>
        <ConsoleOrb state="searching" />
        Researching your documents…
      </div>
    );
  }
  return (
    <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16 }}>
      {turn.error ? (
        <div style={{ color: C.t2, fontSize: 13, lineHeight: 1.6 }}>
          <div style={{ color: C.am, fontFamily: M, fontSize: 11.5, marginBottom: 8 }}>⚠ {turn.error}</div>
          I couldn&rsquo;t complete the research just now.
        </div>
      ) : (
        <>
          {Array.isArray(turn.steps) && turn.steps.length > 0 && (
            <details style={{ marginBottom: 12 }}>
              <summary style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.8, textTransform: "uppercase", cursor: "pointer" }}>
                Research trace · {turn.steps.length} step{turn.steps.length === 1 ? "" : "s"}
              </summary>
              <div style={{ marginTop: 8, display: "grid", gap: 6 }}>
                {turn.steps.map((s, i) => (
                  <div key={i} style={{ display: "flex", gap: 8, alignItems: "baseline", fontSize: 11.5, color: C.t3 }}>
                    <span style={{ fontFamily: M, color: C.tl, flexShrink: 0 }}>{i + 1}.</span>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ fontFamily: M, color: C.t2 }}>{s.action}</span>
                      {s.observation ? <span style={{ color: C.t4 }}> — {s.observation}</span> : null}
                      {s.thought ? <div style={{ color: C.t4, lineHeight: 1.4 }}>{s.thought}</div> : null}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
          <Markdown text={turn.answer} />
          <SourcesList sources={turn.sources} grounded={!turn.degraded && (turn.sources || []).length > 0} onOpenSource={onOpenSource} />
        </>
      )}
      {!turn.researchLoading && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14, alignItems: "center" }}>
          <span style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.8, textTransform: "uppercase" }}>Next</span>
          {onFollowUp && <button type="button" onClick={onFollowUp} style={chipBtn}>Ask a follow-up →</button>}
          {onFileInstead && <button type="button" onClick={() => onFileInstead(turn.request)} style={chipBtn}>File this as a request →</button>}
        </div>
      )}
    </div>
  );
}

// Legal authorities behind a C-4 research answer — external caselaw / statutes /
// filings / EU law. Unlike SourcesList (org documents, opened in-app), each row
// links out to the authority on its source site in a new tab.
function AuthoritiesList({ sources }) {
  if (!sources || sources.length === 0) return null;
  const TYPE_LABEL = { caselaw: "case", statute: "statute", regulation: "reg", filing: "filing", "eu-law": "EU", other: "source" };
  return (
    <div style={{ marginTop: 14, borderTop: `1px solid ${C.br}`, paddingTop: 12 }}>
      <div style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.8, textTransform: "uppercase", marginBottom: 8 }}>Authorities · from public legal databases</div>
      <div style={{ display: "grid", gap: 6 }}>
        {sources.map((s) => {
          const meta = [s.citation, s.authority, s.date].filter(Boolean).join(" · ");
          const Tag = s.url ? "a" : "div";
          const linkProps = s.url ? { href: s.url, target: "_blank", rel: "noreferrer noopener" } : {};
          return (
            <Tag
              key={s.n}
              {...linkProps}
              title={s.snippet}
              style={{ textAlign: "left", display: "flex", gap: 9, alignItems: "baseline", padding: "7px 9px", background: C.s1, border: `1px solid ${C.br}`, borderRadius: 8, textDecoration: "none", cursor: s.url ? "pointer" : "default" }}
            >
              <span style={{ fontSize: 10, fontFamily: M, color: C.em, flexShrink: 0 }}>[{s.n}]</span>
              <span style={{ minWidth: 0, flex: 1 }}>
                <span style={{ fontSize: 12, color: C.t1, fontWeight: 600, display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.title}</span>
                <span style={{ fontSize: 11, color: C.t3, lineHeight: 1.45, display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{meta}</span>
              </span>
              <span style={{ fontSize: 8, fontFamily: M, color: C.t4, letterSpacing: 0.5, textTransform: "uppercase", flexShrink: 0 }}>{TYPE_LABEL[s.type] || "source"} · {s.providerLabel}{s.url ? "  ↗" : ""}</span>
            </Tag>
          );
        })}
      </div>
    </div>
  );
}

// Legal-authority research card (C-4) — ONE Legal's answer over the LAW itself
// (caselaw, statutes, SEC filings, EU law) rather than the org's documents. The
// answer is grounded + C-13 citation-checked server-side; a dropped-citation
// warning surfaces here.
function LegalResearchCard({ turn, onFollowUp, onFileInstead }) {
  if (turn.researchLoading) {
    return (
      <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16, display: "flex", alignItems: "center", gap: 10, color: C.t3, fontFamily: M, fontSize: 12 }}>
        <ConsoleOrb state="searching" />
        Researching case law, statutes &amp; filings…
      </div>
    );
  }
  const searched = Array.isArray(turn.providers) ? turn.providers : [];
  return (
    <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16 }}>
      {turn.error ? (
        <div style={{ color: C.t2, fontSize: 13, lineHeight: 1.6 }}>
          <div style={{ color: C.am, fontFamily: M, fontSize: 11.5, marginBottom: 8 }}>⚠ {turn.error}</div>
          I couldn&rsquo;t complete the legal research just now.
        </div>
      ) : (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
            <span style={{ fontSize: 8.5, fontFamily: M, color: C.em, border: `1px solid ${C.em}`, borderRadius: 4, padding: "0 5px", letterSpacing: 0.5, textTransform: "uppercase" }}>⚖ legal research</span>
            {turn.degraded && <span style={{ fontSize: 8.5, fontFamily: M, color: C.am, border: `1px solid ${C.am}`, borderRadius: 4, padding: "0 5px", letterSpacing: 0.5, textTransform: "uppercase" }}>AI offline</span>}
          </div>
          <Markdown text={turn.answer} />
          <CitationWarnings citations={turn.citations} />
          <AuthoritiesList sources={turn.sources} />
          {searched.length > 0 && (
            <div style={{ marginTop: 10, fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.4 }}>
              Searched: {searched.map((p) => `${p.label} ${p.ok ? "✓" : "✗"}`).join(" · ")}
            </div>
          )}
        </>
      )}
      {!turn.researchLoading && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14, alignItems: "center" }}>
          <span style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.8, textTransform: "uppercase" }}>Next</span>
          {onFollowUp && <button type="button" onClick={onFollowUp} style={chipBtn}>Ask a follow-up →</button>}
          {onFileInstead && <button type="button" onClick={() => onFileInstead(turn.request)} style={chipBtn}>File this as a request →</button>}
        </div>
      )}
    </div>
  );
}

// Deep skill review (step 2) — run a request (and any attached document) through
// the best-matching @aegis/legal-skills playbook: shared standards + the skill's
// output contract via the governed /api/one-legal/skill-review endpoint. Shows
// WHICH playbook matched (routing is visible) + the structured answer. Read-only:
// it files nothing and gates nothing — the output is a draft a lawyer reviews.
function riskTierBadge(tier) {
  if (!tier) return null;
  const col = tier === "review-required" ? C.am : tier === "self-serve" ? C.gn : C.em;
  const label = tier === "review-required" ? "review required" : tier.replace(/-/g, " ");
  return { col, label };
}
function SkillReviewCard({ turn, onFollowUp, onFileInstead, onStop }) {
  // Only the pre-stream "matching" phase shows the bare orb. Once a playbook is
  // matched or text starts streaming, we render the card so the answer appears
  // progressively underneath it.
  if (turn.reviewLoading && !turn.matched && !turn.answer) {
    return (
      <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16, display: "flex", alignItems: "center", gap: 10, color: C.t3, fontFamily: M, fontSize: 12 }}>
        <ConsoleOrb state="solving" />
        Matching a playbook…
      </div>
    );
  }
  const m = turn.matched;
  const badge = m && riskTierBadge(m.risk_tier);
  return (
    <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16 }}>
      {turn.error ? (
        <div style={{ color: C.t2, fontSize: 13, lineHeight: 1.6 }}>
          <div style={{ color: C.am, fontFamily: M, fontSize: 11.5, marginBottom: 8 }}>⚠ {turn.error}</div>
          I couldn&rsquo;t run the skill review just now — you can still file this as a request.
        </div>
      ) : (
        <>
          {/* Matched playbook — the routing is visible to the user. */}
          {m && (
            <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap", marginBottom: 12, paddingBottom: 10, borderBottom: `1px solid ${C.br}` }}>
              <span style={{ fontSize: 15 }} aria-hidden="true">⚖</span>
              <span style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.8, textTransform: "uppercase" }}>Playbook</span>
              <span style={{ fontSize: 13, fontWeight: 600, color: C.t1 }}>{m.title}</span>
              <span style={{ fontSize: 8.5, fontFamily: M, color: C.tl, border: `1px solid ${C.br}`, borderRadius: 4, padding: "0 5px", letterSpacing: 0.4, textTransform: "uppercase" }}>{m.module}</span>
              {badge && <span style={{ fontSize: 8.5, fontFamily: M, color: badge.col, border: `1px solid ${badge.col}`, borderRadius: 4, padding: "0 5px", letterSpacing: 0.4, textTransform: "uppercase" }}>{badge.label}</span>}
            </div>
          )}
          {turn.note && !turn.answer && (
            <div style={{ fontSize: 12.5, color: C.t3, lineHeight: 1.6 }}>{turn.note}</div>
          )}
          {/* Still routing but matched already shown — waiting on first token. */}
          {turn.reviewLoading && !turn.answer && !turn.note && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, color: C.t3, fontFamily: M, fontSize: 12 }}>
              <ConsoleOrb state="solving" />
              Reviewing…
            </div>
          )}
          {turn.answer && (
            <Markdown text={turn.answer} />
          )}
          {/* Live writing indicator + Stop while the answer streams in. */}
          {turn.streaming && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 }}>
              <span style={{ fontSize: 10.5, fontFamily: M, color: C.t4, letterSpacing: 0.3, display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: "50%", background: C.em, display: "inline-block", animation: "ccPulse 1s ease-in-out infinite" }} />
                Writing…
              </span>
              {onStop && <button type="button" onClick={onStop} style={{ ...chipBtn, padding: "4px 10px" }}>■ Stop</button>}
            </div>
          )}
          {turn.stopped && !turn.streaming && (
            <div style={{ marginTop: 8, fontSize: 10.5, fontFamily: M, color: C.t4 }}>Stopped — showing what was written.</div>
          )}
          {turn.degraded && (
            <div style={{ marginTop: 10, color: C.am, fontFamily: M, fontSize: 11, background: C.s1, border: `1px solid ${C.br}`, borderRadius: 8, padding: "7px 10px" }}>
              ⚠ {turn.aiError || "The model couldn’t run this review just now"} — matched the right playbook; retry or open it to run manually.
            </div>
          )}
          {turn.answer && !turn.degraded && !turn.streaming && (
            <div style={{ marginTop: 12, fontSize: 10.5, fontFamily: M, color: C.t4, letterSpacing: 0.2, lineHeight: 1.5 }}>
              Draft output — a qualified lawyer should review before anything is sent or relied on.
            </div>
          )}
        </>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14, alignItems: "center" }}>
        <span style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.8, textTransform: "uppercase" }}>Next</span>
        {onFollowUp && <button type="button" onClick={onFollowUp} style={chipBtn}>Ask a follow-up →</button>}
        {onFileInstead && <button type="button" onClick={() => onFileInstead(turn.request)} style={chipBtn}>File this as a request →</button>}
      </div>
    </div>
  );
}

// Redline review surface (work editor, Stage 1) — renders the document with
// AI-proposed changes as inline track-changes (insertion = teal underline,
// deletion = red strike-through), each independently accept/reject. Reuses the
// @aegis/contracts word-diff via buildRedline; applying rebuilds the draft.
function RedlineReview({ redline, onDecision, onAll, onApply, onDiscard }) {
  const { ops, decisions, summary, degraded } = redline;
  const changes = ops.filter((o) => o.kind === "change");
  const accepted = changes.filter((o) => (decisions[o.id] ?? "accept") === "accept").length;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8, padding: "7px 10px", background: C.tlG || C.s1, border: `1px solid ${C.tl}55`, borderRadius: 8 }}>
        <span style={{ fontSize: 9, fontFamily: M, color: C.tl, border: `1px solid ${C.tl}`, borderRadius: 4, padding: "1px 7px", letterSpacing: 0.6, textTransform: "uppercase", flexShrink: 0 }}>Redline · against playbook</span>
        <span style={{ fontSize: 11.5, color: C.t2, lineHeight: 1.45, flex: 1, minWidth: 180 }}>{summary || "Review each proposed change below — accept or reject, then apply to the draft."}{degraded ? " (AI offline — limited suggestions.)" : ""}</span>
        <span style={{ fontSize: 9.5, fontFamily: M, color: C.t4, flexShrink: 0 }}>{accepted}/{changes.length} accepted</span>
      </div>
      <div style={{ width: "100%", maxHeight: 360, overflowY: "auto", background: C.s1, border: `1px solid ${C.br}`, borderRadius: 8, color: C.t1, fontFamily: SR, fontSize: 13, lineHeight: 1.7, padding: "12px 14px", boxSizing: "border-box", whiteSpace: "pre-wrap" }}>
        {ops.map((op, i) => {
          if (op.kind === "equal") return <span key={i} style={{ color: C.t2 }}>{op.text}</span>;
          const d = decisions[op.id] ?? "accept";
          return (
            <span key={i} style={{ position: "relative", background: C.cd, border: `1px solid ${C.br}`, borderRadius: 4, padding: "0 3px", margin: "0 1px" }}>
              {op.del && <span style={{ color: C.rd, textDecoration: "line-through", opacity: d === "reject" ? 1 : 0.55 }}>{op.del}</span>}
              {op.del && op.ins ? " " : ""}
              {op.ins && <span style={{ color: C.tl, textDecoration: "underline", textDecorationColor: C.tl, opacity: d === "accept" ? 1 : 0.4 }}>{op.ins}</span>}
              <span style={{ display: "inline-flex", gap: 2, marginLeft: 3, verticalAlign: "middle" }}>
                <button type="button" onClick={() => onDecision(op.id, "accept")} title="Accept this change" aria-label="Accept change" style={{ cursor: "pointer", border: `1px solid ${d === "accept" ? C.gn : C.br}`, background: d === "accept" ? C.gn : "transparent", color: d === "accept" ? C.bg : C.t3, borderRadius: 3, fontSize: 9, lineHeight: 1, padding: "2px 4px", fontFamily: M }}>✓</button>
                <button type="button" onClick={() => onDecision(op.id, "reject")} title="Reject this change" aria-label="Reject change" style={{ cursor: "pointer", border: `1px solid ${d === "reject" ? C.rd : C.br}`, background: d === "reject" ? C.rd : "transparent", color: d === "reject" ? C.bone || "#fff" : C.t3, borderRadius: 3, fontSize: 9, lineHeight: 1, padding: "2px 4px", fontFamily: M }}>✕</button>
              </span>
            </span>
          );
        })}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10, alignItems: "center" }}>
        <button type="button" onClick={onApply} style={primaryBtn}>Apply to draft</button>
        <button type="button" onClick={() => onAll("accept")} style={chipBtn}>Accept all</button>
        <button type="button" onClick={() => onAll("reject")} style={chipBtn}>Reject all</button>
        <button type="button" onClick={onDiscard} style={{ ...chipBtn, color: C.t3 }}>Discard redlines</button>
      </div>
    </div>
  );
}

// F2 — playbook-review redlines, actionable inline. Rendered on the review
// step's result card: each off-market / missing / fallback finding with its
// rationale + suggested language and Accept / Reject buttons. Accept applies
// the suggested text and flips the finding's AgentDecision gate; reject records
// it. Same service + audit as the Contracts graded-review panel, so acting here
// or there is one state. Lets the user resolve redlines before sign-off.
const GRADE_TONE = { ESCALATE: "rd", MISSING: "rd", FALLBACK: "am", STANDARD: "t3" };
function ReviewRedlines({ reviewId }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState(true);
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/one-legal/review?reviewId=${encodeURIComponent(reviewId)}`);
      const d = await r.json().catch(() => ({}));
      if (d && d.ok) setState(d);
    } catch { /* best-effort — the deep link to Contracts still works */ }
  }, [reviewId]);
  useEffect(() => { load(); }, [load]);
  const decide = async (findingId, verdict) => {
    setBusy(findingId);
    try {
      await fetch("/api/one-legal/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reviewId, findingId, verdict }) });
      await load();
    } catch { /* ignore — reload reflects server truth */ } finally { setBusy(""); }
  };
  if (!state || !Array.isArray(state.findings) || state.findings.length === 0) return null;
  const pending = state.findings.filter((f) => f.decision === "PENDING").length;
  return (
    <div style={{ marginTop: 8, border: `1px solid ${C.br}`, borderRadius: 8, overflow: "hidden" }}>
      <button type="button" onClick={() => setOpen((o) => !o)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", background: C.s1, border: "none", cursor: "pointer", color: C.t1, fontFamily: M, fontSize: 11, letterSpacing: 0.4 }}>
        <span style={{ color: C.tl }}>{open ? "▾" : "▸"}</span>
        <span style={{ textTransform: "uppercase", letterSpacing: 0.8 }}>Redlines · {state.findings.length}</span>
        {pending > 0
          ? <span style={{ color: C.am, fontSize: 10 }}>{pending} to resolve before signing</span>
          : <span style={{ color: C.gn, fontSize: 10 }}>all resolved ✓</span>}
        <span style={{ marginLeft: "auto", color: C.t3, fontSize: 10 }}>{state.riskBand || ""}</span>
      </button>
      {open && (
        <div style={{ padding: "4px 8px 8px" }}>
          {state.findings.map((f) => {
            const tone = C[GRADE_TONE[f.grade] || "t3"];
            const decided = f.decision && f.decision !== "PENDING";
            return (
              <div key={f.id} style={{ padding: "8px 2px", borderTop: `1px solid ${C.br}` }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 3 }}>
                  <span style={{ fontSize: 12, fontFamily: SR, color: C.t1 }}>{f.clauseType}</span>
                  <span style={{ fontSize: 8.5, fontFamily: M, color: tone, border: `1px solid ${tone}`, borderRadius: 3, padding: "0 5px", letterSpacing: 0.5, textTransform: "uppercase" }}>{f.grade}</span>
                  {decided && <span style={{ fontSize: 9, fontFamily: M, color: f.decision === "REJECTED" ? C.rd : C.gn, letterSpacing: 0.5 }}>{f.decision === "REJECTED" ? "✕ rejected" : "✓ accepted"}</span>}
                </div>
                {f.rationale && <div style={{ fontSize: 11, color: C.t2, lineHeight: 1.45, marginBottom: 4 }}>{f.rationale}</div>}
                {f.suggestedText && <div style={{ fontSize: 11, color: C.t2, background: C.s1, border: `1px solid ${C.br}`, borderRadius: 5, padding: "6px 8px", marginBottom: 6, whiteSpace: "pre-wrap", maxHeight: 120, overflowY: "auto" }}><span style={{ fontSize: 8.5, fontFamily: M, color: C.tl, letterSpacing: 0.6, textTransform: "uppercase" }}>Suggested</span><br />{f.suggestedText}</div>}
                {!decided && (
                  <div style={{ display: "flex", gap: 6 }}>
                    <button type="button" disabled={busy === f.id} onClick={() => decide(f.id, "accept")} style={{ cursor: "pointer", border: `1px solid ${C.gn}`, background: "transparent", color: C.gn, borderRadius: 4, fontSize: 10, fontFamily: M, letterSpacing: 0.5, padding: "3px 10px", textTransform: "uppercase", opacity: busy === f.id ? 0.5 : 1 }}>✓ Accept</button>
                    <button type="button" disabled={busy === f.id} onClick={() => decide(f.id, "reject")} style={{ cursor: "pointer", border: `1px solid ${C.rd}`, background: "transparent", color: C.rd, borderRadius: 4, fontSize: 10, fontFamily: M, letterSpacing: 0.5, padding: "3px 10px", textTransform: "uppercase", opacity: busy === f.id ? 0.5 : 1 }}>✕ Reject</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// A finished work product a governed step produced (e.g. a trademark clearance
// memo) — shown in-window so the workflow ends with its deliverable on the same
// screen: read it, copy it, or download it as a Word file. Reuses the artifact
// docx exporter.
function DeliverableCard({ deliverable }) {
  const toast = useToast();
  const [open, setOpen] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const download = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const resp = await fetch("/api/one-legal/artifact-docx", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: deliverable.title, content: deliverable.markdown }) });
      if (!resp.ok) throw new Error("export failed");
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const slug = (deliverable.title || "deliverable").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "deliverable";
      a.download = `${slug}.docx`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("Word document downloaded.");
    } catch {
      toast.error("Couldn’t export the Word file — retry, or use Copy.");
    } finally {
      setDownloading(false);
    }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(deliverable.markdown); toast.success("Copied to clipboard."); } catch { toast.error("Couldn’t copy."); } };
  return (
    <div style={{ marginTop: 8, border: `1px solid ${C.em}55`, borderRadius: 8, overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", background: C.s1, flexWrap: "wrap" }}>
        <span style={{ fontSize: 9, fontFamily: M, color: C.em, border: `1px solid ${C.em}`, borderRadius: 4, padding: "1px 7px", letterSpacing: 0.6, textTransform: "uppercase", flexShrink: 0 }}>Deliverable</span>
        <span style={{ fontSize: 12, fontFamily: SR, color: C.t1, flex: 1, minWidth: 120, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{deliverable.title}</span>
        <button type="button" onClick={() => setOpen((o) => !o)} style={{ ...ghostBtn, fontSize: 10, padding: "4px 9px" }}>{open ? "Hide" : "Show"}</button>
        <button type="button" onClick={copy} style={{ ...ghostBtn, fontSize: 10, padding: "4px 9px" }}>Copy</button>
        <button type="button" onClick={download} disabled={downloading} style={{ ...primaryBtn, fontSize: 10, padding: "4px 11px", opacity: downloading ? 0.6 : 1 }}>{downloading ? "…" : "Download .docx"}</button>
      </div>
      {open && <div style={{ padding: "12px 16px", maxHeight: 420, overflowY: "auto", background: C.bg }}><Markdown text={deliverable.markdown} /></div>}
    </div>
  );
}

// T36 — the contract's approval ladder, live and actionable in the ONE Legal
// window. Reads + advances through the authoritative Contracts approval
// endpoints (the ones that run the status + AI-review side effects), so
// approving a stage here drives the SAME ladder the Cockpit + Contracts show:
// one state, three views.
const RAG_HEX = { GREEN: "gn", AMBER: "am", RED: "rd" };
function ApprovalLadder({ contractId }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(true);
  const load = useCallback(async () => {
    try { const d = await fetch(`/api/contracts/${encodeURIComponent(contractId)}/approval`).then((r) => r.json()); if (d && d.ok) setState(d.state); } catch { /* best-effort — deep link to Contracts still works */ }
  }, [contractId]);
  useEffect(() => { load(); }, [load]);
  const act = async (action) => {
    setBusy(true); setErr(null);
    try {
      const d = await fetch(`/api/contracts/${encodeURIComponent(contractId)}/approval/act`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) }).then((r) => r.json());
      if (d && d.ok) setState(d.state); else setErr((d && d.error) || "Action failed.");
    } catch { setErr("Action failed."); } finally { setBusy(false); }
  };
  if (!state || !state.hasLadder) return null;
  const steps = state.steps || [];
  const done = state.ladderStatus !== "IN_PROGRESS";
  const current = state.currentStep;
  const f = current && current.kind === "AGENT" ? current.findings : null;
  const actBtn = (label, color, action) => (
    <button type="button" disabled={busy} onClick={() => act(action)} style={{ cursor: "pointer", border: `1px solid ${color}`, background: "transparent", color, borderRadius: 4, fontSize: 10, fontFamily: M, letterSpacing: 0.5, padding: "3px 10px", textTransform: "uppercase", opacity: busy ? 0.5 : 1 }}>{label}</button>
  );
  return (
    <div style={{ marginTop: 8, border: `1px solid ${C.br}`, borderRadius: 8, overflow: "hidden" }}>
      <button type="button" onClick={() => setOpen((o) => !o)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", background: C.s1, border: "none", cursor: "pointer", color: C.t1, fontFamily: M, fontSize: 11, letterSpacing: 0.4 }}>
        <span style={{ color: C.tl }}>{open ? "▾" : "▸"}</span>
        <span style={{ textTransform: "uppercase", letterSpacing: 0.8 }}>Approval ladder · {steps.length} stages</span>
        <span style={{ marginLeft: "auto", fontSize: 10, color: done ? (state.ladderStatus === "COMPLETED" ? C.gn : C.t3) : C.am }}>{done ? state.ladderStatus : `at "${current?.name || ""}"`}</span>
      </button>
      {open && (
        <div style={{ padding: "8px 10px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: f || !done ? 8 : 0 }}>
            {steps.map((s) => (
              <span key={s.stepOrder} title={s.name} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", display: "inline-block", background: s.state === "done" ? C.gn : s.state === "current" ? C[RAG_HEX[s.rag] || "am"] : C.br }} />
                <span style={{ fontSize: 10, fontFamily: M, color: s.state === "current" ? C.t1 : C.t3 }}>{s.name}{s.kind === "AGENT" ? " ◉" : ""}</span>
              </span>
            ))}
          </div>
          {f && (
            <div style={{ fontSize: 11, color: C.t2, background: C.s1, border: `1px solid ${C.br}`, borderRadius: 5, padding: "6px 8px", marginBottom: 8, lineHeight: 1.45 }}>
              <span style={{ fontSize: 8.5, fontFamily: M, color: f.band === "RED" ? C.rd : f.band === "AMBER" ? C.am : C.gn, letterSpacing: 0.6, textTransform: "uppercase" }}>AI risk review{f.band ? ` · ${f.band}` : ""}{f.deviationCount != null ? ` · ${f.deviationCount} deviation${f.deviationCount === 1 ? "" : "s"}` : ""}</span>
              {f.summary && <><br />{f.summary}</>}
              {f.suggestedAction && <><br /><span style={{ color: C.t3 }}>Suggested: {f.suggestedAction}</span></>}
            </div>
          )}
          {!done && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {actBtn("✓ Approve stage", C.gn, "approve")}
              {state.currentStepOrder > 1 && actBtn("↩ Send back", C.am, "send_back")}
              {actBtn("✕ Reject", C.rd, "reject")}
              {current?.approverRole && <span style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 0.4 }}>role: {current.approverRole}</span>}
            </div>
          )}
          {err && <div style={{ marginTop: 6, fontSize: 10.5, color: C.rd, fontFamily: M }}>⚠ {err}</div>}
        </div>
      )}
    </div>
  );
}

// Artifact canvas (C1) — an editable draft (memo/email/clause/…) the user edits
// in place and can save. Saving persists + indexes the doc (citable later).
function ArtifactCard({ turn, onSave, onRegenerate, onFileInstead }) {
  const toast = useToast();
  const [title, setTitle] = useState(turn.title || "");
  const [content, setContent] = useState(turn.content || "");
  // Reset the editor when a fresh draft arrives (initial draft / regenerate).
  useEffect(() => { setTitle(turn.title || ""); setContent(turn.content || ""); }, [turn.draftNonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  // Redline review mode (Stage 1 of the work editor). `redline` holds the op
  // list + per-change decisions while the user reviews AI-proposed changes;
  // null = plain edit mode.
  const [redline, setRedline] = useState(null); // { ops, decisions, summary, degraded }
  const [redlining, setRedlining] = useState(false);

  const suggestRedlines = async () => {
    if (!content.trim() || redlining) return;
    setRedlining(true);
    try {
      const resp = await fetch("/api/one-legal/redline", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: content, title }) });
      const d = await resp.json().catch(() => ({}));
      if (!d || !d.ok) { toast.error((d && d.error) || "Couldn’t generate redlines — retry."); return; }
      const ops = buildRedline(d.base || content, d.revised || content);
      const changes = countChanges(ops);
      if (changes === 0) { toast.info(d.degraded ? "AI was offline — no redlines suggested." : "No redlines — the draft already matches the playbook."); return; }
      setRedline({ ops, decisions: {}, summary: d.summary || "", degraded: !!d.degraded });
      toast.success(`${changes} suggested change${changes === 1 ? "" : "s"} — accept or reject each.`);
    } catch (e) {
      toast.error(friendlyAIError(e) || "Couldn’t generate redlines — retry.");
    } finally {
      setRedlining(false);
    }
  };
  const setDecision = (id, d) => setRedline((r) => (r ? { ...r, decisions: { ...r.decisions, [id]: d } } : r));
  const setAllDecisions = (d) => setRedline((r) => {
    if (!r) return r;
    const decisions = {};
    for (const op of r.ops) if (op.kind === "change") decisions[op.id] = d;
    return { ...r, decisions };
  });
  const applyRedlines = () => {
    if (!redline) return;
    setContent(applyRedline(redline.ops, redline.decisions));
    setRedline(null);
    toast.success("Redlines applied to the draft — review and save.");
  };

  if (turn.draftLoading) {
    return (
      <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16, display: "flex", alignItems: "center", gap: 10, color: C.t3, fontFamily: M, fontSize: 12 }}>
        <ConsoleOrb state="composing" />
        Drafting…
      </div>
    );
  }
  if (turn.error) {
    return (
      <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 16, color: C.t2, fontSize: 13, lineHeight: 1.6 }}>
        <div style={{ color: C.am, fontFamily: M, fontSize: 11.5, marginBottom: 8 }}>⚠ {turn.error}</div>
        I couldn&rsquo;t generate that draft just now.
      </div>
    );
  }
  const saved = !!turn.savedDocumentId;
  const copy = () => { try { navigator.clipboard?.writeText(content); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ } };
  // CW-4 — export the edited draft as an attorney-grade .docx the reviewer can
  // open in Word and send to the business user. Read-only generation.
  const downloadDocx = async () => {
    if (!content.trim() || downloading) return;
    setDownloading(true);
    try {
      const resp = await fetch("/api/one-legal/artifact-docx", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, content }) });
      if (!resp.ok) throw new Error("export failed");
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const slug = (title || "document").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "document";
      a.download = `${slug}.docx`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("Word document downloaded.");
    } catch {
      // The download silently did nothing before — a failed export looked
      // identical to a slow one. Tell the user so they can retry or copy.
      toast.error("Couldn’t export the Word file — retry, or use Copy.");
    } finally {
      setDownloading(false);
    }
  };
  const isContract = !!turn.createType;
  return (
    <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: 14 }}>
      {/* Phase 7 — unmissable mode signal. This is ASSISTANCE: an editable draft
          that files nothing. No REQ number, no approval trail — contrast with the
          Tracked ResultCard's "Filed REQ · Routed". */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10, padding: "8px 10px", background: C.amG, border: `1px solid ${C.am}55`, borderRadius: 9 }}>
        <span style={{ fontSize: 9, fontFamily: M, color: C.am, border: `1px solid ${C.am}`, borderRadius: 4, padding: "1px 7px", letterSpacing: 0.6, textTransform: "uppercase", flexShrink: 0 }}>Assistance · draft not filed</span>
        <span style={{ fontSize: 11.5, color: C.t2, lineHeight: 1.45, flex: 1, minWidth: 180 }}>Working draft — no REQ number and no approval trail. File it for approval when it&rsquo;s ready to be tracked.</span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 14 }} aria-hidden="true">✎</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Draft title" style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none", color: C.t1, fontFamily: SR, fontSize: 15 }} />
        {turn.playbookApplied && <span title="Seeded from your organization's Contracts Playbook" style={{ fontSize: 9, fontFamily: M, color: C.tl, border: `1px solid ${C.tl}66`, borderRadius: 4, padding: "1px 7px", letterSpacing: 0.4, textTransform: "uppercase", flexShrink: 0 }}>Playbook-seeded</span>}
        <span style={{ fontSize: 9, fontFamily: M, color: C.t4, flexShrink: 0 }}>editable draft</span>
      </div>
      {redline ? (
        <RedlineReview redline={redline} onDecision={setDecision} onAll={setAllDecisions} onApply={applyRedlines} onDiscard={() => setRedline(null)} />
      ) : (
        <>
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            aria-label="Draft content"
            spellCheck
            style={{ width: "100%", minHeight: 260, resize: "vertical", background: C.s1, border: `1px solid ${C.br}`, borderRadius: 8, color: C.t1, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12.5, lineHeight: 1.6, padding: "10px 12px", outline: "none", boxSizing: "border-box" }}
          />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10, alignItems: "center" }}>
            <button type="button" onClick={() => onSave(turn.id, title, content)} disabled={turn.saving || !content.trim()} style={{ ...primaryBtn, opacity: turn.saving || !content.trim() ? 0.5 : 1 }}>{turn.saving ? "Saving…" : saved ? "Save new version" : "Save to workspace"}</button>
            {saved && <span style={{ fontSize: 9.5, fontFamily: M, color: C.gn, border: `1px solid ${C.gn}`, borderRadius: 4, padding: "2px 7px", letterSpacing: 0.5, textTransform: "uppercase" }}>Saved ✓</span>}
            {/* Stage 1 work editor — AI redlines the draft against the playbook; the
                user accepts/rejects each change inline before it touches the text.
                NOT shown on a first-party contract/NDA draft: redlining your own
                fresh paper against your own playbook is the Create/Review mix-up —
                that draft is already on our positions. Reviewing THEIR paper is a
                separate surface. (See Contract Workflows design, PR A/C.) */}
            {!isContract && (
              <button type="button" onClick={suggestRedlines} disabled={redlining || !content.trim()} title="Mark up this draft against your playbook — review each change as a tracked insertion or deletion" style={{ ...chipBtn, borderColor: C.tl, color: C.tl, opacity: redlining || !content.trim() ? 0.5 : 1 }}>{redlining ? "Redlining…" : "⟐ Suggest redlines"}</button>
            )}
            <button type="button" onClick={() => onRegenerate(turn.id, turn.request, turn.language || "English")} style={chipBtn}>↻ Regenerate</button>
            {/* C-11 — regenerate the draft in another language (fixed allowlist, mirrors the /draft route). */}
            <select
              aria-label="Draft language"
              value={turn.language || "English"}
              onChange={(e) => onRegenerate(turn.id, turn.request, e.target.value)}
              style={{ ...chipBtn, cursor: "pointer", paddingRight: 6 }}
              title="Regenerate this draft in another language"
            >
              {["English", "Spanish", "French", "German", "Portuguese", "Italian", "Dutch", "Hindi", "Japanese", "Chinese (Simplified)", "Korean", "Arabic"].map((lng) => (
                <option key={lng} value={lng}>🌐 {lng}</option>
              ))}
            </select>
            <button type="button" onClick={copy} style={chipBtn}>{copied ? "Copied ✓" : "Copy"}</button>
            <button type="button" onClick={downloadDocx} disabled={downloading || !content.trim()} style={{ ...chipBtn, opacity: downloading || !content.trim() ? 0.5 : 1 }}>{downloading ? "Preparing…" : "⬇ Word (.docx)"}</button>
            {onFileInstead && (
              <button
                type="button"
                onClick={() => onFileInstead(turn.request || `Review this draft: ${title}`, turn.createType)}
                title={isContract ? "File through Intake — gets a REQ number, rides the approval ladder, and spawns the linked Contract on approval." : "File this through Intake so it's tracked with a REQ number and an approval trail."}
                style={{ background: C.blG, color: C.bl, border: `1px solid ${C.bl}`, borderRadius: 8, padding: "9px 14px", fontFamily: M, fontSize: 10, letterSpacing: 0.7, textTransform: "uppercase", fontWeight: 700, cursor: "pointer" }}
              >File for approval →</button>
            )}
          </div>
          {turn.degraded && <div style={{ marginTop: 8, fontSize: 10.5, fontFamily: M, color: C.t4 }}>AI drafting was offline — edited from a skeleton.</div>}
        </>
      )}
    </div>
  );
}

// Show the workspace rail only when there's room (embedded full page, wide viewport).
function useWide(min = 1080) {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia(`(min-width:${min}px)`);
    const on = () => setWide(mq.matches);
    on();
    if (mq.addEventListener) { mq.addEventListener("change", on); return () => mq.removeEventListener("change", on); }
    mq.addListener(on); return () => mq.removeListener(on);
  }, [min]);
  return wide;
}

function RailSection({ title, children }) {
  return (
    <div style={{ marginBottom: 22 }}>
      <div style={{ fontSize: 10, fontFamily: M, color: C.t3, letterSpacing: 1.2, textTransform: "uppercase", fontWeight: 600, marginBottom: 10 }}>{title}</div>
      {children}
    </div>
  );
}

// Compact, searchable, collapsible Skills palette (Cowork-style). Replaces the
// single endless scroll: categories collapse by default, a search box filters
// across the whole catalog, and the category holding the active skill opens
// automatically. One row per skill, keyboard-free, with the matching skill
// highlighted the same way as before.
function SkillRow({ skill, active, onRunSkill }) {
  return (
    <button
      type="button"
      onClick={onRunSkill ? () => onRunSkill(skill) : undefined}
      title={skill.desc}
      style={{ width: "100%", textAlign: "left", display: "flex", alignItems: "center", gap: 8, padding: "5px 6px", marginBottom: 1, background: active ? C.emG : "transparent", border: "1px solid transparent", borderRadius: 8, cursor: onRunSkill ? "pointer" : "default", fontSize: 12, color: active ? C.t1 : C.t2, fontWeight: active ? 600 : 400, fontFamily: F }}
    >
      <span style={{ fontSize: 12, color: active ? C.em : C.tl, flexShrink: 0, width: 14, textAlign: "center" }} aria-hidden="true">{skill.icon}</span>
      <span style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{skill.label}</span>
    </button>
  );
}

function SkillsRail({ lastCat, onRunSkill }) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState({});
  const q = query.trim().toLowerCase();
  const isActive = useCallback((s) => !!lastCat && s.cats.includes(lastCat), [lastCat]);

  // The category that currently holds the active (most-recently-routed) skill —
  // opened automatically so the highlighted skill is visible without hunting.
  const activeCat = (() => {
    if (!lastCat) return null;
    const hit = SKILLS.find((s) => s.cats.includes(lastCat));
    return hit ? hit.category : null;
  })();

  const toggle = (cat) => setExpanded((e) => ({ ...e, [cat]: !(cat in e ? e[cat] : cat === activeCat) }));
  const isOpen = (cat) => (cat in expanded ? expanded[cat] : cat === activeCat);

  // Search mode — flat, filtered results across the whole catalog.
  if (q) {
    const hits = SKILLS.filter((s) => s.label.toLowerCase().includes(q) || s.desc.toLowerCase().includes(q) || s.category.toLowerCase().includes(q));
    return (
      <RailSection title="Skills">
        <SkillSearchBox value={query} onChange={setQuery} />
        {hits.length === 0 ? (
          <div style={{ fontSize: 11.5, color: C.t4, padding: "6px 2px" }}>No skills match “{query}”.</div>
        ) : (
          <div style={{ marginTop: 4 }}>
            {hits.map((s) => <SkillRow key={s.id} skill={s} active={isActive(s)} onRunSkill={onRunSkill} />)}
          </div>
        )}
      </RailSection>
    );
  }

  return (
    <RailSection title="Skills">
      <SkillSearchBox value={query} onChange={setQuery} />
      <div style={{ marginTop: 4 }}>
        {SKILL_CATEGORIES.map((cat) => {
          const items = SKILLS.filter((s) => s.category === cat);
          if (items.length === 0) return null;
          const open = isOpen(cat);
          const hasActive = items.some(isActive);
          return (
            <div key={cat} style={{ marginBottom: 2 }}>
              <button
                type="button"
                onClick={() => toggle(cat)}
                aria-expanded={open}
                style={{ width: "100%", textAlign: "left", display: "flex", alignItems: "center", gap: 6, padding: "5px 2px", background: "transparent", border: "none", cursor: "pointer", color: hasActive ? C.em : C.t4 }}
              >
                <span style={{ fontSize: 9, width: 10, flexShrink: 0, transition: "transform .12s", transform: open ? "rotate(90deg)" : "none" }} aria-hidden="true">▸</span>
                <span style={{ fontSize: 8.5, fontFamily: M, letterSpacing: 0.6, textTransform: "uppercase", flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{cat}</span>
                <span style={{ fontSize: 8.5, fontFamily: M, color: C.t4 }}>{items.length}</span>
              </button>
              {open && (
                <div style={{ paddingLeft: 4, marginBottom: 4 }}>
                  {items.map((s) => <SkillRow key={s.id} skill={s} active={isActive(s)} onRunSkill={onRunSkill} />)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </RailSection>
  );
}

function SkillSearchBox({ value, onChange }) {
  return (
    <div style={{ position: "relative", marginBottom: 2 }}>
      <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11, color: C.t4, pointerEvents: "none" }} aria-hidden="true">🔎</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search skills…"
        aria-label="Search skills"
        style={{ width: "100%", boxSizing: "border-box", background: C.cd, border: `1px solid ${C.br}`, borderRadius: 8, color: C.t1, fontFamily: F, fontSize: 12, padding: "6px 26px 6px 26px", outline: "none" }}
      />
      {value && (
        <button type="button" onClick={() => onChange("")} aria-label="Clear search" style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)", background: "transparent", border: "none", color: C.t4, cursor: "pointer", fontSize: 13, lineHeight: 1, padding: 2 }}>×</button>
      )}
    </div>
  );
}

// OL-7: the full-catalogue skills browser as a searchable modal (the
// Harvey/Legora/Claude pattern) — one entry point on the landing instead of a
// wall of chips. Reuses SkillSearchBox + SkillRow + the SKILL_CATEGORIES
// grouping the rail already uses, so there's one source of truth for the list.
function SkillsDrawer({ onRunSkill, onClose }) {
  const [query, setQuery] = useState("");
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const q = query.trim().toLowerCase();
  const run = (s) => { if (onRunSkill) onRunSkill(s); onClose(); };
  const hits = q ? SKILLS.filter((s) => s.label.toLowerCase().includes(q) || s.desc.toLowerCase().includes(q) || s.category.toLowerCase().includes(q)) : null;
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 400, background: "rgba(16,24,40,.35)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "8vh 20px" }}>
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-label="All skills" style={{ width: "100%", maxWidth: 560, maxHeight: "80vh", display: "flex", flexDirection: "column", background: C.bg, border: `1px solid ${C.br}`, borderRadius: 14, boxShadow: "0 12px 48px rgba(16,24,40,.22)", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 16px", borderBottom: `1px solid ${C.br}` }}>
          <span style={{ fontFamily: SR, fontSize: 16, flex: 1 }}>All skills</span>
          <span style={{ fontSize: 10, fontFamily: M, color: C.t4 }}>{SKILLS.length}</span>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: "transparent", border: `1px solid ${C.br}`, color: C.t2, borderRadius: 6, padding: "4px 9px", fontFamily: M, fontSize: 10, cursor: "pointer" }}>Esc</button>
        </div>
        <div style={{ padding: "12px 16px 4px" }}><SkillSearchBox value={query} onChange={setQuery} /></div>
        <div style={{ flex: 1, overflowY: "auto", padding: "4px 16px 16px" }}>
          {hits ? (
            hits.length === 0 ? <div style={{ fontSize: 12.5, color: C.t4, padding: "10px 2px" }}>No skills match &ldquo;{query}&rdquo;.</div>
            : hits.map((s) => <SkillRow key={s.id} skill={s} onRunSkill={run} />)
          ) : (
            SKILL_CATEGORIES.map((cat) => {
              const items = SKILLS.filter((s) => s.category === cat);
              if (!items.length) return null;
              return (
                <div key={cat} style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 8.5, fontFamily: M, letterSpacing: 0.6, textTransform: "uppercase", color: C.t4, margin: "6px 2px 4px" }}>{cat}</div>
                  {items.map((s) => <SkillRow key={s.id} skill={s} onRunSkill={run} />)}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

// OL-6 — confirmation card for a governance ladder started from the console.
// The ladder is now a tracked governed WorkflowInstance; AGENT steps queue a
// PENDING task for a human and never auto-advance.
function LadderCard({ turn }) {
  if (turn.ladderLoading) {
    return (
      <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: "14px 16px", fontSize: 13, color: C.t2, fontFamily: F }}>
        <span style={{ color: C.em }}>⚖</span> Starting the {turn.label} ladder…
      </div>
    );
  }
  if (turn.error) {
    return <div style={{ color: C.rd, fontFamily: M, fontSize: 12, background: C.rdG, border: `1px solid ${C.rd}44`, borderRadius: 8, padding: "9px 11px" }}>⚠ {turn.error}</div>;
  }
  const i = turn.instance || {};
  return (
    <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: "14px 16px", fontFamily: F }}>
      <div style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 1, textTransform: "uppercase", marginBottom: 8 }}>Governance ladder started</div>
      <div style={{ fontSize: 14, fontWeight: 600, color: C.t1, marginBottom: 4 }}>⚖ {i.name || turn.label}</div>
      <div style={{ fontSize: 12.5, color: C.t2, lineHeight: 1.55 }}>
        The ladder is now a tracked, chain-sealed run{typeof i.currentStepOrder === "number" ? ` — currently at step ${i.currentStepOrder}` : ""}
        {i.status ? ` (${String(i.status).toLowerCase().replace(/_/g, " ")})` : ""}. Each AI step queues a recommendation for a human to approve; nothing advances on its own. Track and advance it from the Workflows surface.
      </div>
    </div>
  );
}

// F4 — group the flat Recent list into workflow runs. Every governed step of
// one ONE Legal run is recorded with the same `request` text and lands adjacent
// in the newest-first history, so consecutive same-request rows are one run.
function groupRecentRuns(items) {
  const groups = [];
  for (const h of items) {
    // Prefer the persisted run id (O3); fall back to shared request text for
    // older rows recorded before the column existed.
    const key = h.workflowRunId ? `run:${h.workflowRunId}` : `req:${(h.request || "").trim()}`;
    const last = groups[groups.length - 1];
    if ((h.workflowRunId || (h.request || "").trim()) && last && last.key === key) last.items.push(h);
    else groups.push({ key, request: h.request, items: [h] });
  }
  return groups;
}
// Deep-link a recorded step to its exact resource (contracts read ?contract=).
function navParamsForHistory(h) {
  return h && h.navigate === "contracts" && h.resourceId ? { contract: h.resourceId } : undefined;
}

// A multi-step workflow run in the Recent list: the request we ran, the ordered
// steps we followed, and each step's outcome — expandable, each step a deep link.
function RunGroupRow({ group, onNavigate, onReopenRun }) {
  const [open, setOpen] = useState(false);
  const steps = [...group.items].reverse(); // recorded desc → show chronological
  const anyError = group.items.some((h) => h.status === "error");
  const title = (group.request || steps[0]?.title || "Workflow run").trim();
  return (
    <div style={{ marginBottom: 3, border: `1px solid ${C.br}`, borderRadius: 8, overflow: "hidden" }}>
      <button type="button" onClick={() => setOpen((o) => !o)} title="Show this workflow — request, steps, outcome" style={{ width: "100%", textAlign: "left", display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", background: C.s1, border: "none", cursor: "pointer" }}>
        <span aria-hidden="true" style={{ fontSize: 10, color: C.tl, flexShrink: 0 }}>{open ? "▾" : "▸"}</span>
        <span aria-hidden="true" style={{ fontSize: 11, color: anyError ? C.am : C.gn, flexShrink: 0 }}>⛓</span>
        <span style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 11.5, color: C.t1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</div>
          <div style={{ fontSize: 9.5, color: C.t4, fontFamily: M }}>Workflow · {steps.length} steps{anyError ? " · 1+ failed" : ""}</div>
        </span>
      </button>
      {onReopenRun && group.request && (
        <button type="button" onClick={() => onReopenRun(group.request)} title="Reopen the full plan in the ONE Legal window to continue it" style={{ width: "100%", textAlign: "left", display: "flex", alignItems: "center", gap: 6, padding: "6px 8px", background: "transparent", border: "none", borderTop: `1px solid ${C.br}`, color: C.em, fontFamily: M, fontSize: 10, letterSpacing: 0.5, textTransform: "uppercase", cursor: "pointer" }}>
          <span aria-hidden="true">⟲</span> Reopen workflow in ONE Legal
        </button>
      )}
      {open && (
        <div style={{ padding: "2px 6px 6px" }}>
          {steps.map((h, i) => {
            const nav = h.navigate && onNavigate ? () => onNavigate(h.navigate, navParamsForHistory(h)) : undefined;
            return (
              <button key={h.id} type="button" onClick={nav} style={{ width: "100%", textAlign: "left", display: "flex", alignItems: "center", gap: 8, padding: "5px 6px", background: "transparent", border: "none", borderTop: `1px solid ${C.br}`, cursor: nav ? "pointer" : "default" }}>
                <span style={{ fontSize: 9, fontFamily: M, color: C.t4, flexShrink: 0, width: 14 }}>{i + 1}</span>
                <span aria-hidden="true" style={{ fontSize: 11, color: h.status === "error" ? C.rd : C.gn, flexShrink: 0 }}>{h.status === "error" ? "✕" : "✓"}</span>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 11, color: C.t2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{h.resourceLabel || h.title}</div>
                  <div style={{ fontSize: 9, color: C.t4, fontFamily: M }}>{h.toolId || h.kind}</div>
                </span>
                {nav && <span aria-hidden="true" style={{ fontSize: 10, color: C.t4, flexShrink: 0 }}>→</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Cowork-style right rail (à la Claude): Progress / Working folder / Context /
// Skills, all derived from the live turns — no separate state.
function WorkspaceRail({ turns, onOpenTicket, onNavigate, history, onRunSkill, onReopen, onReopenRun, historyScope, onHistoryScope }) {
  const last = turns[turns.length - 1] || null;
  const progress = (() => {
    if (!last) return [];
    if (last.kind === "ask") return [
      { label: "Understanding your question", state: "done" },
      { label: last.answerLoading ? "Answering" : "Answered", state: last.answerLoading ? "active" : "done" },
    ];
    if (last.kind === "compound") return last.tasks.map((tk) => ({ label: tk.title, state: tk.error ? "error" : (tk.result || tk.toolResult) ? "done" : (tk.state === "running" || tk.state === "awaiting") ? "active" : "pending" }));
    if (last.kind === "research") return [
      { label: "Planning research", state: "done" },
      { label: last.researchLoading ? "Searching + reading documents" : "Researched", state: last.researchLoading ? "active" : last.error ? "error" : "done" },
      { label: last.researchLoading ? "Synthesizing answer" : "Answered", state: last.researchLoading ? "pending" : last.error ? "error" : "done" },
    ];
    if (last.kind === "legal-research") return [
      { label: "Planning research", state: "done" },
      { label: last.researchLoading ? "Searching legal databases" : "Searched authorities", state: last.researchLoading ? "active" : last.error ? "error" : "done" },
      { label: last.researchLoading ? "Synthesizing answer" : "Answered", state: last.researchLoading ? "pending" : last.error ? "error" : "done" },
    ];
    if (last.kind === "artifact") return [
      { label: last.draftLoading ? "Drafting" : "Drafted", state: last.draftLoading ? "active" : last.error ? "error" : "done" },
      { label: last.savedDocumentId ? "Saved to workspace" : last.saving ? "Saving" : "Edit + save", state: last.savedDocumentId ? "done" : last.saving ? "active" : "pending" },
    ];
    if (last.kind === "analyze") return [
      { label: "Reading document", state: last.uploading ? "active" : "done" },
      { label: last.analyzeLoading ? "Analyzing" : last.error ? "Analysis" : "Analyzed", state: last.uploading ? "pending" : last.analyzeLoading ? "active" : last.error ? "error" : "done" },
    ];
    if (last.kind === "skill-review") return [
      { label: last.reviewLoading && !last.matched ? "Matching a playbook" : "Matched a playbook", state: last.reviewLoading && !last.matched ? "active" : last.error ? "error" : "done" },
      { label: last.reviewLoading || last.streaming ? "Running the review" : last.error ? "Review" : "Reviewed", state: last.reviewLoading || last.streaming ? "active" : last.error ? "error" : "done" },
    ];
    if (last.kind === "ladder") return [
      { label: last.ladderLoading ? "Starting the governance ladder" : last.error ? "Start" : "Ladder started", state: last.ladderLoading ? "active" : last.error ? "error" : "done" },
    ];
    return (last.steps || []).map((s) => ({ label: s.label, state: s.state }));
  })();

  // Results produced across the session (single turns + compound tasks).
  const resultsOf = (t) => t.kind === "file" && t.result ? [t.result] : t.kind === "compound" ? t.tasks.filter((tk) => tk.result).map((tk) => tk.result) : [];
  const artifacts = [];
  for (const t of turns) {
    for (const r of resultsOf(t)) {
      artifacts.push({ kind: "ticket", label: r.ticketId, sub: r.classification?.category || "Intake ticket", onClick: () => onOpenTicket(r.ticketId) });
      for (const m of (r.spawned?.matters || [])) artifacts.push({ kind: "matter", label: m.title || m.number || m.id || "Matter", sub: "Matter", onClick: onNavigate ? () => onNavigate("matters") : null });
      for (const c of (r.spawned?.contracts || [])) artifacts.push({ kind: "contract", label: c.title || c.id || "Contract", sub: "Contract", onClick: onNavigate ? () => onNavigate("contracts") : null });
    }
    // B2: uploaded + analyzed documents.
    if (t.kind === "analyze" && t.documentId) {
      artifacts.push({ kind: "document", label: t.fileName || "Document", sub: t.error ? "Upload failed" : "Uploaded · analyzed", onClick: null });
    }
    // C1: saved canvas drafts.
    if (t.kind === "artifact" && t.savedDocumentId) {
      artifacts.push({ kind: "document", label: t.title || "Draft", sub: "Draft · saved", onClick: null });
    }
    // Governed tool results (OL-2): a created matter/DSAR/etc.
    if (t.kind === "compound") for (const tk of t.tasks) if (tk.toolResult) {
      const nav = tk.toolResult.navigate;
      artifacts.push({ kind: nav === "matters" ? "matter" : nav === "contracts" ? "contract" : "ticket", label: tk.toolResult.resourceLabel, sub: tk.toolResult.label, onClick: onNavigate ? () => onNavigate(nav) : null });
    }
  }

  let lastCat = null, lastRule = null;
  for (let i = turns.length - 1; i >= 0 && !lastCat; i--) {
    const rs = resultsOf(turns[i]);
    if (rs.length) { const r = rs[rs.length - 1]; lastCat = r.classification?.category || null; lastRule = r.classification?.routingRule || null; }
  }

  const dot = (state) => state === "done" ? <span style={{ color: C.gn }}>✓</span>
    : state === "active" ? <span style={{ width: 10, height: 10, borderRadius: "50%", border: `2px solid ${C.br}`, borderTopColor: C.em, display: "inline-block", animation: "sp .7s linear infinite" }} />
    : state === "error" ? <span style={{ color: C.rd }}>✕</span>
    : <span style={{ width: 8, height: 8, borderRadius: "50%", border: `1.5px solid ${C.br}`, display: "inline-block" }} />;
  const fileIcon = (k) => k === "ticket" ? "🎫" : k === "matter" ? "▣" : k === "contract" ? "▤" : k === "document" ? "📄" : "▪";

  return (
    <div style={{ width: 300, flexShrink: 0, borderLeft: `1px solid ${C.br}`, background: C.s1, overflowY: "auto", padding: "20px 18px", minHeight: 0 }}>
      <RailSection title="Progress">
        {progress.length === 0 ? <div style={{ fontSize: 12, color: C.t4 }}>No active task — file a request or ask a question.</div> :
          progress.map((p, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 9, padding: "4px 0" }}>
              <span style={{ width: 14, display: "inline-flex", justifyContent: "center", fontSize: 12 }} aria-hidden="true">{dot(p.state)}</span>
              <span style={{ fontSize: 12, color: p.state === "done" ? C.t3 : p.state === "error" ? C.rd : C.t1, textDecoration: p.state === "done" ? "line-through" : "none", textDecorationColor: C.t4 }}>{p.label}</span>
            </div>
          ))}
      </RailSection>

      <RailSection title="Working folder">
        {artifacts.length === 0 ? <div style={{ fontSize: 12, color: C.t4 }}>Nothing filed yet.</div> :
          artifacts.map((a, i) => (
            <button key={i} type="button" onClick={a.onClick || undefined} style={{ width: "100%", textAlign: "left", display: "flex", alignItems: "center", gap: 9, padding: "7px 8px", marginBottom: 4, background: C.cd, border: `1px solid ${C.br}`, borderRadius: 8, cursor: a.onClick ? "pointer" : "default" }}>
              <span aria-hidden="true" style={{ fontSize: 13 }}>{fileIcon(a.kind)}</span>
              <span style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12, color: C.t1, fontFamily: M, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{a.label}</div>
                <div style={{ fontSize: 10, color: C.t4 }}>{a.sub}</div>
              </span>
            </button>
          ))}
      </RailSection>

      <RailSection title="Recent">
        {onHistoryScope && (
          <div style={{ display: "flex", gap: 4, marginBottom: 10 }}>
            {[["session", "This session"], ["mine", "My activity"]].map(([key, label]) => {
              const active = historyScope === key;
              return (
                <button key={key} type="button" onClick={() => onHistoryScope(key)} style={{
                  flex: 1, padding: "5px 6px", fontSize: 10, fontFamily: M, letterSpacing: 0.3, cursor: "pointer",
                  borderRadius: 6, border: `1px solid ${active ? C.em : C.br}`,
                  background: active ? C.emG : "transparent", color: active ? C.em : C.t3, fontWeight: active ? 700 : 500,
                }}>{label}</button>
              );
            })}
          </div>
        )}
        {(!history || history.length === 0)
          ? <div style={{ fontSize: 12, color: C.t4 }}>{historyScope === "mine" ? "No activity yet across your sessions." : "Nothing in this session yet."}</div>
          : groupRecentRuns(history.slice(0, historyScope === "mine" ? 20 : 8)).map((g, gi) => {
            // A workflow run (2+ steps sharing one request) renders as an
            // expandable group — the request, the steps, and each outcome.
            if (g.items.length > 1) return <RunGroupRow key={`run-${gi}`} group={g} onNavigate={onNavigate} onReopenRun={onReopenRun} />;
            // A single task keeps the one-row behaviour: reopen if it has a
            // saved answer, else navigate to its resource.
            const h = g.items[0];
            const canReopen = !!(h.hasAnswer && onReopen);
            const canNavigate = !!(h.navigate && onNavigate);
            const clickable = canReopen || canNavigate;
            const onClick = canReopen ? () => onReopen(h) : canNavigate ? () => onNavigate(h.navigate, navParamsForHistory(h)) : undefined;
            return (
              <button key={h.id} type="button" onClick={onClick} title={canReopen ? "Reopen this" : undefined} style={{ width: "100%", textAlign: "left", display: "flex", alignItems: "center", gap: 9, padding: "6px 8px", marginBottom: 3, background: "transparent", border: `1px solid ${C.br}`, borderRadius: 8, cursor: clickable ? "pointer" : "default" }}>
                <span aria-hidden="true" style={{ fontSize: 12, color: h.status === "error" ? C.rd : C.gn }}>{h.status === "error" ? "✕" : "✓"}</span>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 11.5, color: C.t2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{h.resourceLabel || h.title}</div>
                  <div style={{ fontSize: 9.5, color: C.t4, fontFamily: M }}>{h.toolId || h.kind}</div>
                </span>
                {canReopen && <span aria-hidden="true" style={{ fontSize: 11, color: C.t4, flexShrink: 0 }}>↩</span>}
              </button>
            );
          })}
      </RailSection>

      <RailSection title="Context">
        {["Intake pipeline", lastRule ? `Routing · ${lastRule}` : "Routing rules", "Audit chain · sealed", "Matter / Contract auto-spawn"].map((c, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", fontSize: 12, color: C.t2 }}>
            <span style={{ color: C.tl }} aria-hidden="true">◦</span>{c}
          </div>
        ))}
      </RailSection>

      <SkillsRail lastCat={lastCat} onRunSkill={onRunSkill} />
    </div>
  );
}

// CW-1 — the clarify-before-file card. Collects the missing facts for a
// request's category inline, then files a complete ticket. Gathers input only;
// filing still runs through the governed intake chokepoint.
function ClarifyCard({ turn, onFile }) {
  const [answers, setAnswers] = useState({});
  const set = (k, v) => setAnswers((a) => ({ ...a, [k]: v }));
  const missing = Array.isArray(turn.missing) ? turn.missing : [];
  const allAnswered = missing.every((f) => String(answers[f.key] || "").trim());
  const build = () => {
    const lines = missing
      .filter((f) => String(answers[f.key] || "").trim())
      .map((f) => `${f.label}: ${String(answers[f.key]).trim()}`);
    // CW-3: carry the governing-law descriptor for the detected jurisdiction
    // into the filed ticket so the draft starts with the right law.
    if (turn.governingLaw) lines.push(`Governing law: ${turn.governingLaw}`);
    return lines.length ? `${turn.baseText}\n\n${lines.join("\n")}` : turn.baseText;
  };
  const detected = Object.values(turn.extracted || {});
  return (
    <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: "14px 16px" }}>
      <div style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 1, textTransform: "uppercase", marginBottom: 8 }}>
        A few details before I file{turn.category ? ` · ${turn.category}` : ""}
      </div>
      {(detected.length > 0 || turn.governingLaw) && (
        <div style={{ fontSize: 12, color: C.t3, marginBottom: 12 }}>
          Detected — {[...detected, turn.governingLaw ? `governing law: ${turn.governingLaw}` : null].filter(Boolean).join(" · ")}
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {missing.map((f) => (
          <div key={f.key}>
            <div style={{ fontSize: 13, color: C.t1, marginBottom: 6 }}>{f.question}</div>
            {f.kind === "choice" && Array.isArray(f.options) ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {f.options.map((opt) => {
                  const sel = answers[f.key] === opt;
                  return (
                    <button key={opt} type="button" onClick={() => set(f.key, opt)}
                      style={{ background: sel ? C.em : "transparent", color: sel ? C.bg : C.t2, border: `1px solid ${sel ? C.em : C.br}`, borderRadius: 999, padding: "6px 12px", fontSize: 12, cursor: "pointer" }}>
                      {opt}
                    </button>
                  );
                })}
              </div>
            ) : (
              <input type="text" value={answers[f.key] || ""} onChange={(e) => set(f.key, e.target.value)} placeholder={f.label}
                style={{ width: "100%", background: C.bg, color: C.t1, border: `1px solid ${C.br}`, borderRadius: 8, padding: "8px 10px", fontSize: 13, boxSizing: "border-box" }} />
            )}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 14 }}>
        <button type="button" onClick={() => onFile(build())} disabled={!allAnswered}
          style={{ ...primaryBtn, opacity: allAnswered ? 1 : 0.5, cursor: allAnswered ? "pointer" : "not-allowed" }}>
          File request ⏎
        </button>
        <button type="button" onClick={() => onFile(build())}
          style={{ background: "transparent", border: "none", color: C.t4, fontFamily: M, fontSize: 9.5, letterSpacing: 0.5, textTransform: "uppercase", cursor: "pointer" }}>
          File with what I have
        </button>
      </div>
    </div>
  );
}

export function CommandConsole({ open, embedded, initialText, onClose, onNavigate }) {
  const toast = useToast();
  const [turns, setTurns] = useState([]);
  const [input, setInput] = useState("");
  const [me, setMe] = useState(null);
  const [sessionId, setSessionId] = useState(null);
  const [history, setHistory] = useState([]);
  // "My activity": the Recent rail can show just this session's tasks
  // (default) or everything this user has run across all their ONE Legal
  // sessions. The scope drives which /history query runs.
  const [historyScope, setHistoryScope] = useState("session");
  // OL-6: a document the user attached but has NOT run yet. Attaching only
  // *stages* the file (upload + index); nothing executes until the user submits
  // with Enter / Route (optionally after typing a question). `staging` is the
  // upload-in-flight flag.
  const [stagedDoc, setStagedDoc] = useState(null);
  const [staging, setStaging] = useState(false);
  // OL-7: the full-catalogue skills browser (modal) open state.
  const [skillsOpen, setSkillsOpen] = useState(false);
  const scrollRef = useRef(null);
  const startedRef = useRef(false);
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const recordedRef = useRef(new Set());
  // G1-2 — trigger keywords of active authored workflows, so a request that
  // matches a user-built workflow is routed to the governed planner (/run).
  const authoredKwRef = useRef([]);
  // E1 / SK-5 — the skill a `prefill` click armed the composer with, so
  // submitting the completed prompt dispatches to the skill's own surface
  // (draft canvas / governed playbook incl. its pinned reviewSkillId / router)
  // instead of being re-classified by intake triage.
  const pendingSkillRef = useRef(null);
  // When the user issues a bare review command with no document in play
  // ("review a third-party MSA"), we ask for the contract text and arm this;
  // the next substantial paste is treated as the contract to grade.
  const pendingReviewRef = useRef(null);
  // The in-flight deep-review stream's AbortController, so the Stop button can
  // end it and keep whatever has streamed so far.
  const reviewAbortRef = useRef(null);
  // The document the conversation is currently centred on (the last one the
  // user uploaded). A follow-up question ("what are the two findings") carries
  // this id so /ask grounds on the WHOLE document, not a keyword sliver of it —
  // and so re-uploads of the same file don't fan out into duplicate excerpts.
  const activeDocRef = useRef(null);
  // Live mirror of the active document for the UI: a ref doesn't re-render, but
  // the persistent "working document" pill has to react when a doc attaches or
  // detaches. Kept in lock-step with activeDocRef everywhere it changes.
  const [activeDoc, setActiveDoc] = useState(null);
  // US-first: the review jurisdiction. Defaults to the US baseline so the
  // review reads native to a US GC (the skills themselves are India-anchored).
  // The toggle under the composer flips it; a ref mirror lets runSkillReview
  // read the current choice without re-binding its callback.
  const [jurisdiction, setJurisdiction] = useState("US");
  const jurisdictionRef = useRef("US");
  useEffect(() => { jurisdictionRef.current = jurisdiction; }, [jurisdiction]);
  // Live mirror of `turns` so a follow-up can read the conversation so far
  // without the callback closing over a stale array — the basis for threading
  // prior context (the deep review just produced, earlier answers) into the
  // next question, the way Cowork / a chat thread carries its own history.
  const turnsRef = useRef([]);
  useEffect(() => { turnsRef.current = turns; }, [turns]);

  const isOpen = embedded || open;
  const wide = useWide(1080);

  const patchTurn = useCallback((turnId, patch) => {
    setTurns((ts) => ts.map((t) => (t.id === turnId ? { ...t, ...patch } : t)));
  }, []);
  const patchStep = useCallback((turnId, key, state, detail) => {
    setTurns((ts) => ts.map((t) => t.id !== turnId ? t : { ...t, steps: t.steps.map((s) => s.key === key ? { ...s, state, ...(detail !== undefined ? { detail } : {}) } : s) }));
  }, []);

  // Insert the "dispatch" step (only present when the pipeline spawns
  // downstream work) just before the terminal "done" step.
  const ensureDispatchStep = useCallback((turnId) => {
    setTurns((ts) => ts.map((t) => {
      if (t.id !== turnId || t.steps.some((s) => s.key === "dispatch")) return t;
      const doneIdx = t.steps.findIndex((s) => s.key === "done");
      const at = doneIdx === -1 ? t.steps.length : doneIdx;
      const dispatch = { key: "dispatch", label: "Dispatching to the module", state: "pending", detail: null };
      return { ...t, steps: [...t.steps.slice(0, at), dispatch, ...t.steps.slice(at)] };
    }));
  }, []);

  // Task-scoped patchers for the compound (multi-task) execution window.
  const patchTask = useCallback((turnId, taskId, patch) => {
    setTurns((ts) => ts.map((t) => t.id !== turnId ? t : { ...t, tasks: t.tasks.map((tk) => tk.id === taskId ? { ...tk, ...patch } : tk) }));
  }, []);
  const patchTaskStep = useCallback((turnId, taskId, key, state, detail) => {
    setTurns((ts) => ts.map((t) => t.id !== turnId ? t : { ...t, tasks: t.tasks.map((tk) => tk.id !== taskId ? tk : { ...tk, steps: tk.steps.map((s) => s.key === key ? { ...s, state, ...(detail !== undefined ? { detail } : {}) } : s) }) }));
  }, []);
  const ensureTaskDispatch = useCallback((turnId, taskId) => {
    setTurns((ts) => ts.map((t) => t.id !== turnId ? t : { ...t, tasks: t.tasks.map((tk) => {
      if (tk.id !== taskId || tk.steps.some((s) => s.key === "dispatch")) return tk;
      const di = tk.steps.findIndex((s) => s.key === "done");
      const at = di === -1 ? tk.steps.length : di;
      return { ...tk, steps: [...tk.steps.slice(0, at), { key: "dispatch", label: "Dispatching to the module", state: "pending", detail: null }, ...tk.steps.slice(at)] };
    }) }));
  }, []);

  // Deterministic sync fallback — mirrors the streamed plan over the one-shot
  // route, driven into whatever "sink" the caller provides.
  const execRequestSync = useCallback(async (text, on, type) => {
    const p = fetch("/api/intake/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, ...(type ? { type } : {}) }) })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })));
    on.step("read", "active"); await wait(450); on.step("read", "done");
    on.step("classify", "active"); await wait(600);
    let res;
    try { res = await p; } catch (e) { on.step("classify", "error"); on.error(String(e.message || e)); return; }
    if (!res.ok || !res.d.ok) { on.step("classify", "error"); on.error(res.d?.error || "Request failed"); return; }
    const d = res.d;
    on.step("classify", "done", `→ ${d.classification.category}`);
    on.step("route", "active"); await wait(500); on.step("route", "done", `→ ${d.classification.team} · ${d.classification.priority}`);
    on.step("file", "active"); await wait(500); on.step("file", "done", `→ ${d.ticketId}`);
    const spawnN = (d.spawned?.matters?.length || 0) + (d.spawned?.contracts?.length || 0);
    if (spawnN > 0) { on.dispatch(); on.step("dispatch", "active"); await wait(500); on.step("dispatch", "done", `→ ${d.spawned.matters.length} matter(s), ${d.spawned.contracts.length} contract(s)`); }
    on.step("done", "active"); await wait(300); on.step("done", "done");
    on.result(d);
  }, []);

  // One request → the governed intake pipeline (SSE), driven into a sink (a
  // top-level turn, or one task of a compound turn). Falls back to sync.
  const execRequest = useCallback(async (text, on, type) => {
    let response;
    try {
      response = await fetch("/api/intake/request-stream", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, ...(type ? { type } : {}) }) });
    } catch { return execRequestSync(text, on, type); }
    const ctype = response.headers.get("content-type") || "";
    if (!response.ok || !response.body || !ctype.includes("text/event-stream")) {
      if (!response.ok) {
        let msg = "Request failed";
        try { const j = await response.json(); msg = j.error || msg; } catch { /* ignore */ }
        on.step("classify", "error"); on.error(msg); return;
      }
      return execRequestSync(text, on, type);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let sawFrame = false;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          const dataLine = frame.split("\n").find((l) => l.startsWith("data: "));
          if (!dataLine) continue;
          try {
            const f = JSON.parse(dataLine.slice(6)); sawFrame = true;
            if (f.type === "step") { if (f.key === "dispatch") on.dispatch(); on.step(f.key, f.state, f.detail); }
            else if (f.type === "result") on.result(f.result);
            else if (f.type === "error") on.error(f.error);
          } catch { /* skip malformed */ }
        }
      }
    } catch (e) {
      if (!sawFrame) return execRequestSync(text, on, type);
      on.error(String(e.message || e));
    }
  }, [execRequestSync]);

  const sinkTurn = useCallback((turnId) => ({
    step: (k, s, d) => patchStep(turnId, k, s, d),
    dispatch: () => ensureDispatchStep(turnId),
    result: (d) => patchTurn(turnId, { result: d }),
    error: (m) => patchTurn(turnId, { error: m }),
  }), [patchStep, ensureDispatchStep, patchTurn]);
  const sinkTask = useCallback((turnId, taskId) => ({
    step: (k, s, d) => patchTaskStep(turnId, taskId, k, s, d),
    dispatch: () => ensureTaskDispatch(turnId, taskId),
    result: (d) => patchTask(turnId, taskId, { result: d }),
    error: (m) => patchTask(turnId, taskId, { error: m }),
  }), [patchTaskStep, ensureTaskDispatch, patchTask]);

  const runFile = useCallback((turnId, text, type) => execRequest(text, sinkTurn(turnId), type), [execRequest, sinkTurn]);

  // Compound: run each task into its own slot. Tasks with a governed tool
  // proposal WAIT for the human Approve keystroke; the rest run the intake
  // pipeline immediately.
  const runCompound = useCallback(async (turnId, tasks) => {
    // Independent (non-tool) tasks run in PARALLEL (Cowork-style sub-agents);
    // tool tasks wait for the human Approve keystroke.
    await Promise.all(tasks.map(async (task) => {
      if (task.tool) { patchTask(turnId, task.id, { state: "awaiting" }); return; }
      patchTask(turnId, task.id, { state: "running" });
      await execRequest(task.request, sinkTask(turnId, task.id));
      patchTask(turnId, task.id, { state: "done" });
    }));
  }, [execRequest, sinkTask, patchTask]);

  // Human approved a proposed tool → execute it via the governed act route,
  // which writes the AgentDecision + chain-sealed audit. `targetId` is the
  // chosen resource for tools that act on one (e.g. a legal hold's matter).
  const approveTask = useCallback(async (turnId, task, targetId, values) => {
    patchTask(turnId, task.id, { state: "running" });
    patchTaskStep(turnId, task.id, "read", "done");
    patchTaskStep(turnId, task.id, "classify", "done", `→ ${task.tool.label}`);
    patchTaskStep(turnId, task.id, "route", "done");
    patchTaskStep(turnId, task.id, "file", "active");
    // Multi-step workflow → consolidate into ONE tracked ticket whose ladder is
    // the plan's steps (not one REQ per step). Pass the run id + this step's index
    // + the plan labels so the server advances the single ticket in place.
    const turn = turnsRef.current.find((t) => t.id === turnId);
    const steps = turn && turn.kind === "compound" ? (turn.tasks || []) : [];
    const workflow = turn && turn.workflowRunId && steps.length > 1
      ? { runId: turn.workflowRunId, stepIndex: Math.max(0, steps.findIndex((tk) => tk.id === task.id)), labels: steps.map((tk) => tk.title || "") }
      : null;
    try {
      const r = await fetch("/api/one-legal/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ toolId: task.tool.id, text: task.request, targetId: targetId || null, values: values || null, workflow }) });
      const d = await r.json();
      if (!r.ok || !d.ok) { patchTaskStep(turnId, task.id, "file", "error"); patchTask(turnId, task.id, { error: d.error || "Action failed", state: "done" }); return; }
      patchTaskStep(turnId, task.id, "file", "done", `→ ${d.resourceLabel}`);
      patchTaskStep(turnId, task.id, "done", "done");
      patchTask(turnId, task.id, { toolResult: d, state: "done" });
    } catch (e) { patchTaskStep(turnId, task.id, "file", "error"); patchTask(turnId, task.id, { error: String(e.message || e), state: "done" }); }
  }, [patchTask, patchTaskStep]);

  // Human declined the tool → fall back to filing the task as an intake ticket.
  const fileTaskAsTicket = useCallback((turnId, task) => {
    patchTask(turnId, task.id, { tool: null, state: "running" });
    execRequest(task.request, sinkTask(turnId, task.id)).then(() => patchTask(turnId, task.id, { state: "done" }));
  }, [execRequest, sinkTask, patchTask]);

  // Build the conversation so far as a compact [{role, text}] list, so a
  // follow-up is answered in context (the deep review just produced, earlier
  // answers) — the thread-aware behaviour of Cowork / a chat. Reads the live
  // turns mirror, skips the in-flight turn, bounds each item and the total.
  const buildConversation = useCallback((exceptTurnId) => {
    const outOf = (t) => {
      if (t.kind === "analyze") return t.analysis;
      if (t.kind === "skill-review") return t.matched ? `[Deep review — ${t.matched.title}]\n${t.answer || ""}` : t.answer;
      return t.answer; // ask / research / legal-research
    };
    const msgs = [];
    let budget = 8000;
    for (const t of turnsRef.current) {
      if (t.id === exceptTurnId) continue;
      const out = String(outOf(t) || "").trim();
      const req = String(t.request || "").trim();
      if (!out && !req) continue;
      if (req) msgs.push({ role: "user", text: req.slice(0, 1500) });
      if (out) msgs.push({ role: "assistant", text: out.slice(0, 3000) });
    }
    // Keep the most recent exchanges within budget (newest-first trim).
    const kept = [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      budget -= m.text.length;
      if (budget < 0 && kept.length > 0) break;
      kept.unshift(m);
    }
    return kept;
  }, []);

  // Answer a QUESTION — capability overview (built-in) or a model answer that
  // degrades gracefully. Never files a ticket.
  const runAsk = useCallback(async (turnId, text, capability) => {
    if (capability) { patchTurn(turnId, { answerLoading: false, capability: true }); return; }
    patchTurn(turnId, { answerLoading: true });
    try {
      // K1.3 — cited Q&A. The server retrieves from the org's own documents
      // (@aegis/search) and grounds the answer; it returns the sources it drew
      // on. Degrades to a general answer server-side when there's nothing to
      // cite, so behaviour is never worse than before.
      const resp = await fetch("/api/one-legal/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Pass the conversation's active document (grounds on its full text)
        // AND the conversation so far (so "what are the two findings" is
        // answered from the review already produced) — the Cowork/chat feel.
        body: JSON.stringify({ text, documentId: activeDocRef.current?.documentId || undefined, conversation: buildConversation(turnId) }),
      });
      const data = await resp.json().catch(() => ({}));
      if (data && data.ok && (data.answer || "").trim()) {
        patchTurn(turnId, { answer: String(data.answer).trim(), sources: Array.isArray(data.sources) ? data.sources : [], grounded: !!data.grounded, citations: data.citations || null, nav: Array.isArray(data.nav) ? data.nav : [], answerLoading: false });
      } else if (data && data.error) {
        patchTurn(turnId, { answerLoading: false, answerError: data.error });
      } else {
        patchTurn(turnId, { answerLoading: false, answerError: "I couldn't answer that just now." });
      }
    } catch (e) {
      patchTurn(turnId, { answerLoading: false, answerError: friendlyAIError(e) });
    }
  }, [patchTurn, buildConversation]);

  // Force-file text as a request (used by "File this as a request →" and by the
  // Tracked creation path). An optional `type` files the ticket under a specific
  // Intake request type ("NDA Request" / "Contract Review") so the spawn-on-
  // approval contract pipeline recognises it; omitted, the classifier decides.
  const fileRequest = useCallback((text, type) => {
    const t = text.trim();
    if (t.length < 3) return;
    const id = ++TURN_SEQ;
    setTurns((ts) => [...ts, { id, kind: "file", request: t, type: type || null, steps: baseSteps(), result: null, error: null }]);
    setInput("");
    runFile(id, t, type);
  }, [runFile]);

  // CW-1 — clarify-before-file. Ask /api/intake/clarify whether key facts for
  // this request's category are missing; if so, render a clarify turn to collect
  // them, then file a complete ticket. Degrade-safe: on no-missing or any error,
  // file directly (unchanged behavior). Gathers input only — the file still
  // goes through the governed intake chokepoint.
  const clarifyThenFile = useCallback(async (text) => {
    const t = text.trim();
    if (t.length < 3) return;
    let data = null;
    try {
      const r = await fetch("/api/intake/clarify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: t }) });
      if (r.ok) data = await r.json();
    } catch { /* degrade → file directly */ }
    if (data && data.ok && Array.isArray(data.missing) && data.missing.length > 0) {
      const id = ++TURN_SEQ;
      setTurns((ts) => [...ts, { id, kind: "clarify", request: t, baseText: t, category: data.category, missing: data.missing, extracted: data.extracted || {}, governingLaw: data.governingLaw || null }]);
      return;
    }
    fileRequest(t);
  }, [fileRequest]);

  // B2 — upload a document, then deep-read it. The file is extracted +
  // persisted + indexed server-side; the analysis is a single-document read.
  // The uploaded doc also becomes citable by later questions in the console.
  // OL-6: stage a document — upload + index only, NO analysis. The staged
  // file sits by the composer until the user explicitly submits (Enter/Route),
  // optionally after typing a question or picking a skill.
  const uploadDocument = useCallback(async (file) => {
    if (!file) return;
    setStaging(true);
    setStagedDoc(null);
    try {
      const contentBase64 = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || "").split(",")[1] || "");
        r.onerror = () => reject(new Error("Could not read the file."));
        r.readAsDataURL(file);
      });
      const up = await fetch("/api/one-legal/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, mimeType: file.type, contentBase64, sessionId }),
      }).then((r) => r.json()).catch(() => ({}));
      setStaging(false);
      if (!up || !up.ok) { setStagedDoc({ fileName: file.name, error: (up && up.error) || "Upload failed." }); return; }
      setStagedDoc({ documentId: up.documentId, fileName: file.name, chars: up.charCount || 0 });
      // Remember it as the conversation's active document so later follow-ups
      // ground on its full text (survives analyze → deep-review → follow-up).
      activeDocRef.current = { documentId: up.documentId, name: file.name };
      setActiveDoc({ documentId: up.documentId, name: file.name });
      setTimeout(() => inputRef.current?.focus(), 30);
    } catch {
      setStaging(false);
      setStagedDoc({ fileName: file.name, error: "Could not read that file." });
    }
  }, [sessionId]);

  // OL-6: run the quick analysis on an already-staged (uploaded) document, with
  // an optional typed question. Fired from the composer submit, never on attach.
  const analyzeStaged = useCallback((doc, question) => {
    if (!doc || !doc.documentId) return;
    const id = ++TURN_SEQ;
    const q = String(question || "").trim();
    setTurns((ts) => [...ts, { id, kind: "analyze", request: q ? `${q} — ${doc.fileName}` : `Analyze ${doc.fileName}`, fileName: doc.fileName, uploading: false, analyzeLoading: true, analysis: null, documentId: doc.documentId, chars: doc.chars || 0, error: null }]);
    fetch("/api/one-legal/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: doc.documentId, question: q || undefined }),
    }).then((r) => r.json()).then((an) => {
      if (an && an.ok) patchTurn(id, { analyzeLoading: false, analysis: (an.answer || "").trim(), degraded: !!an.degraded });
      else patchTurn(id, { analyzeLoading: false, error: (an && an.error) || "Analysis failed." });
    }).catch((e) => patchTurn(id, { analyzeLoading: false, error: friendlyAIError(e) }));
  }, [patchTurn]);

  // A1 — run the research agent loop (multi-step, read-only) over the org's
  // documents and render the trace + cited answer. Never mutates anything.
  const runResearch = useCallback(async (turnId, text) => {
    patchTurn(turnId, { researchLoading: true });
    try {
      const resp = await fetch("/api/one-legal/agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      const d = await resp.json().catch(() => ({}));
      if (d && d.ok && (d.answer || "").trim()) {
        patchTurn(turnId, { researchLoading: false, answer: String(d.answer).trim(), sources: Array.isArray(d.sources) ? d.sources : [], steps: Array.isArray(d.steps) ? d.steps : [], degraded: !!d.degraded });
      } else {
        patchTurn(turnId, { researchLoading: false, error: (d && d.error) || "Research failed." });
      }
    } catch (e) {
      patchTurn(turnId, { researchLoading: false, error: friendlyAIError(e) });
    }
  }, [patchTurn]);

  const startResearch = useCallback((text) => {
    const t = (text || "").trim();
    if (t.length < 3) return;
    const id = ++TURN_SEQ;
    setTurns((ts) => [...ts, { id, kind: "research", request: t, researchLoading: true, answer: null, sources: [], steps: [], error: null }]);
    runResearch(id, t);
  }, [runResearch]);

  // C-4 — research the LAW (external caselaw / statutes / SEC filings / EU law)
  // via /api/one-legal/research. Grounded + C-13 citation-checked server-side.
  const runLegalResearch = useCallback(async (turnId, text) => {
    patchTurn(turnId, { researchLoading: true });
    try {
      const resp = await fetch("/api/one-legal/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const d = await resp.json();
      if (resp.ok && d && d.ok) {
        patchTurn(turnId, {
          researchLoading: false,
          answer: String(d.answer || "").trim(),
          sources: Array.isArray(d.sources) ? d.sources : [],
          providers: Array.isArray(d.providers) ? d.providers : [],
          citations: d.citations || null,
          degraded: !!d.degraded,
          grounded: !!d.grounded,
        });
      } else {
        patchTurn(turnId, { researchLoading: false, error: (d && d.error) || "Legal research failed." });
      }
    } catch (e) {
      patchTurn(turnId, { researchLoading: false, error: friendlyAIError(e) });
    }
  }, [patchTurn]);

  const startLegalResearch = useCallback((text) => {
    const t = String(text || "").trim();
    if (!t) return;
    const id = `t${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    setTurns((ts) => [...ts, { id, kind: "legal-research", request: t, researchLoading: true, answer: null, sources: [], providers: [], error: null }]);
    runLegalResearch(id, t);
  }, [runLegalResearch]);

  // Step 2 — deep skill review. Routes a request (and any attached document) to
  // the best-matching @aegis/legal-skills playbook via /api/one-legal/skill-review
  // (shared standards + the skill's output contract, run through the governed
  // @aegis/ai proxy). Read-only: files nothing, gates nothing — the output is a
  // draft. Degrade-safe: on model-offline the endpoint still returns the matched
  // playbook so the user sees the routing.
  // Buffered fallback: the original one-shot /skill-review call. Used when the
  // streaming endpoint is unavailable (old deploy, proxy, no SSE) so the review
  // still lands.
  const runBufferedSkillReview = useCallback(async (turnId, text, opts) => {
    patchTurn(turnId, { reviewLoading: true, streaming: false, error: null });
    try {
      const resp = await fetch("/api/one-legal/skill-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, jurisdiction: opts?.jurisdiction, documents: opts?.documents, documentId: opts?.documentId, skillId: opts?.skillId }),
      });
      const d = await resp.json().catch(() => ({}));
      if (d && d.ok) {
        patchTurn(turnId, { reviewLoading: false, matched: d.matched || null, answer: (d.answer || "").trim(), degraded: !!d.degraded, note: d.note || null, aiError: d.aiError || null });
      } else {
        patchTurn(turnId, { reviewLoading: false, error: (d && d.error) || "Skill review failed." });
      }
    } catch (e) {
      patchTurn(turnId, { reviewLoading: false, error: friendlyAIError(e) });
    }
  }, [patchTurn]);

  // Streamed deep review (Harvey/Legora pattern): the answer renders
  // token-by-token off /skill-review-stream, so a long review never "times
  // out" and is never truncated. Degrades to the buffered route if the stream
  // can't open. The Stop button aborts and keeps what streamed.
  const runSkillReviewTurn = useCallback(async (turnId, text, opts) => {
    patchTurn(turnId, { reviewLoading: true, streaming: false, stopped: false, answer: "", error: null, aiError: null, degraded: false, note: null });
    const ctrl = new AbortController();
    reviewAbortRef.current = ctrl;
    try {
      const resp = await fetch("/api/one-legal/skill-review-stream", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ text, jurisdiction: opts?.jurisdiction, documents: opts?.documents, documentId: opts?.documentId, skillId: opts?.skillId }),
        signal: ctrl.signal,
      });
      const ctype = resp.headers.get("content-type") || "";
      // Streaming unavailable (non-SSE response) → fall through to buffered.
      if (!resp.ok || !resp.body || !ctype.includes("text/event-stream")) {
        // A JSON body here is the pre-stream path (no match / validation /
        // auth). Honour it rather than re-running.
        const d = ctype.includes("application/json") ? await resp.json().catch(() => null) : null;
        if (d && d.ok) {
          patchTurn(turnId, { reviewLoading: false, matched: d.matched || null, answer: (d.answer || "").trim(), degraded: !!d.degraded, note: d.note || null, aiError: d.aiError || null });
          return;
        }
        throw new Error("stream-unavailable");
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let acc = "";
      let matched = null;
      let degraded = false;
      let aiError = null;
      let note = null;
      let lastFlush = 0;
      const flush = (force) => {
        const now = Date.now();
        if (force || now - lastFlush > 60) {
          lastFlush = now;
          patchTurn(turnId, { answer: acc, reviewLoading: false, streaming: true });
        }
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let sep;
        while ((sep = buf.indexOf("\n\n")) !== -1) {
          const frame = buf.slice(0, sep);
          buf = buf.slice(sep + 2);
          const dataStr = frame.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
          if (!dataStr) continue;
          let f;
          try { f = JSON.parse(dataStr); } catch { continue; }
          if (f.type === "matched") { matched = f.matched; patchTurn(turnId, { matched: f.matched }); }
          else if (f.type === "delta") { acc += f.text || ""; flush(false); }
          else if (f.type === "note") { note = f.note; matched = f.matched || matched; }
          else if (f.type === "done") { degraded = !!f.degraded; aiError = f.aiError || null; }
          else if (f.type === "error") { throw new Error(f.error || "stream error"); }
        }
      }
      // Stream closed. If nothing streamed and it degraded, show the same
      // degraded message the buffered route returns.
      if (!acc && degraded) {
        const title = matched?.title || "the matched";
        patchTurn(turnId, {
          reviewLoading: false, streaming: false, matched, degraded: true, aiError, note,
          answer: `Matched the "${title}" playbook${matched ? ` (${matched.module})` : ""}. ${aiError || "The model couldn’t run this review just now."} You can retry, or open the skill to run it manually. A qualified lawyer should review before anything is sent.`.trim(),
        });
      } else {
        patchTurn(turnId, { reviewLoading: false, streaming: false, matched, degraded, aiError, note, answer: acc });
      }
    } catch {
      if (ctrl.signal.aborted) {
        // User hit Stop — keep whatever streamed; mark it stopped.
        patchTurn(turnId, { reviewLoading: false, streaming: false, stopped: true });
        return;
      }
      // Stream failed to open or mid-stream before any text → buffered fallback.
      await runBufferedSkillReview(turnId, text, opts);
    } finally {
      if (reviewAbortRef.current === ctrl) reviewAbortRef.current = null;
    }
  }, [patchTurn, runBufferedSkillReview]);

  // Stop an in-flight streamed review (keeps the text already rendered).
  const stopReview = useCallback(() => {
    reviewAbortRef.current?.abort();
  }, []);

  const runSkillReview = useCallback((text, opts) => {
    const t = (text || "").trim();
    if (t.length < 3) return;
    // When the caller supplied no document at all (e.g. the "Deep skill review"
    // chip on an answer card), fall back to the conversation's active document
    // so the review reads its real text instead of just the filename in the
    // prompt. A caller that pinned a documentId or pasted documents is left as-is.
    const hasDoc = opts?.documentId || (Array.isArray(opts?.documents) && opts.documents.length > 0);
    const base = hasDoc || !activeDocRef.current?.documentId
      ? opts
      : { ...opts, documentId: activeDocRef.current.documentId };
    // Carry the selected jurisdiction (US by default) on every review so the
    // output is anchored to the right market. A caller that pinned one wins.
    const withDoc = { ...base, jurisdiction: base?.jurisdiction || jurisdictionRef.current };
    const id = ++TURN_SEQ;
    setTurns((ts) => [...ts, { id, kind: "skill-review", request: t, reviewLoading: true, matched: null, answer: null, degraded: false, note: null, error: null, aiError: null }]);
    runSkillReviewTurn(id, t, withDoc);
  }, [runSkillReviewTurn]);

  // C1 — generate an editable draft into the artifact canvas. Not a formal
  // Contract (that stays the governed contracts.draft tool); this is the fast,
  // editable-draft surface.
  const runArtifactDraft = useCallback(async (turnId, instruction, language) => {
    patchTurn(turnId, { draftLoading: true, error: null, ...(language ? { language } : {}) });
    try {
      const resp = await fetch("/api/one-legal/draft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ instruction, language }) });
      const d = await resp.json().catch(() => ({}));
      if (d && d.ok && (d.content || "").trim()) {
        patchTurn(turnId, { draftLoading: false, title: d.title || "Draft", content: d.content, degraded: !!d.degraded, playbookApplied: !!d.playbookApplied, language: d.language || language || "English", draftNonce: Date.now() });
      } else {
        patchTurn(turnId, { draftLoading: false, error: (d && d.error) || "Draft failed." });
      }
    } catch (e) {
      patchTurn(turnId, { draftLoading: false, error: friendlyAIError(e) });
    }
  }, [patchTurn]);

  // `createType` (when the draft is a contract/NDA) is remembered on the turn so
  // the "File for approval" promote files it as the right Tracked request type.
  const startArtifact = useCallback((instruction, createType) => {
    const t = (instruction || "").trim();
    if (t.length < 3) return;
    const id = ++TURN_SEQ;
    setTurns((ts) => [...ts, { id, kind: "artifact", request: t, createType: createType || null, draftLoading: true, title: "", content: "", degraded: false, playbookApplied: false, error: null, saving: false, savedDocumentId: null, draftNonce: 0 }]);
    setInput("");
    runArtifactDraft(id, t);
  }, [runArtifactDraft]);

  const saveArtifact = useCallback(async (turnId, title, content) => {
    patchTurn(turnId, { saving: true });
    try {
      const resp = await fetch("/api/one-legal/artifact", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, content, sessionId }) });
      const d = await resp.json().catch(() => ({}));
      if (d && d.ok && d.documentId) {
        patchTurn(turnId, { saving: false, savedDocumentId: d.documentId, title: d.title || title });
        toast.success("Draft saved to your workspace.");
      } else {
        // Don't write `error` onto the turn — that swaps the ArtifactCard for the
        // draft-error view and discards the user's edits. Keep the editor intact
        // and surface the failure as a toast so the save can be retried.
        patchTurn(turnId, { saving: false });
        toast.error((d && d.error) || "Couldn’t save the draft — retry.");
      }
    } catch (e) {
      patchTurn(turnId, { saving: false });
      toast.error(friendlyAIError(e) || "Couldn’t save the draft — retry.");
    }
  }, [patchTurn, sessionId, toast]);

  // Stream the plan from the unified /api/one-legal/run SSE route (OL-2′), so
  // tasks appear as they resolve. Returns the task list, or null to signal the
  // caller should fall back to the synchronous /plan route.
  const planViaRun = useCallback(async (text) => {
    let response;
    try {
      response = await fetch("/api/one-legal/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
    } catch { return null; }
    const ctype = response.headers.get("content-type") || "";
    if (!response.ok || !response.body || !ctype.includes("text/event-stream")) return null;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const tasks = [];
    let label = null;
    const out = () => { const t = tasks.filter(Boolean); return t.length ? { tasks: t, label } : null; };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          const dataLine = frame.split("\n").find((l) => l.startsWith("data: "));
          if (!dataLine) continue;
          try {
            const f = JSON.parse(dataLine.slice(6));
            if (f.type === "plan") { if (f.label) label = f.label; }
            else if (f.type === "task") tasks[f.index] = { title: f.title, request: f.request, tool: f.tool || null, dependsOn: f.dependsOn ?? null };
            else if (f.type === "error") return null;
          } catch { /* skip malformed */ }
        }
      }
    } catch { return out(); }
    return out();
  }, []);

  // Decompose a (likely-compound) request into tasks, then run them as a
  // compound execution window. Falls back to a single turn when the planner
  // returns one task (or is unavailable).
  const planAndRun = useCallback(async (text) => {
    const planned = await planViaRun(text);
    let tasks = planned?.tasks || null;
    const planLabel = planned?.label || null;
    if (!tasks || tasks.length < 1) {
      // Streaming unavailable → synchronous /plan route (unchanged behavior).
      try {
        const r = await fetch("/api/one-legal/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
        const d = await r.json();
        if (r.ok && d.ok && Array.isArray(d.tasks) && d.tasks.length >= 1) tasks = d.tasks;
      } catch { /* planner unavailable → single turn */ }
    }
    if (!tasks || tasks.length < 1) { fileRequest(text); return; }
    // Compound window when there are several tasks, or any task proposes a
    // governed tool worth surfacing for approval.
    const shouldCompound = tasks.length > 1 || tasks.some((tk) => tk.tool);
    if (!shouldCompound) { fileRequest(text); return; }
    const id = ++TURN_SEQ;
    const taskObjs = tasks.slice(0, 5).map((tk, i) => ({ id: `${id}-${i}`, title: tk.title || `Task ${i + 1}`, request: tk.request || text, tool: tk.tool || null, dependsOn: typeof tk.dependsOn === "number" ? tk.dependsOn : null, steps: baseSteps(), result: null, toolResult: null, error: null, state: "pending" }));
    // A stable id for the whole workflow run, so every approved step consolidates
    // into ONE tracked intake ticket whose ladder is this plan.
    const workflowRunId = (typeof crypto !== "undefined" && crypto.randomUUID) ? crypto.randomUUID() : `wf-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setTurns((ts) => [...ts, { id, kind: "compound", request: text, tasks: taskObjs, planLabel, workflowRunId }]);
    runCompound(id, taskObjs);
  }, [fileRequest, runCompound, planViaRun]);

  // Route a submission by intent. Phase 7 — the hybrid Assistance/Tracked model:
  //  • Assistance (quick draft): the "Quick draft" affordance (opts.mode="assist")
  //    or explicit quick/rough/"don't file" phrasing → the editable canvas,
  //    which files NOTHING (no REQ, no approval trail).
  //  • Tracked: a real contract/NDA *creation* files through Intake with its
  //    request TYPE, so it gets a REQ id, rides the approval ladder in the
  //    Cockpit, and spawns the linked Contract on approval. This is the default
  //    for a contract/NDA so governance is the path of least resistance.
  // Everything else keeps its existing routing: question → answer; compound /
  // tool-y request → plan into tasks; single request → file.
  const startTurn = useCallback((text, opts) => {
    const t = text.trim();
    if (t.length < 3) return;
    // Assistance override — explicit "quick/rough draft" phrasing still opens the
    // ungoverned canvas (nothing filed). This is the only remaining draft-canvas
    // entry; the composer no longer shows a Quick-draft button.
    if (opts?.mode === "assist" || wantsQuickDraft(t)) { startArtifact(t, contractCreationType(t)); return; }
    if (looksLikeCanvasDraft(t)) { startArtifact(t, null); return; }
    // A contract/NDA creation now fans out into the full governed lifecycle plan
    // (draft → review → approve → sign) like every other key workflow — one
    // Route action, step-by-step across the Contracts module. Each step is a
    // governed WRITE, so it still earns a tracked REQ. planAndRun falls back to a
    // single intake ticket if the plan can't be built.
    const createType = contractCreationType(t);
    if (createType) { setInput(""); planAndRun(t); return; }
    // A review command ("review a third-party MSA", "redline this") with no
    // document in play → grade the contract against the playbook, never file a
    // ticket. If the contract is pasted inline (long), review it now; a bare
    // command asks for the text first (armed via pendingReviewRef).
    if (looksLikeReviewCommand(t) && !activeDocRef.current?.documentId) {
      setInput("");
      if (t.length >= 200) { runSkillReview(t, { documents: [{ name: "Pasted contract", text: t }] }); return; }
      pendingReviewRef.current = { instruction: t };
      const pid = ++TURN_SEQ;
      setTurns((ts) => [...ts, { id: pid, kind: "ask", request: t, answer: "Paste the third-party contract text here (or attach the file) and I’ll review it against your playbook — flagging off-market and high-risk terms.", answerLoading: false, answerError: null, capability: false }]);
      return;
    }
    const intent = classifyIntent(t);
    setInput("");
    // A recognised cross-module situation (litigation, regulatory/tax, M&A,
    // IP enforcement, data-subject request) always plans into governed steps —
    // the SAME detector the server's /run route uses, so the client never sends
    // a spine-eligible request down the single-ticket intake path. Questions
    // (intent "ask") never reach here, so e.g. a SEBI question stays an answer.
    const matchesAuthored = (() => { const low = t.toLowerCase(); return (authoredKwRef.current || []).some((k) => k && low.includes(k)); })();
    if (intent === "file") { if (detectSpineRecipe(t) || matchesAuthored || looksCompound(t) || looksToolish(t)) planAndRun(t); else clarifyThenFile(t); return; }
    const id = ++TURN_SEQ;
    const capability = intent === "capability";
    setTurns((ts) => [...ts, { id, kind: "ask", request: t, answer: null, answerLoading: !capability, answerError: null, capability }]);
    runAsk(id, t, capability);
  }, [clarifyThenFile, planAndRun, runAsk, startArtifact, fileRequest, runSkillReview]);

  // Dispatch a submitted composer value to the surface that matches the armed
  // skill. A `prefill` skill that still carries its prompt prefix (the user only
  // filled in the blank) routes to THAT skill's surface — draft canvas / governed
  // playbook / research / router — instead of being re-classified by intake
  // triage. This fixes drafting skills (e.g. "whistleblower policy") that used to
  // land on the Privacy / DSAR intake form.
  //
  // SK-5 — a review skill pinned to a built playbook (`reviewSkillId`) runs
  // through /api/one-legal/skill-review with that playbook: the skill's prompt is
  // the instruction and the appended text is the document. Anything the user
  // typed over the prompt falls through to the router, so freehand text behaves
  // exactly as before.
  const submitComposer = useCallback((text) => {
    const t = (text ?? input).trim();
    // If we asked for a contract to review (a bare review command armed
    // pendingReviewRef), the next substantial paste IS the contract → run the
    // graded playbook review on it. A short reply cancels the pending state.
    if (pendingReviewRef.current) {
      if (t.length >= 40) {
        const instr = pendingReviewRef.current.instruction || "Review this third-party contract against the right playbook.";
        pendingReviewRef.current = null;
        setInput("");
        runSkillReview(instr, { documents: [{ name: "Pasted contract", text: t }] });
        return;
      }
      pendingReviewRef.current = null; // not a contract — fall through to normal routing
    }
    // OL-6: if a document is staged, the submit runs it — quick analysis over
    // the staged doc, answering the typed question when one was given. This is
    // the single explicit trigger; attaching never ran anything on its own.
    // One Run, document-aware. With a document in play, an empty Run reviews it
    // against the auto-picked playbook (the dominant intent for an attached
    // legal document); a typed question is answered against the document
    // instead. This is the single action — no separate "deep review" step.
    const staged = stagedDoc && stagedDoc.documentId ? stagedDoc : null;
    const doc = staged || (activeDoc && activeDoc.documentId ? activeDoc : null);
    if (doc) {
      const docName = staged ? staged.fileName : activeDoc?.name || "the document";
      if (t.length < 3) {
        setStagedDoc(null);
        pendingSkillRef.current = null;
        runSkillReview(`Review this document (${docName}) against the right legal playbook.`, { documentId: doc.documentId });
        return;
      }
      // "review this" as a first-class command: an explicit review/redline ask
      // runs the governed graded review on the document in play (the same engine
      // the Contracts workspace uses), instead of being answered as a question.
      if (looksLikeReviewCommand(t)) {
        setStagedDoc(null);
        setInput("");
        pendingSkillRef.current = null;
        runSkillReview(t, { documentId: doc.documentId });
        return;
      }
      if (staged) {
        // A question about a freshly staged doc → read it and answer that.
        setStagedDoc(null);
        setInput("");
        pendingSkillRef.current = null;
        analyzeStaged(staged, t);
        return;
      }
      // An already-read (active) doc + a typed question falls through to
      // startTurn below, which grounds the answer on the active document.
    }
    if (t.length < 3) return;
    const sk = pendingSkillRef.current;
    if (sk) {
      const prefix = String(sk.prompt || "").replace(/[\s:]+$/, "").trim();
      if (prefix && t.toLowerCase().startsWith(prefix.toLowerCase())) {
        pendingSkillRef.current = null;
        setInput("");
        const target = resolveSkillTarget(sk);
        if (target === "draft") { startArtifact(t); return; }
        if (target === "research") { startResearch(t); return; }
        if (target === "review") {
          const body = t.slice(prefix.length).replace(/^[:\s]+/, "").trim();
          runSkillReview(prefix || t, { skillId: sk.reviewSkillId, documents: body ? [{ name: "Pasted text", text: body }] : undefined });
          return;
        }
        startTurn(t); // "route"
        return;
      }
      pendingSkillRef.current = null; // user replaced the prompt — treat as typed input
    }
    startTurn(t);
  }, [input, stagedDoc, activeDoc, analyzeStaged, startArtifact, startResearch, runSkillReview, startTurn]);

  // OL-6 — start a governance ladder (a GOVERNANCE_LIBRARY skill) from the
  // console. POSTs to the governed /run-ladder route, which begins a tracked
  // WorkflowInstance; AGENT steps queue a PENDING task and never auto-advance.
  const runLadder = useCallback(async (skill) => {
    if (!skill?.ladderKey) return;
    const id = ++TURN_SEQ;
    setTurns((ts) => [...ts, { id, kind: "ladder", request: skill.prompt || `Start the ${skill.label} ladder.`, ladderLoading: true, label: skill.label, instance: null, error: null }]);
    try {
      const resp = await fetch("/api/one-legal/run-ladder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ladderKey: skill.ladderKey }) });
      const d = await resp.json().catch(() => ({}));
      if (d && d.ok && d.instance) patchTurn(id, { ladderLoading: false, instance: d.instance });
      else patchTurn(id, { ladderLoading: false, error: (d && d.error) || "Could not start the ladder." });
    } catch (e) {
      patchTurn(id, { ladderLoading: false, error: friendlyAIError(e) });
    }
  }, [patchTurn]);

  // E1 — run a reusable skill (playbook). "prefill" arms the composer with the
  // prompt for the user to complete, then dispatches to the skill's own surface
  // on submit (see submitComposer); "research" / "route" dispatch immediately.
  // OL-6: a "ladder"-kind skill starts a governed workflow instead.
  const runSkill = useCallback((skill) => {
    if (!skill) return;
    if (skill.kind === "ladder") { runLadder(skill); return; }
    const p = skill.prompt || "";
    if (skill.action === "prefill") { pendingSkillRef.current = skill; setInput(p); setTimeout(() => inputRef.current?.focus(), 0); return; }
    pendingSkillRef.current = null;
    if (skill.action === "research") { startResearch(p); return; }
    startTurn(p); // "route" — intent router (ask / file / tool / compound)
  }, [startResearch, startTurn, runLadder]);

  // Start a fresh conversation (Claude / Cowork "New chat"): clear the thread,
  // the composer, and any staged document, returning to the landing without
  // navigating away. Persisted history stays in the rail for reopening.
  const newChat = useCallback(() => {
    setTurns([]);
    setInput("");
    setStagedDoc(null);
    pendingSkillRef.current = null;
    activeDocRef.current = null;
    setActiveDoc(null);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, []);

  // Detach the conversation's working document: clears the sticky pill, the ref
  // every ground/review path reads, and any not-yet-submitted staged file. After
  // this, asks and reviews run over the corpus again, not a pinned document.
  const detachActiveDoc = useCallback(() => {
    activeDocRef.current = null;
    setActiveDoc(null);
    setStagedDoc(null);
  }, []);

  // Auto-run a seeded request once when opened from the omnibox.
  useEffect(() => {
    if (isOpen && initialText && !startedRef.current) {
      startedRef.current = true;
      startTurn(initialText);
    }
    if (!isOpen) { startedRef.current = false; setTurns([]); setInput(""); }
  }, [isOpen, initialText, startTurn]);

  // Focus the composer when opened with no seed.
  useEffect(() => {
    if (isOpen && !initialText) {
      const id = setTimeout(() => inputRef.current?.focus(), 40);
      return () => clearTimeout(id);
    }
  }, [isOpen, initialText]);

  // Best-effort: greet the signed-in user by name.
  useEffect(() => {
    if (!isOpen) return;
    fetch("/api/auth/current-user").then((r) => r.json()).then((d) => setMe(d?.user ?? null)).catch(() => {});
  }, [isOpen]);

  // OL-4: a stable per-browser session id + rehydrate recent persisted tasks.
  useEffect(() => {
    try {
      let s = window.localStorage.getItem("aegis.onelegal.session");
      if (!s) { s = window.crypto?.randomUUID ? window.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`; window.localStorage.setItem("aegis.onelegal.session", s); }
      setSessionId(s);
    } catch { setSessionId(`${Date.now()}`); }
  }, []);
  useEffect(() => {
    if (!isOpen || !sessionId) return;
    const q = historyScope === "mine"
      ? `scope=mine&limit=30`
      : `sessionId=${encodeURIComponent(sessionId)}&limit=20`;
    let live = true;
    fetch(`/api/one-legal/history?${q}`).then((r) => r.json()).then((d) => { if (live && d?.ok) setHistory(d.tasks || []); }).catch(() => {});
    return () => { live = false; };
  }, [isOpen, sessionId, historyScope]);

  // OL-4: persist each task the moment it reaches a terminal state (best-effort,
  // once per task). Keeps the durable run record + the rail's Recent section.
  useEffect(() => {
    if (!sessionId) return;
    const rec = (key, payload) => {
      if (recordedRef.current.has(key)) return;
      recordedRef.current.add(key);
      try { fetch("/api/one-legal/record", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId, ...payload }) }).catch(() => {}); } catch { /* ignore */ }
    };
    for (const t of turns) {
      if (t.kind === "ask") {
        if (!t.answerLoading && (t.answer || t.answerError || t.capability)) rec(`a-${t.id}`, { title: t.request.slice(0, 80), request: t.request, kind: "ask", status: t.answerError ? "error" : "done", answer: t.answer || "" });
      } else if (t.kind === "research") {
        if (!t.researchLoading && (t.answer || t.error)) rec(`r-${t.id}`, { title: t.request.slice(0, 80), request: t.request, kind: "ask", status: t.error ? "error" : "done", answer: t.answer || "" });
      } else if (t.kind === "skill-review") {
        if (!t.reviewLoading && !t.streaming && (t.answer || t.matched || t.error)) rec(`sr-${t.id}`, { title: (t.matched?.title || t.request).slice(0, 80), request: t.request, kind: "ask", status: t.error ? "error" : "done", answer: t.answer || "" });
      } else if (t.kind === "file") {
        if (t.result || t.error) rec(`f-${t.id}`, { title: t.result?.ticketId || t.request.slice(0, 60), request: t.request, kind: "file", status: t.error ? "error" : "done", resourceType: "IntakeTicket", resourceId: t.result?.ticketId, resourceLabel: t.result?.ticketId, navigate: "intake", error: t.error });
      } else if (t.kind === "analyze") {
        if (!t.uploading && !t.analyzeLoading && (t.analysis || t.error)) rec(`an-${t.id}`, { title: t.fileName?.slice(0, 80) || "Document", request: t.request, kind: "file", status: t.error ? "error" : "done", resourceType: "Document", resourceId: t.documentId, resourceLabel: t.fileName, error: t.error, answer: t.analysis || "" });
      } else if (t.kind === "artifact") {
        if (t.savedDocumentId) rec(`art-${t.id}`, { title: (t.title || "Draft").slice(0, 80), request: t.request, kind: "file", status: "done", resourceType: "Document", resourceId: t.savedDocumentId, resourceLabel: t.title });
      } else if (t.kind === "compound") {
        for (const tk of t.tasks) {
          // Record every step under the run's ORIGINAL request (not the per-step
          // request, which some recipes prefix) so Recent groups them into one
          // workflow and "Reopen workflow" re-plans the real command. The tool
          // already executed with its own per-step request.
          if (tk.result || tk.toolResult || tk.error) rec(`c-${tk.id}`, {
            title: tk.title, request: t.request, runId: t.workflowRunId, kind: tk.tool ? "tool" : "file", toolId: tk.tool?.id, status: tk.error ? "error" : "done",
            resourceType: tk.toolResult ? tk.toolResult.label : (tk.result ? "IntakeTicket" : undefined),
            resourceId: tk.toolResult?.resourceId || tk.result?.ticketId, resourceLabel: tk.toolResult?.resourceLabel || tk.result?.ticketId,
            navigate: tk.toolResult?.navigate || (tk.result ? "intake" : undefined), error: tk.error,
          });
        }
      }
    }
  }, [turns, sessionId]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [turns]);

  // G1-2 — load active authored-workflow triggers so matching requests fan out
  // into their governed plan (the server re-detects authoritatively; this only
  // decides client-side routing to /run). Best-effort.
  useEffect(() => {
    if (!isOpen) return;
    let live = true;
    fetch("/api/one-legal/workflow-triggers")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live && d && d.ok) authoredKwRef.current = (d.workflows || []).flatMap((w) => (w.triggerKeywords || []).map((k) => String(k).toLowerCase())).filter(Boolean); })
      .catch(() => {});
    return () => { live = false; };
  }, [isOpen]);

  // Esc closes only the overlay variant (the embedded page has no close).
  useEffect(() => {
    if (embedded) return;
    function onKey(e) { if (e.key === "Escape" && open && onClose) onClose(); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [embedded, open, onClose]);

  // Navigate to the filed ticket's detail (deep-link) or the cockpit, closing
  // the overlay first so the destination isn't left underneath it.
  const goIntake = useCallback((ticketId) => {
    try {
      const u = new URL(window.location.href);
      u.searchParams.set("view", "intake");
      if (ticketId) u.searchParams.set("intakeTicket", ticketId);
      else u.searchParams.delete("intakeTicket");
      window.history.replaceState({}, "", u);
    } catch { /* URL API unavailable — navigation still fires below */ }
    if (onClose) onClose();
    if (onNavigate) onNavigate("intake");
  }, [onClose, onNavigate]);

  const focusComposer = useCallback(() => inputRef.current?.focus(), []);
  // Navigate to a module (used by tool results, e.g. "Open matter").
  // Known resource deep-link query keys a module reads on mount/popstate.
  // We clear them on every navigation and re-apply only the ones this hop
  // asked for, so a stale ?contract= from an earlier hop can't leak through.
  const DEEP_LINK_KEYS = ["contract", "review", "invoice", "dsar", "incident"];
  const goModule = useCallback((view, params) => {
    try {
      const u = new URL(window.location.href);
      u.searchParams.set("view", view);
      for (const k of DEEP_LINK_KEYS) u.searchParams.delete(k);
      if (params) for (const [k, v] of Object.entries(params)) { if (v != null) u.searchParams.set(k, String(v)); }
      window.history.replaceState({}, "", u);
      // Modules read their deep-link params via a popstate listener; replaceState
      // doesn't emit one, so nudge it so an already-mounted module re-reads.
      window.dispatchEvent(new PopStateEvent("popstate"));
    } catch { /* URL API unavailable */ }
    if (onClose) onClose();
    if (onNavigate) onNavigate(view);
  }, [onClose, onNavigate]);

  // OL-5: reopen a past task from the Recent list, read-only (ChatGPT/Claude-
  // style). Fetches the saved answer body and appends it as an ask-shaped turn
  // so its full Q&A is back in the thread and its "Next" actions (file, deep
  // review, research) can continue it. If the row has no saved answer but does
  // have a navigate target, fall back to navigating to that resource.
  const reopenTask = useCallback(async (h) => {
    if (!h) return;
    if (!h.hasAnswer) { if (h.navigate && onNavigate) goModule(h.navigate); return; }
    const loadingId = ++TURN_SEQ;
    setTurns((ts) => [...ts, { id: loadingId, kind: "ask", request: h.resourceLabel || h.title || "Reopened", answerLoading: true, reopened: true }]);
    try {
      const d = await fetch(`/api/one-legal/task?id=${encodeURIComponent(h.id)}`).then((r) => r.json());
      if (d && d.ok && d.task) {
        const task = d.task;
        patchTurn(loadingId, {
          request: task.request || h.title || "Reopened",
          answerLoading: false,
          answer: (task.answerSnapshot || "").trim(),
          answerError: task.status === "error" ? (task.error || "This task ended with an error.") : null,
          reopened: true,
        });
      } else {
        patchTurn(loadingId, { answerLoading: false, answerError: "Couldn’t reopen this item from history." });
      }
    } catch {
      patchTurn(loadingId, { answerLoading: false, answerError: "Couldn’t reopen this item from history." });
    }
  }, [onNavigate, goModule, patchTurn]);

  if (!isOpen) return null;

  const busy = turns.some((t) => t.kind === "ask" ? t.answerLoading : (t.kind === "research" || t.kind === "legal-research") ? t.researchLoading : t.kind === "skill-review" ? (t.reviewLoading || t.streaming) : t.kind === "artifact" ? (t.draftLoading || t.saving) : t.kind === "analyze" ? (t.uploading || t.analyzeLoading) : t.kind === "compound" ? t.tasks.some((tk) => tk.state === "running") : (!t.result && !t.error));
  const firstName = (me?.name || "").trim().split(/\s+/)[0] || "";

  // OL-6: submit is allowed when there's a typed request OR a staged document
  // waiting to be run. Attaching alone never submits.
  const hasStagedDoc = !!(stagedDoc && stagedDoc.documentId);
  const canSubmit = input.trim().length >= 3 || hasStagedDoc;
  // Live intent preview — what Route/Enter will do, shown under the composer so
  // the outcome is visible before committing (Harvey/Legora). Driven by the
  // SAME predicates startTurn/submitComposer route on, so it can't disagree
  // with what actually happens. One action (Route): a contract/NDA creation
  // previews the governed lifecycle plan like any other request — no fork.
  const intentDocInPlay = hasStagedDoc || !!(activeDoc && activeDoc.documentId && !staging);
  const intentPreview = describeIntent({
    hasText: input.trim().length >= 3,
    hasDoc: intentDocInPlay,
    wantsQuick: wantsQuickDraft(input),
    isCanvasDraft: looksLikeCanvasDraft(input),
    createType: contractCreationType(input),
    classified: classifyIntent(input),
    isReviewCommand: looksLikeReviewCommand(input),
  });
  const composer = (big) => (
    <div>
      {/* OL-6: staged-document chip — the file is uploaded but nothing runs
          until the user submits. */}
      {(staging || stagedDoc) && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, padding: "6px 10px", background: C.cd, border: `1px solid ${stagedDoc && stagedDoc.error ? C.rd + "55" : C.brL}`, borderRadius: 10, fontSize: 12 }}>
          <span aria-hidden="true" style={{ flexShrink: 0 }}>📎</span>
          <span style={{ minWidth: 0, flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: C.t2 }}>
            <strong style={{ color: C.t1 }}>{(staging ? null : stagedDoc?.fileName) || (staging ? "Uploading…" : "Document")}</strong>
            {staging ? <span style={{ color: C.t3 }}> uploading…</span>
              : stagedDoc?.error ? <span style={{ color: C.rd }}> — {stagedDoc.error}</span>
              : <span style={{ color: C.t3 }}> ready — ask a question, or hit Route to review it against the right playbook.</span>}
          </span>
          {!staging && (
            <button type="button" onClick={detachActiveDoc} aria-label="Remove attached document" title="Remove" style={{ background: "transparent", border: "none", color: C.t3, cursor: "pointer", fontSize: 13, flexShrink: 0, lineHeight: 1 }}>✕</button>
          )}
        </div>
      )}
      {/* Phase 1 — sticky document. Once a file is analyzed, it stays pinned to
          the conversation: the staged chip is consumed on submit, but this pill
          persists so the user always sees what every ask / review runs against,
          with a one-click detach. */}
      {activeDoc && !stagedDoc && !staging && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, padding: "6px 10px", background: C.blG, border: `1px solid ${C.bl}44`, borderRadius: 10, fontSize: 12 }}>
          <span aria-hidden="true" style={{ flexShrink: 0 }}>📎</span>
          <span style={{ minWidth: 0, flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: C.t2 }}>
            Working document: <strong style={{ color: C.t1 }}>{activeDoc.name}</strong>
            <span style={{ color: C.t3 }}> — asks and reviews use it</span>
          </span>
          <button type="button" onClick={detachActiveDoc} aria-label="Detach working document" title="Detach — go back to searching all documents" style={{ background: "transparent", border: "none", color: C.t3, cursor: "pointer", fontSize: 13, flexShrink: 0, lineHeight: 1 }}>✕</button>
        </div>
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "center", background: C.cd, border: `1px solid ${C.brL}`, borderRadius: 12, padding: big ? "6px 6px 6px 16px" : "5px 5px 5px 14px", boxShadow: big ? "0 2px 14px rgba(16,24,40,.06)" : "none" }}>
        <input
          ref={fileInputRef}
          type="file"
          accept=".txt,.md,.markdown,.docx,.pdf,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          style={{ display: "none" }}
          onChange={(e) => { const f = e.target.files && e.target.files[0]; if (f) uploadDocument(f); e.target.value = ""; }}
        />
        <button type="button" onClick={() => fileInputRef.current?.click()} aria-label="Attach a document" title="Attach a document (.txt, .md, .docx, .pdf) — nothing runs until you hit Route" style={{ background: "transparent", border: "none", color: C.t3, fontSize: 16, cursor: "pointer", padding: "4px 2px", flexShrink: 0, lineHeight: 1 }}>📎</button>
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => { const v = e.target.value; if (pendingSkillRef.current && !v.startsWith(pendingSkillRef.current.prompt)) pendingSkillRef.current = null; setInput(v); }}
          onKeyDown={(e) => { if (e.key === "Enter" && canSubmit) submitComposer(input); }}
          placeholder={hasStagedDoc ? "Ask about this document, or hit Route to review it against the playbook…" : activeDoc ? `Ask about ${activeDoc.name}, review it, or file a request…` : turns.length === 0 ? "Describe a request, ask a question, or attach a document…" : "Ask, file a request, or attach a document…"}
          aria-label="Ask OneLegal or file a legal request"
          style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none", color: C.t1, fontFamily: F, fontSize: big ? 15 : 13, padding: "8px 0" }}
        />
        <button type="button" onClick={() => { if (canSubmit) submitComposer(input); }} disabled={!canSubmit} style={{ ...primaryBtn, opacity: canSubmit ? 1 : 0.5, flexShrink: 0 }}>Route ⏎</button>
      </div>
      {/* Live intent bar — one line previewing what Route/Enter will do. There is
          a single action now (Route); a contract/NDA creation previews the
          governed lifecycle plan the same way every other request previews its
          route, so there is no separate fork to choose from. */}
      {intentPreview.kind !== "empty" && (
        <div style={{ marginTop: 7, paddingLeft: 2, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12, lineHeight: 1.4 }}>
          <span aria-hidden="true" style={{ color: C.t4, flexShrink: 0 }}>→</span>
          <span style={{ color: C.t3 }}>
            <strong style={{ color: C.t2, fontWeight: 600 }}>{intentPreview.lead}</strong> {intentPreview.tail}
          </span>
        </div>
      )}
    </div>
  );

  const shell = embedded
    ? { position: "relative", height: "100%", background: C.bg, display: "flex", flexDirection: "column", fontFamily: F, color: C.t1 }
    : { position: "fixed", inset: 0, zIndex: 300, background: C.bg, display: "flex", flexDirection: "column", fontFamily: F, color: C.t1 };

  return (
    <div style={shell}>
      <style>{`@keyframes ccIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}@keyframes ccBar{0%{left:-40%}100%{left:100%}}@keyframes ccPulse{0%,100%{opacity:1}50%{opacity:.3}}`}</style>

      {/* Activity bar */}
      <div style={{ height: 2, background: "transparent", position: "relative", overflow: "hidden", flexShrink: 0 }}>
        {busy && <span style={{ position: "absolute", top: 0, width: "40%", height: "100%", background: C.em, animation: "ccBar 1.1s ease-in-out infinite" }} />}
      </div>

      {/* Header (overlay variant only — the embedded page uses the AppShell header) */}
      {!embedded && (
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 20px", borderBottom: `1px solid ${C.br}`, flexShrink: 0 }}>
          <span style={{ fontFamily: SR, fontSize: 17 }}>OneLegal</span>
          <span style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 1.5, textTransform: "uppercase" }}>One front door</span>
          <button type="button" onClick={onClose} aria-label="Close" style={{ marginLeft: "auto", background: "transparent", border: `1px solid ${C.br}`, color: C.t2, borderRadius: 6, padding: "5px 12px", fontFamily: M, fontSize: 10, letterSpacing: 0.6, textTransform: "uppercase", cursor: "pointer" }}>← Esc</button>
        </div>
      )}

      <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
      {turns.length === 0 ? (
        /* ── Landing (vertically + horizontally centered, Claude-style) ── */
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "24px 20px" }}>
          <div style={{ maxWidth: 640, width: "100%", margin: "0 auto", textAlign: "center", animation: "ccIn .3s ease" }}>
            <div style={{ display: "flex", justifyContent: "center", marginBottom: 22 }}><ConsoleOrb state="working" size={128} /></div>
            <div style={{ fontFamily: SR, fontSize: 38, lineHeight: 1.12, color: C.t1, marginBottom: 6 }}>
              {firstName ? `${firstName} returns.` : "Welcome to ONE Legal."}
            </div>
            <div style={{ fontSize: 13.5, color: C.t3, lineHeight: 1.6, marginBottom: 22, maxWidth: 520, marginLeft: "auto", marginRight: "auto" }}>
              Your one front door for legal — describe a request and I&rsquo;ll plan, file, and route it, or just ask a question.
            </div>
            {/* Pinned tip (à la Cowork's pinned note above the composer). */}
            <div style={{ display: "flex", alignItems: "center", gap: 8, textAlign: "left", background: C.s2, border: `1px solid ${C.br}`, borderRadius: 12, padding: "10px 14px", marginBottom: 10, maxWidth: 640, marginLeft: "auto", marginRight: "auto" }}>
              <span style={{ color: C.em, fontSize: 12 }} aria-hidden="true">✦</span>
              <span style={{ fontSize: 12.5, color: C.t3, lineHeight: 1.5, flex: 1 }}>{TIPS[new Date().getHours() % TIPS.length]}</span>
            </div>
            {composer(true)}
            {/* One Run, document-aware. With a document attached, this reviews it
                against the auto-picked playbook; with a typed task and no doc, it
                runs that task through the matching playbook. Same single action —
                no separate "skill vs deep review" step. */}
            {(() => {
              const canReview = !!activeDoc?.documentId || input.trim().length >= 3;
              return (
                <div style={{ marginTop: 8, textAlign: "center" }}>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeDoc?.documentId) { runSkillReview(`Review this document (${activeDoc.name}) against the right legal playbook.`, { documentId: activeDoc.documentId }); setInput(""); }
                      else if (input.trim().length >= 3) { runSkillReview(input); setInput(""); }
                    }}
                    disabled={!canReview}
                    title="Review against the right playbook — picks the standard for your document or task, scores every clause, and files nothing."
                    style={{ background: "transparent", border: "none", color: canReview ? C.em : C.t4, fontFamily: M, fontSize: 10, letterSpacing: 0.6, textTransform: "uppercase", cursor: canReview ? "pointer" : "default", opacity: canReview ? 1 : 0.6 }}
                  >⚖ Review against playbook{activeDoc?.documentId ? " →" : ""}</button>
                  {/* US-first jurisdiction toggle — the review is anchored to the
                      chosen market (US by default). Sits with the Run action so
                      it's obvious which standard a review will apply. */}
                  <div style={{ marginTop: 8, display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontFamily: M, fontSize: 9.5, letterSpacing: 0.6, textTransform: "uppercase", color: C.t4 }}>Jurisdiction</span>
                    <select
                      value={jurisdiction}
                      onChange={(e) => setJurisdiction(e.target.value)}
                      title="The legal standard a review applies. US is the default."
                      style={{ background: C.s2, color: C.t2, border: `1px solid ${C.br}`, borderRadius: 999, padding: "3px 10px", fontSize: 11.5, fontFamily: M, cursor: "pointer" }}
                    >
                      {JURISDICTIONS.map((j) => (
                        <option key={j.code} value={j.code}>{j.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })()}
            {/* OL-7: a few suggestions, not the whole catalogue (Harvey/Legora/
                Claude pattern). The full list lives behind "Browse all skills". */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 18, justifyContent: "center" }}>
              {EXAMPLES.slice(0, 4).map((ex) => (
                <button key={ex.text} type="button" onClick={() => startTurn(ex.text)} style={exampleChip}>
                  <span style={{ color: C.tl, marginRight: 7 }} aria-hidden="true">{ex.icon}</span>{ex.text}
                </button>
              ))}
            </div>
            {/* One entry to the full catalogue + a single-model one-liner (the
                "skill vs deep review" distinction is retired). */}
            <div style={{ marginTop: 16, display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
              <button type="button" onClick={() => setSkillsOpen(true)} style={{ ...chipBtn, display: "inline-flex", alignItems: "center", gap: 7 }}>
                <span aria-hidden="true" style={{ color: C.em }}>⚡</span>Browse all skills<span aria-hidden="true" style={{ color: C.t4 }}>&nbsp;· {SKILLS.length}</span>
              </button>
              <div style={{ fontSize: 11, color: C.t4, lineHeight: 1.5, maxWidth: 460 }}>
                Attach a document or describe a task — Run picks the right playbook and reviews it against your standards. Skills are shortcuts to the same thing.
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* ── Conversation ─────────────────────────────────────────── */
        <>
          {/* Thread header with a Claude/Cowork-style "New chat" so you can
              start fresh without leaving the ONE Legal view. */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "9px 20px", borderBottom: `1px solid ${C.br}`, flexShrink: 0 }}>
            <span style={{ fontFamily: M, fontSize: 9.5, letterSpacing: 1.2, textTransform: "uppercase", color: C.t4 }}>ONE Legal</span>
            <button type="button" onClick={newChat} title="Start a new conversation" style={{ ...ghostBtn, padding: "6px 12px", display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span aria-hidden="true" style={{ fontSize: 13, lineHeight: 1 }}>＋</span> New chat
            </button>
          </div>
          <div ref={scrollRef} style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "24px 20px" }}>
            <div style={{ maxWidth: 760, margin: "0 auto", display: "grid", gap: 26 }}>
              {turns.map((t) => (
                <div key={t.id} style={{ animation: "ccIn .3s ease" }}>
                  {/* user bubble */}
                  <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
                    <div style={{ maxWidth: "80%", background: C.em, color: C.bg, borderRadius: "14px 14px 4px 14px", padding: "10px 14px", fontSize: 13.5, lineHeight: 1.5 }}>{t.request}</div>
                  </div>
                  {/* agent response */}
                  <div style={{ display: "flex", gap: 12 }}>
                    <span style={{ fontSize: 16, flexShrink: 0, marginTop: 2, color: C.em }} aria-hidden="true">✦</span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      {t.kind === "clarify" ? (
                        <ClarifyCard turn={t} onFile={fileRequest} />
                      ) : t.kind === "ask" ? (
                        <AnswerCard turn={t} onExample={startTurn} onFileInstead={fileRequest} onOpenSource={goModule} onResearch={startResearch} onResearchLaw={startLegalResearch} onDeepReview={runSkillReview} />
                      ) : t.kind === "research" ? (
                        <ResearchCard turn={t} onFollowUp={focusComposer} onFileInstead={fileRequest} onOpenSource={goModule} />
                      ) : t.kind === "legal-research" ? (
                        <LegalResearchCard turn={t} onFollowUp={focusComposer} onFileInstead={fileRequest} />
                      ) : t.kind === "artifact" ? (
                        <ArtifactCard turn={t} onSave={saveArtifact} onRegenerate={runArtifactDraft} onFileInstead={fileRequest} />
                      ) : t.kind === "analyze" ? (
                        <AnalyzeCard turn={t} onFollowUp={focusComposer} onFileInstead={fileRequest} onDeepReview={runSkillReview} />
                      ) : t.kind === "skill-review" ? (
                        <SkillReviewCard turn={t} onFollowUp={focusComposer} onFileInstead={fileRequest} onStop={stopReview} />
                      ) : t.kind === "ladder" ? (
                        <LadderCard turn={t} />
                      ) : t.kind === "compound" ? (
                        <CompoundCard turn={t} onOpenTicket={goIntake} onOpenCockpit={() => goIntake(null)} onFollowUp={focusComposer} onApprove={(task, targetId, values) => approveTask(t.id, task, targetId, values)} onFileInstead={(task) => fileTaskAsTicket(t.id, task)} onOpenNav={goModule} />
                      ) : (
                        <>
                          <div style={{ border: `1px solid ${C.br}`, borderRadius: 12, background: C.cd, padding: "14px 16px" }}>
                            <div style={{ fontSize: 9, fontFamily: M, color: C.t4, letterSpacing: 1, textTransform: "uppercase", marginBottom: 8 }}>Plan</div>
                            {t.steps.map((s) => <StepRow key={s.key} step={s} />)}
                          </div>
                          {t.error && <div style={{ marginTop: 10, color: C.rd, fontFamily: M, fontSize: 12, background: C.rdG, border: `1px solid ${C.rd}44`, borderRadius: 8, padding: "9px 11px" }}>⚠ {t.error}</div>}
                          {t.result && (
                            <ResultCard result={t.result} onOpenTicket={goIntake} onOpenCockpit={() => goIntake(null)} onFollowUp={focusComposer} />
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Composer */}
          <div style={{ borderTop: `1px solid ${C.br}`, padding: "12px 20px", flexShrink: 0 }}>
            <div style={{ maxWidth: 760, margin: "0 auto" }}>
              {composer(false)}
            </div>
          </div>
        </>
      )}
        </div>
        {embedded && wide && <WorkspaceRail turns={turns} onOpenTicket={goIntake} onNavigate={goModule} history={history} onRunSkill={runSkill} onReopen={reopenTask} onReopenRun={planAndRun} historyScope={historyScope} onHistoryScope={setHistoryScope} />}
      </div>
      {skillsOpen && <SkillsDrawer onRunSkill={runSkill} onClose={() => setSkillsOpen(false)} />}
    </div>
  );
}

const primaryBtn = { background: C.em, color: C.bg, border: "none", borderRadius: 8, padding: "9px 15px", fontFamily: M, fontSize: 10, letterSpacing: 0.8, textTransform: "uppercase", fontWeight: 700, cursor: "pointer" };
const ghostBtn = { background: "transparent", color: C.t2, border: `1px solid ${C.brL}`, borderRadius: 8, padding: "9px 15px", fontFamily: M, fontSize: 10, letterSpacing: 0.8, textTransform: "uppercase", fontWeight: 600, cursor: "pointer" };
const chipBtn = { background: "transparent", color: C.t2, border: `1px solid ${C.br}`, borderRadius: 20, padding: "5px 11px", fontFamily: F, fontSize: 11.5, cursor: "pointer" };
const exampleChip = { background: C.cd, color: C.t2, border: `1px solid ${C.br}`, borderRadius: 10, padding: "9px 13px", fontFamily: F, fontSize: 12.5, cursor: "pointer", textAlign: "left", transition: "border-color .12s" };
