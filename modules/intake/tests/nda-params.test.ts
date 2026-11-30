import { describe, it, expect } from "vitest";
// nda.js is a JS module; import its pure exports.
// @ts-expect-error — JS module without types
import { parseNdaParams, ndaTypeLabel, ndaTermPhrase } from "../src/internal/agents/nda.js";

describe("parseNdaParams — prose", () => {
  it("reads counterparty, mutual direction, term and governing law from a sentence", () => {
    const p = parseNdaParams("Mutual NDA with Acme Corp, 2 year term and Delaware as governing law");
    expect(p.counterparty).toBe("Acme Corp");
    expect(p.direction).toBe("mutual");
    expect(p.termMonths).toBe(24);
    expect(p.governingLaw).toBe("the State of Delaware");
  });

  it("detects a one-way (they disclose) direction", () => {
    const p = parseNdaParams("One-way NDA — they disclose their roadmap to us. California law.");
    expect(p.direction).toBe("one-way-inbound");
    expect(p.governingLaw).toBe("the State of California");
  });

  it("detects a one-way (we disclose) direction", () => {
    const p = parseNdaParams("We disclose our pricing to Globex under a one-way NDA.");
    expect(p.direction).toBe("one-way-outbound");
  });
});

describe("parseNdaParams — structured [Request details] lines", () => {
  const desc = [
    "NDA for a partnership eval.",
    "",
    "[Request details]",
    "Counterparty: Globex LLC",
    "Direction: One-way (they disclose)",
    "Term (months): 18",
    "Jurisdiction: California",
  ].join("\n");

  it("prefers the typed field values", () => {
    const p = parseNdaParams(desc);
    expect(p.counterparty).toBe("Globex LLC");
    expect(p.direction).toBe("one-way-inbound");
    expect(p.termMonths).toBe(18);
    expect(p.governingLaw).toBe("the State of California");
  });
});

describe("labels + term phrasing", () => {
  it("labels the NDA type", () => {
    expect(ndaTypeLabel("mutual")).toMatch(/Mutual/);
    expect(ndaTypeLabel("one-way-inbound")).toMatch(/counterparty discloses/);
    expect(ndaTypeLabel("one-way-outbound")).toMatch(/we disclose/);
  });
  it("spells terms in months as legal phrases", () => {
    expect(ndaTermPhrase(24)).toBe("two (2) years");
    expect(ndaTermPhrase(12)).toBe("one (1) year");
    expect(ndaTermPhrase(18)).toBe("18 (18) months");
    expect(ndaTermPhrase(null)).toBe("two (2) years"); // default
  });
});
