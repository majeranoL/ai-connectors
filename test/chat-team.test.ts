import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import type { StepRequest, StepOutcome } from "../src/adapters/types.js";
import { execFileCapture } from "../src/adapters/process.js";
import { chatCommand, describeEvent, teamCommand } from "../src/cli/commands.js";
import { Brain } from "../src/core/brain.js";
import { chatTurn, rememberRequest } from "../src/core/chat.js";
import { defaultRecipe, parseRecipe, recipeToYaml, RECIPE_FILE, type Recipe } from "../src/core/recipe.js";
import { recipeForRoute, route } from "../src/core/router.js";
import { Runner, STOPPED_REASON } from "../src/core/runner.js";
import type { RunEvent } from "../src/core/store.js";
import { describeTeam, pickMember, teamNotes } from "../src/core/team.js";
import { liveLine } from "../src/desktop/engine.js";
import { initCommand } from "../src/cli/commands.js";
import { FakeAgent, limit, ok, planAt, review, tempGitRepo, work } from "./helpers.js";

/** Two Opus members on Claude Code, and Astra on Codex who reviews, answers, and backs up planning and coding. */
function teamRecipe(over: Partial<NonNullable<Recipe["team"]>> = {}): Recipe {
  const doc = parse(recipeToYaml(defaultRecipe()));
  doc.team = {
    members: [
      { name: "Opus planner", cli: "claude", model: "opus", roles: ["plan", "review"] },
      { name: "Opus coder", cli: "claude", model: "opus", roles: ["code", "answer"] },
      { name: "Astra", cli: "codex", model: "astra", roles: ["review", "answer"] },
    ],
    backups: { plan: "Astra", code: "Astra" },
    ...over,
  };
  return parseRecipe(stringify(doc));
}

const who = (req: StepRequest) => /You are ([^,]+), a /.exec(req.prompt)?.[1] ?? "?";
const usage = (claude: number | null, codex: number | null) => ({
  ...(claude !== null ? { claude: planAt(claude) } : {}),
  ...(codex !== null ? { codex: planAt(codex) } : {}),
});

describe("backups for each role", () => {
  it("are kept in the settings file, checked, and described", () => {
    const r = teamRecipe();
    expect(r.team!.backups).toEqual({ plan: "Astra", code: "Astra" });
    expect(parseRecipe(recipeToYaml(r)).team!.backups).toEqual(r.team!.backups);
    expect(defaultRecipe().team).toBeNull();
    // An older team without backups still reads.
    const doc = parse(recipeToYaml(r));
    delete doc.team.backups;
    expect(parseRecipe(stringify(doc)).team!.backups).toEqual({});

    doc.team.backups = { plan: "Nobody" };
    expect(() => parseRecipe(stringify(doc))).toThrow(/Nobody/);
    doc.team.backups = { sing: "Astra" };
    expect(() => parseRecipe(stringify(doc))).toThrow();

    expect(describeTeam(r.team!)[2]).toContain("backup for planning, backup for coding");
    const sameSide = teamRecipe({ backups: { plan: "Opus coder" } });
    expect(teamNotes(sameSide).join(" ")).toMatch(/Opus coder is the backup for planning, but it uses Claude Code/);
    expect(teamNotes(r).join(" ")).not.toMatch(/backup/);
  });

  it("picks the role first, then the backup, then anyone with usage left", () => {
    const team = teamRecipe().team!;
    const none = () => false;
    expect(pickMember(team, "plan", { out: none, near: none, swap: true })).toMatchObject({ desk: { name: "Opus planner" }, via: "role" });
    const claudeOut = (a: string) => a === "claude";
    expect(pickMember(team, "plan", { out: claudeOut, near: none, swap: true })).toMatchObject({ desk: { name: "Astra" }, via: "backup" });
    // Near the limit: the backup goes first if it has usage to spare.
    expect(pickMember(team, "plan", { out: none, near: claudeOut, swap: true })).toMatchObject({ desk: { name: "Astra" }, via: "backup" });
    // Everyone near: the role's own member keeps it.
    expect(pickMember(team, "plan", { out: none, near: () => true, swap: true })).toMatchObject({ desk: { name: "Opus planner" }, via: "role" });
    // No backup for reviews, and Claude is out: Astra already reviews.
    expect(pickMember(team, "review", { out: claudeOut, near: none, swap: true })).toMatchObject({ desk: { name: "Astra" }, via: "role" });
    // Swapping off: nobody takes over.
    expect(pickMember(team, "plan", { out: claudeOut, near: none, swap: false })).toBeNull();
    // Without a backup, anyone left stands in.
    const plain = teamRecipe({ backups: {} }).team!;
    expect(pickMember(plain, "code", { out: claudeOut, near: none, swap: true })).toMatchObject({ desk: { name: "Astra" }, via: "standin" });
  });

  it("hands planning and coding to the backup when the planner and coder run out", async () => {
    const repoDir = tempGitRepo();
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    const events: RunEvent[] = [];
    const runner = new Runner({ repoDir, adapters: { claude, codex }, onEvent: (e) => events.push(e) });
    claude.then(limit());
    codex.then((req) => {
      expect(who(req)).toBe("Astra");
      return ok(work({ plan: "1. Add hello.txt" }));
    });
    codex.then(ok(review())); // Astra reviews the plan
    codex.then((req) => {
      expect(who(req)).toBe("Astra");
      expect(req.access).toBe("write");
      return ok(work({ summary: "Added hello.txt" }));
    });
    codex.then(ok(review()));

    const state = await runner.start("Add hello.txt", teamRecipe());
    expect(state.status).toBe("done");
    const swaps = events.filter((e): e is Extract<RunEvent, { type: "swap" }> => e.type === "swap");
    expect(swaps[0]).toMatchObject({ fromName: "Opus planner", toName: "Astra" });
    expect(swaps[0]!.reason).toContain("Astra, the backup for planning, takes over");
    expect(swaps.some((s) => s.toName === "Astra" && s.reason.includes("backup for coding"))).toBe(true);
    expect(describeEvent(swaps[0]!)).toBe(`! ${swaps[0]!.reason}.`);
  });
});

