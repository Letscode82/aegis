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
  /** Phase 2 — cumulative logged hands-on effort (minutes) across the ticket's
   *  delivery tasks. 0 / absent when nothing was logged. */
  workMinutes?: number;
  /** Phase 3 — the ticket's current primary assignee (User id + display name),
   *  for the workload/capacity view. Null when unassigned. */
  assigneeUserId?: string | null;
  assigneeName?: string | null;
  /** Phase 3 — the ticket needed at least one Request-For-Information (a
   *  completeness/clarity gap). Feeds the department "needed-more-info" rate. */
  hadRfi?: boolean;
}

/** Phase 3 — per-assignee capacity view. Framed as WORKLOAD (who is carrying
 *  how much), not a speed ranking: open queue depth + active load + the median
 *  cycle of what they touch. */
export interface WorkloadRow {
  userId: string;
  name: string;
  /** Non-terminal tickets currently assigned (the live queue they hold). */
  openCount: number;
  /** All tickets assigned in the window (throughput context). */
  totalCount: number;
  medianCycleMs: number;
}

/** Phase 3 — per-department coaching scorecard. A coaching signal, not a
 *  verdict: normalize by volume + complexity before acting. */
export interface DeptScorecardRow {
  department: string;
  volume: number;
  medianCycleMs: number;
  /** Share of cycle spent in queue (0..1), over logged-effort tickets. */
  waitRatio: number;
  /** Share auto-triaged by an AI agent (0..1). */
  aiTriagedRate: number;
  /** Share that needed a follow-up RFI — the "filed incomplete" rate (0..1). */
  neededMoreInfoRate: number;
}

export interface StageStat {
  stage: string;
  count: number;
  medianMs: number;
  p90Ms: number;
  totalMs: number;
}
export interface GroupStat {
  key: string;
  count: number;
  medianCycleMs: number;
  /** Phase 2 — ticket-level wait-vs-work for this group. */
  medianWorkMs: number;
  medianWaitMs: number;
  /** Share of total cycle that is queue/wait time (0..1). */
  waitRatio: number;
}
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
  /** Phase 3 — per-assignee workload/capacity (sorted by open queue depth). */
  workload: WorkloadRow[];
  /** Phase 3 — per-department coaching scorecard. */
  departmentScorecard: DeptScorecardRow[];
  /**
   * Phase 2 — wait-vs-work split (ticket-level). Cycle time = total elapsed;
   * work = logged hands-on effort on the ticket's tasks; wait = the remainder
   * (queue time). The headline GC insight: how much of a request's life is
   * spent waiting in a queue vs actually being worked.
   */
  effort: {
    /** Tickets that carry any logged effort (the split is only meaningful here). */
    loggedTickets: number;
    totalWorkMs: number;
    totalWaitMs: number;
    totalCycleMs: number;
    medianWorkMs: number;
    medianWaitMs: number;
    /** totalWait / totalCycle across logged tickets, 0..1. */
    waitRatio: number;
  };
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

/** Ticket-level wait-vs-work: work = logged effort (capped at cycle so a
 *  mis-logged over-count can't produce negative wait); wait = cycle − work. */
function ticketWorkWaitMs(t: PMTicket, cycleMs: number): { workMs: number; waitMs: number } {
  const workMs = Math.min(cycleMs, Math.max(0, (t.workMinutes ?? 0) * 60_000));
  return { workMs, waitMs: Math.max(0, cycleMs - workMs) };
}

