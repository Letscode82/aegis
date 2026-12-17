import { C } from "@aegis/ui";

export const NAV=[
  {id:"onelegal",label:"ONE Legal",icon:"✦",c:C.em,group:"EXECUTIVE"},
  {id:"mission",label:"Mission Control",icon:"◎",c:C.em,group:"EXECUTIVE"},
  {id:"today",label:"Today",icon:"◉",c:C.bl,group:"EXECUTIVE"},
  {id:"alerts",label:"Alerts",icon:"▲",c:C.rd,group:"EXECUTIVE"},
  {id:"approvals",label:"Approvals",icon:"✓",c:C.am,group:"EXECUTIVE"},
  {id:"divider1"},
  {id:"intake",label:"Legal Intake",icon:"◆",c:C.cy,group:"OPERATIONS"},
  {id:"matters",label:"Matter Management",icon:"▣",c:C.bl,group:"OPERATIONS"},
  {id:"investigations",label:"Investigations",icon:"⊙",c:C.pp,group:"OPERATIONS"},
  {id:"ediscovery",label:"eDiscovery",icon:"◫",c:C.cy,group:"OPERATIONS"},
  {id:"contracts",label:"Contracts",icon:"▤",c:C.bl,group:"OPERATIONS"},
  {id:"trademark",label:"Trademarks",icon:"™",c:C.pp,group:"OPERATIONS"},
  {id:"litigation",label:"Litigation & Notices",icon:"⚖",c:C.rd,group:"OPERATIONS"},
  {id:"regulatory",label:"Regulatory",icon:"▥",c:C.tl,group:"OPERATIONS"},
  // Legal Spend now hosts Outside Counsel as a tab (merged).
  {id:"spend",label:"Legal Spend",icon:"▧",c:C.am,group:"OPERATIONS"},
  // Governance now hosts the Board Pack as a tab (merged).
  {id:"governance",label:"Governance & Board",icon:"▨",c:C.cy,group:"OPERATIONS"},
  // Cyber Response + Privacy/DSAR merged into one surface.
  {id:"privacy",label:"Cyber & Privacy",icon:"◍",c:C.rd,group:"OPERATIONS"},
  {id:"divider2"},
  {id:"graph",label:"Risk Graph",icon:"◈",c:C.em,group:"INTELLIGENCE"},
  {id:"scenarios",label:"Scenarios",icon:"◉",c:C.em,group:"INTELLIGENCE"},
  {id:"brain",label:"Company Brain",icon:"◎",c:C.tl,group:"INTELLIGENCE"},
  {id:"vault",label:"Vault",icon:"⬚",c:C.em,group:"INTELLIGENCE",permission:"knowledge:read_all"},
  {id:"activity",label:"Activity",icon:"◷",c:C.gn,group:"INTELLIGENCE",permission:"audit:read_all"},
  {id:"divider3"},
  {id:"architecture",label:"Architecture",icon:"▶",c:C.pp,group:"PLATFORM"},
  {id:"divider4"},
  // PLATFORM admin tools — each entry is permission-gated. AppShell
  // hides any entry whose `permission` the current user lacks; if all
  // three hide, the entire ADMIN group header doesn't render.
  // Server-side checks on /api/admin/* and /api/audit-log are the
  // authoritative gates.
  {id:"workflows",label:"Workflow Builder",icon:"⚙",c:C.em,group:"ADMIN",permission:"admin:agents:manage"},
  {id:"marketplace",label:"Marketplace",icon:"◉",c:C.cy,group:"ADMIN",permission:"admin:agents:manage"},
  {id:"users",label:"Users",icon:"◈",c:C.bl,group:"ADMIN",permission:"admin:manage_users"},
  {id:"roles",label:"Roles",icon:"◆",c:C.pp,group:"ADMIN",permission:"admin:manage_roles"},
  {id:"audit",label:"Audit Log",icon:"◇",c:C.am,group:"ADMIN",permission:"audit:read_all"},
];

// ── Deployment profile ───────────────────────────────────────────────
// A single client may license only Intake. The "intake" profile keeps the
// whole platform running underneath (agents, M365 email polling,
// ticket→matter auto-spawn, the audit chain) but shows ONLY the Intake
// surface plus the admin tools Intake needs (Users / Roles / Audit Log,
// still permission-gated). Set NEXT_PUBLIC_AEGIS_PROFILE=intake.
// Default "full" renders every module nav entry as before.
export const INTAKE_PROFILE_VIEWS = new Set(["onelegal", "intake", "users", "roles", "audit"]);

export function resolveProfile() {
  const p =
    (typeof process !== "undefined" &&
      process.env &&
      process.env.NEXT_PUBLIC_AEGIS_PROFILE) ||
    "full";
  return p === "intake" ? "intake" : "full";
}

/** NAV entries for a profile. Dividers are kept here; AppShell already
 * drops the ones left dangling after filtering. */
export function navForProfile(profile) {
  if (profile !== "intake") return NAV;
  return NAV.filter((n) => n.id.startsWith("divider") || INTAKE_PROFILE_VIEWS.has(n.id));
}
