import { describe, it, expect, vi, beforeEach } from "vitest";

const callClaudeJSONMock = vi.fn();
vi.mock("@aegis/ai", () => ({ callClaudeJSON: callClaudeJSONMock }));

const { assessInfoSufficiency, needsFromKeys } = await import(
  "../src/internal/info-sufficiency/server"
);

const CATALOG = [
  { key: "counterpartyName", label: "Counterparty", kind: "text", required: true },
  { key: "direction", label: "Direction", kind: "select", required: true },
  { key: "purpose", label: "Purpose", kind: "textarea", required: true },
  { key: "jurisdiction", label: "Jurisdiction", kind: "select", required: true },
];

beforeEach(() => {
  callClaudeJSONMock.mockReset();
});

describe("needsFromKeys", () => {
  it("maps model keys back to catalog field definitions (preserving kind/label)", () => {
    const needs = needsFromKeys(CATALOG, ["jurisdiction", "purpose", "unknown-key"]);
    expect(needs.map((f) => f.key)).toEqual(["purpose", "jurisdiction"]);
    expect(needs.find((f) => f.key === "jurisdiction")!.kind).toBe("select");
  });
  it("returns [] for non-array input", () => {
    expect(needsFromKeys(CATALOG, null)).toEqual([]);
    expect(needsFromKeys(CATALOG, "jurisdiction")).toEqual([]);
  });
});

describe("assessInfoSufficiency", () => {
  it("uses the model verdict when available (insufficient → needs the named fields)", async () => {
    callClaudeJSONMock.mockResolvedValue({ sufficient: false, missingKeys: ["jurisdiction", "purpose"] });
    const r = await assessInfoSufficiency({
      category: "NDA Request",
      description: "NDA with Acme, mutual.",
      catalog: CATALOG,
      fallbackNeeds: [],
    });
    expect(r.source).toBe("ai");
    expect(r.sufficient).toBe(false);
    expect(r.needs.map((f) => f.key)).toEqual(["purpose", "jurisdiction"]);
  });

  it("is sufficient when the model says so (ignores stray keys)", async () => {
    callClaudeJSONMock.mockResolvedValue({ sufficient: true, missingKeys: [] });
    const r = await assessInfoSufficiency({
      category: "NDA Request",
      description: "Mutual NDA with Acme Inc for a partnership under Delaware law.",
      catalog: CATALOG,
      fallbackNeeds: [{ key: "x", label: "X", kind: "text", required: true }],
    });
    expect(r.sufficient).toBe(true);
    expect(r.needs).toEqual([]);
  });

  it("degrades to the deterministic fallback when the model fails", async () => {
    callClaudeJSONMock.mockRejectedValue(new Error("Claude down"));
    const fallback = [{ key: "counterpartyName", label: "Counterparty", kind: "text", required: true }];
    const r = await assessInfoSufficiency({
      category: "NDA Request",
      description: "Need an NDA, not sure with whom yet.",
      catalog: CATALOG,
      fallbackNeeds: fallback,
    });
    expect(r.source).toBe("deterministic");
    expect(r.sufficient).toBe(false);
    expect(r.needs).toEqual(fallback);
  });

  it("degraded with an empty fallback is sufficient (never over-parks on outage)", async () => {
    callClaudeJSONMock.mockRejectedValue(new Error("Claude down"));
    const r = await assessInfoSufficiency({
      category: "NDA Request",
      description: "Mutual NDA with Acme Inc, Delaware.",
      catalog: CATALOG,
      fallbackNeeds: [],
    });
    expect(r.source).toBe("deterministic");
    expect(r.sufficient).toBe(true);
    expect(r.needs).toEqual([]);
    expect(callClaudeJSONMock).toHaveBeenCalledTimes(1);
  });

  it("is sufficient with no catalog (nothing to reason about), no model call", async () => {
    const r = await assessInfoSufficiency({
      category: "General Inquiry",
      description: "Quick question.",
      catalog: [],
      fallbackNeeds: [],
    });
    expect(r.sufficient).toBe(true);
    expect(callClaudeJSONMock).not.toHaveBeenCalled();
  });
});
