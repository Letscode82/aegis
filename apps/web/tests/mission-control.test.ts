import { describe, it, expect } from "vitest";
import { attentionItems, keyDates, missionStats, allActivities, relDays, MODULE_META } from "../src/data/mission-control.js";

describe("Mission Control unified activity feed", () => {
  it("produces a non-empty, well-formed activity list spanning modules", () => {
    const all = allActivities() as any[];
    expect(all.length).toBeGreaterThan(10);
    const modules = new Set(all.map((a) => a.module));
    // Spans litigation + several other modules (the "one view" claim).
    expect(modules.size).toBeGreaterThanOrEqual(5);
    for (const a of all) {
      expect(typeof a.title).toBe("string");
      expect(["overdue", "critical", "soon", "upcoming"]).toContain(a.severity);
      expect((MODULE_META as Record<string, unknown>)[a.module]).toBeTruthy();
    }
  });

  it("attention list is prioritized (overdue/critical first) and bounded", () => {
    const attn = attentionItems(7) as any[];
    expect(attn.length).toBeGreaterThan(0);
    expect(attn.length).toBeLessThanOrEqual(7);
    const rank: Record<string, number> = { overdue: 0, critical: 1, soon: 2, upcoming: 3 };
    for (let i = 1; i < attn.length; i++) {
      expect(rank[attn[i].severity] ?? 99).toBeGreaterThanOrEqual(rank[attn[i - 1].severity] ?? 99);
    }
  });

  it("key dates are within the 90-day window and sorted soonest-first", () => {
    const kd = keyDates() as any[];
    expect(kd.length).toBeGreaterThan(0);
    for (const k of kd) { expect(k.days).toBeGreaterThanOrEqual(-3); expect(k.days).toBeLessThanOrEqual(90); }
    for (let i = 1; i < kd.length; i++) expect(kd[i].days).toBeGreaterThanOrEqual(kd[i - 1].days);
  });

  it("stats reconcile and expose the headline numbers", () => {
    const s = missionStats();
    for (const k of ["liveMatters", "totalExposure", "hearings7", "noticesDue7", "noticesOverdue", "overdue", "approvals", "renewals", "attention"]) {
      expect(typeof (s as Record<string, number>)[k]).toBe("number");
    }
    expect(s.liveMatters).toBeGreaterThan(0);
    expect(s.attention).toBeGreaterThan(0);
  });

  it("relDays formats relative dates", () => {
    expect(relDays(0)).toBe("Today");
    expect(relDays(1)).toBe("Tomorrow");
    expect(relDays(5)).toBe("in 5d");
    expect(relDays(-2)).toBe("2d overdue");
  });
});
