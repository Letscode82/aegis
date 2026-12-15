/**
 * ONE Legal cross-module demo spine (OL-7).
 *
 * The showcase that proves "every task runs through ONE Legal, across every
 * module": one plain-English situation fans out into an ordered, cross-module
 * governed task graph. Each step is a governed tool proposal — every mutation
 * still writes a PENDING → APPROVED `AgentDecision` via the OL-3 gate, so
 * nothing runs without a human Approve. Steps carry a `dependsOn` index: the
 * console feeds the referenced step's produced resource id in as this step's
 * target, so the hold targets the matter just opened and the notice targets the
 * hold just created — no manual picker, no autonomous mutation.
 *
 * There is now a small set of recipes, so ONE Legal plans a *different* route
 * depending on the situation — a lawsuit, a regulator's show-cause, an
 * acquisition, or a data-subject request each produce their own guided plan
 * spanning the relevant modules (Matter, Legal Hold, Review, Contracts,
 * Privacy). Every recipe reuses the same proven, chained, human-gated tools, so
 * each one is handled with identical governance discipline.
 *
 * Detection is conservative and ordered: the first recipe whose trigger matches
 * wins, and anything that matches none falls through to the normal AI planner.
 */

export interface SpineStep {
  toolId: string;
  title: string;
  request: string;
  /** Index of the earlier step whose produced resource is this step's target. */
  dependsOn: number | null;
}

export interface SpineRecipe {
  key: string;
  /** What situation this route handles — shown in the plan header. */
  label: string;
  trigger: RegExp;
  build: (t: string) => SpineStep[];
}

