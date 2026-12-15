import { describe, it, expect } from "vitest";
import { detectSpine, detectSpineRecipe, SPINE_RECIPES, listSpineRecipes } from "../lib/one-legal/spine";
import { contractCreationType } from "../lib/one-legal/creation-routing";

// The governed tool ids registered in lib/one-legal/tools.ts. Kept as a static
// allowlist so this test stays lightweight (importing the real TOOLS registry
// would pull @aegis/db + module api.ts into the web test runner).
const KNOWN_TOOL_IDS = new Set([
  "matter.create",
  "contracts.draft",
  "privacy.dsar.create",
  "matter.legalhold.create",
  "spend.invoice.review",
  "matter.review.start",
  "matter.legalhold.notice",
  "matter.investigation.start",
  "contracts.review.start",
  "contracts.submit-approval",
  "contracts.finalize",
  "contracts.sign.request",
  "contracts.renewal.decision",
  "contracts.renewal.notice",
  "privacy.incident.create",
  "privacy.incident.notify",
  "privacy.dpia.create",
  "privacy.ropa.create",
  "spend.invoice.review",
  "spend.invoice.approve",
  "risk.sanctions.screen",
  "matter.task.create",
  "trademark.clearance",
  "trademark.file",
]);

describe("ONE Legal spine recipes", () => {
  it("routes each situation to its own guided plan", () => {
    const cases: Array<[string, string]> = [
      ["We're being sued by Acme Industries over the supply contract — handle it.", "litigation"],
      ["A regulator has issued a GST show-cause for ₹8.9 crore — handle it.", "regulatory"],
      ["We're acquiring Zenith Global — kick off due diligence.", "mna"],
      ["A customer wants a copy of all their personal data.", "privacy-access"],
      ["Someone is selling counterfeit products using our brand.", "ip-enforcement"],
      ["A competitor is infringing our trademark.", "ip-enforcement"],
      ["Clear the trademark “Aurora” for our new product.", "trademark-request"],
      ["Run a trademark clearance search for BRANDNAME in class 9.", "trademark-request"],
      ["Can we register the name Helios as a trademark?", "trademark-request"],
    ];
    for (const [text, key] of cases) {
      expect(detectSpineRecipe(text)?.key, text).toBe(key);
    }
  });

  it("recognises an internal investigation (and wins over litigation's broad 'complaint')", () => {
    const inv = [
      "A whistleblower alleges the CFO approved fake vendor invoices.",
      "Launch an internal investigation into procurement kickbacks.",
      "We received an ethics hotline complaint about expense fraud.",
      "Investigate the executive misconduct allegation.",
    ];
    for (const text of inv) expect(detectSpineRecipe(text)?.key, text).toBe("investigation");
    // A plain lawsuit (no investigation cue) still takes the litigation route.
    expect(detectSpineRecipe("We've been served with a complaint by Acme")?.key).toBe("litigation");
  });

  it("the investigation chain opens the matter then preserves + reviews + notifies", () => {
    const steps = detectSpine("Launch an internal investigation into kickbacks")!;
    expect(steps.map((s) => s.toolId)).toEqual([
      "matter.investigation.start",
      "matter.legalhold.create",
      "matter.review.start",
      "matter.legalhold.notice",
    ]);
    expect(steps[0]!.dependsOn).toBeNull();
    expect(steps[3]!.dependsOn).toBe(1);
  });

  it("recognises the end-to-end contract lifecycle intent", () => {
    const clm = [
      "Take our NDA with Acme all the way to signature",
      "Run the full contract lifecycle on the Zenith MSA",
      "Push this agreement through approval and signing",
      "Get this NDA drafted, reviewed, approved and signed",
      "Move the services agreement from draft to execution",
    ];
    for (const text of clm) expect(detectSpineRecipe(text)?.key, text).toBe("clm-lifecycle");
  });

  it("a plain contract creation now fans out into the governed lifecycle plan", () => {
    // "Create/draft an NDA/MSA/DPA" is the create route: it still reads as a
    // contract creation (contractCreationType non-null, so the composer previews
    // it as a contract) AND now maps to the clm-lifecycle governed plan — one
    // Route action, step-by-step, instead of a single intake ticket.
    for (const create of ["Draft an NDA for Acme", "Create a mutual MSA", "Prepare a DPA for the vendor", "Create a MSA for client to deliver services"]) {
      expect(contractCreationType(create), create).not.toBeNull();
      expect(detectSpineRecipe(create)?.key, create).toBe("clm-lifecycle");
    }
    // Explicit whole-journey phrasing still maps to the same plan.
    for (const life of [
      "Take our NDA all the way to signature",
      "Run the full contract lifecycle on the Zenith MSA",
      "Get this NDA drafted, reviewed, approved and signed",
    ]) {
      expect(detectSpineRecipe(life)?.key, life).toBe("clm-lifecycle");
    }
  });

  it("the CLM lifecycle chain targets the drafted contract at each step", () => {
    const steps = detectSpine("Take our NDA all the way to signature")!;
    expect(steps.map((s) => s.toolId)).toEqual([
      "contracts.draft",
      "contracts.review.start",
      "contracts.submit-approval",
      "contracts.finalize",
      "contracts.sign.request",
    ]);
    expect(steps[0]!.dependsOn).toBeNull();
    for (const s of steps.slice(1)) expect(s.dependsOn).toBe(0);
  });

  it("recognises a data breach / cyber incident", () => {
    const breach = [
      "We had a data breach — 50,000 customer records exposed.",
      "Ransomware hit our systems overnight.",
      "Personal data was leaked by a third-party vendor.",
      "We detected unauthorised access to the HR database.",
    ];
    for (const text of breach) expect(detectSpineRecipe(text)?.key, text).toBe("breach");
  });

  it("the breach chain opens the incident + matter, preserves, then records notification", () => {
    const steps = detectSpine("We had a data breach — 50,000 records exposed")!;
    expect(steps.map((s) => s.toolId)).toEqual([
      "privacy.incident.create",
      "matter.create",
      "matter.legalhold.create",
      "privacy.incident.notify",
    ]);
    expect(steps[2]!.dependsOn).toBe(1); // hold targets the matter
    expect(steps[3]!.dependsOn).toBe(0); // notification targets the incident
  });

  it("recognises the renewal / auto-renewal-trap intent", () => {
    const renewal = [
      "The Acme MSA auto-renews next month — decide whether to renew.",
      "Don't renew the Zenith subscription.",
      "We want to renegotiate the services agreement before it renews.",
      "Let the vendor contract lapse at expiry.",
      "Handle the renewal decision on the Acme contract.",
    ];
    for (const text of renewal) expect(detectSpineRecipe(text)?.key, text).toBe("renewal");
  });

  it("the renewal spine starts from a contract picker then chains the notice", () => {
    const steps = detectSpine("Don't renew the Zenith subscription")!;
    expect(steps.map((s) => s.toolId)).toEqual(["contracts.renewal.decision", "contracts.renewal.notice"]);
    expect(steps[0]!.dependsOn).toBeNull();
    expect(steps[1]!.dependsOn).toBe(0);
  });

  it("does NOT read a renewals operational query as the renewal plan", () => {
    // These are questions/answers (the client gate answers them); the renewal
    // recipe must not fire on a bare 'renewals' noun with no decision cue.
    for (const q of ["How many renewals are due this month?", "Show me renewals due this quarter", "renewals due this month"]) {
      expect(detectSpineRecipe(q)?.key, q).not.toBe("renewal");
    }
  });

  it("recognises DPIA and ROPA privacy actions", () => {
    for (const text of ["Run a DPIA for the new analytics tool", "We need a data protection impact assessment for the HR platform", "Create a DPIA before launch"]) {
      expect(detectSpineRecipe(text)?.key, text).toBe("dpia");
    }
    for (const text of ["Register a new processing activity for marketing", "Add a ROPA entry for the CRM", "Create an Article 30 record of processing"]) {
      expect(detectSpineRecipe(text)?.key, text).toBe("ropa");
    }
  });

  it("recognises counsel invoice review → approval", () => {
    const inv = [
      "Review and approve the Acme counsel invoice",
      "Audit this counsel bill",
      "Approve the outside-counsel invoice for the Zenith matter",
    ];
    for (const text of inv) expect(detectSpineRecipe(text)?.key, text).toBe("invoice-review");
  });

  it("the invoice chain reviews then approves the same invoice", () => {
    const steps = detectSpine("Review and approve the Acme counsel invoice")!;
    expect(steps.map((s) => s.toolId)).toEqual(["spend.invoice.review", "spend.invoice.approve"]);
    expect(steps[1]!.dependsOn).toBe(0);
  });

  it("recognises vendor onboarding and bare sanctions screens", () => {
    for (const text of ["Onboard Zenith Global as a new vendor", "New supplier onboarding for the logistics provider", "Onboard a new SaaS vendor"]) {
      expect(detectSpineRecipe(text)?.key, text).toBe("vendor-onboarding");
    }
    for (const text of ["Screen Acme Corp for sanctions", "Run an OFAC check on the counterparty", "Is this vendor on a sanctions list?"]) {
      expect(detectSpineRecipe(text)?.key, text).toBe("sanctions-screen");
    }
  });

  it("the vendor-onboarding chain opens a matter, drafts the DPA, and screens", () => {
    const steps = detectSpine("Onboard Zenith Global as a new vendor")!;
    expect(steps.map((s) => s.toolId)).toEqual(["matter.create", "contracts.draft", "risk.sanctions.screen"]);
  });

  it("recognises a new-regulation impact assessment (distinct from a regulator notice)", () => {
    for (const text of [
      "The EU AI Act takes effect next quarter — assess our obligations.",
      "A new data protection regulation comes into force; assess the impact.",
      "Regulatory change: new reporting obligation under CSRD.",
    ]) {
      expect(detectSpineRecipe(text)?.key, text).toBe("regulatory-impact");
    }
    // A regulator's enforcement notice still routes to the notice-response recipe.
    expect(detectSpineRecipe("A regulator has issued a GST show-cause notice")?.key).toBe("regulatory");
  });

  it("the regulatory-impact chain opens a matter then a tracking task", () => {
    const steps = detectSpine("The EU AI Act takes effect next quarter — assess our obligations")!;
    expect(steps.map((s) => s.toolId)).toEqual(["matter.create", "matter.task.create"]);
    expect(steps[1]!.dependsOn).toBe(0);
  });

  it("does NOT hijack ordinary single-action requests (they fall through to the planner)", () => {
    const fallThrough = [
      "Review a third-party MSA before signing",
      "Start a legal hold on the Snowflake matter",
      "File a privacy DSAR for a data subject",
      "Draft a memo summarizing our data-retention policy",
    ];
    for (const text of fallThrough) expect(detectSpine(text), text).toBeNull();
  });

  it("every step of every recipe references a real governed tool", () => {
    for (const recipe of SPINE_RECIPES) {
      const steps = recipe.build("Sample situation text for the plan.");
      expect(steps.length, recipe.key).toBeGreaterThanOrEqual(1);
      for (const step of steps) {
        expect(KNOWN_TOOL_IDS.has(step.toolId), `${recipe.key} → ${step.toolId}`).toBe(true);
        // A dependsOn must point at an earlier step.
        if (step.dependsOn !== null) {
          expect(step.dependsOn).toBeGreaterThanOrEqual(0);
          expect(step.dependsOn).toBeLessThan(steps.indexOf(step));
        }
      }
    }
  });

  it("litigation still takes priority when a request also mentions a contract", () => {
    expect(detectSpineRecipe("We've been sued over the supply contract")?.key).toBe("litigation");
  });

  it("the regulatory route carries the recipe label through detectSpine", () => {
    expect(detectSpineRecipe("GST show-cause notice received")?.label).toMatch(/regulatory|tax/i);
  });

  it("listSpineRecipes exposes a serializable, forkable catalog of every recipe", () => {
    const cat = listSpineRecipes();
    expect(cat.length).toBe(SPINE_RECIPES.length);
    for (const r of cat) {
      expect(typeof r.key).toBe("string");
      expect(typeof r.label).toBe("string");
      expect(r.steps.length).toBeGreaterThanOrEqual(1);
      r.steps.forEach((s, i) => {
        expect(KNOWN_TOOL_IDS.has(s.toolId), `${r.key} → ${s.toolId}`).toBe(true);
        expect(typeof s.title).toBe("string");
        if (s.dependsOn !== null) { expect(s.dependsOn).toBeGreaterThanOrEqual(0); expect(s.dependsOn).toBeLessThan(i); }
      });
      // No RegExp or function leaked into the serialized shape.
      expect(JSON.parse(JSON.stringify(r))).toEqual(r);
    }
  });
});
