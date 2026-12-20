import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { syncAgentFiles } from "../src/core/agentfiles.js";
import { Brain } from "../src/core/brain.js";
import { whenFree } from "../src/core/files.js";
import { Recipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { RunStore } from "../src/core/store.js";
import { checkTicket, TicketStore } from "../src/core/tickets.js";
import { UsageStore } from "../src/core/usage.js";
import { FakeAgent, ok, tempDir, tempGitRepo, work } from "./helpers.js";

/** Offices of one project work at the same time and share its state folder. Each test is one way they meet there. */
const recipe = (over: object = {}) => Recipe.parse({ phases: [{ name: "build", kind: "build", author: "claude", reviewer: null, worktree: false }], ...over });
const runner = (dir: string, extra: object = {}) =>
  new Runner({ repoDir: dir, adapters: { claude: new FakeAgent("claude").then(ok(work())), codex: new FakeAgent("codex") }, ...extra });
const errorsOf = (all: PromiseSettledResult<unknown>[]) => all.flatMap((r) => (r.status === "rejected" ? [String(r.reason)] : []));

describe("offices sharing the project's files", () => {
  it("saves a run while other offices read every run", async () => {
    const dir = tempGitRepo();
    const store = new RunStore(dir);
    const a = await runner(dir).start("One", recipe());
    const b = await runner(dir).start("Two", recipe());
    const times = async (n: number, go: () => Promise<unknown>) => {
      for (let i = 0; i < n; i++) await go();
    };
    const all = await Promise.allSettled([
      times(120, () => store.save(a)),
      times(120, () => store.save(b)),
      times(120, () => store.list()),
      times(120, () => store.list()),
      times(120, async () => expect((await store.load(a.id)).id).toBe(a.id)),
    ]);
    expect(errorsOf(all)).toEqual([]);
    expect(readdirSync(store.dir(a.id)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("keeps both changes when a ticket is moved twice at once", async () => {
    const store = new TicketStore(tempDir());
    const t = await store.create(checkTicket({ title: "Notes", type: "chore", description: "One place for the team to write things down.", acceptance: "it is there", priority: "low" }));
    const notes = Array.from({ length: 20 }, (_, i) => `note ${i}`);
    expect(errorsOf(await Promise.allSettled(notes.map((n) => store.move(t.id, "new", n))))).toEqual([]);
    expect((await store.get(t.id))!.history.map((h) => h.note)).toEqual(["Ticket submitted.", ...notes]);
  });

  it("keeps both usage readings when two offices report at once", async () => {
    const dir = tempDir();
    const at = new Date().toISOString();
    const all = await Promise.allSettled((["claude", "codex"] as const).map((a) => new UsageStore(dir).record(a, { at, windows: [] })));
    expect(errorsOf(all)).toEqual([]);
    expect(Object.keys(await new UsageStore(dir).load()).sort()).toEqual(["claude", "codex"]);
  });

  it("keeps both lessons when two offices learn something at once, even the first ones", async () => {
    const dir = tempDir();
    const brain = () => new Brain(dir, recipe().brain);
    await Promise.all([brain().remember("lesson", "Alpha comes first", "a"), brain().remember("lesson", "Beta comes second", "b")]);
    const memory = await brain().readMemory();
    expect(memory).toContain("Alpha comes first");
    expect(memory).toContain("Beta comes second");
    const ids = (await brain().changes()).map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    await Promise.all([syncAgentFiles(dir, brain()), syncAgentFiles(dir, brain())]);
  });

  it("gives the same task sent twice in the same second two runs", async () => {
    const dir = tempGitRepo();
    const now = () => new Date("2026-12-20T10:00:00Z");
    const [a, b] = await Promise.all([runner(dir, { now }).start("Fix the typo", recipe()), runner(dir, { now }).start("Fix the typo", recipe())]);
    expect([a.id, b.id].sort()).toEqual(["20261220-100000-fix-the-typo", "20261220-100000-fix-the-typo-2"]);
    expect((await new RunStore(dir).list()).map((r) => r.status)).toEqual(["done", "done"]);
  });

  it("tries a file in use again on Windows only, and no other error", async () => {
    const tries = async (code: string, platform: NodeJS.Platform) => {
      let n = 0;
      const go = async () => {
        if (++n < 3) throw Object.assign(new Error(code), { code });
        return "read";
      };
      const result = await whenFree(go, platform).catch((err: Error) => err.message);
      return [result, n];
    };
    for (const code of ["EPERM", "EBUSY", "EACCES"]) {
      expect(await tries(code, "win32")).toEqual(["read", 3]);
      expect(await tries(code, "linux")).toEqual([code, 1]);
      expect(await tries(code, "darwin")).toEqual([code, 1]);
    }
    expect(await tries("ENOENT", "win32")).toEqual(["ENOENT", 1]);
  });
});
