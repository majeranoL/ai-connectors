import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StepOutcome, StepRequest } from "../src/adapters/types.js";
import { deployCommand, qaCommand } from "../src/cli/commands.js";
import { deployInfo, deployLog, deploySummary, runDeploy, DeployError } from "../src/core/deploy.js";
import { linkDependencies } from "../src/core/packages.js";
import { checkPage, detectTestCommand, runCommand } from "../src/core/qa.js";
import { defaultRecipe, parseRecipe, Recipe, RECIPE_FILE, recipeToYaml } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { RunStore, type RunEvent } from "../src/core/store.js";
import { AppEngine } from "../src/desktop/engine.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

const isReview = (req: StepRequest) => "findings" in ((req.schema as { properties?: object }).properties ?? {});
const node = JSON.stringify(process.execPath);

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
}

/** A project whose tests pass only when ok.txt says "yes". */
function projectWithTests(): string {
  const dir = tempGitRepo();
  writeFileSync(join(dir, "check.js"), 'const fs=require("fs");const ok=fs.existsSync("ok.txt")&&fs.readFileSync("ok.txt","utf8").trim()==="yes";console.log(ok?"1 passed":"1 failed: expected yes");process.exit(ok?0:1);\n');
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "demo", scripts: { test: "node check.js" } }));
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "add tests");
  return dir;
}

/** Claude plans, builds and reviews. Each build or fix writes the next answer into ok.txt. */
function builder(answers: string[]) {
  const claude = new FakeAgent("claude");
  const prompts: string[] = [];
  const respond = (req: StepRequest): StepOutcome => {
    prompts.push(req.prompt);
    if (isReview(req)) return ok(review());
    if (req.access === "write") {
      writeFileSync(join(req.cwd, "ok.txt"), (answers.shift() ?? "no") + "\n");
      return ok(work({ filesChanged: ["ok.txt"] }));
    }
    return ok(work({ plan: "1. Write ok.txt" }));
  };
  for (let i = 0; i < 20; i++) claude.then(respond);
  return { claude, prompts };
}

function claudeRecipe(): Recipe {
  const r = defaultRecipe();
  r.only = "claude";
  return Recipe.parse(r);
}

async function events(repoDir: string, run: string): Promise<RunEvent[]> {
  return new RunStore(repoDir).events(run);
}

