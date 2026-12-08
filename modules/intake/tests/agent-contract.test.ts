/**
 * GC Suite agent contract (Working Architecture doc) — every registered
 * agent's recommendation carries the approver risk checklist and the
 * playbook stamp, on BOTH the happy path and the degraded path; the NDA
 * decision tree forces flag-for-review on playbook deviations; the FAQ
 * agent hands off on dispute/regulator/deadline wording.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const callClaudeJSONMock = vi.fn();
const callClaudeMock = vi.fn();
vi.mock("@aegis/ai", () => ({
  callClaude: callClaudeMock,
  callClaudeJSON: callClaudeJSONMock,
  friendlyAIError: (e: unknown) => `AI unavailable: ${String(e)}`,
  classifyIntakeRegex: () => null,
}));
const NDA_DOC_TEXT =
  "MUTUAL NON-DISCLOSURE AGREEMENT\n\nThis Mutual Non-Disclosure Agreement is entered into between the Company and Acme Robotics. 1. PURPOSE. 2. CONFIDENTIAL INFORMATION. 3. OBLIGATIONS. 4. TERM. 5. GOVERNING LAW. IN WITNESS WHEREOF the parties have executed this Agreement.";
// Retrieval helpers hit the network/DB — neutralize.
vi.mock("../src/internal/agents/counterparty-lookup", () => ({
  checkCounterpartyRelationship: vi.fn().mockResolvedValue({ found: false, note: "No prior relationship on record." }),
}));
vi.mock("../src/internal/agents/sanctions-lookup", () => ({
  screenSanctions: vi.fn().mockResolvedValue({ status: "clear", flags: [], note: "clear" }),
}));
vi.mock("../src/internal/storage/agent-log", () => ({ appendAgentLog: vi.fn() }));

const { AGENT_PROFILES } = await import("../src/internal/agents/agent-profiles");
const {
  NDAAgent, FAQAgent, VendorIntakeAgent, ContractReviewAgent,
  TrademarkAgent, LitigationAgent, PolicyQAAgent, NoticeMgmtAgent,
  ContractSpecialistAgent, PrivacyAssessmentAgent, MarketingReviewAgent,
} = await import("../src/internal/agents/index");

const AGENTS = [NDAAgent, FAQAgent, VendorIntakeAgent, ContractReviewAgent, TrademarkAgent, LitigationAgent, PolicyQAAgent, NoticeMgmtAgent, ContractSpecialistAgent, PrivacyAssessmentAgent, MarketingReviewAgent];

const TICKETS: Record<string, object> = {
  "nda-agent": { id: "t1", from: "Dana Lee", dept: "Sales", type: "NDA Request", desc: "Need a mutual NDA with Acme Robotics for the pilot" },
  "faq-agent": { id: "t2", from: "Dana Lee", dept: "HR", type: "Legal Question — General", desc: "What is our data retention period for customer data?" },
  "vendor-intake-agent": { id: "t3", from: "Dana Lee", dept: "Procurement", type: "Vendor Due Diligence", desc: "Vendor: Globex Corp in Germany, new supplier onboarding", aiTriage: { category: "Vendor Due Diligence" } },
  "contract-review-agent": { id: "t4", from: "Dana Lee", dept: "Ops", type: "Contract Review", desc: "MSA review — uncapped liability and 90-day auto-renewal", aiTriage: { category: "Contract Review" } },
  "trademark-agent": { id: "t5", from: "Dana Lee", dept: "Marketing", type: "Trademark Check", desc: 'Trademark clearance for "Zephyrion" in US and EU' },
  "litigation-agent": { id: "t6", from: "Dana Lee", dept: "Legal", type: "Litigation Notice", desc: "We received a demand letter from Meridian Corp" },
  "policy-qa-agent": { id: "t7", from: "Dana Lee", dept: "Finance", type: "Legal Question — General", desc: "What does our travel policy say about business class?" },
  "notice-mgmt-agent": { id: "t8", from: "Mail Room", dept: "Legal", type: "Legal Notice", desc: "Notice of breach received — cure within 30 days of receipt.", submittedTs: Date.UTC(2026, 6, 1) },
  "contract-specialist-agent": { id: "t9", from: "Dana Lee", dept: "R&D", type: "Contract Review", desc: "Please review the software licensing agreement from Vertex Labs — royalty of 4% on net sales" },
  "privacy-assessment-agent": { id: "t10", from: "Dana Lee", dept: "Product", type: "Privacy Review", desc: "Need a DPIA for the new analytics tool processing customer data" },
  "marketing-review-agent": { id: "t11", from: "Dana Lee", dept: "Marketing", type: "Marketing Review", desc: "Please review the promotional material for the spring campaign" },
};

beforeEach(() => {
  // NDA agent now generates the instrument as PLAIN TEXT via callClaude.
  callClaudeMock.mockReset().mockResolvedValue(NDA_DOC_TEXT);
  callClaudeJSONMock.mockReset().mockResolvedValue({
    // NDA agent now drafts the actual instrument (reads `draftedDocument`);
    // the other agents read `draftedResponse`. Provide both so one mock
    // serves every agent. The document must be ≥200 chars (the NDA agent
    // rejects a too-short draft and degrades).
    draftedDocument:
      "MUTUAL NON-DISCLOSURE AGREEMENT\n\nThis Mutual Non-Disclosure Agreement is entered into between the Company and Acme Robotics. 1. PURPOSE. 2. CONFIDENTIAL INFORMATION. 3. OBLIGATIONS. 4. TERM. 5. GOVERNING LAW. IN WITNESS WHEREOF the parties have executed this Agreement.",
    draftedResponse: "Drafted response text.",
    summary: "Drafted a Mutual NDA with Acme Robotics; no prior NDA on record.",
    alternativeTone: "Short version.",
    confidence: 0.9,
    reasoning: "test",
    concerns: [],
  });
});

describe("profiles exist for every registered agent", () => {
  for (const a of AGENTS) {
    it(`${a.id} has a profile with risks + playbook`, () => {
      const p = AGENT_PROFILES[a.id as keyof typeof AGENT_PROFILES];
      expect(p, `missing profile for ${a.id}`).toBeTruthy();
      expect(p.risks.length).toBeGreaterThanOrEqual(3);
      expect(p.playbook.id).toBeTruthy();
    });
  }
});

describe("happy path carries the contract fields", () => {
  for (const a of AGENTS) {
    it(`${a.id} rec includes risks[] and playbook`, async () => {
      const ticket = TICKETS[a.id];
      expect(ticket, `no fixture ticket for ${a.id}`).toBeTruthy();
      const rec = (await a.process(ticket)) as { risks?: string[]; playbook?: { id?: string } };
      expect(rec.risks && rec.risks.length, `${a.id} missing risks`).toBeGreaterThan(0);
      expect(rec.playbook?.id, `${a.id} missing playbook`).toBeTruthy();
    });
  }
});

describe("degraded path (Claude down) still carries the contract", () => {
  it("nda-agent degraded rec has risks + playbook + never auto-send", async () => {
    callClaudeJSONMock.mockRejectedValue(new Error("boom"));
    callClaudeMock.mockRejectedValue(new Error("boom"));
    const rec = (await NDAAgent.process(TICKETS["nda-agent"])) as {
      risks?: string[]; playbook?: { id?: string }; suggestedAction?: string; confidence?: number;
    };
    expect(rec.risks!.length).toBeGreaterThan(0);
    expect(rec.playbook?.id).toBe("NDA-PLAYBOOK");
    expect(rec.suggestedAction).toBe("flag-for-review");
    expect(rec.confidence).toBeLessThanOrEqual(0.4);
  });
});

describe("NDA decision tree — playbook deviations force review", () => {
  it("indefinite confidentiality downgrades approve-and-send", async () => {
    const rec = (await NDAAgent.process({
      ...TICKETS["nda-agent"],
      desc: "NDA with Acme Robotics but they want perpetual confidentiality with no expiry",
    })) as { suggestedAction?: string; concerns?: string[] };
    expect(rec.suggestedAction).toBe("flag-for-review");
    expect(rec.concerns!.some((c) => /deviation/i.test(c))).toBe(true);
  });

  it("a clean template request still approves", async () => {
    const rec = (await NDAAgent.process(TICKETS["nda-agent"])) as { suggestedAction?: string };
    expect(rec.suggestedAction).toBe("approve-and-send");
  });
});

describe("FAQ hard handoff triggers", () => {
  it("refuses questions mentioning disputes/regulators/deadlines", () => {
    expect(FAQAgent.canHandle({ desc: "What is our data retention period for customer data?" })).toBe(true);
    expect(FAQAgent.canHandle({ desc: "What is our data retention period — we are in a lawsuit and got a subpoena" })).toBe(false);
    expect(FAQAgent.canHandle({ desc: "retention question — the regulator asked about it" })).toBe(false);
  });
});
