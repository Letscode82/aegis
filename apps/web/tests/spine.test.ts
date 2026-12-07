import { describe, it, expect } from "vitest";
import { detectSpine, detectSpineRecipe, SPINE_RECIPES } from "../lib/one-legal/spine";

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
    ];
    for (const [text, key] of cases) {
      expect(detectSpineRecipe(text)?.key, text).toBe(key);
    }
  });

  it("does NOT hijack ordinary single-action requests (they fall through to the planner)", () => {
    const fallThrough = [
      "Create a mutual NDA for Acme Corp",
      "Review a third-party MSA before signing",
      "Start a legal hold on the Snowflake matter",
      "Flag a new vendor for sanctions screening",
      "File a privacy DSAR for a data subject",
      "Draft an SOW for outside counsel",
      "Draft a memo summarizing our data-retention policy",
    ];
    for (const text of fallThrough) expect(detectSpine(text), text).toBeNull();
  });

  it("every step of every recipe references a real governed tool", () => {
    for (const recipe of SPINE_RECIPES) {
      const steps = recipe.build("Sample situation text for the plan.");
      expect(steps.length, recipe.key).toBeGreaterThanOrEqual(3);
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
});
