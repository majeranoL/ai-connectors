import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import type { AppServer } from "../src/desktop/server.js";
import { officeOn, ok, tempGitRepo, ticketForm, work } from "./helpers.js";

const apps: AppServer[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) {
    await a.engine.stopAll(500);
    await a.close();
  }
});

const KEY = "sk-ant-" + "a1B2c3D4e5F6g7H8i9J0k1";

/** A finished ticket whose build did this in its copy. `later` answers any write after the build. */
const finished = async (build: (cwd: string) => void, later?: (req: StepRequest) => Promise<void> | void) => {
  const dir = tempGitRepo();
  const o = await officeOn(dir, async (call, req, nth) => {
    if (call !== "build") return;
    if (nth === 1) build(req.cwd);
    else await later?.(req);
    return ok(work({ summary: `Did ${nth}` }));
  }, (r) => { r.approvePlan = false; r.only = "claude"; });
  apps.push(o.app);
  await o.engine.createTicket(o.id, ticketForm);
  await o.engine.settle(o.id);
  const run = (await o.ticket()).run!;
  const read = (f: string) => readFileSync(join(dir, f), "utf8").replace(/\r/g, "");
  return { ...o, dir, run, read, changes: () => o.engine.changes(o.id, run), keep: () => o.engine.approveTicket(o.id, "T-1", {}) };
};

describe("the key check before Keep", () => {
  const key = `const k = "${KEY}";\n`;
  const cases: Array<[string, string, (cwd: string) => void, ((git: (...a: string[]) => string) => void)?]> = [
    ["a key file in a folder with an ñ", "Señor/.env", (c) => { mkdirSync(join(c, "Señor")); writeFileSync(join(c, "Señor", ".env"), "A=1\n"); }],
    ["a key in a file with an ñ", "año.ts", (c) => writeFileSync(join(c, "año.ts"), key)],
    ["a key in a file with a space", "my page.ts", (c) => writeFileSync(join(c, "my page.ts"), key)],
    ["a key after a very long lock file", "z.ts", (c) => { writeFileSync(join(c, "a-lock.json"), `${"x".repeat(99)}\n`.repeat(3000)); writeFileSync(join(c, "z.ts"), key); }],
    ["a key when your git shows diffs its own way", "z.ts", (c) => writeFileSync(join(c, "z.ts"), key), (git) => { git("config", "diff.noprefix", "true"); git("config", "color.ui", "always"); }],
  ];
  it.each(cases)("finds %s", async (_, path, build, before) => {
    const o = await finished(build);
    before?.(o.git);
    const c = await o.changes();
    expect(c.warnings.map((w) => w.path)).toEqual([path]);
    expect(c.files.map((f) => f.path)).toContain(path);
    expect(c.diff.length).toBeLessThanOrEqual(200_000);
    expect((await o.keep()).history.at(-1)!.note).toContain(path);
    expect(o.git("log", "--format=%s", "-1")).toBe("Set up ai-connectors");
  }, 30_000);
});

describe("Keep", () => {
  it("goes through in a project whose commit hooks turn messages back", async () => {
    const o = await finished((c) => writeFileSync(join(c, "new.txt"), "new\n"));
    o.git("config", "core.hooksPath", ".git/hooks");
    mkdirSync(join(o.dir, ".git", "hooks"), { recursive: true });
    for (const h of ["commit-msg", "pre-commit", "pre-merge-commit"]) writeFileSync(join(o.dir, ".git", "hooks", h), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    expect((await o.keep()).status).toBe("shipped");
    expect(o.read("new.txt")).toBe("new\n");
  }, 30_000);

  it("names your own file that is in the way, and leaves it alone", async () => {
    const o = await finished((c) => writeFileSync(join(c, "año nuevo.txt"), "theirs\n"));
    writeFileSync(join(o.dir, "año nuevo.txt"), "mine\n");
    await expect(o.keep()).rejects.toThrow(/año nuevo\.txt.*haven't committed/);
    expect([o.read("año nuevo.txt"), (await o.ticket()).status]).toEqual(["mine\n", "needs-approval"]);
    rmSync(join(o.dir, "año nuevo.txt"));
    expect((await o.keep()).status).toBe("shipped");
    expect(o.read("año nuevo.txt")).toBe("theirs\n");
  }, 30_000);

  it("doesn't say it kept work whose copy is gone", async () => {
    const o = await finished((c) => writeFileSync(join(c, "new.txt"), "new\n"));
    rmSync((await o.runs())[0]!.worktree!.path, { recursive: true, force: true });
    await expect(o.keep()).rejects.toThrow("nothing left to keep");
    expect((await o.ticket()).status).toBe("needs-approval");
    expect((await o.engine.closeTicket(o.id, "T-1")).status).toBe("closed");
  }, 30_000);

  it("never commits the conflict marks of an update that a crash cut off", async () => {
    let started = false, end!: () => void;
    const hang = new Promise<void>((r) => (end = r));
    const o = await finished((c) => writeFileSync(join(c, "README.md"), "# theirs\n"), async () => { started = true; await hang; });
    writeFileSync(join(o.dir, "README.md"), "# mine\n");
    o.git("commit", "-qam", "Mine");
    const cut = o.engine.catchUp(o.id, o.run).catch(() => undefined);
    while (!started) await new Promise((r) => setTimeout(r, 20));
    // The app starts again while the update never ended.
    const again = await o.start();
    apps.push(again);
    await again.engine.projects();
    const c = await again.engine.changes(o.id, o.run);
    expect([c.clash, c.diff.includes("<<<<<<<"), c.diff.includes("+# theirs")]).toEqual([true, false, true]);
    expect((await again.engine.approveTicket(o.id, "T-1", {})).history.at(-1)!.note).toContain("clash");
    expect(o.read("README.md")).toBe("# mine\n");
    end();
    await cut;
  }, 30_000);
});
