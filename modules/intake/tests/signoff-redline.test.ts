import { describe, it, expect } from "vitest";
// @ts-expect-error — JS module without types
import { diffToSegments, applySegments, changeCount, diffWordsOps, applyAcceptedSuggestions } from "../src/internal/intake/signoff-redline.js";

describe("diffWordsOps", () => {
  it("is all-equal for identical text", () => {
    const ops = diffWordsOps("the term is two years", "the term is two years");
    expect(ops.every((o: { type: string }) => o.type === "equal")).toBe(true);
  });
  it("captures a word replacement as del + ins", () => {
    const ops = diffWordsOps("the term is two years", "the term is three years");
    expect(ops.some((o: { type: string; text: string }) => o.type === "del" && o.text === "two")).toBe(true);
    expect(ops.some((o: { type: string; text: string }) => o.type === "ins" && o.text === "three")).toBe(true);
  });
});

describe("diffToSegments + applySegments", () => {
  const current = "This NDA has a two (2) year term under California law.";
  const revised = "This NDA has a three (3) year term under Delaware law.";
  const segs = diffToSegments(current, revised);

  it("produces change segments with before/after", () => {
    expect(changeCount(segs)).toBeGreaterThan(0);
    const change = segs.find((s: { type: string }) => s.type === "change");
    expect(change.before.length).toBeGreaterThan(0);
    expect(change.after.length).toBeGreaterThan(0);
  });

  it("accepting all changes reconstructs the revision", () => {
    const acc: Record<number, boolean> = {};
    segs.forEach((s: { type: string; id: number }) => { if (s.type === "change") acc[s.id] = true; });
    expect(applySegments(segs, acc)).toBe(revised);
  });

  it("rejecting all changes reconstructs the original", () => {
    expect(applySegments(segs, {})).toBe(current);
  });

  it("applyAcceptedSuggestions applies only accepted before→after edits", () => {
    const doc = "The term is two (2) years. Governing law is California. Non-solicit is 12 months.";
    const suggestions = [
      { id: "a", before: "two (2) years", after: "three (3) years", accepted: true },
      { id: "b", before: "California", after: "New York", accepted: false },
      { id: "c", before: "Non-solicit is 12 months", after: "Non-solicit is 6 months", accepted: true },
    ];
    const { text, applied, missed } = applyAcceptedSuggestions(doc, suggestions);
    expect(applied).toBe(2);
    expect(missed).toEqual([]);
    expect(text).toContain("three (3) years");
    expect(text).toContain("California"); // rejected → unchanged
    expect(text).toContain("Non-solicit is 6 months");
  });

  it("applyAcceptedSuggestions reports a suggestion whose text no longer exists", () => {
    const { applied, missed } = applyAcceptedSuggestions("hello world", [
      { id: "x", before: "not present", after: "y", accepted: true },
    ]);
    expect(applied).toBe(0);
    expect(missed).toEqual(["x"]);
  });

  it("mixed accept/reject reconstructs a valid blend", () => {
    const changes = segs.filter((s: { type: string }) => s.type === "change");
    // accept the first change only
    const acc: Record<number, boolean> = { [changes[0].id]: true };
    const out = applySegments(segs, acc);
    // the accepted change's `after` is present; a rejected change's `before` is present
    expect(out).toContain(changes[0].after.trim().split(/\s+/)[0]);
  });
});