describe("chat by team role", () => {
  it("sends questions to answerers, changes to coders, and has a member on the other CLI check", () => {
    const r = teamRecipe();
    const q = route("How does the login work?", r);
    expect(q).toMatchObject({ kind: "question", agent: "claude", name: "Opus coder", reviewerName: null });
    expect(q.reason).toContain("Opus coder answers questions");

    const c = route("Fix the typo in the README", r);
    expect(c).toMatchObject({ kind: "change", agent: "claude", name: "Opus coder", reviewer: "codex", reviewerName: "Astra" });

    const big = route("/plan rewrite the whole app", r);
    expect(big).toMatchObject({ kind: "big", name: "Opus planner" });
    expect(big.reason).toContain("whole team");
  });

  it("goes by @name, and @claude or @codex picks that side's member", () => {
    const r = teamRecipe();
    expect(route("@Astra why is this slow?", r)).toMatchObject({ name: "Astra", agent: "codex", text: "why is this slow?" });
    expect(route("@opus planner, /ask what's next?", r)).toMatchObject({ name: "Opus planner", kind: "question", text: "what's next?" });
    expect(route("@codex what does this do?", r)).toMatchObject({ name: "Astra" });
    // "@Opus" alone isn't a member, so it stays in the message.
    expect(route("@Opus what's next?", r).text).toBe("@Opus what's next?");
  });

  it("moves to the next member with the role, then the backup, when usage runs low", () => {
    const r = teamRecipe();
    const now = new Date();
    // Claude near its limit: the question goes to Astra, the other answerer.
    const q = route("What changed?", r, { limits: usage(97, 10), now });
    expect(q).toMatchObject({ name: "Astra", agent: "codex" });
    expect(q.reason).toContain("Opus coder is at 97% of its limit, so Astra takes it");
    // A change: Astra is the backup for coding, and the only other reviewer is on Claude, which is low too.
    const c = route("Add a test for parseDate", r, { limits: usage(97, 10), now });
    expect(c).toMatchObject({ name: "Astra", agent: "codex", reviewerName: null });
    expect(c.reason).toContain("Astra, the backup for coding, takes it");
    expect(c.reason).toContain("Opus planner is nearly out of usage, so there's no second check");
    // Codex near too: the reviewer drops out with a reason.
    const d = route("Add a test for parseDate", r, { limits: usage(10, 97), now });
    expect(d).toMatchObject({ name: "Opus coder", reviewerName: "Opus planner" });
    const e = route("Add a test for parseDate", teamRecipe({ members: teamRecipe().team!.members.map((m) => (m.name === "Opus planner" ? { ...m, roles: ["plan"] } : m)) }), {
      limits: usage(10, 97),
      now,
    });
    expect(e.reviewerName).toBeNull();
    expect(e.reason).toContain("Astra is nearly out of usage, so there's no second check");
  });

  it("builds a small team for the message, with the routed member first", () => {
    const r = teamRecipe();
    const q = recipeForRoute(r, route("@Astra what does this do?", r));
    expect(q.team!.members.map((m) => [m.name, m.roles])).toEqual([
      ["Astra", ["answer"]],
      ["Opus coder", ["answer"]],
    ]);
    expect(q.phases).toEqual([{ name: "answer", kind: "answer", reviewer: null, review: false, maxRounds: 1, worktree: false }]);
    const c = recipeForRoute(r, route("Fix the typo", r));
    expect(c.team!.members.map((m) => [m.name, m.roles])).toEqual([
      ["Opus coder", ["code"]],
      ["Astra", ["review"]],
    ]);
    expect(c.phases[0]).toMatchObject({ kind: "build", review: true });
    expect(recipeForRoute(r, route("/plan rewrite it all", r)).team).toEqual(r.team);
  });

  it("runs a change by the coder, checked by the reviewer, and names them in the reply", async () => {
    const dir = tempGitRepo();
    const claude = new FakeAgent("claude").then((req) => {
      expect(who(req)).toBe("Opus coder");
      return ok(work({ summary: "Fixed it." }));
    });
    const codex = new FakeAgent("codex").then((req) => {
      expect(who(req)).toBe("Astra");
      return ok(review([], "Looks right."));
    });
    const res = await chatTurn("Fix the typo", { repoDir: dir, recipe: teamRecipe(), adapters: { claude, codex } });
    expect(res.reply).toMatchObject({ agent: "claude", name: "Opus coder", reviewer: "codex", reviewerName: "Astra" });
    expect(res.reply.text).toContain("Astra checked it: Looks right.");
  });
});

