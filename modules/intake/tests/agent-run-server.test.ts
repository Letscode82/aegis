/**
 * Server-side agent execution (hardening). A ticket created server-side
 * (email / mailbox poll) is triaged in-process: the agent runs, an
 * AgentRecommendation + PENDING AgentDecision are persisted, agentProcessedAt
 * is stamped, and a chain-sealed audit row is written.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const recDeleteMany = vi.fn();
const recCreate = vi.fn();
const ticketUpdate = vi.fn();
const logAuditMock = vi.fn();
vi.mock("@aegis/db", () => ({
  prisma: {
    agentRecommendation: { deleteMany: recDeleteMany, create: recCreate },
    intakeTicket: { update: ticketUpdate },
  },
  logAudit: logAuditMock,
  AgentRecommendationStatus: { PENDING: "PENDING", APPROVED: "APPROVED", REJECTED: "REJECTED", EDITED: "EDITED" },
}));

vi.mock("@aegis/ai/server", () => ({ ensureServerClaudeTransport: vi.fn() }));

const processMock = vi.fn();
vi.mock("../src/internal/agents/index.js", () => ({ processTicketWithAgent: processMock, setOkfDocResolver: vi.fn() }));

const syncMock = vi.fn();
vi.mock("../src/internal/agent-decision/server", () => ({ syncAgentDecisionForTicket: syncMock }));

// Stage-one completeness gate boundary: these tests exercise the agent-run
// path, so the gate is mocked to "complete" (passes through). The dedicated
// gate test below drives the incomplete branch.
const completenessMock = vi.fn();
const EXTRACTABLE = new Set(["counterpartyName", "dataSubjectName", "matterName", "jurisdiction", "direction", "requestType"]);
vi.mock("../src/internal/completeness/server", () => ({
  getTicketCompleteness: completenessMock,
  extractableMissing: (r: { missing?: Array<{ key: string }> }) =>
    (r.missing ?? []).filter((f) => EXTRACTABLE.has(f.key)),
}));
const openRfiMock = vi.fn();
vi.mock("../src/internal/rfi/server", () => ({ openCompletenessRfi: openRfiMock }));
const suffMock = vi.fn();
vi.mock("../src/internal/info-sufficiency/server", () => ({ assessInfoSufficiency: suffMock }));

const { runAgentForTicketServer } = await import("../src/internal/agents/run-server");

beforeEach(() => {
  recDeleteMany.mockReset().mockResolvedValue({});
  recCreate.mockReset().mockResolvedValue({});
  ticketUpdate.mockReset().mockResolvedValue({});
  logAuditMock.mockReset().mockResolvedValue("audit-1");
  processMock.mockReset();
  syncMock.mockReset().mockResolvedValue({ approved: false, decision: null });
  completenessMock.mockReset().mockResolvedValue({ complete: true, source: "none", missing: [], fields: [] });
  openRfiMock.mockReset().mockResolvedValue({ opened: true, rfi: { id: "rfi-1" }, completeness: null });
  suffMock.mockReset().mockResolvedValue({ sufficient: true, needs: [], source: "ai" });
});

const TICKET = { id: "REQ-1", from: "Dana", dept: "Sales", type: "NDA Request", priority: "Low", desc: "Mutual NDA with Acme." };

describe("runAgentForTicketServer()", () => {
  it("persists a PENDING recommendation + decision and audits when an agent matches", async () => {
    processMock.mockResolvedValue({
      agent: { id: "nda-agent", name: "NDA Agent" },
      recommendation: {
        agentId: "nda-agent",
        confidence: 0.95,
        suggestedAction: "approve-and-send",
        draftedResponse: "Here is your NDA…",
        reasoning: "Standard mutual NDA.",
        concerns: [],
        precedentLinks: [],
        alternativeTone: null,
        mock: false,
      },
    });

    const res = await runAgentForTicketServer("org1", TICKET);

    expect(res.agentId).toBe("nda-agent");
    expect(res.suggestedAction).toBe("approve-and-send");
    expect(res.degraded).toBe(false);

    // Recommendation persisted as PENDING.
    expect(recDeleteMany).toHaveBeenCalledWith({ where: { ticketId: "REQ-1" } });
    const recData = recCreate.mock.calls[0][0].data;
    expect(recData.agentId).toBe("nda-agent");
    expect(recData.status).toBe("PENDING");

    // Conservative-AI: a PENDING decision was synced (action null = not resolved).
    expect(syncMock).toHaveBeenCalledTimes(1);
    expect(syncMock.mock.calls[0][0].action).toBeNull();

    // agentProcessedAt stamped + AGENT-actor audit row.
    expect(ticketUpdate.mock.calls[0][0].data.agentProcessedAt).toBeInstanceOf(Date);
    const audit = logAuditMock.mock.calls.find((c) => c[0].action === "intake.recommendation.generated");
    expect(audit).toBeTruthy();
    expect(audit![0].actorType).toBe("AGENT");
    expect(audit![0].afterJson.agentId).toBe("nda-agent");
  });

  it("records a degraded recommendation when the agent fell back", async () => {
    processMock.mockResolvedValue({
      agent: { id: "vendor-intake-agent" },
      recommendation: {
        agentId: "vendor-intake-agent",
        confidence: 0.4,
        suggestedAction: "flag-for-review",
        draftedResponse: "",
        reasoning: "Screening unavailable.",
        mock: true,
      },
    });
    const res = await runAgentForTicketServer("org1", TICKET);
    expect(res.degraded).toBe(true);
    const audit = logAuditMock.mock.calls.find((c) => c[0].action === "intake.recommendation.generated");
    expect(audit![0].afterJson.degraded).toBe(true);
  });

  it("audits a no-match (and still stamps agentProcessedAt) when no agent handles it", async () => {
    processMock.mockResolvedValue({ agent: null, recommendation: null });
    const res = await runAgentForTicketServer("org1", { ...TICKET, type: "Other", desc: "random unclassifiable text" });
    expect(res.agentId).toBeNull();
    expect(recCreate).not.toHaveBeenCalled();
    expect(ticketUpdate.mock.calls[0][0].data.agentProcessedAt).toBeInstanceOf(Date);
    const audit = logAuditMock.mock.calls.find((c) => c[0].action === "intake.ticket.agent_no_match");
    expect(audit).toBeTruthy();
    expect(audit![0].actorType).toBe("SYSTEM");
  });

  it("PARKS an incomplete request-type ticket: opens an RFI, never runs the agent", async () => {
    completenessMock.mockResolvedValue({
      complete: false,
      source: "request-type",
      missing: [{ key: "counterpartyName", label: "Counterparty", kind: "text", required: true }],
    });

    const res = await runAgentForTicketServer("org1", TICKET);

    expect(res.parked).toBe(true);
    expect(res.agentId).toBeNull();
    expect(res.suggestedAction).toBe("awaiting-info");
    // The agent never routed, no recommendation persisted.
    expect(processMock).not.toHaveBeenCalled();
    expect(recCreate).not.toHaveBeenCalled();
    // A structured RFI was opened as an AGENT actor, and a park audit written.
    expect(openRfiMock).toHaveBeenCalledTimes(1);
    expect(openRfiMock.mock.calls[0][2].type).toBe("AGENT");
    const park = logAuditMock.mock.calls.find((c) => c[0].action === "intake.ticket.parked_incomplete");
    expect(park).toBeTruthy();
    expect(park![0].afterJson.missingFields).toEqual(["counterpartyName"]);
  });

  it("does NOT hard-gate a clarify-catalog ticket the AI deems sufficient", async () => {
    completenessMock.mockResolvedValue({
      complete: false,
      source: "clarify-catalog",
      missing: [{ key: "purpose", label: "Purpose", kind: "text", required: true }],
      fields: [{ key: "purpose", label: "Purpose", kind: "text", required: true }],
    });
    suffMock.mockResolvedValue({ sufficient: true, needs: [], source: "ai" });
    processMock.mockResolvedValue({ agent: null, recommendation: null });
    const res = await runAgentForTicketServer("org1", TICKET);
    // Not parked — the agent still ran (no-match here), RFI never opened.
    expect(res.parked).toBeUndefined();
    expect(processMock).toHaveBeenCalledTimes(1);
    expect(openRfiMock).not.toHaveBeenCalled();
  });

  it("PARKS a free-text ticket the AI deems insufficient (AI insufficient-info branch)", async () => {
    const need = { key: "counterpartyName", label: "Counterparty", kind: "text", required: true };
    completenessMock.mockResolvedValue({
      complete: false,
      source: "clarify-catalog",
      missing: [need],
      fields: [need, { key: "purpose", label: "Purpose", kind: "text", required: true }],
    });
    suffMock.mockResolvedValue({ sufficient: false, needs: [need], source: "ai" });

    const res = await runAgentForTicketServer("org1", TICKET);

    expect(res.parked).toBe(true);
    expect(processMock).not.toHaveBeenCalled();
    // RFI opened for exactly the AI's chosen subset (missing override).
    expect(openRfiMock).toHaveBeenCalledTimes(1);
    expect(openRfiMock.mock.calls[0][3].missing).toEqual([need]);
    const park = logAuditMock.mock.calls.find((c) => c[0].action === "intake.ticket.parked_incomplete");
    expect(park![0].metadata.gate).toBe("ai-sufficiency");
  });
});
