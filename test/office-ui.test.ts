import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../src/cli/commands.js";
import { RunStore, type RunState } from "../src/core/store.js";
import { OFFICE_PAGE } from "../src/office/page.js";
import { OFFICE_SCENE } from "../src/office/scene.js";
import { officeApi, waitingOn } from "../src/office/server.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

type Seat = { x: number; dz: number };
type Scene = {
  draw: (ctx: unknown, w: number, h: number, view: object, model: object, t: number, anim: object, motion: boolean) => { s: number };
  makeCam: (view: object, w: number, h: number) => { s: number };
  project: (cam: object, p: number[]) => number[];
  newAnim: () => { walks: Array<{ seat: string }>; parts: unknown[]; at: Record<string, number[]> };
  layout: (agents: object) => Record<string, Seat>;
  pickSeat: (cam: object, model: object, x: number, y: number) => string | null;
  DEF: { yaw: number; pitch: number };
};

function load(): Scene {
  const root: { OfficeScene?: Scene } = {};
  new Function("window", OFFICE_SCENE)(root);
  return root.OfficeScene!;
}

function recorder() {
  const counts = { fill: 0, stroke: 0 };
  const ctx = {
    fillStyle: "", strokeStyle: "", lineWidth: 1, lineJoin: "round", globalAlpha: 1,
    save() {}, restore() {}, setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() {},
    fill() { counts.fill++; }, stroke() { counts.stroke++; },
    createRadialGradient() { return { addColorStop() {} }; },
  };
  return { ctx, counts };
}

const agents = {
  claude: { state: "waiting", level: "ok" }, codex: { state: "working", level: "ok" },
  "claude#2": { state: "waiting" }, "codex#2": { state: "working" }, "claude#3": { state: "waiting" },
};
const base = { status: "running", holder: "claude", beats: 0, trips: 0, agents, phases: [] };
const view = () => ({ yaw: 0.62, pitch: 0.68, zoom: 1, panX: 0, panY: 0 });

describe("office: walking to the brain", () => {
  it("starts no walk when you switch to another run that saved more", () => {
    const scene = load();
    const an = scene.newAnim();
    scene.draw(recorder().ctx, 900, 600, view(), { ...base, run: "a", trips: 1, tripBy: "codex" }, 0, an, true);
    scene.draw(recorder().ctx, 900, 600, view(), { ...base, run: "b", trips: 3, tripBy: "claude#2" }, 1, an, true);
    expect(an.walks).toEqual([]);
    // Within the same run, a new save still walks.
    scene.draw(recorder().ctx, 900, 600, view(), { ...base, run: "b", trips: 4, tripBy: "claude#2" }, 2, an, true);
    expect(an.walks.map((w) => w.seat)).toEqual(["claude#2"]);
  });

  it("keeps a hidden or tiny office from drawing at a negative size", () => {
    const scene = load();
    expect(scene.makeCam(view(), 0, 0).s).toBeGreaterThan(0);
    expect(() => scene.draw(recorder().ctx, 1, 1, view(), base, 0, scene.newAnim(), true)).not.toThrow();
  });

  it("walks the desk that saved a lesson or decision to the brain and back, with its chair empty meanwhile", () => {
    const scene = load();
    const an = scene.newAnim();
    scene.draw(recorder().ctx, 900, 600, view(), base, 0, an, true);
    scene.draw(recorder().ctx, 900, 600, view(), { ...base, trips: 1, tripBy: "claude#2" }, 1, an, true);
    expect(an.walks.map((w) => w.seat)).toEqual(["claude#2"]);
    const home = scene.layout(agents)["claude#2"]!;
    const out = an.at["claude#2"]!;
    scene.draw(recorder().ctx, 900, 600, view(), { ...base, trips: 1, tripBy: "claude#2" }, 3.5, an, true);
    const near = an.at["claude#2"]!;
    // Halfway through, it is much closer to the brain (at x 0, z 0.9) than to its chair.
    expect(Math.hypot(near[0]!, near[2]! - 0.9)).toBeLessThan(Math.hypot(out[0]! - 0, out[2]! - 0.9));
    expect(Math.hypot(near[0]! - home.x, near[2]! - (-3.5 + home.dz))).toBeGreaterThan(1.5);
    // A second save by the same desk while it is away doesn't start a second walk.
    scene.draw(recorder().ctx, 900, 600, view(), { ...base, trips: 2, tripBy: "claude#2" }, 3.6, an, true);
    expect(an.walks).toHaveLength(1);
    scene.draw(recorder().ctx, 900, 600, view(), { ...base, trips: 2, tripBy: "claude#2" }, 30, an, true);
    expect(an.walks).toHaveLength(0);
    expect(an.at["claude#2"]).toBeUndefined();
  });

  it("only sends a spark, without walking, when motion is reduced", () => {
    const scene = load();
    const an = scene.newAnim();
    scene.draw(recorder().ctx, 900, 600, view(), base, 0, an, false);
    scene.draw(recorder().ctx, 900, 600, view(), { ...base, trips: 1, tripBy: "codex" }, 1, an, false);
    expect(an.walks).toHaveLength(0);
    expect(an.parts).toHaveLength(1);
  });
});

