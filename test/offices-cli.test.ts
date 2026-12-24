import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { chatCommand, initCommand, officesCommand, runCommand, teamCommand } from "../src/cli/commands.js";
import { RunStore } from "../src/core/store.js";
import { loadRecipe } from "../src/core/recipe.js";
import { FakeAgent, ok, review, tempGitRepo, work } from "./helpers.js";

async function project() {
  const dir = tempGitRepo();
  await initCommand(dir, { classic: true }, () => {});
  return dir;
}

async function withSocial() {
  const dir = await project();
  await officesCommand(dir, "add", ["social"], { name: "Social media" }, () => {});
  return dir;
}

describe("offices command", () => {
  it("adds an office, writing the main office first and turning the team on from the current agents", async () => {
    const dir = await project();
    const out: string[] = [];
    await officesCommand(dir, "add", ["social"], { name: "Social media", purpose: "Posts" }, (l) => out.push(l));
    const r = await loadRecipe(dir);
    expect(r.offices.map((o) => [o.id, o.flow])).toEqual([["dev", "development"], ["social", "simple"]]);
    expect(r.offices[1]!.purpose).toBe("Posts");
    expect(r.team).not.toBeNull();
    expect(readFileSync(join(dir, "ai-connectors.yaml"), "utf8")).toMatch(/offices:/);
  });

  it("refuses a duplicate office and a missing name", async () => {
    const dir = await withSocial();
    await expect(officesCommand(dir, "add", ["social"], { name: "Again" }, () => {})).rejects.toThrow(/social/);
    await expect(officesCommand(dir, "add", ["ops"], {}, () => {})).rejects.toThrow(/--name/);
  });

  it("puts a new member in an office, lists it there, and moves it to the main office when the office goes", async () => {
    const dir = await withSocial();
    await teamCommand(dir, "add", ["Mia"], { as: "fullstack", cli: "claude", office: "social" }, () => {});
    expect((await loadRecipe(dir)).team!.members.find((m) => m.name === "Mia")!.office).toBe("social");

    const out: string[] = [];
    await officesCommand(dir, "list", [], {}, (l) => out.push(l));
    expect(out.find((l) => l.startsWith("social"))).toMatch(/Social media.*simple.*Mia/);
    expect(out.find((l) => l.startsWith("dev"))).not.toMatch(/Mia/);

    await expect(officesCommand(dir, "remove", ["dev"], {}, () => {})).rejects.toThrow(/main office/);
    const moved: string[] = [];
    await officesCommand(dir, "remove", ["social"], {}, (l) => moved.push(l));
    expect(moved.join("\n")).toMatch(/Mia/);
    const r = await loadRecipe(dir);
    expect(r.offices.map((o) => o.id)).toEqual(["dev"]);
    expect(r.team!.members.find((m) => m.name === "Mia")!.office).toBeUndefined();
  });

  it("rejects an unknown office on team add, run and chat with the list of offices", async () => {
    const dir = await withSocial();
    const msg = /No office called nope\. Offices: dev, social\./;
    await expect(teamCommand(dir, "add", ["Mia"], { as: "fullstack", cli: "claude", office: "nope" }, () => {})).rejects.toThrow(msg);
    const adapters = { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") };
    await expect(runCommand(dir, "x", { office: "nope", adapters }, () => {})).rejects.toThrow(msg);
    await expect(chatCommand(dir, "hello", { office: "nope", adapters }, () => {})).rejects.toThrow(msg);
    expect(adapters.claude.calls).toHaveLength(0);
  });

  it("keeps --max-rounds for a simple office, and leaves a no-office quick ask to the main office's members", async () => {
    const dir = await withSocial();
    await teamCommand(dir, "add", ["Mia"], { as: "fullstack", cli: "codex", office: "social", yes: true }, () => {});
    // Social is the only office with someone who codes.
    for (const n of ["Claude", "Codex"]) await teamCommand(dir, "remove", [n], { yes: true }, () => {});
    const codex = new FakeAgent("codex");
    const claude = new FakeAgent("claude");
    await expect(runCommand(dir, "Fix the typo", { quick: true, adapters: { claude, codex } }, () => {})).rejects.toThrow();
    expect(codex.calls).toHaveLength(0);
  });

  it("runs a quick ask in a simple office, reaching its member", async () => {
    const dir = await withSocial();
    await teamCommand(dir, "add", ["Mia"], { as: "fullstack", cli: "claude", office: "social" }, () => {});
    const claude = new FakeAgent("claude");
    for (let i = 0; i < 4; i++) claude.then((req) => ("findings" in ((req.schema.properties as object) ?? {}) ? ok(review()) : ok(work())));
    const codex = new FakeAgent("codex");
    const state = await runCommand(dir, "Write a post", { office: "social", quick: true, adapters: { claude, codex } }, () => {});
    expect(state.status).toBe("done");
    expect(state.office).toBe("social");
    expect(claude.calls.length).toBeGreaterThan(0);
    expect(codex.calls).toHaveLength(0);
  });

  it("checks an office id, duplicates and the office cap before saving, in plain words", async () => {
    const dir = await withSocial();
    await expect(officesCommand(dir, "add", ["Social Media"], { name: "Bad" }, () => {})).rejects.toThrow(/^Office ids use lowercase letters, numbers and dashes, like social\.$/);
    await expect(officesCommand(dir, "add", ["9lives"], { name: "Bad" }, () => {})).rejects.toThrow(/^Office ids use lowercase letters, numbers and dashes, like social\.$/);
    await expect(officesCommand(dir, "add", ["social"], { name: "Again" }, () => {})).rejects.toThrow(/^There is already an office called social\.$/);
    for (const id of ["a1", "a2", "a3", "a4", "a5", "a6"]) await officesCommand(dir, "add", [id], { name: id.toUpperCase() }, () => {});
    await expect(officesCommand(dir, "add", ["a7"], { name: "A7" }, () => {})).rejects.toThrow(/^You can have up to 8 offices\.$/);
    expect((await loadRecipe(dir)).offices).toHaveLength(8);
  });

  it("applies --max-rounds to a simple office's steps", async () => {
    const dir = await withSocial();
    const claude = new FakeAgent("claude");
    for (let i = 0; i < 6; i++) claude.then((req) => ("findings" in ((req.schema.properties as object) ?? {}) ? ok(review()) : ok(work({ plan: "1. Post" }))));
    await teamCommand(dir, "add", ["Mia"], { as: "fullstack", cli: "claude", office: "social" }, () => {});
    const state = await runCommand(dir, "Write a post", { office: "social", maxRounds: 3, adapters: { claude, codex: new FakeAgent("codex") } }, () => {});
    expect(state.recipe.phases.every((p) => p.maxRounds === 3)).toBe(true);
    expect((await new RunStore(dir).load(state.id)).office).toBe("social");
  });
});

describe("--in and --office on the command line", () => {
  const cli = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));
  it("sends work to an office with --in, and fails with the list when it is unknown", async () => {
    const dir = await withSocial();
    const res = spawnSync(process.execPath, [cli, "run", "--in", "nope", "x"], { cwd: dir, encoding: "utf8" });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("No office called nope. Offices: dev, social.");
    const chat = spawnSync(process.execPath, [cli, "chat", "--in", "nope"], { cwd: dir, encoding: "utf8", input: "hello\nexit\n" });
    expect(chat.status).toBe(1);
    expect(chat.stderr.match(/No office called/g)).toHaveLength(1);
  });

  it("still treats --office on run and ask as the switch that opens the view", () => {
    const help = execFileSync(process.execPath, [cli, "run", "--help"], { encoding: "utf8" });
    expect(help).toMatch(/--office\s+Open the AI Office view/);
    expect(help).toMatch(/--in <office>/);
    expect(execFileSync(process.execPath, [cli, "ask", "--help"], { encoding: "utf8" })).toMatch(/--office\s+Open the AI Office view/);
  });
});