describe("remember that, in the chat", () => {
  it("knows a request to remember from a question", () => {
    expect(rememberRequest("remember that we use pnpm, not npm")).toEqual({ kind: "lesson", text: "We use pnpm, not npm" });
    expect(rememberRequest("Remember: the API key lives in .env.local")).toEqual({ kind: "lesson", text: "The API key lives in .env.local" });
    expect(rememberRequest("/remember tests need REDIS_URL")).toEqual({ kind: "lesson", text: "Tests need REDIS_URL" });
    expect(rememberRequest("make it a rule that every PR has a test")).toEqual({ kind: "rule", text: "Every PR has a test" });
    expect(rememberRequest("/rule  use tabs")).toEqual({ kind: "rule", text: "Use tabs" });
    expect(rememberRequest("remember that bug we fixed last week?")).toBeNull();
    expect(rememberRequest("Fix the login")).toBeNull();
  });

  it("saves to the shared memory without running anyone, and says so", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, {}, () => {});
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    const res = await chatTurn("remember that the staging server is slow on Mondays", { repoDir: dir, recipe: defaultRecipe(), adapters: { claude, codex } });
    expect(res.state).toBeNull();
    expect(res.reply.kind).toBe("memory");
    expect(res.reply.text).toContain('as a lesson: "The staging server is slow on Mondays"');
    expect(claude.calls).toHaveLength(0);
    expect(codex.calls).toHaveLength(0);
    const lessons = readFileSync(join(new Brain(dir, defaultRecipe().brain).baseDir, "Memory", "Lessons.md"), "utf8");
    expect(lessons).toContain("- The staging server is slow on Mondays (you,");
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toContain("The staging server is slow on Mondays");
    const again = await chatTurn("remember that the staging server is slow on Mondays", { repoDir: dir, recipe: defaultRecipe(), adapters: { claude, codex }, conversation: res.conversation.id });
    expect(again.reply.text).toContain("already in the shared memory");
    expect(again.conversation.turns).toHaveLength(4);
  });
});

