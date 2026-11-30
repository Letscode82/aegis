import { describe, it, expect } from "vitest";
import { summarizeProcessMining, ticketStageSegments, type PMTicket } from "../src/internal/process-mining/server";

const HOUR = 3600_000;
const iso = (h: number) => new Date(Date.UTC(2026, 0, 1, h, 0, 0)).toISOString();
const NOW = Date.UTC(2026, 0, 2, 0, 0, 0);

// Two closed tickets through new→triage→assigned→review→complete, with the
// "review" stage taking the longest (the bottleneck), plus one open ticket
// still sitting in triage.
const tickets: PMTicket[] = [
  {
    type: "NDA Request", department: "Sales", status: "CLOSED", terminal: true,
    submittedAt: new Date(iso(0)), agentProcessedAt: new Date(iso(0)),
    stageTimestamps: [
      { stage: "new", at: iso(0) }, { stage: "triage", at: iso(1) },
      { stage: "assigned", at: iso(2) }, { stage: "review", at: iso(3) },
      { stage: "complete", at: iso(9) }, // review took 6h
    ],
  },
  {
    type: "Contract Review", department: "Procurement", status: "CLOSED", terminal: true,
    submittedAt: new Date(iso(0)), agentProcessedAt: new Date(iso(0)),
    stageTimestamps: [
      { stage: "new", at: iso(0) }, { stage: "triage", at: iso(1) },
      { stage: "assigned", at: iso(2) }, { stage: "review", at: iso(3) },
      { stage: "complete", at: iso(11) }, // review took 8h
    ],
  },
  {
    type: "NDA Request", department: "Sales", status: "AWAITING_TRIAGE", terminal: false,
    submittedAt: new Date(iso(20)), agentProcessedAt: null,
    stageTimestamps: [{ stage: "new", at: iso(20) }, { stage: "triage", at: iso(22) }],
  },
];

describe("ticketStageSegments", () => {
  it("computes time spent in each stage from the event log", () => {
    const segs = ticketStageSegments(tickets[0]!, NOW);
    const review = segs.find((s) => s.stage === "review");
    expect(review?.ms).toBe(6 * HOUR);
    const triage = segs.find((s) => s.stage === "triage");
    expect(triage?.ms).toBe(1 * HOUR);
  });
  it("counts the current stage of an OPEN ticket as ongoing wait up to now", () => {
    const segs = ticketStageSegments(tickets[2]!, NOW);
    const triage = segs.find((s) => s.stage === "triage");
    expect(triage?.ms).toBe(NOW - Date.parse(iso(22))); // open: still waiting
  });
});

describe("summarizeProcessMining", () => {
  const s = summarizeProcessMining(tickets, 30, NOW);

  it("ranks the review stage as the top bottleneck", () => {
    expect(s.bottlenecks[0]!.stage).toBe("review");
    expect(s.bottlenecks[0]!.totalMs).toBe(14 * HOUR); // 6h + 8h
  });
  it("reports per-stage medians", () => {
    const review = s.byStage.find((x) => x.stage === "review")!;
    expect(review.count).toBe(2);
    expect(review.medianMs).toBe(7 * HOUR); // median(6h, 8h)
  });
  it("breaks cycle time down by request type and department", () => {
    expect(s.byType.map((g) => g.key).sort()).toEqual(["Contract Review", "NDA Request"]);
    expect(s.byDepartment.find((g) => g.key === "Sales")!.count).toBe(2);
  });
  it("computes the AI-triaged (deflection) rate", () => {
    expect(s.deflection.aiTriaged).toBe(2);
    expect(s.deflection.total).toBe(3);
    expect(s.deflection.rate).toBeCloseTo(0.67, 1);
  });
  it("is empty-safe", () => {
    const e = summarizeProcessMining([], 30, NOW);
    expect(e.totalTickets).toBe(0);
    expect(e.cycleTime.medianMs).toBe(0);
    expect(e.bottlenecks).toEqual([]);
  });
});
