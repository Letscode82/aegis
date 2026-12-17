import { describe, it, expect } from "vitest";
import { MARKETPLACE_TEMPLATES } from "../lib/marketplace/catalog";

// The governed tool registry (mirrors apps/web/lib/one-legal/tools.ts) — a
// workflow template referencing a tool outside this set would fail install.
const REAL_TOOL_IDS = new Set([
  "contracts.draft", "contracts.finalize", "contracts.issues-list", "contracts.obligations-table",
  "contracts.renewal.decision", "contracts.renewal.notice", "contracts.review.start",
  "contracts.sign.request", "contracts.submit-approval", "matter.create", "matter.investigation.start",
  "matter.legalhold.create", "matter.legalhold.notice", "matter.review.start", "matter.task.create",
  "privacy.dpia.create", "privacy.dsar.create", "privacy.incident.create", "privacy.incident.notify",
  "privacy.ropa.create", "risk.sanctions.screen", "spend.invoice.approve", "spend.invoice.review",
  "trademark.clearance", "trademark.file",
]);

describe("marketplace catalog (MKT)", () => {
  it("ships a sizable catalog with unique keys", () => {
    expect(MARKETPLACE_TEMPLATES.length).toBeGreaterThanOrEqual(25);
    const keys = MARKETPLACE_TEMPLATES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("every template has a kind, practice area, and title", () => {
    for (const t of MARKETPLACE_TEMPLATES) {
      expect(["agent", "workflow"]).toContain(t.kind);
      expect(t.practiceArea.trim().length).toBeGreaterThan(0);
      expect(t.title.trim().length).toBeGreaterThan(0);
    }
  });

  it("agent templates carry a name, system prompt and routing", () => {
    for (const t of MARKETPLACE_TEMPLATES.filter((x) => x.kind === "agent")) {
      expect(t.agent, t.key).toBeTruthy();
      expect(t.agent!.name.trim().length).toBeGreaterThan(0);
      expect(t.agent!.systemTemplate).toContain("{{ticket.desc}}");
    }
  });

  it("workflow templates reference real tools with valid dependsOn ordering", () => {
    for (const t of MARKETPLACE_TEMPLATES.filter((x) => x.kind === "workflow")) {
      expect(t.workflow, t.key).toBeTruthy();
      expect(t.workflow!.triggerKeywords.length).toBeGreaterThan(0);
      t.workflow!.steps.forEach((s, i) => {
        expect(REAL_TOOL_IDS.has(s.toolId), `${t.key} → ${s.toolId}`).toBe(true);
        if (s.dependsOn !== null) { expect(s.dependsOn).toBeGreaterThanOrEqual(0); expect(s.dependsOn).toBeLessThan(i); }
      });
    }
  });

  it("covers a spread of practice areas", () => {
    const areas = new Set(MARKETPLACE_TEMPLATES.map((t) => t.practiceArea));
    expect(areas.size).toBeGreaterThanOrEqual(8);
  });
});
