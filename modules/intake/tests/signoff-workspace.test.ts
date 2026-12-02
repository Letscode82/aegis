import { describe, it, expect } from "vitest";
// @ts-expect-error — JSX module without types
import { remainingPlaceholders, applyPlaceholderFill } from "../src/internal/intake/signoff-workspace.jsx";

const DRAFT = [
  "MUTUAL NON-DISCLOSURE AGREEMENT",
  "between [OUR COMPANY NAME], a [STATE OF INCORPORATION] [ENTITY TYPE] at [OUR ADDRESS],",
  "and Acme Corp at [COUNTERPARTY ADDRESS]. Effective [EFFECTIVE DATE].",
  "By: ______  Name: [NAME]  Title: [TITLE]",
].join("\n");

describe("remainingPlaceholders", () => {
  it("lists distinct [BRACKETED] tokens still present", () => {
    const left = remainingPlaceholders(DRAFT);
    expect(left).toContain("[OUR COMPANY NAME]");
    expect(left).toContain("[EFFECTIVE DATE]");
    expect(left).toContain("[NAME]");
    // distinct — [NAME] appears once even if repeated
    expect(new Set(left).size).toBe(left.length);
  });
  it("returns [] when nothing is left", () => {
    expect(remainingPlaceholders("All filled in. No brackets here.")).toEqual([]);
  });
});

describe("applyPlaceholderFill", () => {
  it("replaces every token for a filled field, across both address aliases", () => {
    const out = applyPlaceholderFill(DRAFT, {
      companyName: "OneLegal Inc.",
      stateOfInc: "Delaware",
      entityType: "corporation",
      ourAddress: "1 Market St",
      cpAddress: "9 Globex Rd",
      effectiveDate: "December 7, 2026",
    });
    expect(out).toContain("OneLegal Inc.");
    expect(out).toContain("Delaware corporation at 1 Market St");
    expect(out).toContain("9 Globex Rd");
    expect(out).toContain("Effective December 7, 2026");
    // signatory placeholders left untouched (filled manually in the doc)
    expect(out).toContain("[NAME]");
    expect(remainingPlaceholders(out)).toEqual(["[NAME]", "[TITLE]"]);
  });
  it("leaves the text unchanged when no values are supplied", () => {
    expect(applyPlaceholderFill(DRAFT, {})).toBe(DRAFT);
  });
});
