import { describe, it, expect, vi } from "vitest";

vi.mock("../lib/one-legal/tools", () => ({ validToolIds: () => new Set(["matter.create", "contracts.draft", "trademark.clearance"]) }));
vi.mock("@aegis/db", () => ({ prisma: {}, logAudit: vi.fn() }));

import { normalizeWorkflow } from "../lib/custom-workflows";

describe("normalizeWorkflow (G1 validation)", () => {
  const base = { name: "Trademark", triggerKeywords: ["trademark"], steps: [{ toolId: "matter.create", title: "Open matter", dependsOn: null }] };

  it("accepts a valid workflow and normalises keywords (lowercase + dedupe)", () => {
    const r = normalizeWorkflow({ ...base, triggerKeywords: ["Trademark", "clearance", "TRADEMARK"] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.triggerKeywords).toEqual(["trademark", "clearance"]);
  });

  it("requires a name", () => {
    const r = normalizeWorkflow({ ...base, name: "  " });
    expect(r).toEqual({ ok: false, error: expect.stringContaining("name") });
  });

  it("requires at least one trigger keyword", () => {
    const r = normalizeWorkflow({ ...base, triggerKeywords: [] });
    expect(r.ok).toBe(false);
  });

  it("requires at least one step", () => {
    const r = normalizeWorkflow({ ...base, steps: [] });
    expect(r.ok).toBe(false);
  });

  it("rejects an unknown tool id", () => {
    const r = normalizeWorkflow({ ...base, steps: [{ toolId: "made.up.tool", title: "x", dependsOn: null }] });
    expect(r).toEqual({ ok: false, error: expect.stringContaining("unknown tool") });
  });

  it("rejects a dependsOn that doesn't reference an earlier step", () => {
    const r = normalizeWorkflow({
      ...base,
      steps: [
        { toolId: "matter.create", title: "a", dependsOn: null },
        { toolId: "contracts.draft", title: "b", dependsOn: 1 }, // depends on itself
      ],
    });
    expect(r).toEqual({ ok: false, error: expect.stringContaining("earlier step") });
  });

  it("accepts a valid dependsOn chain", () => {
    const r = normalizeWorkflow({
      ...base,
      steps: [
        { toolId: "matter.create", title: "a", dependsOn: null },
        { toolId: "trademark.clearance", title: "b", dependsOn: 0 },
      ],
    });
    expect(r.ok).toBe(true);
  });
});
