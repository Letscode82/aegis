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
    workMinutes: 60, // 1h hands-on of a 9h cycle → 8h wait
    stageTimestamps: [
      { stage: "new", at: iso(0) }, { stage: "triage", at: iso(1) },
      { stage: "assigned", at: iso(2) }, { stage: "review", at: iso(3) },
      { stage: "complete", at: iso(9) }, // review took 6h
    ],
  },
  {
    type: "Contract Review", department: "Procurement", status: "CLOSED", terminal: true,
    submittedAt: new Date(iso(0)), agentProcessedAt: new Date(iso(0)),
    workMinutes: 180, // 3h hands-on of an 11h cycle → 8h wait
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
    expect(e.effort.loggedTickets).toBe(0);
    expect(e.effort.waitRatio).toBe(0);
  });

  it("splits cycle time into logged work vs queue wait", () => {
    // Two closed tickets: cycles 9h & 11h (total 20h); work 1h & 3h (total 4h);
    // wait 8h & 8h (total 16h). The open triage ticket logged nothing → excluded.
    expect(s.effort.loggedTickets).toBe(2);
    expect(s.effort.totalWorkMs).toBe(4 * HOUR);
    expect(s.effort.totalWaitMs).toBe(16 * HOUR);
    expect(s.effort.totalCycleMs).toBe(20 * HOUR);
    expect(s.effort.waitRatio).toBeCloseTo(0.8, 3); // 16h of 20h is queue time
    expect(s.effort.medianWaitMs).toBe(8 * HOUR);
  });

  it("caps work at cycle so a mis-logged over-count never yields negative wait", () => {
    const over = summarizeProcessMining([{
      type: "NDA Request", department: "Sales", status: "CLOSED", terminal: true,
      submittedAt: new Date(iso(0)), agentProcessedAt: null, workMinutes: 100000,
      stageTimestamps: [{ stage: "new", at: iso(0) }, { stage: "complete", at: iso(2) }],
    }], 30, NOW);
    expect(over.effort.totalWaitMs).toBe(0);
    expect(over.effort.totalWorkMs).toBe(2 * HOUR); // capped at the 2h cycle
  });

  it("reports per-type wait ratio", () => {
    // Contract Review has a single ticket: 3h work of an 11h cycle → 8h wait.
    const cr = s.byType.find((g) => g.key === "Contract Review")!;
    expect(cr.medianWorkMs).toBe(3 * HOUR);
    expect(cr.medianWaitMs).toBe(8 * HOUR);
    expect(cr.waitRatio).toBeCloseTo(8 / 11, 3);
  });
});