/** Aggregate a set of tickets into the process-mining summary. Pure. */
export function summarizeProcessMining(tickets: PMTicket[], horizonDays: number, now: number = Date.now()): ProcessMiningSummary {
  const cycles = tickets.map((t) => ticketCycleMs(t, now));
  const workWait = tickets.map((t, i) => ticketWorkWaitMs(t, cycles[i]!));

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

  // Grouping helper — tracks cycle, work, and wait per group.
  const groupBy = (keyFn: (t: PMTicket) => string | null): GroupStat[] => {
    const m = new Map<string, { cycle: number[]; work: number[]; wait: number[] }>();
    tickets.forEach((t, i) => {
      const k = keyFn(t);
      if (!k) return;
      const g = m.get(k) ?? { cycle: [], work: [], wait: [] };
      g.cycle.push(cycles[i]!);
      g.work.push(workWait[i]!.workMs);
      g.wait.push(workWait[i]!.waitMs);
      m.set(k, g);
    });
    return [...m.entries()]
      .map(([key, g]) => {
        const totalCycle = g.cycle.reduce((a, b) => a + b, 0);
        const totalWait = g.wait.reduce((a, b) => a + b, 0);
        return {
          key,
          count: g.cycle.length,
          medianCycleMs: median(g.cycle),
          medianWorkMs: median(g.work),
          medianWaitMs: median(g.wait),
          waitRatio: totalCycle > 0 ? Math.round((totalWait / totalCycle) * 1000) / 1000 : 0,
        };
      })
      .sort((a, b) => b.medianCycleMs - a.medianCycleMs);
  };

  const aiTriaged = tickets.filter((t) => t.agentProcessedAt != null).length;

  // Phase 2 — wait-vs-work, computed over tickets that carry logged effort (the
  // split is only meaningful where someone recorded hands-on time).
  const loggedIdx = tickets
    .map((t, i) => ((t.workMinutes ?? 0) > 0 ? i : -1))
    .filter((i) => i >= 0);
  const loggedWork = loggedIdx.map((i) => workWait[i]!.workMs);
  const loggedWait = loggedIdx.map((i) => workWait[i]!.waitMs);
  const loggedCycle = loggedIdx.map((i) => cycles[i]!);
  const totalWorkMs = loggedWork.reduce((a, b) => a + b, 0);
  const totalWaitMs = loggedWait.reduce((a, b) => a + b, 0);
  const totalCycleMs = loggedCycle.reduce((a, b) => a + b, 0);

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
    workload: summarizeWorkload(tickets, now),
    departmentScorecard: buildDepartmentScorecard(tickets, now),
    effort: {
      loggedTickets: loggedIdx.length,
      totalWorkMs,
      totalWaitMs,
      totalCycleMs,
      medianWorkMs: median(loggedWork),
      medianWaitMs: median(loggedWait),
      waitRatio: totalCycleMs > 0 ? Math.round((totalWaitMs / totalCycleMs) * 1000) / 1000 : 0,
    },
  };
}

/** Phase 3 — per-assignee workload (pure). Sorted by open queue depth desc. */
export function summarizeWorkload(tickets: PMTicket[], now: number = Date.now()): WorkloadRow[] {
  const m = new Map<string, { name: string; open: number; cycles: number[] }>();
  for (const t of tickets) {
    const id = t.assigneeUserId;
    if (!id) continue;
    const g = m.get(id) ?? { name: t.assigneeName || id, open: 0, cycles: [] };
    if (!t.terminal) g.open += 1;
    g.cycles.push(ticketCycleMs(t, now));
    if (t.assigneeName) g.name = t.assigneeName;
    m.set(id, g);
  }
  return [...m.entries()]
    .map(([userId, g]) => ({
      userId,
      name: g.name,
      openCount: g.open,
      totalCount: g.cycles.length,
      medianCycleMs: median(g.cycles),
    }))
    .sort((a, b) => b.openCount - a.openCount || b.totalCount - a.totalCount);
}

