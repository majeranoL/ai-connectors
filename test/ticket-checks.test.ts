import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { prismaClients } from "../src/core/packages.js";
import { prepareCopy } from "../src/core/qa.js";
import { Recipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { honestEstimate, startEstimate, ticketFloor } from "../src/core/saving.js";
import type { RunState } from "../src/core/store.js";
import { missedAsks, setupFiles } from "../src/core/ticks.js";
import { FakeAgent, ok, review, tempGitRepo } from "./helpers.js";

const TEAM = {
  members: [
    { name: "Mia", title: "Project manager", agent: "claude", roles: ["plan", "answer"] },
    { name: "Quinn", title: "QA engineer", agent: "claude", roles: ["review"] },
  ],
};
const recipe = (pm: Record<string, unknown> = {}) => Recipe.parse({ team: TEAM, pm: { on: true, ...pm }, saving: { on: true, oneSession: true } });
const TASK = "T-1 · Login\n\nRedesign the login page.\nPut a new short line under the name.\n\nAcceptance criteria:\n1. It has two columns";
const NOT = { ask: "a new short line under the name", met: false, where: "It still says the old line." };
const built = (over: Record<string, unknown> = {}, file = "notes.txt") => (req: StepRequest) => {
  writeFileSync(join(req.cwd, file), "notes\n");
  return ok(
    { outcome: "done", size: "normal", why: "One page.", touches: [], plan: "", questions: [], estimateTokens: 10_000, summary: "Done.", filesChanged: [file], decisions: [], lessons: [], ...over },
    { sessionId: "one" },
  );
};
const start = (claude: FakeAgent, r = recipe(), repoDir = tempGitRepo()) =>
  new Runner({ repoDir, adapters: { claude, codex: new FakeAgent("codex") }, retryWaitsMs: [0, 0] }).start(TASK, r, { pm: { size: null }, points: ["It has two columns"] });

describe("every line of a ticket is checked before you see it", () => {
  it("sends back what QA finds missing from the ticket's text, also when every point passed", async () => {
    const passed = { point: 1, result: "passed", note: "" };
    const claude = new FakeAgent("claude").then(built(), ok({ ...review(), ticks: [passed], asks: [NOT] }), built(), ok({ ...review(), ticks: [passed], asks: [{ ...NOT, met: true }] }));
    const s = await start(claude);
    expect(s.status).toBe("done");
    expect(claude.calls[1]!.prompt).toMatch(/asks: read the ticket's own text line by line/);
    expect(claude.calls[2]!.prompt).toContain('The ticket asks for this and it isn\'t done: "a new short line under the name". It still says the old line.');
  });

  it("goes on once when the builder says itself that a line isn't done, then asks you", async () => {
    const small = (asks: unknown[]) => built({ size: "small", asks });
    const claude = new FakeAgent("claude").then(small([NOT]), small([{ ...NOT, met: true }]));
    expect((await start(claude)).status).toBe("done");
    expect(claude.calls[1]!.prompt).toMatch(/You answered done, but by your own check[\s\S]*a new short line under the name/);
    const stuck = await start(new FakeAgent("claude").then(small([NOT]), small([NOT])));
    expect(stuck.pm!.ask).toMatchObject({ kind: "stuck", text: expect.stringContaining("a new short line") });
  });

  it("tells QA which changed files set the project up", async () => {
    const claude = new FakeAgent("claude").then(built({}, "package.json"), ok(review()));
    await start(claude);
    expect(claude.calls[1]!.prompt).toContain("It also changes files that set the project up: package.json.");
    expect(setupFiles(["api/package.json", "web/vite.config.ts", ".github/workflows/ci.yml", "src/config.ts", "src/login.tsx"])).toEqual(["api/package.json", "web/vite.config.ts", ".github/workflows/ci.yml"]);
    expect(missedAsks([{ ask: " ", met: false, where: "" }, { ask: "x", met: true, where: "" }])).toEqual([]);
  });
});

/** A project whose backend keeps its Prisma client in a folder git ignores, with a stand-in for Prisma's own program. */
function prismaRepo(output: string | null, version = "7.10.1") {
  const repo = tempGitRepo();
  const api = join(repo, "api");
  mkdirSync(join(api, "prisma"), { recursive: true });
  writeFileSync(join(api, "package.json"), JSON.stringify({ scripts: { test: "node check.cjs" } }));
  writeFileSync(join(api, "check.cjs"), `require("./generated/client.cjs");`);
  writeFileSync(join(api, "prisma", "schema.prisma"), `generator client {\n  provider = "prisma-client"\n${output ? `  output = "${output}"\n` : ""}}\ndatasource db {\n  url = env("DB_ADDRESS")\n}\n`);
  writeFileSync(join(repo, ".gitignore"), "node_modules\ngenerated\n");
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...a], { cwd: repo, stdio: "pipe" });
  git("add", ".");
  git("commit", "-qm", "api");
  const modules = join(api, "node_modules");
  mkdirSync(join(modules, "prisma"), { recursive: true });
  mkdirSync(join(modules, ".bin"));
  writeFileSync(join(modules, "prisma", "package.json"), JSON.stringify({ name: "prisma", version }));
  writeFileSync(join(modules, "prisma", "run.cjs"), `const fs=require("fs");fs.mkdirSync("generated",{recursive:true});fs.writeFileSync("generated/client.cjs","// "+process.argv[2]+" "+process.env.DB_ADDRESS);`);
  writeFileSync(join(modules, ".bin", "prisma"), `#!/bin/sh\nexec node "${join(modules, "prisma", "run.cjs")}" "$@"\n`);
  chmodSync(join(modules, ".bin", "prisma"), 0o755);
  writeFileSync(join(modules, ".bin", "prisma.cmd"), `@node "${join(modules, "prisma", "run.cjs")}" %*\r\n`);
  return { repo, api };
}