describe("office: desks you can click", () => {
  it("finds the desk under a point on the screen, from any angle", () => {
    const scene = load();
    for (const yaw of [0.62, 2.2, 4.0]) {
      const v = { ...view(), yaw };
      const cam = scene.makeCam(v, 900, 600);
      for (const id of Object.keys(scene.layout(agents))) {
        const seat = scene.layout(agents)[id]!;
        const p = scene.project(cam, [seat.x, 1.25, -3.5 + seat.dz]);
        expect(scene.pickSeat(cam, { agents }, p[0]!, p[1]!)).toBe(id);
      }
      expect(scene.pickSeat(cam, { agents }, 2, 2)).toBeNull();
    }
  });

  it("lights up a desk that waits on you", () => {
    const scene = load();
    const plain = recorder();
    scene.draw(plain.ctx, 900, 600, view(), base, 2, scene.newAnim(), false);
    const lit = recorder();
    scene.draw(lit.ctx, 900, 600, view(), { ...base, waiting: { seat: "claude#3", kind: "push" } }, 2, scene.newAnim(), false);
    expect(lit.counts.fill).toBeGreaterThan(plain.counts.fill + 10);
  });
});

describe("office page", () => {
  it("has every element its script looks up, and parses", () => {
    const script = [...OFFICE_PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    for (const s of script) expect(() => new Function(s)).not.toThrow();
    const ids = [...new Set([...OFFICE_PAGE.matchAll(/\$\("([\w-]+)"\)/g)].map((m) => m[1]!))];
    expect(ids.filter((id) => !OFFICE_PAGE.includes(`id="${id}"`))).toEqual([]);
    for (const id of ["desk", "desks", "ask", "replay", "compact", "replayOpen"]) expect(OFFICE_PAGE).toContain(`id="${id}"`);
  });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd, stdio: "pipe" }).toString().trim();

function fake(over: Partial<RunState>): RunState {
  return { status: "done", approval: null, plans: null, worktree: null, changes: null, ...over } as RunState;
}

describe("office: what waits on you", () => {
  it("names a plan to approve, plans to pick, and changes to keep", async () => {
    const dir = tempDir();
    expect(await waitingOn(fake({ status: "paused", approval: { plan: "P", summary: "S", planPhase: 0 } }), dir)).toMatchObject({ kind: "plan" });
    expect(await waitingOn(fake({ status: "paused", plans: [{}, {}] as RunState["plans"] }), dir)).toMatchObject({ kind: "pick", text: expect.stringContaining("2 plans") });
    expect(await waitingOn(fake({ worktree: { path: "x", branch: "aic/r1", base: "b" } }), dir)).toMatchObject({ kind: "keep", text: expect.stringContaining("aic/r1") });
    expect(await waitingOn(fake({ status: "running" }), dir)).toBeNull();
  });

  it("says when kept changes still need a push, from git alone", async () => {
    const repo = tempGitRepo();
    const remote = tempDir();
    git(remote, "init", "-q", "--bare", "-b", "main");
    git(repo, "remote", "add", "origin", remote);
    git(repo, "push", "-q", "-u", "origin", "main");
    writeFileSync(join(repo, "a.txt"), "a\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "Add a");
    const kept = fake({ changes: { kept: true, target: "main", commit: "abc", at: "now" } });
    expect(await waitingOn(kept, repo)).toEqual({ kind: "push", text: "1 commit on main isn't on origin yet. Push when you're ready." });

    const synced = tempGitRepo();
    const bare = tempDir();
    git(bare, "init", "-q", "--bare", "-b", "main");
    git(synced, "remote", "add", "origin", bare);
    git(synced, "push", "-q", "-u", "origin", "main");
    expect(await waitingOn(kept, synced)).toBeNull();
    expect(await waitingOn(fake({ changes: { kept: false, target: null, commit: null, at: "now" } }), repo)).toBeNull();
  });

  it("is part of a run's details, which also carry each desk's files and its saved decisions", async () => {
    const dir = tempGitRepo();
    const claude = new FakeAgent("claude").then(ok(work({ plan: "Plan", decisions: ["Keep the old API"] })), ok(review()));
    const codex = new FakeAgent("codex").then(ok(review()), ok(work({ filesChanged: ["src/a.ts"], lessons: ["Run the tests"] })));
    const state = await runCommand(dir, "Add a thing", { adapters: { claude, codex } }, () => undefined);
    const out = await officeApi(new RunStore(dir), `api/runs/${state.id}`);
    const body = out.body as { waiting: unknown; events: Array<Record<string, unknown>> };
    expect(body).toHaveProperty("waiting");
    const saved = body.events.filter((e) => e.type === "memory.saved");
    expect(saved.some((e) => (e.decisions as string[] | undefined)?.includes("Keep the old API"))).toBe(true);
    expect(saved.some((e) => (e.lessons as string[]).includes("Run the tests"))).toBe(true);
    const built = body.events.find((e) => e.type === "step.finished" && e.phase === "build" && e.role === "author");
    expect(built?.files).toEqual(["src/a.ts"]);
  });
});

describe("the office for a PM-mode ticket", () => {
  // The page's own functions for PM mode's steps, run here as the page runs them.
  const start = OFFICE_PAGE.indexOf("  function pmName(s) {");
  const end = OFFICE_PAGE.indexOf("  var teamDesks = {};");
  const pmFns = new Function(`${OFFICE_PAGE.slice(start, end)}; return { pmStepsOf: pmStepsOf, pmWorkers: pmWorkers };`)() as {
    pmStepsOf: (s: object) => Array<{ stage: string; name: string; by: string }>;
    pmWorkers: (s: object) => string[];
  };
  const team = { leadPlanner: null, members: [{ name: "Sage", roles: ["plan"] }, { name: "Echo", roles: ["code"] }, { name: "Hawk", roles: ["review"] }] };

  it("shows the PM's own steps, with who did each, instead of the plan and build phases", () => {
    expect(start).toBeGreaterThan(0);
    const s = { recipe: { team }, qa: { tests: { passed: true } }, pm: { stage: "qa", calls: [{ name: "Sage", job: "pm" }, { name: "Hawk", job: "qa" }] } };
    expect(pmFns.pmStepsOf(s).map((x) => `${x.name} · ${x.by}`)).toEqual(["size · Sage", "build · Sage", "tests · the app", "QA · Hawk"]);
    // Echo never worked on it, so the office says so rather than "Done".
    expect(pmFns.pmWorkers(s)).toEqual(["Sage", "Hawk"]);
    expect(OFFICE_PAGE).toContain("Not needed for this ticket");
    // A dev the PM handed work to builds with it.
    const withDev = { recipe: { team }, pm: { stage: "work", calls: [{ name: "Echo", job: "dev" }] } };
    expect(pmFns.pmStepsOf(withDev)[1]!.by).toBe("Sage + Echo");
    // With no test command, the test step says none was set rather than that the app ran them.
    expect(pmFns.pmStepsOf({ ...s, qa: null, status: "done" })[2]!.by).toBe("none set");
    expect(pmFns.pmStepsOf({ ...s, status: "done", qa: { tests: { passed: true } } })[2]!.by).toBe("the app");
    // The lead planner is found whatever its case, as the team settings do.
    const two = { leadPlanner: "paige", members: [{ name: "Sage", roles: ["plan"] }, { name: "Paige", roles: ["plan"] }] };
    expect(pmFns.pmWorkers({ recipe: { team: two }, pm: { calls: [] } })).toEqual(["Paige"]);
  });

  it("opens + Office's form in a box of its own over the office", () => {
    expect(OFFICE_PAGE).toContain('id="addBox"');
    const box = OFFICE_PAGE.slice(OFFICE_PAGE.indexOf('id="addBox"'), OFFICE_PAGE.indexOf('id="viewbar"'));
    for (const id of ["dsAddName", "dsAddPurpose", "dsAddFlow", "dsAddGo", "dsAddCancel"]) expect(box).toContain(`id="${id}"`);
  });
});