/** Phase 3 — per-department coaching scorecard (pure). */
export function buildDepartmentScorecard(tickets: PMTicket[], now: number = Date.now()): DeptScorecardRow[] {
  const m = new Map<string, PMTicket[]>();
  for (const t of tickets) {
    const d = t.department;
    if (!d) continue;
    const arr = m.get(d) ?? [];
    arr.push(t);
    m.set(d, arr);
  }
  return [...m.entries()]
    .map(([department, ts]) => {
      const cycles = ts.map((t) => ticketCycleMs(t, now));
      const logged = ts
        .map((t, i) => ((t.workMinutes ?? 0) > 0 ? ticketWorkWaitMs(t, cycles[i]!) : null))
        .filter((x): x is { workMs: number; waitMs: number } => x !== null);
      const totalCycle = logged.reduce((a, _, i) => a + logged[i]!.workMs + logged[i]!.waitMs, 0);
      const totalWait = logged.reduce((a, x) => a + x.waitMs, 0);
      const aiTriaged = ts.filter((t) => t.agentProcessedAt != null).length;
      const neededInfo = ts.filter((t) => t.hadRfi).length;
      const rate = (n: number) => (ts.length ? Math.round((n / ts.length) * 1000) / 1000 : 0);
      return {
        department,
        volume: ts.length,
        medianCycleMs: median(cycles),
        waitRatio: totalCycle > 0 ? Math.round((totalWait / totalCycle) * 1000) / 1000 : 0,
        aiTriagedRate: rate(aiTriaged),
        neededMoreInfoRate: rate(neededInfo),
      };
    })
    .sort((a, b) => b.volume - a.volume);
}

/** Serialize the department scorecard to CSV (pure). RFC-4180 quoting. */
export function scorecardToCsv(rows: DeptScorecardRow[]): string {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const hoursFromMs = (ms: number) => Math.round((ms / 3_600_000) * 10) / 10;
  const header = [
    "Department", "Volume", "Median cycle (hours)", "Wait ratio %",
    "AI-triaged %", "Needed-more-info %",
  ];
  const lines = rows.map((r) =>
    [
      esc(r.department),
      r.volume,
      hoursFromMs(r.medianCycleMs),
      Math.round(r.waitRatio * 100),
      Math.round(r.aiTriagedRate * 100),
      Math.round(r.neededMoreInfoRate * 100),
    ].join(","),
  );
  return [header.join(","), ...lines].join("\n");
}

// ── DB entry point ───────────────────────────────────────────────────

const TERMINAL_STATUSES = new Set(["CLOSED", "RESOLVED", "REJECTED", "COMPLETE"]);

/** Read the intake process-mining summary for an org over a horizon (days). */
export async function getProcessMiningSummary(organizationId: string, horizonDays = 30): Promise<ProcessMiningSummary> {
  const cutoff = new Date(Date.now() - horizonDays * 24 * 60 * 60 * 1000);
  const rows = await prisma.intakeTicket.findMany({
    where: { organizationId, submittedAt: { gte: cutoff } },
    select: {
      type: true, department: true, status: true, submittedAt: true,
      agentProcessedAt: true, stageTimestampsJson: true, assignedToUserId: true,
      tasks: { select: { effortMinutes: true } },
      _count: { select: { rfis: true } },
    },
  });

  // Resolve assignee display names in one query (Phase 3 workload view).
  const assigneeIds = Array.from(
    new Set(rows.map((r) => r.assignedToUserId).filter((x): x is string => !!x)),
  );
  const nameById = new Map<string, string>();
  if (assigneeIds.length) {
    const users = await prisma.user.findMany({
      where: { id: { in: assigneeIds } },
      select: { id: true, name: true },
    });
    for (const u of users) nameById.set(u.id, u.name ?? u.id);
  }

  const tickets: PMTicket[] = rows.map((r) => ({
    type: r.type,
    department: r.department ?? null,
    status: String(r.status),
    submittedAt: r.submittedAt,
    agentProcessedAt: r.agentProcessedAt ?? null,
    stageTimestamps: Array.isArray(r.stageTimestampsJson) ? (r.stageTimestampsJson as unknown as PMStamp[]) : [],
    terminal: TERMINAL_STATUSES.has(String(r.status)),
    workMinutes: (r.tasks ?? []).reduce((a, t) => a + (t.effortMinutes ?? 0), 0),
    assigneeUserId: r.assignedToUserId ?? null,
    assigneeName: r.assignedToUserId ? (nameById.get(r.assignedToUserId) ?? r.assignedToUserId) : null,
    hadRfi: (r._count?.rfis ?? 0) > 0,
  }));
  return summarizeProcessMining(tickets, horizonDays);
}