describe("a ticket's copy has the Prisma client its tests need", () => {
  it("writes it in the copy before the tests, so the project isn't changed for it", async () => {
    const { repo, api } = prismaRepo("../generated");
    const claude = new FakeAgent("claude").then(built({ size: "small" }));
    const s = await start(claude, recipe(), repo);
    expect(s.qa!.tests).toMatchObject({ passed: true });
    expect([s.status, claude.calls.length]).toEqual(["done", 1]);
    // Never with your own address for the database.
    expect(readFileSync(join(s.worktree!.path, "api", "generated", "client.cjs"), "utf8")).toBe("// generate postgresql://nobody:none@127.0.0.1:1/none");
    expect(existsSync(join(api, "generated"))).toBe(false);
  });

  it("leaves a client in the packages alone, since those are your project's own, and Prisma 8, which has none", async () => {
    for (const { repo } of [prismaRepo(null), prismaRepo("../node_modules/.prisma/client"), prismaRepo("../../../elsewhere"), prismaRepo("../generated", "8.0.1")]) expect(await prismaClients(repo)).toEqual([]);
    expect(await prismaClients(prismaRepo("../generated").repo)).toMatchObject([{ env: ["DB_ADDRESS"] }]);
  });

  it("says when it couldn't be written, and that the copy is no reason to change the project", async () => {
    const { repo, api } = prismaRepo("../generated");
    writeFileSync(join(api, "node_modules", "prisma", "run.cjs"), `console.log("schema is wrong");process.exit(1)`);
    expect(await prepareCopy(repo)).toContain("schema is wrong");
    const claude = new FakeAgent("claude").then(built({ size: "small" }), built({ size: "small" }));
    await start(claude, recipe(), repo);
    expect(claude.calls[1]!.prompt).toMatch(/schema is wrong[\s\S]*change nothing in the project for that/);
  });

  it("follows no link out of the copy", async () => {
    const { repo } = prismaRepo("../generated");
    symlinkSync(join(repo, "api"), join(repo, "linked"), process.platform === "win32" ? "junction" : "dir");
    expect(await prismaClients(repo)).toHaveLength(1);
  });
});

describe("an honest estimate", () => {
  const byPrice = recipe({ countBy: "cost" });
  const light = Recipe.parse({ ...byPrice, saving: { ...byPrice.saving, lightStart: true } });
  const run = (tokens: number, pm: object = {}) => ({ status: "done", recipe: byPrice, pm: { tokens, start: 1, ...pm } }) as unknown as RunState;

  it("is never below what the sessions alone cost, by the models they run on", () => {
    // The login ticket's first call used 106k and its QA 24k.
    expect(ticketFloor(light, ["opus:medium", "sonnet"])).toBe(131_250);
    expect(ticketFloor(light, ["sonnet", "haiku"])).toBe(53_813);
    expect(honestEstimate(10_000, [], light, 131_250)).toBe(131_250);
    expect(honestEstimate(200_000, [], light, 131_250)).toBe(400_000);
    // A ticket here that came to less shows that the floor is too high for this project.
    expect(honestEstimate(10_000, [run(40_000)], light, 131_250)).toBe(40_000);
  });

  it("starts from this project's finished tickets, and learns nothing from a guess nobody asked for", () => {
    expect(startEstimate([], light, 131_250)).toBe(131_250);
    expect(startEstimate([run(201_000), run(90_000), run(150_000)], light, 131_250)).toBe(150_000);
    // The login ticket: 10k was never the PM's guess, so the next plan isn't multiplied by 20.
    const old = { ...run(201_000), pm: { tokens: 201_000, guess: 10_000, size: "small" } } as unknown as RunState;
    expect(honestEstimate(100_000, [old], light, 0)).toBe(200_000);
  });

  it("shows on the ticket while it works, and stays when the builder only names a number", async () => {
    const s = await start(new FakeAgent("claude").then(built({ size: "small", estimateTokens: 5 })), byPrice);
    expect(s.pm!.start).toBeGreaterThan(50_000);
    expect(s.pm!.sizing!.estimateTokens).toBe(s.pm!.start);
    expect(s.pm!.guess).toBeUndefined();
  });
});
