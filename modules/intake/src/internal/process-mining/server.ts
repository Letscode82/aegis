/**
 * Intake time-and-motion / process-mining reader (dashboard Phase 0).
 *
 * Pure read-aggregation over the event data intake already captures — no new
 * capture, no migration. Each ticket's `stageTimestampsJson` is an event log
 * ([{stage, at}]); the deltas between consecutive stamps are the time spent in
 * each stage. We aggregate those into per-stage cycle time, a bottleneck
 * ranking (which stage contributes the most delay), and by-type / by-department
 * breakdowns, plus an AI-triaged (deflection) rate.
 *
 * Honesty posture (process-mining best practice): we report dwell time, which is
 * mostly QUEUE time, not individual performance — framed for process coaching,
 * not surveillance. Wait-vs-work splitting (using logged effort) is a later
 * phase; this one leads with total per-stage dwell + bottlenecks.
 *
 * Server-only (imports @aegis/db). The pure `summarizeProcessMining` is unit-
 * tested with no DB.
 */
import { prisma } from "@aegis/db";

export interface PMStamp { stage: string; at: string }
export interface PMTicket {
  type: string;
  department: string | null;
  status: string;
  submittedAt: Date;
  agentProcessedAt: Date | null;
  stageTimestamps: PMStamp[];
  /** Terminal statuses whose last stage is not still accruing wait. */
  terminal: boolean;
}

export interface StageStat {
  stage: string;
  count: number;
  medianMs: number;
  p90Ms: number;
  totalMs: number;
}
export interface GroupStat { key: string; count: number; medianCycleMs: number }
export interface ProcessMiningSummary {
  generatedAt: string;
  horizonDays: number;
  totalTickets: number;
  cycleTime: { count: number; medianMs: number; p90Ms: number };
  /** Time spent IN each stage (dwell). */
  byStage: StageStat[];
  /** byStage ordered by total delay contributed — the bottlenecks. */
  bottlenecks: StageStat[];
  byType: GroupStat[];
  byDepartment: GroupStat[];
  deflection: { aiTriaged: number; total: number; rate: number };
}

// ── Pure helpers (unit-tested) ───────────────────────────────────────

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}
const median = (xs: number[]): number => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
};
const p90 = (xs: number[]): number => percentile([...xs].sort((a, b) => a - b), 90);

/** Ordered stage segments for one ticket: time spent in each stage (ms). */
export function ticketStageSegments(t: PMTicket, now: number): Array<{ stage: string; ms: number }> {
  const stamps = [...(t.stageTimestamps || [])]
    .map((s) => ({ stage: s.stage, t: Date.parse(s.at) }))
    .filter((s) => Number.isFinite(s.t))
    .sort((a, b) => a.t - b.t);
  const segs: Array<{ stage: string; ms: number }> = [];
  for (let i = 0; i < stamps.length - 1; i++) {
    segs.push({ stage: stamps[i]!.stage, ms: Math.max(0, stamps[i + 1]!.t - stamps[i]!.t) });
  }
  // Open ticket: the current (last) stage is still accruing wait up to `now`.
  const last = stamps[stamps.length - 1];
  if (last && !t.terminal) segs.push({ stage: last.stage, ms: Math.max(0, now - last.t) });
  return segs;
}

/** Cycle time (ms) for one ticket: first stamp (or submit) → last stamp (or now). */
function ticketCycleMs(t: PMTicket, now: number): number {
  const times = (t.stageTimestamps || []).map((s) => Date.parse(s.at)).filter(Number.isFinite);
  const start = times.length ? Math.min(...times) : t.submittedAt.getTime();
  const end = t.terminal && times.length ? Math.max(...times) : now;
  return Math.max(0, end - start);
}

/** Aggregate a set of tickets into the process-mining summary. Pure. */
export function summarizeProcessMining(tickets: PMTicket[], horizonDays: number, now: number = Date.now()): ProcessMiningSummary {
  const cycles = tickets.map((t) => ticketCycleMs(t, now));

  // Per-stage dwell.
  const byStageMap = new Map<string, number[]>();
  for (const t of tickets) {
    for (const seg of ticketStageSegments(t, now)) {
      const arr = byStageMap.get(seg.stage) ?? [];
      arr.push(seg.ms);
      byStageMap.set(seg.stage, arr);
    }
  }
  const byStage: StageStat[] = [...byStageMap.entries()].map(([stage, ms]) => ({
    stage, count: ms.length, medianMs: median(ms), p90Ms: p90(ms), totalMs: ms.reduce((a, b) => a + b, 0),
  }));
  const bottlenecks = [...byStage].sort((a, b) => b.totalMs - a.totalMs);

  // Grouping helper.
  const groupBy = (keyFn: (t: PMTicket) => string | null): GroupStat[] => {
    const m = new Map<string, number[]>();
    tickets.forEach((t, i) => {
      const k = keyFn(t);
      if (!k) return;
      const arr = m.get(k) ?? [];
      arr.push(cycles[i]!);
      m.set(k, arr);
    });
    return [...m.entries()]
      .map(([key, cs]) => ({ key, count: cs.length, medianCycleMs: median(cs) }))
      .sort((a, b) => b.medianCycleMs - a.medianCycleMs);
  };

  const aiTriaged = tickets.filter((t) => t.agentProcessedAt != null).length;

  return {
    generatedAt: new Date(now).toISOString(),
    horizonDays,
    totalTickets: tickets.length,
    cycleTime: { count: cycles.length, medianMs: median(cycles), p90Ms: p90(cycles) },
    byStage,
    bottlenecks,
    byType: groupBy((t) => t.type || null),
    byDepartment: groupBy((t) => t.department || null),
    deflection: { aiTriaged, total: tickets.length, rate: tickets.length ? Math.round((aiTriaged / tickets.length) * 100) / 100 : 0 },
  };
}

// ── DB entry point ───────────────────────────────────────────────────

const TERMINAL_STATUSES = new Set(["CLOSED", "RESOLVED", "REJECTED", "COMPLETE"]);

/** Read the intake process-mining summary for an org over a horizon (days). */
export async function getProcessMiningSummary(organizationId: string, horizonDays = 30): Promise<ProcessMiningSummary> {
  const cutoff = new Date(Date.now() - horizonDays * 24 * 60 * 60 * 1000);
  const rows = await prisma.intakeTicket.findMany({
    where: { organizationId, submittedAt: { gte: cutoff } },
    select: { type: true, department: true, status: true, submittedAt: true, agentProcessedAt: true, stageTimestampsJson: true },
  });
  const tickets: PMTicket[] = rows.map((r) => ({
    type: r.type,
    department: r.department ?? null,
    status: String(r.status),
    submittedAt: r.submittedAt,
    agentProcessedAt: r.agentProcessedAt ?? null,
    stageTimestamps: Array.isArray(r.stageTimestampsJson) ? (r.stageTimestampsJson as unknown as PMStamp[]) : [],
    terminal: TERMINAL_STATUSES.has(String(r.status)),
  }));
  return summarizeProcessMining(tickets, horizonDays);
}
