/**
 * Agent + workflow marketplace (MKT) — a curated catalog of governed templates
 * by practice area. Installing one creates a real, editable agent (via
 * createAgentDefinition) or a real ONE Legal workflow (via createWorkflow), so
 * every installed item is as governed as anything built by hand: agents run
 * PENDING→APPROVED, workflow steps run through the same chain-sealed tool gate.
 *
 * This is the "feels like Harvey's library without needing 500" lever: ~30
 * ready recipes a GC starts from, each transparent and editable (not a black
 * box). Pure data — no DB, no AI.
 */
export interface MarketplaceAgentSpec {
  name: string;
  icon?: string;
  description?: string;
  routing?: { matchKeyword?: string[]; matchType?: string[]; matchCategory?: string[] };
  systemTemplate: string;
  risks?: string[];
  knowledge?: { title: string; body: string }[];
}
export interface MarketplaceWorkflowSpec {
  name: string;
  description: string;
  triggerKeywords: string[];
  steps: { toolId: string; title: string; dependsOn: number | null }[];
}
export interface MarketplaceTemplate {
  key: string;
  title: string;
  description: string;
  practiceArea: string;
  kind: "agent" | "workflow";
  agent?: MarketplaceAgentSpec;
  workflow?: MarketplaceWorkflowSpec;
}

const prompt = (role: string) =>
  `You are ${role} for a General Counsel's office. A new request has arrived:\n\n` +
  `From: {{ticket.from}} ({{ticket.dept}})\nRequest: {{ticket.desc}}\n\n{{knowledge}}\n\n` +
  `Recommend the single next action, concisely, citing the knowledge above where relevant. ` +
  `A human reviewer approves or rejects before anything happens.`;

const A = (
  key: string, title: string, practiceArea: string,
  agent: { name: string; icon: string; matchKeyword: string[]; role: string; risks?: string[]; knowledge?: { title: string; body: string }[] },
): MarketplaceTemplate => ({
  key, title, description: title, practiceArea, kind: "agent",
  agent: { name: agent.name, icon: agent.icon, description: title, routing: { matchKeyword: agent.matchKeyword }, systemTemplate: prompt(agent.role), risks: agent.risks ?? [], knowledge: agent.knowledge ?? [] },
});
const S = (toolId: string, title: string, dependsOn: number | null = null) => ({ toolId, title, dependsOn });
const W = (
  key: string, title: string, practiceArea: string,
  wf: { name: string; description: string; triggerKeywords: string[]; steps: { toolId: string; title: string; dependsOn: number | null }[] },
): MarketplaceTemplate => ({ key, title, description: wf.description, practiceArea, kind: "workflow", workflow: wf });

