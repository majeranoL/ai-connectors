import { describe, expect, it } from "vitest";
import { scorecard, type Judged } from "../src/core/scorecard.js";
import type { RunState, StepUse } from "../src/core/store.js";
import { noUse } from "../src/core/tokens.js";
import { AUTO_SHIPPED, SENT_BACK, type Ticket } from "../src/core/tickets.js";

const DAY = 86_400_000, NOW = new Date("2026-12-25T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const step = (model: string | null, weighted: number, more: Partial<StepUse> = {}): StepUse => ({ at: ago(1), step: 1, name: "Mia", agent: "claude", job: "the whole ticket", model, resumed: false, usd: 0, limits: {}, use: { ...noUse(), fresh: weighted, weighted }, ...more });

let n = 0;
/** One finished ticket and its run. */
function one(o: { status?: Ticket["status"]; days?: number; fixes?: number; kept?: boolean | null; undone?: boolean; why?: Ticket["why"]; size?: "small" | "normal" | "big"; use?: StepUse[]; note?: string; earlier?: StepUse[] } = {}): Judged {
  const id = `T-${++n}`, at = ago(o.days ?? 1), kept = o.kept === undefined ? true : o.kept;
  const run = (x: string, use: StepUse[], changes: RunState["changes"]) => ({ id: x, task: `${id} · Something`, status: "done", use, changes, pm: { size: o.size ?? "small" } }) as unknown as RunState;
  const t = { id, title: "Something", run: `run-${n}`, status: o.status ?? "shipped", updatedAt: at, history: [...Array.from({ length: o.fixes ?? 0 }, () => ({ at, status: "in-progress", note: SENT_BACK })), { at, status: "shipped", note: o.note ?? "Kept on main." }], ...(o.why ? { why: o.why } : {}) } as unknown as Ticket;
  const changes = kept === null ? null : { kept, target: "main", commit: "c", at, ...(o.undone ? { undone: { commit: "d", at } } : {}) };
  return { project: "shop", ticket: t, runs: [run(`run-${n}`, o.use ?? [step("sonnet", 70_000)], changes), ...(o.earlier ? [run(`old-${n}`, o.earlier, null)] : [])] };
}
const card = (items: Judged[], days: number | null = null) => scorecard(items, { days, now: NOW });

describe("the scorecard", () => {
  it("counts a ticket as gone well when you kept it, with one fix at most", () => {
    const s = card([one(), one({ fixes: 1 }), one({ fixes: 2 })]);
    expect([s.counted, s.well, s.ends]).toEqual([3, 2, { first: 1, fixed: 1, refixed: 1, undone: 0, bad: 0 }]);
  });

  it("goes by your answer when work was undone or thrown away, and leaves out what you didn't answer", () => {
    const s = card([
      one({ status: "closed", undone: true, why: "bad" }),
      one({ status: "closed", kept: false, why: "bad" }),
      one({ status: "closed", kept: false, why: "elsewhere" }),
      one({ status: "closed", kept: false, why: "unneeded" }),
      one({ status: "closed", kept: false }),
      one({ status: "closed", undone: true }),
    ]);
    expect([s.counted, s.well, s.ends.undone, s.ends.bad, s.ends.first]).toEqual([3, 1, 1, 1, 1]);
    expect([s.ask.length, s.said.map((l) => l.why)]).toEqual([2, ["bad", "bad", "elsewhere", "unneeded"]]);
  });

  it("leaves out tickets still open, never started, with nothing to keep, or shipped by autopilot", () => {
    const s = card([one({ status: "needs-approval", kept: null }), one({ status: "failed", kept: null }), one({ kept: null }), one({ kept: false }), one({ note: `${AUTO_SHIPPED} Kept on main.` })]);
    expect([s.counted, s.ask.length, s.auto]).toEqual([0, 0, 1]);
    const never = one({ status: "closed", kept: null });
    never.ticket.run = null;
    expect(card([{ ...never, runs: [] }]).ask).toEqual([]);
  });

  it("gives the middle ticket, with every run of a ticket added up", () => {
    const s = card([one({ use: [step("sonnet", 10_000)] }), one({ use: [step("sonnet", 60_000)], earlier: [step("sonnet", 40_000)] }), one({ use: [step("sonnet", 900_000)] })]);
    expect(s.tokens).toBe(100_000);
    expect(s.percent).toBeNull();
    expect(card([one({ use: [step("sonnet", 10_000)] }), one({ use: [step("sonnet", 30_000)] })]).tokens).toBe(20_000);
  });

  it("adds up the 5-hour limit, and never counts a reset as less", () => {
    const five = (from: number, to: number) => ({ limits: { five_hour: { from, to } } });
    expect(card([one({ use: [step("sonnet", 1, five(10, 12)), step("haiku", 1, { job: "build review", ...five(12, 13) }), step("sonnet", 1, five(90, 2))] })]).percent).toBe(3);
  });

  it("counts a ticket with no numbers saved, without guessing them", () => {
    const s = card([one({ use: [] }), one({ use: [step("sonnet", 50_000)] })]);
    expect([s.counted, s.tokens, s.models.map((m) => m.model)]).toEqual([2, 50_000, ["Sonnet", "Not saved"]]);
  });

  it("splits by size and by who built, and names the planner when a stronger model planned", () => {
    const s = card([
      one({ use: [step("sonnet", 5), step("haiku", 1, { job: "build review" })] }),
      one({ size: "normal", use: [step("sonnet", 5), step("opus", 9), step("sonnet", 5)] }),
      one({ size: "normal", use: [step("opus", 9, { job: "plan author" }), step("sonnet", 5, { job: "build author" })] }),
    ]);
    expect(s.models.map((m) => [m.size, m.model, m.n, m.well])).toEqual([["small", "Sonnet", 1, 1], ["normal", "Opus plans, Sonnet builds", 2, 2]]);
  });

  it("keeps two versions of a model apart, and one version under its plain name", () => {
    const v = (ran: string) => one({ use: [step("sonnet", 5, { ran })] });
    expect(card([v("claude-sonnet-5-6"), one()]).models.map((m) => m.model)).toEqual(["Sonnet"]);
    expect(card([v("claude-sonnet-5-6"), v("claude-sonnet-5-5")]).models.map((m) => m.model).sort()).toEqual(["Sonnet 5.5", "Sonnet 5.6"]);
  });

  it("looks only at the days you picked", () => {
    expect(card([one({ days: 2 }), one({ days: 40 })], 30).counted).toBe(1);
  });

  it("compares the newest 10 with the 10 before, once there are 20", () => {
    const old = Array.from({ length: 10 }, (_, i) => one({ days: 30 - i, fixes: i < 4 ? 3 : 0, use: [step("sonnet", 100)] }));
    const fresh = Array.from({ length: 10 }, (_, i) => one({ days: 10 - i, use: [step("sonnet", 60)] }));
    expect(card([...old, ...fresh.slice(1)]).change).toBeNull();
    expect(card([...old, ...fresh]).change).toEqual({ before: { well: 6, tokens: 100 }, after: { well: 10, tokens: 60 } });
  });
});
