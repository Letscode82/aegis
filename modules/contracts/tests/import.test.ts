import { describe, it, expect } from "vitest";
import { abstractContractMetadata } from "../src/internal/import";

describe("abstractContractMetadata — type detection", () => {
  const cases: [string, string][] = [
    ["This Mutual Non-Disclosure Agreement (NDA)…", "NDA"],
    ["MASTER SERVICES AGREEMENT between…", "Master Services Agreement"],
    ["Data Processing Addendum to the…", "Data Processing Addendum"],
    ["Statement of Work no. 4 under…", "Statement of Work"],
    ["Software Licence Agreement…", "License Agreement"],
    ["Just some random text with no type", "Other"],
  ];
  it.each(cases)("detects %s", (text, type) => {
    expect(abstractContractMetadata(text).type).toBe(type);
  });
});

describe("abstractContractMetadata — title", () => {
  it("uses a title-looking first line", () => {
    expect(abstractContractMetadata("MASTER SERVICES AGREEMENT\n\n1. Parties…").title).toBe("MASTER SERVICES AGREEMENT");
  });
  it("falls back to the cleaned filename when the first line is not title-like", () => {
    expect(abstractContractMetadata("Dear Sir, further to our call…", "Acme_MSA_2025.docx").title).toBe("Acme MSA 2025");
  });
});

describe("abstractContractMetadata — value & currency", () => {
  it("parses a plain dollar amount", () => {
    const m = abstractContractMetadata("Total fees of $250,000 payable annually.");
    expect(m.value).toBe(250000); expect(m.currency).toBe("USD");
  });
  it("scales millions and reads the currency symbol", () => {
    const m = abstractContractMetadata("A cap of £1.5 million applies.");
    expect(m.value).toBe(1500000); expect(m.currency).toBe("GBP");
  });
  it("handles k shorthand and a currency code", () => {
    const m = abstractContractMetadata("Budget: USD 200k for year one.");
    expect(m.value).toBe(200000); expect(m.currency).toBe("USD");
  });
  it("does not mistake 'monthly' for a millions scale", () => {
    expect(abstractContractMetadata("A fee of $5 monthly is due.").value).toBe(5);
  });
  it("returns null value when there is no amount", () => {
    expect(abstractContractMetadata("No figures here.").value).toBeNull();
  });
});

describe("abstractContractMetadata — governing law & dates", () => {
  it("extracts governing law and stops before 'and'", () => {
    expect(abstractContractMetadata("This Agreement shall be governed by the laws of England and Wales.").governingLaw).toBe("England");
  });
  it("extracts a US state governing law", () => {
    expect(abstractContractMetadata("governed by and construed in accordance with the laws of the State of Delaware.").governingLaw).toBe("Delaware");
  });
  it("parses an effective date", () => {
    const d = abstractContractMetadata("This Agreement is dated 15 March 2026 and…").effectiveDate;
    expect(d?.getUTCFullYear()).toBe(2026);
    expect(d?.getUTCMonth()).toBe(2); // March
  });
  it("parses a 'Effective Date:' labelled date", () => {
    const d = abstractContractMetadata("Effective Date: January 5, 2025.").effectiveDate;
    expect(d?.getUTCFullYear()).toBe(2025);
    expect(d?.getUTCMonth()).toBe(0);
  });
});

describe("abstractContractMetadata — counterparty", () => {
  it("takes the second party from a 'between A and B' clause", () => {
    const m = abstractContractMetadata("This Agreement is made between OneLegal Ltd and Globex Corporation (the \"Supplier\").");
    expect(m.counterpartyName).toBe("Globex Corporation");
  });
  it("is null when no parties clause is present", () => {
    expect(abstractContractMetadata("No parties named here.").counterpartyName).toBeNull();
  });
  it("does not run the capture into a trailing 'and shall …' clause", () => {
    const m = abstractContractMetadata("This supply agreement is made between OneLegal Ltd and Soylent Group and shall take effect from 1 September 2024.");
    expect(m.counterpartyName).toBe("Soylent Group");
  });
  it("stops at a comma before a 'dated' clause", () => {
    const m = abstractContractMetadata("entered into between OneLegal Ltd and Snowflake Inc., dated 2 February 2026.");
    expect(m.counterpartyName).toBe("Snowflake Inc");
  });
});

describe("abstractContractMetadata — type prefers the title line", () => {
  it("classifies a SOW that references its parent MSA in the body as a SOW", () => {
    const text = "STATEMENT OF WORK NO. 4\n\nThis Statement of Work is issued under the Master Services Agreement between OneLegal Ltd and Umbrella Corp.";
    expect(abstractContractMetadata(text).type).toBe("Statement of Work");
  });
  it("still reads type from the body when the first line is not title-like", () => {
    const text = "Dear Sir,\n\nThis supply agreement is made between OneLegal Ltd and Soylent Group.";
    expect(abstractContractMetadata(text).type).toBe("Supply Agreement");
  });
});
