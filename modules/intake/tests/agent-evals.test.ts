/**
 * AG3 — eval assertions (pure) + eval-blob normalization. The publish gate and
 * the Designer's Evals tab both rely on evaluateCase being correct.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@aegis/db", () => ({
  prisma: { agentDefinition: { findUnique: vi.fn(), update: vi.fn() } },
  logAudit: vi.fn(),
  sha256Hex: (s: string) => `hash-${String(s).length}`,
}));

const { evaluateCase, normalizeEvals } = await import("../src/internal/agents/okf/store");

describe("evaluateCase (AG3)", () => {
  it("contains: passes only when every keyword is present", () => {
    const rec = { draftedResponse: "Escalate to the privacy officer for a DPIA." };
    expect(evaluateCase(rec, { type: "contains", value: "privacy, dpia" }).pass).toBe(true);
    expect(evaluateCase(rec, { type: "contains", value: "privacy, sanctions" }).pass).toBe(false);
    expect(evaluateCase(rec, { type: "contains", value: "" }).pass).toBe(false); // no keywords
  });

  it("action: matches exact or substring, case-insensitive", () => {
    expect(evaluateCase({ suggestedAction: "approve-and-send" }, { type: "action", value: "Approve-And-Send" }).pass).toBe(true);
    expect(evaluateCase({ suggestedAction: "escalate-to-attorney" }, { type: "action", value: "escalate" }).pass).toBe(true);
    expect(evaluateCase({ suggestedAction: "flag-for-review" }, { type: "action", value: "approve" }).pass).toBe(false);
  });

  it("minConfidence: compares numerically and fails on null", () => {
    expect(evaluateCase({ confidence: 0.9 }, { type: "minConfidence", value: "0.8" }).pass).toBe(true);
    expect(evaluateCase({ confidence: 0.5 }, { type: "minConfidence", value: "0.8" }).pass).toBe(false);
    expect(evaluateCase({ confidence: null }, { type: "minConfidence", value: "0.8" }).pass).toBe(false);
  });
});

describe("normalizeEvals (AG3)", () => {
  it("defaults an empty/garbage blob", () => {
    expect(normalizeEvals(undefined)).toEqual({ requirePassing: false, cases: [] });
    expect(normalizeEvals({ requirePassing: "yes" }).requirePassing).toBe(false); // only boolean true counts
  });

  it("normalizes cases: ids, names, assertion type fallback, caps", () => {
    const n = normalizeEvals({ requirePassing: true, cases: [{ input: { desc: "x" }, assertion: { type: "weird", value: "a" } }] });
    expect(n.requirePassing).toBe(true);
    expect(n.cases[0].id).toBeTruthy();
    expect(n.cases[0].name).toBe("Case 1");
    expect(n.cases[0].assertion.type).toBe("contains"); // unknown type falls back
  });

  it("caps the suite at 50 cases", () => {
    const many = Array.from({ length: 80 }, () => ({ assertion: { type: "contains", value: "a" } }));
    expect(normalizeEvals({ cases: many }).cases.length).toBe(50);
  });
});
