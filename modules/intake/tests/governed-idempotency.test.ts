/**
 * Server-side idempotency for ONE Legal workflow steps: findCompletedWorkflowStep
 * reads the run's consolidated tracking ticket (aiTriageJson.steps) so a
 * re-approved step is replayed instead of re-executed (no duplicate resource).
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const ticketFindFirstMock = vi.fn();

vi.mock("@aegis/db", () => ({
  prisma: { intakeTicket: { findFirst: ticketFindFirstMock } },
  logAudit: vi.fn(),
  nextRequestNumberInTx: vi.fn(),
  IntakeSource: { COPILOT: "COPILOT" },
  IntakeStatus: { IN_REVIEW: "IN_REVIEW" },
}));
vi.mock("@aegis/workflow", () => ({ startWorkflow: vi.fn() }));
vi.mock("../src/internal/workflow-bridge/server", () => ({ defaultLadderKeyForType: () => null }));

const { findCompletedWorkflowStep } = await import("../src/internal/governed/server");

const ticketWithSteps = (steps: Record<string, unknown>) => ({
  id: "REQ-5027",
  aiTriageJson: { workflowRunId: "run-1", steps },
});
const draftSnap = { toolId: "contracts.draft", resourceType: "Contract", resourceId: "c-1", resourceLabel: "NDA — DF Corp", navigate: "contracts", badge: "Contract · NDA", deliverable: null };

describe("findCompletedWorkflowStep (workflow idempotency)", () => {
  beforeEach(() => ticketFindFirstMock.mockReset());

  it("returns the recorded outcome for a completed step", async () => {
    ticketFindFirstMock.mockResolvedValue(ticketWithSteps({ "0": draftSnap }));
    const r = await findCompletedWorkflowStep("org-1", "run-1", 0);
    expect(r).toMatchObject({ ticketId: "REQ-5027", toolId: "contracts.draft", resourceId: "c-1", resourceLabel: "NDA — DF Corp", navigate: "contracts", badge: "Contract · NDA" });
  });

  it("returns null for a step that hasn't run yet (not in the map)", async () => {
    ticketFindFirstMock.mockResolvedValue(ticketWithSteps({ "0": draftSnap }));
    expect(await findCompletedWorkflowStep("org-1", "run-1", 2)).toBeNull();
  });

  it("returns null when no ticket exists for the run", async () => {
    ticketFindFirstMock.mockResolvedValue(null);
    expect(await findCompletedWorkflowStep("org-1", "run-x", 0)).toBeNull();
  });

  it("returns null for an empty runId without hitting the DB", async () => {
    expect(await findCompletedWorkflowStep("org-1", "", 0)).toBeNull();
    expect(ticketFindFirstMock).not.toHaveBeenCalled();
  });

  it("ignores a malformed snapshot (missing resourceId/toolId)", async () => {
    ticketFindFirstMock.mockResolvedValue(ticketWithSteps({ "0": { foo: "bar" } }));
    expect(await findCompletedWorkflowStep("org-1", "run-1", 0)).toBeNull();
  });
});
