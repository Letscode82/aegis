/**
 * Marketplace (MKT) — browse the governed agent + workflow catalog and install
 * with one click. An installed agent lands in the Agents console (editable, oKF,
 * human-gated); an installed workflow lands in the Workflow Builder. Gated
 * admin:agents:manage.
 */
import { useState, useEffect, useMemo } from "react";
import { C, F, M, SR, useToast } from "@aegis/ui";

const btn = (bg, fg) => ({ background: bg, color: fg, border: "none", borderRadius: 8, padding: "7px 12px", fontFamily: M, fontSize: 10, fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase", cursor: "pointer" });
const chip = (active) => ({ padding: "5px 11px", fontSize: 10.5, fontFamily: M, letterSpacing: 0.3, cursor: "pointer", borderRadius: 999, border: `1px solid ${active ? C.em : C.br}`, background: active ? C.emG : "transparent", color: active ? C.em : C.t3, fontWeight: active ? 700 : 500 });

export function MarketplaceShell() {
  const toast = useToast();
  const [templates, setTemplates] = useState([]);
  const [area, setArea] = useState("All");
  const [kind, setKind] = useState("All");
  const [installed, setInstalled] = useState({}); // key -> true
  const [busyKey, setBusyKey] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    Promise.all([
      fetch("/api/marketplace/templates").then((r) => r.json()).catch(() => null),
      fetch("/api/admin/agents").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/one-legal/workflows").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([t, ag, wf]) => {
      if (!t || !t.ok) { setError(t?.error || "Could not load the marketplace."); return; }
      setTemplates(t.templates);
      // Mark templates already installed (match the created name on existing
      // agents/workflows), so revisiting shows "Installed" and Install is disabled.
      const agentNames = new Set((ag?.agents || []).map((a) => a.name));
      const wfNames = new Set((wf?.workflows || []).map((w) => w.name));
      const inst = {};
      for (const x of t.templates) {
        if ((x.kind === "agent" && agentNames.has(x.installName)) || (x.kind === "workflow" && wfNames.has(x.installName))) inst[x.key] = true;
      }
      setInstalled(inst);
    });
  }, []);

  const areas = useMemo(() => ["All", ...Array.from(new Set(templates.map((t) => t.practiceArea)))], [templates]);
  const shown = templates.filter((t) => (area === "All" || t.practiceArea === area) && (kind === "All" || t.kind === kind));

  const install = async (t) => {
    setBusyKey(t.key);
    try {
      const d = await fetch("/api/marketplace/install", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: t.key }) }).then((r) => r.json());
      if (!d.ok) throw new Error(d.error || "Install failed");
      setInstalled((m) => ({ ...m, [t.key]: true }));
      if (d.alreadyInstalled) toast.info(`"${d.name}" is already installed.`);
      else toast.success(d.kind === "agent" ? `Installed "${d.name}" — find it in Agents (Custom).` : `Installed "${d.name}" — find it in the Workflow Builder.`);
    } catch (e) { toast.error(String(e.message || e)); } finally { setBusyKey(null); }
  };

  return (
    <div style={{ fontFamily: F, color: C.t1 }}>
      <div style={{ fontFamily: SR, fontSize: 22, marginBottom: 2 }}>Marketplace</div>
      <div style={{ fontSize: 12.5, color: C.t3, marginBottom: 14 }}>Ready-made governed agents and workflows by practice area. Install one — it becomes a real, editable object (agents run from their oKF definition and are still human-approved; workflows run through the same chain-sealed gate).</div>
      {error && <div style={{ color: C.rd, fontFamily: M, fontSize: 11.5, background: C.rdG, border: `1px solid ${C.rd}44`, borderRadius: 8, padding: "8px 10px", marginBottom: 12 }}>⚠ {error}</div>}

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
        {areas.map((a) => <button key={a} type="button" onClick={() => setArea(a)} style={chip(area === a)}>{a}</button>)}
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 16 }}>
        {["All", "agent", "workflow"].map((k) => <button key={k} type="button" onClick={() => setKind(k)} style={chip(kind === k)}>{k === "All" ? "All types" : k === "agent" ? "Agents" : "Workflows"}</button>)}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12 }}>
        {shown.map((t) => (
          <div key={t.key} style={{ border: `1px solid ${C.br}`, borderRadius: 12, padding: 14, background: C.cd, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 8.5, fontFamily: M, letterSpacing: 0.5, textTransform: "uppercase", color: t.kind === "agent" ? C.cy : C.em, border: `1px solid ${(t.kind === "agent" ? C.cy : C.em)}55`, borderRadius: 4, padding: "1px 6px" }}>{t.kind}</span>
              <span style={{ fontSize: 9.5, fontFamily: M, color: C.t4 }}>{t.practiceArea}</span>
            </div>
            <div style={{ fontSize: 14, fontWeight: 600, color: C.t1 }}>{t.title}</div>
            <div style={{ fontSize: 11.5, color: C.t3, lineHeight: 1.45, flex: 1 }}>{t.description}{t.kind === "workflow" && t.steps ? ` · ${t.steps} steps` : ""}</div>
            <button type="button" onClick={() => install(t)} disabled={busyKey === t.key || installed[t.key]} style={{ ...btn(installed[t.key] ? C.s1 : C.em, installed[t.key] ? C.t3 : C.bg), opacity: busyKey === t.key ? 0.6 : 1, cursor: installed[t.key] ? "default" : "pointer" }}>
              {installed[t.key] ? "✓ Installed" : busyKey === t.key ? "Installing…" : "Install"}
            </button>
          </div>
        ))}
      </div>
      {shown.length === 0 && !error && <div style={{ fontSize: 12.5, color: C.t4, marginTop: 20 }}>No templates match this filter.</div>}
    </div>
  );
}
