/**
 * AG4 — diffAgentDocuments: field-level diff between two oKF agent documents.
 * Pure (no DB/AI); powers the Designer's "compare version to current".
 */
import { describe, expect, it } from "vitest";
import { diffAgentDocuments } from "../src/internal/agents/okf/diff";

const doc = (agent: Record<string, unknown>, knowledge: unknown[] = []) => ({ okfVersion: 1, agent, knowledge });

describe("diffAgentDocuments (AG4)", () => {
  it("returns no changes for identical docs", () => {
    const a = doc({ name: "A", prompt: { systemTemplate: "x" }, routing: { matchKeyword: ["k"] }, risks: ["r"] });
    expect(diffAgentDocuments(a, structuredClone(a))).toEqual([]);
  });

  it("flags scalar, prompt and routing-array changes", () => {
    const from = doc({ name: "A", executionMode: "code", prompt: { systemTemplate: "old" }, routing: { matchKeyword: ["k1"] } });
    const to = doc({ name: "B", executionMode: "okf", prompt: { systemTemplate: "new" }, routing: { matchKeyword: ["k1", "k2"] } });
    const labels = diffAgentDocuments(from, to).map((c) => c.label);
    expect(labels).toContain("Name");
    expect(labels).toContain("Execution mode");
    expect(labels).toContain("Prompt · system template");
    expect(labels).toContain("Routing · matchKeyword");
  });

  it("detects knowledge items added, removed and changed", () => {
    const from = doc({ name: "A" }, [{ items: [{ code: "C.1", bodyMarkdown: "one" }, { code: "C.2", bodyMarkdown: "two" }] }]);
    const to = doc({ name: "A" }, [{ items: [{ code: "C.1", bodyMarkdown: "ONE-edited" }, { code: "C.3", bodyMarkdown: "three" }] }]);
    const byLabel = Object.fromEntries(diffAgentDocuments(from, to).map((c) => [c.label, c]));
    expect(byLabel["Knowledge · C.1"].to).toBe("changed");
    expect(byLabel["Knowledge · C.3"].to).toBe("added");
    expect(byLabel["Knowledge · C.2"].to).toBe("removed");
  });
});