// Each recipe's trigger is conservative, like the original litigation one, so
// ordinary requests fall through to the normal planner. Order matters: a plain
// lawsuit takes the litigation route even if it mentions a contract or a
// regulator.
export const SPINE_RECIPES: SpineRecipe[] = [
  {
    key: "investigation",
    label: "Internal investigation",
    // A whistleblower report / misconduct allegation / fraud referral. Placed
    // BEFORE litigation because the litigation trigger's broad "complaint" term
    // would otherwise swallow a "whistleblower complaint" — an investigation is
    // its own route. Requires an investigation-specific cue, so a plain
    // "we've been sued / a complaint was served" still takes the litigation route.
    trigger: /\bwhistleblow\w*|\binternal investigation\b|\bmisconduct\b|\bwrongdoing\b|\bembezzl\w*|\bkickback\b|\bbribery\b|\bethics (?:complaint|violation|hotline|concern)\b|\ballegation[s]?\b|\bcode of conduct\b|\b(?:investigate|investigating|look into)\b[^.]{0,36}\b(?:employee|executive|cfo|ceo|vendor|fraud|misconduct|complaint|claim|allegation|matter|expense|procurement)\b/i,
    build: (t) => [
      { toolId: "matter.investigation.start", title: "Open the investigation", request: t, dependsOn: null },
      { toolId: "matter.legalhold.create", title: "Preserve the relevant records", request: `Preserve all documents and data relevant to the investigation: ${t}`, dependsOn: 0 },
      { toolId: "matter.review.start", title: "Collect & review the records", request: t, dependsOn: 0 },
      { toolId: "matter.legalhold.notice", title: "Notify the custodians", request: t, dependsOn: 1 },
    ],
  },
  {
    key: "litigation",
    label: "Litigation response",
    // We've been served / sued / a complaint landed.
    trigger: /\b(served|sued|lawsuit|law suit|complaint|summons|subpoena|litigation|demand letter|notice of claim|we(?:'ve| have) been named)\b/i,
    build: (t) => [
      { toolId: "matter.create", title: "Open the litigation matter", request: t, dependsOn: null },
      { toolId: "matter.legalhold.create", title: "Issue a legal hold", request: `Preserve all documents and data relevant to: ${t}`, dependsOn: 0 },
      { toolId: "matter.review.start", title: "Collect & review documents", request: t, dependsOn: 0 },
      { toolId: "matter.legalhold.notice", title: "Issue the hold notice", request: t, dependsOn: 1 },
      { toolId: "contracts.draft", title: "Engage outside counsel (SOW)", request: `Draft an SOW engaging outside counsel for: ${t}`, dependsOn: null },
    ],
  },
  {
    key: "regulatory-impact",
    label: "New-regulation impact assessment",
    // A new/changed law or regulation to assess — "the EU AI Act takes effect
    // next quarter, assess our obligations." Open a REGULATORY matter and a
    // tracking task to assign an owner. Placed BEFORE the regulatory-notice
    // recipe and keyed on new-regulation cues (NOT a bare "regulatory", which
    // the notice recipe owns) so a show-cause / tax notice still routes there.
    trigger: /\bnew\b[^.]{0,30}\b(?:regulation|law|rule|directive|statute|regulatory (?:obligation|requirement|change)|compliance (?:obligation|requirement))\b|\bregulatory (?:change|update|impact|horizon[\s-]?scan\w*)\b|\b(?:regulation|law|rule|directive|act|obligation)\b[^.]{0,32}\b(?:comes? into force|enters? into force|takes? effect|coming into force|effective date)\b|\b(?:comes? into force|takes? effect)\b[^.]{0,32}\b(?:regulation|law|rule|act|directive|obligation)\b|\b(?:eu ai act|dpdp act|\bdora\b|\bcsrd\b|basel\s+(?:iii|iv))\b|\bimpact (?:assessment|analysis)\b[^.]{0,24}\b(?:regulation|law|rule|obligation|directive)\b/i,
    build: (t) => [
      { toolId: "matter.create", title: "Open the regulatory matter", request: `Regulatory obligation impact assessment: ${t}`, dependsOn: null },
      { toolId: "matter.task.create", title: "Assess the obligation & assign an owner", request: t, dependsOn: 0 },
    ],
  },
  {
    key: "regulatory",
    label: "Regulatory / tax notice response",
    // An authority issued a show-cause, GST/tax demand, assessment, penalty or
    // statutory notice.
    trigger: /\b(show.?cause|scn|gst|tax (?:demand|notice|assessment|dispute)|regulat(?:or|ory)|statutory notice|penalty notice|adjudicat(?:e|ion)|e-?proceeding|notice from (?:the )?(?:authority|department|regulator|sebi|dgft|cci|income.?tax))\b/i,
    build: (t) => [
      { toolId: "matter.create", title: "Open the regulatory matter", request: t, dependsOn: null },
      { toolId: "matter.legalhold.create", title: "Preserve the relevant records", request: `Preserve all documents and data relevant to the regulatory notice: ${t}`, dependsOn: 0 },
      { toolId: "matter.review.start", title: "Collect & review the records", request: t, dependsOn: 0 },
      { toolId: "matter.legalhold.notice", title: "Notify the records custodians", request: t, dependsOn: 1 },
      { toolId: "contracts.draft", title: "Engage specialist counsel (SOW)", request: `Draft an SOW engaging specialist counsel to respond to: ${t}`, dependsOn: null },
    ],
  },
  {
    key: "breach",
    label: "Data breach / cyber incident response",
    // A data breach / ransomware / records-exposed event. The incident starts
    // the 72-hour regulator clock; the plan preserves evidence and records the
    // regulator notification. Privacy & Cyber + Matter + Legal Hold.
    trigger: /\b(data breach|security breach|breach of (?:data|security|personal data)|ransomware|cyber[\s-]?attack|cyber[\s-]?incident|data (?:leak|exposure|exfiltration)|exfiltrat\w*|records (?:were |have been )?(?:exposed|leaked|stolen)|personal data (?:was |were |has been )?(?:exposed|leaked|stolen|compromised)|\bhacked\b|unauthori[sz]ed access|security incident)\b/i,
    build: (t) => [
      { toolId: "privacy.incident.create", title: "Open the incident (72-hour clock)", request: t, dependsOn: null },
      { toolId: "matter.create", title: "Open the response matter", request: `Data breach / cyber incident response: ${t}`, dependsOn: null },
      { toolId: "matter.legalhold.create", title: "Preserve the evidence", request: `Preserve all documents, logs and data relevant to the incident: ${t}`, dependsOn: 1 },
      { toolId: "privacy.incident.notify", title: "Record the regulator notification", request: t, dependsOn: 0 },
    ],
  },
  {
    key: "mna",
    label: "M&A / due-diligence kickoff",
    // We're acquiring / merging / running diligence on a target.
    trigger: /\b(acquir(?:e|ing|ed|ition)|merger|m&a|m ?and ?a|due diligence|takeover|take over|buy(?:ing)? (?:a |the )?company|divestiture|carve.?out)\b/i,
    build: (t) => [
      { toolId: "matter.create", title: "Open the M&A matter", request: t, dependsOn: null },
      { toolId: "contracts.draft", title: "Draft the diligence NDA", request: `Draft a mutual NDA for the acquisition due diligence: ${t}`, dependsOn: null },
      { toolId: "matter.legalhold.create", title: "Preserve diligence records", request: `Preserve all documents and data relevant to the acquisition diligence: ${t}`, dependsOn: 0 },
      { toolId: "matter.review.start", title: "Set up the diligence data room", request: t, dependsOn: 0 },
    ],
  },
  {
    key: "clm-lifecycle",
    label: "Contract lifecycle (draft → review → approve → sign)",
    // The contract-creation route. A plain "create / draft an NDA / MSA / SOW /
    // DPA / contract / agreement" now fans out into the full governed lifecycle
    // (draft → review → approve → sign) — the same step-by-step, cross-module
    // output as every other key workflow — instead of filing a single intake
    // ticket. Also fires on explicit whole-journey phrasing ("take this NDA all
    // the way to signature", "from draft to signed").
    trigger: /\b(draft|create|creat|prepare|author|generate|write|new|set\s*up|put\s+together|build|produce)\b[^.]{0,28}\b(nda|non[-\s]?disclosure|nondisclosure|msa|sow|dpa|contract|agreement|licen[cs]e|master\s+service|statement\s+of\s+work|data\s+processing)\b|\b(end.?to.?end|full|complete|entire|whole)\b[^.]{0,48}\b(contract|nda|msa|sow|dpa|agreement)s?\b[^.]{0,48}\b(life.?cycle|process|workflow|journey|approval|signature|signing|signed)\b|\b(take|run|push|move|carry|put|send)\b[^.]{0,48}\b(contract|nda|msa|sow|dpa|agreement)s?\b[^.]{0,72}\b(all the way|through (?:approval|review|signing|sign.?off|execution|the (?:approval )?(?:ladder|lifecycle|process))|to (?:signature|signing|execution|signed|sign.?off|approval))\b|\b(contract|nda|msa|sow|dpa|agreement)s?\b[^.]{0,48}\bfrom draft(?:ing)? (?:to|through|and) (?:signature|signing|execution|signed|sign.?off|approval)\b|\bdraft(?:ed)?\b[^.]{0,48}\breview(?:ed)?\b[^.]{0,48}\b(?:approv|sign)/i,
    build: (t) => [
      { toolId: "contracts.draft", title: "Draft it on our paper", request: t, dependsOn: null },
      { toolId: "contracts.review.start", title: "Review it against our playbook", request: t, dependsOn: 0 },
      { toolId: "contracts.submit-approval", title: "Route it for approval", request: t, dependsOn: 0 },
      { toolId: "contracts.finalize", title: "Finalize key terms before signature", request: t, dependsOn: 0 },
      { toolId: "contracts.sign.request", title: "Send it for signature", request: t, dependsOn: 0 },
    ],
  },
  {
    key: "renewal",
    label: "Contract renewal / auto-renewal-trap",
    // The GC is dealing with an upcoming (auto-)renewal and wants to record an
    // explicit decision — the auto-renewal-trap safeguard. Requires a renewal
    // ACTION/decision cue (auto-renews, don't renew, renegotiate, non-renewal),
    // NOT a bare "renewals" noun — so an operational query like "renewals due
    // this month" stays a question/answer, not a plan.
    trigger: /\bauto.?renew(?:s|al|ed|ing)?\b|\bevergreen\b|\b(?:do ?n'?t|don'?t|do not|decide not to|choose not to|opt not to|not to)\s+renew\b|\bnon[-\s]?renew\w*\b|\brenegotiat\w*\b|\brenewal\b[^.]{0,30}\b(?:decision|trap|notice|window|deadline)\b|\brenew\b[^.]{0,24}\b(?:or not|or renegotiate|or walk away|before (?:the )?(?:deadline|expiry|renewal))\b|\blet (?:it|the [\w ]{0,24}?) (?:lapse|expire)\b/i,
    build: (t) => [
      { toolId: "contracts.renewal.decision", title: "Record the renewal decision", request: t, dependsOn: null },
      { toolId: "contracts.renewal.notice", title: "Record the non-renewal / renewal notice", request: t, dependsOn: 0 },
    ],
  },
  {
    key: "trademark-request",
    label: "Trademark clearance & filing",
    // A clearance / availability / registration request for a NEW mark (NOT
    // infringement, which ip-enforcement owns). Placed BEFORE ip-enforcement so
    // "clear the trademark X" routes here; keyed on clearance/registration cues
    // so "someone is infringing our trademark" still routes to enforcement.
    trigger: /\b(trademark|trade\s?mark|brand\s?name|word\s?mark)\b[^.]{0,40}\b(clear\w*|avail\w*|search|registrat\w*|register|file|filing|screen\w*|knock.?out)\b|\b(clear|screen|register|file|run (?:a )?(?:search|clearance))\b[^.]{0,30}\b(trademark|trade\s?mark|mark|brand\s?name|word\s?mark)\b|\btrademark (?:clearance|availability|application|registration|search)\b|\bcan we (?:use|register|trademark)\b[^.]{0,40}\b(?:the )?(?:name|mark|brand)\b/i,
    build: (t) => [
      { toolId: "matter.create", title: "Open the trademark matter", request: `Trademark clearance & filing: ${t}`, dependsOn: null },
      { toolId: "trademark.clearance", title: "Run clearance search & draft the memo", request: t, dependsOn: 0 },
      { toolId: "trademark.file", title: "Prepare the filing instructions", request: t, dependsOn: 0 },
    ],
  },
  {
    key: "ip-enforcement",
    label: "IP / trademark enforcement",
    // Someone is infringing / counterfeiting / misusing our brand or mark.
    // (A plain "file a trademark application" is an intake request, not this.)
    trigger: /\b(infring(?:e|ing|ement)|counterfeit|passing off|knock.?off|using our (?:brand|trademark|mark|logo|name)|trademark (?:infring|violat|misuse|dispute|enforcement)|brand (?:abuse|misuse|protection))\b/i,
    build: (t) => [
      { toolId: "matter.create", title: "Open the IP enforcement matter", request: t, dependsOn: null },
      { toolId: "matter.legalhold.create", title: "Preserve the evidence", request: `Preserve all documents and data evidencing: ${t}`, dependsOn: 0 },
      { toolId: "matter.review.start", title: "Collect & review the evidence", request: t, dependsOn: 0 },
    ],
  },
  {
    key: "privacy-access",
    label: "Data-subject request",
    // A data subject wants access to / a copy of / erasure of the data we hold
    // on them. (The DSAR tool infers ACCESS vs ERASURE from the wording.)
    trigger: /\b(subject access request|data access request|data portability request|gdpr (?:access|request)|right to be forgotten|erasure request|(?:wants?|requested|asking for|demand(?:s|ing|ed)?) (?:a |an )?(?:copy|export) of (?:all )?(?:their|my|his|her|the)[\w ]{0,24}?(?:data|information)|(?:delete|erase|remove) (?:all )?(?:their|my|his|her|the)[\w ]{0,24}?(?:data|information)|all (?:the )?(?:data|information) we hold)\b/i,
    build: (t) => [
      { toolId: "matter.create", title: "Open the privacy matter", request: t, dependsOn: null },
      { toolId: "privacy.dsar.create", title: "File the data-subject request", request: t, dependsOn: null },
      { toolId: "matter.review.start", title: "Collect the subject's records", request: t, dependsOn: 0 },
    ],
  },
  {
    key: "dpia",
    label: "Privacy impact assessment (DPIA)",
    // "Run a DPIA for the new analytics tool." Keyed on the DPIA token (not a
    // bare "assessment", which the console's review-command path owns), so it
    // doesn't collide with the playbook-review flow.
    trigger: /\bdpia\b|\bdata protection impact assessment\b|\bprivacy impact assessment\b|\bimpact assessment\b[^.]{0,20}\b(?:for|on|of|before)\b/i,
    build: (t) => [
      { toolId: "privacy.dpia.create", title: "Open the DPIA", request: t, dependsOn: null },
    ],
  },
  {
    key: "ropa",
    label: "Record of processing (ROPA)",
    // "Register a new processing activity." Article-30 record.
    trigger: /\bropa\b|\brecord of processing\b|\bprocessing activit(?:y|ies)\b|\bregister (?:a |an |the |new )?(?:data )?processing\b|\barticle[\s-]?30 record\b/i,
    build: (t) => [
      { toolId: "privacy.ropa.create", title: "Register the processing activity", request: t, dependsOn: null },
    ],
  },
  {
    key: "vendor-onboarding",
    label: "Vendor / procurement onboarding",
    // "Onboard Zenith Global as a new vendor." Open the matter, draft the
    // DPA/MSA on our paper, and run the sanctions screen. Keyed on onboarding
    // cues (NOT a bare "sanctions screen", which the sanctions-screen recipe
    // below owns).
    trigger: /\b(onboard(?:ing)?)\b[^.]{0,40}\b(vendor|supplier|counterpart(?:y|ies)|provider|partner|processor|saas|software)\b|\b(new vendor|new supplier|vendor onboarding|supplier onboarding|procurement onboarding)\b/i,
    build: (t) => [
      { toolId: "matter.create", title: "Open the vendor-onboarding matter", request: t, dependsOn: null },
      { toolId: "contracts.draft", title: "Draft the DPA / MSA on our paper", request: `Draft a vendor DPA/MSA for: ${t}`, dependsOn: null },
      { toolId: "risk.sanctions.screen", title: "Screen the vendor for sanctions", request: t, dependsOn: null },
    ],
  },
  {
    key: "sanctions-screen",
    label: "Sanctions / denied-party screen",
    // A bare screen request: "screen Acme Corp for sanctions", "run an OFAC
    // check on the counterparty", "is this vendor on a sanctions list".
    trigger: /\bsanctions?\s+(?:screen\w*|check|lookup|list)\b|\b(?:ofac|denied[\s-]party|sdn list|embargo)\b|\bscreen\b[^.]{0,30}\bfor sanctions\b|\bis\b[^.]{0,40}\b(?:sanctioned|on (?:a |the |any )?sanctions? list)\b/i,
    build: (t) => [
      { toolId: "risk.sanctions.screen", title: "Run the sanctions screen", request: t, dependsOn: null },
    ],
  },
  {
    key: "invoice-review",
    label: "Counsel invoice review → approval",
    // "Review and approve the Acme counsel invoice." The review step runs the
    // AI + billing-guideline audit; the approve step (a separate human Approve)
    // books it at the reviewed amount. Both target the same invoice (picker →
    // chain). looksLikeReviewCommand now excludes invoice/spend wording so a
    // leading "review ... invoice" reaches this plan, not the contract-review flow.
    trigger: /\b(approve|audit|scrub|process|pay|review)\b[^.]{0,36}\b(invoices?|counsel (?:bill|fee|invoice)s?|legal (?:bill|spend|invoice)s?)\b|\b(invoices?|counsel (?:bill|invoice)s?)\b[^.]{0,36}\b(approv\w*|audit|scrub|review\w*)\b/i,
    build: (t) => [
      { toolId: "spend.invoice.review", title: "Run the billing-guideline review", request: t, dependsOn: null },
      { toolId: "spend.invoice.approve", title: "Approve at the reviewed amount", request: t, dependsOn: 0 },
    ],
  },
];

/**
 * Returns the governed spine for the first matching recipe, or null when the
 * request matches none (so the caller uses the normal AI task planner).
 */
/** Read-only catalog of the built-in recipes for the Workflow Builder's
 *  "Built-in workflows" section — so a GC sees what already ships (and runs
 *  automatically on a matching request) instead of rebuilding it. Strips the
 *  trigger regex and per-step request text; keeps what's needed to show the
 *  shape and to fork a recipe into an editable OneLegalWorkflow. */
export function listSpineRecipes(): { key: string; label: string; steps: { toolId: string; title: string; dependsOn: number | null }[] }[] {
  return SPINE_RECIPES.map((r) => ({
    key: r.key,
    label: r.label,
    steps: r.build("").map((s) => ({ toolId: s.toolId, title: s.title, dependsOn: s.dependsOn })),
  }));
}

export function detectSpine(text: string): SpineStep[] | null {
  const recipe = detectSpineRecipe(text);
  return recipe ? recipe.build((text || "").replace(/\s+/g, " ").trim()) : null;
}

/** Like `detectSpine`, but returns the matched recipe (for its label/key) too. */
export function detectSpineRecipe(text: string): SpineRecipe | null {
  const t = (text || "").replace(/\s+/g, " ").trim();
  if (t.length < 3) return null;
  return SPINE_RECIPES.find((r) => r.trigger.test(t)) || null;
}
