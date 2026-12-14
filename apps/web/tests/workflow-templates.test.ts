import { describe, it, expect, vi } from "vitest";

// The full governed-tool registry (mirrors apps/web/lib/one-legal/tools.ts).
// Mocking it with the REAL id set means a template referencing a tool that
// doesn't exist fails normalizeWorkflow here — the same guard spine.test uses.
const REAL_TOOL_IDS = [
  "contracts.draft", "contracts.finalize", "contracts.issues-list", "contracts.obligations-table",
  "contracts.renewal.decision", "contracts.renewal.notice", "contracts.review.start",
  "contracts.sign.request", "contracts.submit-approval", "matter.create", "matter.investigation.start",
  "matter.legalhold.create", "matter.legalhold.notice", "matter.review.start", "matter.task.create",
  "privacy.dpia.create", "privacy.dsar.create", "privacy.incident.create", "privacy.incident.notify",
  "privacy.ropa.create", "risk.sanctions.screen", "spend.invoice.approve", "spend.invoice.review",
  "trademark.clearance", "trademark.file",
];
vi.mock("../lib/one-legal/tools", () => ({ validToolIds: () => new Set(REAL_TOOL_IDS) }));
vi.mock("@aegis/db", () => ({ prisma: {}, logAudit: vi.fn() }));

import { WORKFLOW_TEMPLATES, normalizeWorkflow } from "../lib/custom-workflows";

describe("WORKFLOW_TEMPLATES (G2)", () => {
  it("ships a non-empty catalog with unique keys", () => {
    expect(WORKFLOW_TEMPLATES.length).toBeGreaterThan(0);
    const keys = WORKFLOW_TEMPLATES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("every template is a valid, saveable workflow (real tool ids + dependsOn ordering)", () => {
    for (const t of WORKFLOW_TEMPLATES) {
      const r = normalizeWorkflow({ name: t.name, description: t.description, triggerKeywords: t.triggerKeywords, steps: t.steps });
      expect(r.ok, `${t.key}: ${r.ok ? "" : r.error}`).toBe(true);
    }
  });

  it("every template carries a practice area and at least one trigger phrase", () => {
    for (const t of WORKFLOW_TEMPLATES) {
      expect(t.practiceArea.trim().length).toBeGreaterThan(0);
      expect(t.triggerKeywords.length).toBeGreaterThan(0);
    }
  });
});