describe("QA runs the tests by itself", () => {
  it("finds the test command a project uses", () => {
    const dir = tempDir();
    expect(detectTestCommand(dir)).toBeNull();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
    expect(detectTestCommand(dir)).toBeNull();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
    expect(detectTestCommand(dir)).toBe("npm test");
    writeFileSync(join(dir, "pnpm-lock.yaml"), "");
    expect(detectTestCommand(dir)).toBe("pnpm test");
    const py = tempDir();
    writeFileSync(join(py, "pyproject.toml"), "[tool.pytest.ini_options]\n");
    expect(detectTestCommand(py)).toBe("python -m pytest -q");
    const rust = tempDir();
    writeFileSync(join(rust, "Cargo.toml"), "[package]\n");
    expect(detectTestCommand(rust)).toBe("cargo test");
  });

  it("runs a command and keeps the end of its output, a failure, a missing command and a timeout", async () => {
    const dir = tempDir();
    const pass = await runCommand(`${node} -e "console.log('all good')"`, dir, 20_000);
    expect(pass).toMatchObject({ passed: true, code: 0, missing: false });
    expect(pass.output).toContain("all good");
    const fail = await runCommand(`${node} -e "console.error('boom'); process.exit(3)"`, dir, 20_000);
    expect(fail).toMatchObject({ passed: false, code: 3, missing: false });
    expect(fail.output).toContain("boom");
    const missing = await runCommand("surely-not-a-command-xyz", dir, 20_000);
    expect(missing.passed).toBe(false);
    expect(missing.missing).toBe(true);
    const slow = await runCommand(`${node} -e "setTimeout(()=>{}, 60000)"`, dir, 500);
    expect(slow).toMatchObject({ passed: false, timedOut: true });
  }, 30_000);

  it("keeps QA settings out of the file until you change them, and only checks local addresses", () => {
    const r = defaultRecipe();
    expect(r.qa).toEqual({ tests: true, timeoutMinutes: 10, start: null, url: null, pictures: true, browser: true });
    expect(r.deploy).toEqual({ command: null, timeoutMinutes: 15 });
    expect(recipeToYaml(r)).not.toMatch(/^qa:|^deploy:/m);
    r.qa.start = "npm run dev";
    r.qa.url = "http://localhost:3000";
    r.deploy.command = "npm run deploy";
    const back = parseRecipe(recipeToYaml(r));
    expect(back.qa.url).toBe("http://localhost:3000");
    expect(back.deploy.command).toBe("npm run deploy");
    const bad = JSON.parse(JSON.stringify(defaultRecipe()));
    bad.qa.url = "https://example.com";
    expect(() => Recipe.parse(bad)).toThrow(/address on this computer/);
  });

  it("sends failing tests back to the builder before any review, then reviews once they pass", async () => {
    const repoDir = projectWithTests();
    const { claude, prompts } = builder(["no", "yes"]);
    const state = await new Runner({ repoDir, adapters: { claude, codex: new FakeAgent("codex") } }).start("make the test pass", claudeRecipe());
    expect(state.status).toBe("done");
    const qa = (await events(repoDir, state.id)).filter((e) => e.type === "qa.finished") as Array<Extract<RunEvent, { type: "qa.finished" }>>;
    expect(qa.map((e) => e.passed)).toEqual([false, true]);
    expect(qa[0]!.note).toContain("`npm test` failed");
    // plan, plan review, build, fix, build review: no review was spent on the failing build.
    const fix = prompts.find((p) => p.includes("fixing what QA found"))!;
    expect(fix).toContain("Tests failed");
    expect(fix).toContain("1 failed: expected yes");
    expect(fix).toContain("Don't skip, delete or loosen tests");
    expect(prompts.filter((p, i) => i > 2 && p.includes("review the code changes"))).toHaveLength(1);
    expect(prompts.find((p) => p.includes("review the code changes"))).toContain("already ran `npm test` on this branch and it passed");
    expect(state.qa?.tests).toMatchObject({ command: "npm test", passed: true });
    expect(state.baton.tests).toEqual({ command: "npm test", passed: true });
  }, 60_000);

  it("stops after the round limit when the tests keep failing, and says how to go on", async () => {
    const repoDir = projectWithTests();
    const { claude } = builder(["no", "no", "no"]);
    const state = await new Runner({ repoDir, adapters: { claude, codex: new FakeAgent("codex") } }).start("make the test pass", claudeRecipe());
    expect(state.status).toBe("stopped");
    expect(state.reason).toContain("QA's checks still fail after 2 tries in build");
    expect(state.reason).toContain(`ai-connectors resume ${state.id}`);
    expect(state.qa?.tests?.passed).toBe(false);
    expect(state.qa?.tests?.output).toContain("expected yes");
  }, 60_000);

  it("says once that there are no tests, and runs nothing when QA's tests are off", async () => {
    const repoDir = tempGitRepo();
    const { claude } = builder(["yes"]);
    const state = await new Runner({ repoDir, adapters: { claude, codex: new FakeAgent("codex") } }).start("add a file", claudeRecipe());
    expect(state.status).toBe("done");
    expect(state.qa?.noTests).toBe(true);
    const notes = (await events(repoDir, state.id)).filter((e) => e.type === "qa.finished");
    expect(notes).toHaveLength(1);
    const off = projectWithTests();
    const r = claudeRecipe();
    r.qa.tests = false;
    const quiet = await new Runner({ repoDir: off, adapters: { claude: builder(["no"]).claude, codex: new FakeAgent("codex") } }).start("x", r);
    expect(quiet.status).toBe("done");
    expect((await events(off, quiet.id)).some((e) => e.type.startsWith("qa."))).toBe(false);
  }, 60_000);

  it("links the project's node_modules into a run's branch and keeps the link out of git", async () => {
    const repoDir = projectWithTests();
    mkdirSync(join(repoDir, "node_modules", "left-pad"), { recursive: true });
    writeFileSync(join(repoDir, "node_modules", "left-pad", "index.js"), "module.exports = 1;\n");
    const wt = join(repoDir, ".ai-connectors", "worktrees", "x");
    mkdirSync(join(repoDir, ".ai-connectors", "worktrees"), { recursive: true });
    git(repoDir, "worktree", "add", "-q", "-b", "x", wt);
    expect(await linkDependencies(wt, repoDir)).toBe(true);
    expect(lstatSync(join(wt, "node_modules")).isSymbolicLink()).toBe(true);
    expect(existsSync(join(wt, "node_modules", "left-pad", "index.js"))).toBe(true);
    expect(git(wt, "status", "--porcelain")).toBe("");
    // A second time changes nothing.
    expect(await linkDependencies(wt, repoDir)).toBe(false);
  });

  it("starts the app, checks its page answers, and stops it again", async () => {
    const dir = tempDir();
    const port = 40000 + Math.floor(Math.random() * 20000);
    writeFileSync(join(dir, "server.js"), `require("http").createServer((q,s)=>{s.end("hi")}).listen(${port});\n`);
    const res = await checkPage({ start: `${node} server.js`, url: `http://127.0.0.1:${port}/`, cwd: dir, waitMs: 15_000 });
    expect(res).toMatchObject({ ok: true, status: 200 });
    // Stopped afterwards: the address is free again.
    await new Promise((r) => setTimeout(r, 500));
    const crash = await checkPage({ start: `${node} -e "process.exit(2)"`, url: `http://127.0.0.1:${port}/`, cwd: dir, waitMs: 10_000 });
    expect(crash.ok).toBe(false);
    expect(crash.note).toContain("stopped before");
  }, 40_000);

  it("shows and changes QA settings from the command line", async () => {
    const repoDir = projectWithTests();
    writeFileSync(join(repoDir, RECIPE_FILE), recipeToYaml(defaultRecipe()));
    const out: string[] = [];
    const print = (s: string) => out.push(s);
    await qaCommand(repoDir, undefined, [], print);
    expect(out.join("\n")).toContain("`npm test` (found in the project)");
    await qaCommand(repoDir, "app", ["npm run dev", "http://localhost:5173"], print);
    await qaCommand(repoDir, "deploy", ["npm run deploy"], print);
    const r = parseRecipe(readFileSync(join(repoDir, RECIPE_FILE), "utf8"));
    expect(r.qa).toMatchObject({ start: "npm run dev", url: "http://localhost:5173" });
    expect(r.deploy.command).toBe("npm run deploy");
    await expect(qaCommand(repoDir, "app", ["npm run dev"], print)).rejects.toThrow(/start command and the address/);
  });
});