describe("stop", () => {
  it("ends the step, pauses the run, and picks it back up later", async () => {
    const repoDir = tempGitRepo();
    const stop = new AbortController();
    let started!: () => void;
    const running = new Promise<void>((r) => (started = r));
    // Claude's plan step waits until it's stopped, as a real CLI would be killed.
    const claude = new FakeAgent("claude").then(
      (req) =>
        new Promise<StepOutcome>((resolve) => {
          started();
          req.signal!.addEventListener("abort", () => resolve({ kind: "error", message: "Stopped." }));
        }),
    );
    const codex = new FakeAgent("codex");
    const events: RunEvent[] = [];
    const runner = new Runner({ repoDir, adapters: { claude, codex }, onEvent: (e) => events.push(e), signal: stop.signal });
    const recipe = defaultRecipe();
    const going = runner.start("Add hello.txt", recipe);
    await running;
    stop.abort();
    const state = await going;
    expect(state.status).toBe("paused");
    expect(state.reason).toBe(STOPPED_REASON);
    expect(events.at(-1)).toMatchObject({ type: "run.finished", status: "paused" });
    expect(codex.calls).toHaveLength(0);

    // Resume with a fresh runner: the plan step runs again.
    claude.then(ok(work({ plan: "1. Add hello.txt" })), ok(review()));
    codex.then(ok(review()), ok(work({ summary: "Added" })));
    const again = await new Runner({ repoDir, adapters: { claude, codex } }).resume(state.id);
    expect(again.status).toBe("done");
  });

  it("says so in the chat, and 'go on' carries on", async () => {
    const dir = tempGitRepo();
    const stop = new AbortController();
    stop.abort();
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    const res = await chatTurn("How does the login work?", { repoDir: dir, recipe: defaultRecipe(), adapters: { claude, codex }, signal: stop.signal });
    expect(res.state!.status).toBe("paused");
    expect(res.reply.text).toContain('Stopped, as you asked. Say "go on"');
    claude.then(ok(work({ summary: "It uses sessions." })));
    const more = await chatTurn("go on", { repoDir: dir, recipe: defaultRecipe(), adapters: { claude, codex }, conversation: res.conversation.id });
    expect(more.state!.status).toBe("done");
    expect(more.reply.text).toContain("It uses sessions.");
  });

  it("ends a running program when the signal fires", async () => {
    const stop = new AbortController();
    const going = execFileCapture(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { cwd: process.cwd(), signal: stop.signal });
    setTimeout(() => stop.abort(), 200);
    const res = await going;
    expect(res.aborted).toBe(true);
    const before = await execFileCapture(process.execPath, ["-e", "1"], { cwd: process.cwd(), signal: stop.signal });
    expect(before.aborted).toBe(true);
  });
});

describe("live steps", () => {
  it("turns run events into short lines for the chat", () => {
    expect(liveLine({ type: "step.started", step: 1, phase: "build", role: "author", agent: "claude", round: 0, name: "Opus coder" } as RunEvent)).toBe(
      "Opus coder is working on build...",
    );
    expect(liveLine({ type: "run.started", run: "x", task: "t" } as RunEvent)).toBeNull();
    const long = liveLine({ type: "step.finished", step: 1, phase: "build", role: "author", agent: "codex", round: 0, summary: "x".repeat(400) } as RunEvent)!;
    expect(long.length).toBeLessThanOrEqual(220);
  });
});

describe("team command", () => {
  it("sets, clears and checks a backup", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, {}, () => {});
    const out: string[] = [];
    const print = (l: string) => out.push(l);
    await teamCommand(dir, "set", ["Opus planner:claude:opus:plan,review", "Opus coder:claude:opus:code", "Astra:claude:sonnet:review"], {}, print);
    await teamCommand(dir, "backup", ["planning", "astra"], {}, print);
    expect(out.join("\n")).toContain("Astra takes over planning");
    expect(parseRecipe(readFileSync(join(dir, RECIPE_FILE), "utf8")).team!.backups).toEqual({ plan: "Astra" });
    await expect(teamCommand(dir, "backup", ["plan", "Nobody"], {}, print)).rejects.toThrow(/Nobody/);
    await teamCommand(dir, "remove", ["Astra"], {}, print).catch(() => undefined);
    await teamCommand(dir, "backup", ["plan", "none"], {}, print);
    expect(parseRecipe(readFileSync(join(dir, RECIPE_FILE), "utf8")).team!.backups).toEqual({});
  });

  it("prints who takes a chat message by name", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, {}, () => {});
    await teamCommand(dir, "set", ["Opus coder:claude:opus:plan,code,answer", "Astra:claude:sonnet:review"], {}, () => {});
    const out: string[] = [];
    const claude = new FakeAgent("claude").then(ok(work({ summary: "It starts in main.ts." })));
    const codex = new FakeAgent("codex");
    await chatCommand(dir, "Where does it start?", { adapters: { claude, codex } }, (l) => out.push(l));
    expect(out[0]).toContain("> Opus coder (a question; Opus coder is the PM, who answers questions in PM mode)");
  });
});
