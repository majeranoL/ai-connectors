import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCodexOutput } from "../src/adapters/codex.js";
import type { StepOutcome, StepRequest } from "../src/adapters/types.js";
import { pmBuildNotes } from "../src/core/pm.js";
import { Recipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import type { RunState } from "../src/core/store.js";
import { noUse, sinceLast, type TokenUse } from "../src/core/tokens.js";
import { blocking, FakeAgent, limit, ok, review, tempGitRepo, work } from "./helpers.js";

/** A PM on Codex, a dev and QA on Claude Code, and DevOps on Claude Code with DeepSeek. */
const mixed = (pm: Record<string, unknown> = {}) =>
  Recipe.parse({
    agents: { "ds-flash": { provider: "deepseek", type: "claude", model: "deepseek-flash" } },
    team: {
      members: [
        { name: "Pia", title: "Project manager", agent: "codex", roles: ["plan", "answer"] },
        { name: "Dev", title: "Full-stack developer", agent: "claude", roles: ["code"] },
        { name: "Ops", title: "DevOps", agent: "ds-flash", roles: ["code"] },
        { name: "Quinn", title: "QA engineer", agent: "claude", roles: ["review"] },
      ],
    },
    pm: { on: true, retries: 0, ...pm },
  });

const sizing = (size = "big") => ({
  size, why: "Two parts.", questions: [], plan: "1. login.js\n2. deploy.yml", files: [], findings: [], estimateTokens: 0, touches: [], needs: ["devops"], summary: "A login page and its deploy file.",
});
const report = (over: Record<string, unknown> = {}) => ({
  outcome: "done", summary: "Built.", filesChanged: [], qa: { called: false, passed: null, findings: [] }, question: null, decisions: [], lessons: [], handoffs: [], forPerson: [], ...over,
});
const handout = report({ outcome: "handoff", handoffs: [{ to: "Dev", job: "Add login.js", files: ["login.js"] }, { to: "Ops", job: "Add deploy.yml", files: ["deploy.yml"] }] });
const writes = (file: string, tokens = 1_000) => (req: StepRequest) => {
  writeFileSync(join(req.cwd, file), "x\n");
  return ok(work({ summary: `Added ${file}.`, filesChanged: [file] }), { tokens });
};
const NOTE = "Use port 5000";
const failed: StepOutcome = { kind: "error", message: "402 Insufficient Balance" };

function office(repoDir = tempGitRepo()) {
  const codex = new FakeAgent("codex"), claude = new FakeAgent("claude"), ds = new FakeAgent("ds-flash");
  const runner = () => new Runner({ repoDir, adapters: { codex, claude, "ds-flash": ds }, retryWaitsMs: [0, 0] });
  return {
    codex, claude, ds,
    start: (r: Recipe) => runner().start("T-1 · Login", r, { pm: { size: null } }),
    goOn: (s: RunState, feedback?: string) => runner().resume(s.id, { approve: true, ...(feedback ? { feedback } : {}) }),
  };
}

describe("a ticket worked by three AIs", () => {
  it("gives the PM its workers' reports when the token limit was hit right after the last job", async () => {
    const o = office();
    o.codex.then(ok(sizing()), ok(handout), ok(report()));
    o.claude.then(writes("login.js"), ok(review()));
    o.ds.then(writes("deploy.yml", 500_000));
    let s = await o.goOn(await o.start(mixed({ limits: { small: 4_000, normal: 4_000 } })));
    expect(s.pm!.ask).toMatchObject({ kind: "limit" });
    s = await o.goOn(s);
    expect(s.status).toBe("done");
    expect(o.codex.calls).toHaveLength(3);
    expect(o.codex.calls[2]!.prompt).toMatch(/reported back:\n- Dev .*Added login\.js\.[\s\S]*- Ops .*Added deploy\.yml\./);
    // Nobody built the same thing twice.
    expect(o.ds.calls).toHaveLength(1);
    expect(o.claude.calls).toHaveLength(2);
  });

  it("passes your note on to the PM together with what QA found", async () => {
    const o = office();
    o.codex.then(ok(sizing("normal")), ok(report()), ok(report()));
    o.claude.then(ok(review([blocking("The port is wrong")])), ok(review()));
    const s = await o.start(mixed({ fixRounds: 0 }));
    expect(s.pm!.ask).toMatchObject({ kind: "stuck" });
    expect((await o.goOn(s, NOTE)).status).toBe("done");
    expect(o.codex.calls[2]!.prompt).toMatch(/The port is wrong[\s\S]*From the person: Use port 5000/);
  });

  it("passes your note on to the worker whose job is next, and to the PM", async () => {
    const o = office();
    o.codex.then(ok(sizing()), ok(handout), ok(report()));
    o.claude.then(writes("login.js"), ok(review()));
    o.ds.then(failed, writes("deploy.yml"));
    const s = await o.goOn(await o.start(mixed()));
    expect(s.pm!.ask!.text).toMatch(/Ops couldn't do the job/);
    expect((await o.goOn(s, NOTE)).status).toBe("done");
    expect(o.ds.calls[1]!.prompt).toContain(`From the person: ${NOTE}`);
    expect(o.codex.calls[2]!.prompt).toMatch(/reported back[\s\S]*From the person: Use port 5000/);
  });

  it("passes your note on to the PM when QA couldn't check, and just checks again without one", async () => {
    for (const note of [NOTE, undefined]) {
      const o = office();
      o.codex.then(ok(sizing("normal")), ok(report()), ok(report()));
      o.claude.then(failed, ok(review()));
      const s = await o.goOn(await o.start(mixed()), note);
      expect(s.status).toBe("done");
      expect(o.codex.calls).toHaveLength(note ? 3 : 2);
      if (note) expect(o.codex.calls[2]!.prompt).toContain(`From the person: ${NOTE}`);
    }
  });

  it("names the AI that hit its limit, not every AI on the team", async () => {
    const o = office();
    o.codex.then(ok(sizing()), ok(handout));
    o.claude.then(writes("login.js"));
    o.ds.then(limit());
    const s = await o.goOn(await o.start(mixed()));
    expect(s.status).toBe("paused");
    expect(s.reason).toMatch(/^DeepSeek \(ds-flash\) has hit a usage limit\./);
  });

  it("tells each worker its own name and who gave it the job", async () => {
    const o = office();
    o.codex.then(ok(sizing()), ok(handout), ok(report()));
    o.claude.then(writes("login.js"), ok(review()));
    o.ds.then(writes("deploy.yml"));
    await o.goOn(await o.start(mixed()));
    const [dev, qa] = o.claude.calls.map((c) => c.prompt);
    expect(dev).toMatch(/^You are Dev,[\s\S]*Pia, the project manager, gave you this job/);
    expect(o.ds.calls[0]!.prompt).toMatch(/^You are Ops,[\s\S]*Pia, the project manager, gave you this job/);
    expect(qa).toMatch(/^You are Quinn,/);
    for (const p of [dev, qa, o.ds.calls[0]!.prompt]) expect(p).not.toContain("working with C");
  });

  it("passes a worker's new lessons and decisions on to the next worker and to the PM", async () => {
    const o = office();
    o.codex.then(ok(sizing()), ok(handout), ok(report()));
    o.claude.then(ok(work({ lessons: ["The login route needs a trailing slash"], decisions: ["Sessions last a day"] })), ok(review()));
    o.ds.then(writes("deploy.yml"));
    await o.goOn(await o.start(mixed()));
    expect(o.ds.calls[0]!.prompt).toMatch(/<shared-memory>[\s\S]*The login route needs a trailing slash[\s\S]*<\/shared-memory>/);
    expect(o.codex.calls[2]!.prompt).toMatch(/- Dev .*Decisions: Sessions last a day\. Lessons: The login route needs a trailing slash\./);
  });

  it("asks for a missing key before anyone builds, and only when that worker is needed", async () => {
    const o = office();
    let missing: string | null = "DeepSeek needs its key. Add the key in the app.";
    Object.assign(o.ds, { keyProblem: () => missing });
    o.codex.then(ok(sizing()), ok(handout), ok(report()));
    o.claude.then(writes("login.js"), ok(review()));
    o.ds.then(writes("deploy.yml"));
    let s = await o.start(mixed());
    expect(s.pm!.ask).toMatchObject({ kind: "stuck", text: expect.stringMatching(/^Ops can't start yet: DeepSeek needs its key\./) });
    expect(o.codex.calls).toHaveLength(1);
    missing = null;
    s = await o.goOn(s);
    expect(s.pm!.ask).toMatchObject({ kind: "plan" });
    expect((await o.goOn(s)).status).toBe("done");

    // A small ticket is the PM's alone, so nobody's key matters.
    missing = "DeepSeek needs its key.";
    const small = office();
    Object.assign(small.ds, { keyProblem: () => missing });
    small.codex.then(ok(sizing("small")), ok(report()));
    expect((await small.start(mixed())).status).toBe("done");
  });

  it("stops a worker on Claude Code at the token limit while it works, and goes on in its session", async () => {
    // A big ticket's limit is its estimate and a quarter more, here about 150k.
    const o = office();
    o.codex.then(ok(sizing()), ok(handout), ok(report()));
    let read = 0;
    o.claude.then((req) => {
      // Each line is one more answer in the session: 150,000 tokens.
      while (!req.signal!.aborted && read < 10) {
        read += 1;
        req.onLine?.(JSON.stringify({ type: "assistant", message: { id: `m${read}`, usage: { input_tokens: 150_000 } } }));
      }
      return { kind: "error", message: "Stopped.", sessionId: "dev-1", use: { ...noUse(), fresh: read * 150_000 } };
    }, writes("login.js"), ok(review()));
    o.ds.then(writes("deploy.yml"));
    let s = await o.goOn(await o.start(mixed({ limits: { small: 4_000, normal: 4_000 } })));
    expect(read).toBe(2);
    expect(s.pm).toMatchObject({ tokens: 300_000, ask: { kind: "limit" } });
    expect(o.ds.calls).toHaveLength(0);
    s = await o.goOn(s);
    expect(o.claude.calls[1]!.sessionId).toBe("dev-1");
    expect(s.status).toBe("done");
  });

  it("counts a Codex session's tokens once when it goes on", async () => {
    const o = office();
    const said = (output: unknown, input: number, cached: number, out: number) =>
      parseCodexOutput([{ type: "thread.started", thread_id: "x-1" }, { type: "item.completed", item: { type: "agent_message", text: JSON.stringify(output) } }, { type: "turn.completed", usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: out } }].map((l) => JSON.stringify(l)).join("\n"), "", 0);
    // What Codex 0.175.0 said: the second number is the whole thread's.
    o.codex.then(said(sizing("small"), 16_702, 5_888, 11), said(report(), 33_435, 22_400, 16));
    const s = await o.start(mixed());
    expect(s.status).toBe("done");
    expect(s.cost.codex.tokens).toBe(33_435 + 16);
    expect(s.pm!.tokens).toBe(33_435 + 16);
    expect(s.use!.map((u) => [u.use.fresh, u.use.read, u.use.output, u.use.start])).toEqual([[10_814, 5_888, 11, 16_702], [221, 16_512, 5, 16_733]]);
  });
});

describe("what a session used since its last call", () => {
  const use = (fresh: number, read: number, output: number): TokenUse => ({ ...noUse(), fresh, read, output, weighted: fresh + 0.05 * read + 5 * output, turns: 1, start: fresh + read });
  it("takes a session's running total apart, and leaves a call's own count alone", () => {
    expect(sinceLast(use(100, 50, 10), undefined).use).toEqual(use(100, 50, 10));
    expect(sinceLast(use(130, 90, 12), use(100, 50, 10)).use).toMatchObject({ fresh: 30, read: 40, output: 2, turns: 1, start: 70 });
    // A session's total never goes down, so this is the call's own count.
    const own = sinceLast(use(20, 90, 5), use(100, 50, 10));
    expect(own.use).toEqual(use(20, 90, 5));
    expect(own.total).toMatchObject({ fresh: 120, read: 140, output: 15 });
    // Every call writes something, so the same numbers again are a second call like the first.
    expect(sinceLast(use(100, 50, 10), use(100, 50, 10)).use).toEqual(use(100, 50, 10));
  });
});

describe("a PM on another AI than the devs", () => {
  it("says that the PM writes the code itself, and how to change it", () => {
    expect(pmBuildNotes(mixed({ pmBuildsNormal: true }))).toEqual([
      'Pia, the PM, is on Codex and writes the code for small and normal tickets itself. Dev on Claude Code only gets big ones. To give Dev the normal ones too, untick "The project manager builds normal tickets itself" in Settings, under Project manager mode.',
    ]);
    expect(pmBuildNotes(mixed({ pmBuildsNormal: false }))).toEqual([]);
    const same = mixed();
    same.team!.members[0]!.cli = "claude";
    expect(pmBuildNotes(same)).toEqual([]);
  });
});