describe("deploy", () => {
  function deployProject(command: string) {
    const repoDir = tempGitRepo();
    const r = defaultRecipe();
    r.deploy.command = command;
    writeFileSync(join(repoDir, RECIPE_FILE), recipeToYaml(r));
    git(repoDir, "add", ".");
    git(repoDir, "commit", "-q", "-m", "recipe");
    return { repoDir, recipe: parseRecipe(readFileSync(join(repoDir, RECIPE_FILE), "utf8")) };
  }

  it("runs only the command and commit you were shown, and keeps its log off git", async () => {
    const { repoDir, recipe } = deployProject(`${node} -e "console.log('shipped')"`);
    const info = await deployInfo(repoDir, recipe);
    expect(info.command).toContain("shipped");
    expect(info.branch).toBe("main");
    await expect(runDeploy(repoDir, recipe, { command: "something else", head: info.head })).rejects.toBeInstanceOf(DeployError);
    await expect(runDeploy(repoDir, recipe, { command: info.command!, head: "0000000" })).rejects.toThrow(/moved to another commit/);
    const res = await runDeploy(repoDir, recipe, { command: info.command!, head: info.head });
    expect(res.ok).toBe(true);
    expect(res.output).toContain("shipped");
    expect((await deployLog(repoDir))[0]!.ok).toBe(true);
    expect(git(repoDir, "status", "--porcelain")).toBe("");
    expect((await deployInfo(repoDir, recipe)).last?.ok).toBe(true);
  }, 30_000);

  it("reports a failed deploy, and the app and command line only run it on your say", async () => {
    const { repoDir } = deployProject(`${node} -e "console.error('no key'); process.exit(1)"`);
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude: new FakeAgent("claude"), codex: new FakeAgent("codex") }) });
    const p = await engine.addProject(repoDir);
    const info = await engine.deployInfo(p.id);
    const res = await engine.deploy(p.id, { command: info.command, head: info.head });
    expect(res.ok).toBe(false);
    expect(res.summary).toContain("failed (exit code 1)");
    expect(res.output).toContain("no key");
    await expect(engine.deploy(p.id, {})).rejects.toThrow(/which command and commit/);
    const out: string[] = [];
    expect(await deployCommand(repoDir, {}, (s) => out.push(s), async () => "n")).toBe(false);
    expect(out.join("\n")).toContain("Nothing was deployed.");
    expect((await deployLog(repoDir))).toHaveLength(1);
  }, 30_000);

  it("says the deploy ran when only its log can't be written", async () => {
    const { repoDir, recipe } = deployProject(`${node} -e "console.log('shipped')"`);
    // A folder where the log should go makes every write fail.
    mkdirSync(join(repoDir, ".ai-connectors", "local", "deploys.json"), { recursive: true });
    const info = await deployInfo(repoDir, recipe);
    const res = await runDeploy(repoDir, recipe, { command: info.command!, head: info.head });
    expect(res.ok).toBe(true);
    expect(res.output).toContain("shipped");
    expect(deploySummary(res)).toMatch(/^Deployed main at .*\. It ran, but I couldn't save it to the deploy log: /);
  }, 30_000);
});
