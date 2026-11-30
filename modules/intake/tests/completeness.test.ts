import { describe, it, expect } from "vitest";
import {
  evaluateCompleteness,
  type CompletenessField,
} from "../src/internal/completeness/server";

const NDA_FIELDS: CompletenessField[] = [
  { key: "counterpartyName", label: "Counterparty", kind: "text", required: true },
  { key: "direction", label: "Direction", kind: "select", required: true },
  { key: "purpose", label: "Purpose", kind: "textarea", required: true },
  { key: "jurisdiction", label: "Jurisdiction", kind: "select", required: true },
  { key: "paperSide", label: "Paper side", kind: "select", required: true },
  { key: "notes", label: "Notes", kind: "textarea", required: false },
];

describe("evaluateCompleteness", () => {
  it("is complete only when every required field is supplied", () => {
    const r = evaluateCompleteness({
      fields: NDA_FIELDS,
      values: {
        counterpartyName: "Acme Inc",
        direction: "Mutual",
        purpose: "Evaluate a partnership",
        jurisdiction: "Delaware",
        paperSide: "our-paper",
      },
    });
    expect(r.complete).toBe(true);
    expect(r.missing).toEqual([]);
    expect(r.score).toBe(1);
    expect(r.requiredCount).toBe(5);
  });

  it("lists exactly the missing required fields", () => {
    const r = evaluateCompleteness({
      fields: NDA_FIELDS,
      values: { counterpartyName: "Acme Inc", direction: "Mutual" },
    });
    expect(r.complete).toBe(false);
    expect(r.missing.map((f) => f.key).sort()).toEqual([
      "jurisdiction",
      "paperSide",
      "purpose",
    ]);
    expect(r.score).toBeCloseTo(2 / 5, 5);
  });

  it("ignores optional fields and empty-string values", () => {
    const r = evaluateCompleteness({
      fields: NDA_FIELDS,
      values: {
        counterpartyName: "Acme Inc",
        direction: "Mutual",
        purpose: "  ", // whitespace only → not present
        jurisdiction: "Delaware",
        paperSide: "our-paper",
        notes: "", // optional, empty — irrelevant
      },
    });
    expect(r.complete).toBe(false);
    expect(r.missing.map((f) => f.key)).toEqual(["purpose"]);
  });

  it("counts a value derived from prose as satisfying the field", () => {
    const r = evaluateCompleteness({
      fields: NDA_FIELDS,
      values: { direction: "Mutual", purpose: "x", paperSide: "their-paper" },
      derived: { counterpartyName: "Globex LLC", jurisdiction: "California" },
    });
    expect(r.complete).toBe(true);
    expect(r.satisfiedKeys.sort()).toEqual([
      "counterpartyName",
      "direction",
      "jurisdiction",
      "paperSide",
      "purpose",
    ]);
  });

  it("a boolean false still counts as answered", () => {
    const fields: CompletenessField[] = [
      { key: "worksCouncil", label: "Works council?", kind: "boolean", required: true },
    ];
    expect(evaluateCompleteness({ fields, values: { worksCouncil: false } }).complete).toBe(true);
    expect(evaluateCompleteness({ fields, values: {} }).complete).toBe(false);
  });

  it("is complete (score 1) when the type has no required fields", () => {
    const r = evaluateCompleteness({
      fields: [{ key: "notes", label: "Notes", kind: "text", required: false }],
      values: {},
    });
    expect(r.complete).toBe(true);
    expect(r.requiredCount).toBe(0);
    expect(r.score).toBe(1);
  });
});