export const MARKETPLACE_TEMPLATES: MarketplaceTemplate[] = [
  // ── Commercial / CLM ───────────────────────────────────────────────
  W("mkt-clm-nda", "NDA fast path", "Commercial / CLM", { name: "NDA fast path", description: "Draft an NDA on our paper, review it, route for approval, finalize, sign.", triggerKeywords: ["new nda", "nda with"], steps: [S("contracts.draft", "Draft the NDA"), S("contracts.review.start", "Review against the playbook", 0), S("contracts.submit-approval", "Route for approval", 0), S("contracts.finalize", "Finalize key terms", 0), S("contracts.sign.request", "Send for signature", 0)] }),
  W("mkt-clm-msa", "MSA lifecycle", "Commercial / CLM", { name: "MSA lifecycle", description: "Full master-service-agreement lifecycle, draft through signature.", triggerKeywords: ["new msa", "master service agreement"], steps: [S("contracts.draft", "Draft the MSA"), S("contracts.review.start", "Review against the playbook", 0), S("contracts.submit-approval", "Route for approval", 0), S("contracts.finalize", "Finalize key terms", 0), S("contracts.sign.request", "Send for signature", 0)] }),
  W("mkt-clm-deep-review", "Contract deep review", "Commercial / CLM", { name: "Contract deep review", description: "Grade a contract, then produce an issues list and an obligations table.", triggerKeywords: ["deep contract review", "full contract review"], steps: [S("contracts.draft", "Import / draft the paper"), S("contracts.review.start", "Grade against the playbook", 0), S("contracts.issues-list", "Draft the issues list", 0), S("contracts.obligations-table", "Extract obligations", 0)] }),
  W("mkt-clm-renewal", "Renewal / auto-renewal trap", "Commercial / CLM", { name: "Renewal decision", description: "Record a renewal decision and issue the (non-)renewal notice before the deadline.", triggerKeywords: ["auto-renew", "renewal decision", "evergreen"], steps: [S("contracts.renewal.decision", "Record the renewal decision"), S("contracts.renewal.notice", "Issue the notice", 0)] }),
  A("mkt-agent-contract-triage", "Contract triage agent", "Commercial / CLM", { name: "Contract Triage", icon: "▤", matchKeyword: ["contract", "agreement", "paper"], role: "a commercial-contracts triage assistant that routes an incoming contract request to the right path (draft / review / renewal)", risks: ["Mis-routing a high-value deal", "Missing a non-standard clause flag"] }),
  A("mkt-agent-renewal-watch", "Renewal-risk watcher", "Commercial / CLM", { name: "Renewal Risk Watcher", icon: "⏱", matchKeyword: ["renewal", "expiry", "auto-renew", "evergreen"], role: "a contract-renewal risk assistant that flags approaching renewal/expiry deadlines and auto-renewal traps", risks: ["Missing a notice window", "Wrong governing calendar"] }),

  // ── IP ─────────────────────────────────────────────────────────────
  W("mkt-ip-trademark", "Trademark clearance & filing", "IP", { name: "Trademark clearance & filing", description: "Open an IP matter, run a clearance screen with a memo, prepare filing instructions.", triggerKeywords: ["trademark clearance", "clear the mark"], steps: [S("matter.create", "Open the trademark matter"), S("trademark.clearance", "Clearance search & memo", 0), S("trademark.file", "Prepare filing instructions", 0)] }),
  A("mkt-agent-tm-intake", "Trademark intake agent", "IP", { name: "Trademark Intake", icon: "™", matchKeyword: ["trademark", "brand name", "wordmark", "clear the name"], role: "a trademark intake assistant that structures a clearance request and recommends a clearance search", risks: ["Descriptive-mark registrability", "Jurisdiction coverage gaps"] }),
  A("mkt-agent-ip-infringe", "IP infringement triage", "IP", { name: "IP Infringement Triage", icon: "⚔", matchKeyword: ["infringement", "counterfeit", "passing off", "using our brand"], role: "an IP-enforcement triage assistant that assesses an infringement report and recommends a response", risks: ["Statute-of-limitations risk", "Over-escalating a weak claim"] }),

  // ── Privacy / Cyber ────────────────────────────────────────────────
  W("mkt-priv-breach", "Data breach response", "Privacy / Cyber", { name: "Data breach response", description: "Open the incident (72-hour clock), open a response matter, preserve evidence, record notification.", triggerKeywords: ["data breach", "ransomware", "security incident"], steps: [S("privacy.incident.create", "Open the incident"), S("matter.create", "Open the response matter"), S("matter.legalhold.create", "Preserve the evidence", 1), S("privacy.incident.notify", "Record regulator notification", 0)] }),
  W("mkt-priv-dsar", "Data-subject request", "Privacy / Cyber", { name: "DSAR intake", description: "Open a privacy matter, file the DSAR, collect the subject's records.", triggerKeywords: ["data subject request", "copy of their data", "dsar"], steps: [S("matter.create", "Open the privacy matter"), S("privacy.dsar.create", "File the DSAR"), S("matter.review.start", "Collect the records", 0)] }),
  W("mkt-priv-dpia", "DPIA kickoff", "Privacy / Cyber", { name: "DPIA kickoff", description: "Open a DPIA for a new processing activity.", triggerKeywords: ["dpia", "privacy impact assessment"], steps: [S("privacy.dpia.create", "Open the DPIA")] }),
  A("mkt-agent-priv-classify", "Privacy request classifier", "Privacy / Cyber", { name: "Privacy Request Classifier", icon: "🔐", matchKeyword: ["gdpr", "privacy", "personal data", "dsar", "consent"], role: "a privacy-request classifier that sorts a request into DSAR / DPIA / incident / consent and recommends the path", risks: ["Mis-timing a statutory clock", "Cross-border transfer exposure"] }),
  A("mkt-agent-incident-sev", "Incident-severity triage", "Privacy / Cyber", { name: "Incident Severity Triage", icon: "🚨", matchKeyword: ["incident", "breach", "exposure", "leak", "hacked"], role: "a security-incident severity assistant that grades an incident and recommends whether the 72-hour notification clock applies", risks: ["Under-grading a notifiable breach", "Missing affected-data scope"] }),

  // ── Procurement / Vendor ───────────────────────────────────────────
  W("mkt-proc-vendor", "Vendor onboarding", "Procurement", { name: "Vendor onboarding", description: "Open the matter, draft the DPA/MSA, run a sanctions screen.", triggerKeywords: ["onboard vendor", "new supplier"], steps: [S("matter.create", "Open the vendor matter"), S("contracts.draft", "Draft the DPA / MSA"), S("risk.sanctions.screen", "Screen for sanctions")] }),
  A("mkt-agent-vendor-risk", "Vendor-risk screen agent", "Procurement", { name: "Vendor Risk Screen", icon: "▣", matchKeyword: ["vendor", "supplier", "procurement", "third party"], role: "a vendor-risk assistant that structures an onboarding request and flags sanctions / data-processing / insurance gaps", risks: ["Missing a sanctioned beneficial owner", "DPA omission for a data processor"] }),
  A("mkt-agent-sanctions", "Sanctions-exposure flag", "Procurement", { name: "Sanctions Exposure Flag", icon: "⛔", matchKeyword: ["sanctions", "ofac", "export", "embargo", "denied party"], role: "a sanctions-exposure assistant that flags a counterparty or transaction for screening and recommends escalation", risks: ["False negative on an alias", "Jurisdiction list staleness"] }),

  // ── Disputes / Litigation ──────────────────────────────────────────
  W("mkt-lit-response", "Litigation hold & response", "Disputes", { name: "Litigation response", description: "Open the matter, issue a legal hold, collect & review documents, issue the hold notice.", triggerKeywords: ["served", "lawsuit", "subpoena", "litigation"], steps: [S("matter.create", "Open the litigation matter"), S("matter.legalhold.create", "Issue a legal hold", 0), S("matter.review.start", "Collect & review documents", 0), S("matter.legalhold.notice", "Issue the hold notice", 1)] }),
  W("mkt-lit-investigation", "Internal investigation", "Disputes", { name: "Internal investigation", description: "Open the investigation, preserve records, collect & review, notify custodians.", triggerKeywords: ["internal investigation", "whistleblower", "misconduct"], steps: [S("matter.investigation.start", "Open the investigation"), S("matter.legalhold.create", "Preserve the records", 0), S("matter.review.start", "Collect & review", 0), S("matter.legalhold.notice", "Notify custodians", 1)] }),
  A("mkt-agent-lit-intake", "Litigation intake agent", "Disputes", { name: "Litigation Intake", icon: "⚖", matchKeyword: ["lawsuit", "served", "complaint", "summons", "subpoena", "demand"], role: "a litigation intake assistant that captures a new dispute and recommends a hold + matter", risks: ["Missing a response deadline", "Failure to preserve on time"] }),
  A("mkt-agent-demand", "Demand-letter triage", "Disputes", { name: "Demand Letter Triage", icon: "✉", matchKeyword: ["demand letter", "notice of claim", "cease and desist"], role: "a demand-letter triage assistant that assesses a demand and recommends a response track", risks: ["Admissions in an early reply", "Deadline computation error"] }),

  // ── Regulatory ─────────────────────────────────────────────────────
  W("mkt-reg-impact", "New-regulation impact", "Regulatory", { name: "New-regulation impact", description: "Open a regulatory matter and assign an obligation owner.", triggerKeywords: ["new regulation", "comes into force", "regulatory change"], steps: [S("matter.create", "Open the regulatory matter"), S("matter.task.create", "Assess the obligation & assign an owner", 0)] }),
  W("mkt-reg-notice", "Regulatory / tax notice", "Regulatory", { name: "Regulatory notice response", description: "Open the matter, preserve records, collect & review, notify custodians.", triggerKeywords: ["show cause", "tax notice", "regulatory notice", "penalty notice"], steps: [S("matter.create", "Open the regulatory matter"), S("matter.legalhold.create", "Preserve the records", 0), S("matter.review.start", "Collect & review", 0), S("matter.legalhold.notice", "Notify custodians", 1)] }),
  A("mkt-agent-reg-classify", "Regulatory-notice classifier", "Regulatory", { name: "Regulatory Notice Classifier", icon: "🏛", matchKeyword: ["regulator", "authority", "show cause", "statutory notice", "adjudication"], role: "a regulatory-notice classifier that identifies the regulator, deadline and response track", risks: ["Mis-identifying the forum", "Missing a statutory deadline"] }),

  // ── Employment ─────────────────────────────────────────────────────
  W("mkt-emp-dispute", "Employment dispute hold", "Employment", { name: "Employment dispute hold", description: "Open the matter, preserve records, collect & review.", triggerKeywords: ["employment claim", "wrongful termination", "harassment complaint"], steps: [S("matter.create", "Open the employment matter"), S("matter.legalhold.create", "Preserve the records", 0), S("matter.review.start", "Collect & review", 0)] }),
  A("mkt-agent-emp-intake", "Employment matter intake", "Employment", { name: "Employment Intake", icon: "👤", matchKeyword: ["employment", "termination", "harassment", "discrimination", "severance"], role: "an employment-matter intake assistant that structures an employee-relations request and recommends the path", risks: ["Retaliation exposure", "Protected-activity considerations"] }),
  A("mkt-agent-whistle", "Whistleblower complaint triage", "Employment", { name: "Whistleblower Triage", icon: "📣", matchKeyword: ["whistleblower", "ethics complaint", "hotline", "wrongdoing", "retaliation"], role: "a whistleblower-complaint triage assistant that assesses a report and recommends an investigation + hold", risks: ["Confidentiality breach", "Retaliation risk to the reporter"] }),

  // ── Corporate / Governance ─────────────────────────────────────────
  A("mkt-agent-board-intake", "Board-request intake", "Corporate / Governance", { name: "Board Request Intake", icon: "⬡", matchKeyword: ["board", "resolution", "poa", "authorized signatory", "disclosure"], role: "a corporate-secretarial intake assistant that structures a board/governance request and recommends the approval path", risks: ["Authority / signing-limit error", "Disclosure-timing exposure"] }),
  A("mkt-agent-entity", "Entity-management request", "Corporate / Governance", { name: "Entity Management", icon: "🏢", matchKeyword: ["entity", "subsidiary", "incorporation", "annual filing", "good standing"], role: "an entity-management assistant that structures a corporate-entity request and flags filing deadlines", risks: ["Missed annual filing", "Jurisdiction-specific requirement"] }),

  // ── Spend / Finance ────────────────────────────────────────────────
  W("mkt-spend-invoice", "Invoice review & approve", "Spend", { name: "Invoice review", description: "Review an outside-counsel invoice against the budget and guidelines.", triggerKeywords: ["review invoice", "outside counsel invoice"], steps: [S("spend.invoice.review", "Review the invoice")] }),
  A("mkt-agent-invoice", "Invoice-anomaly flag", "Spend", { name: "Invoice Anomaly Flag", icon: "$", matchKeyword: ["invoice", "billing", "outside counsel", "budget"], role: "an outside-counsel-spend assistant that flags invoice anomalies (block-billing, rate creep, budget overrun) and recommends a line-item review", risks: ["False positive on a legitimate charge", "Missing a guideline violation"] }),

  // ── Real Estate ────────────────────────────────────────────────────
  A("mkt-agent-lease", "Lease request intake", "Real Estate", { name: "Lease Intake", icon: "🏬", matchKeyword: ["lease", "premises", "landlord", "tenant", "real estate"], role: "a real-estate intake assistant that structures a lease request and flags key commercial terms", risks: ["Break-clause / renewal trap", "Repair-obligation scope"] }),

  // ── Marketing / Brand ──────────────────────────────────────────────
  A("mkt-agent-marketing", "Marketing-claims review", "Marketing", { name: "Marketing Claims Review", icon: "📢", matchKeyword: ["marketing", "advertising", "campaign", "claim", "endorsement"], role: "a marketing-review assistant that screens campaign copy for unsubstantiated claims and disclosure gaps", risks: ["Unsubstantiated performance claim", "Missing material-connection disclosure"] }),
];
