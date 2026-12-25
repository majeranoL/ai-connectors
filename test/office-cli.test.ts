import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { doctorCommand, initCommand, runCommand, statusCommand } from "../src/cli/commands.js";
import { startOffice, type OfficeServer } from "../src/office/server.js";
import { FakeAgent, ok, review, tempGitRepo, work } from "./helpers.js";

let office: OfficeServer | undefined;
afterEach(async () => {
  await office?.close();
  office = undefined;
});

function agents() {
  const claude = new FakeAgent("claude").then(ok(work({ plan: "Plan" })), ok(review()));
  const codex = new FakeAgent("codex").then(ok(review()), ok(work({ summary: "Built <b>it</b>" })));
  return { claude, codex };
}

describe("cli", () => {
  it("init writes a recipe, one shared instruction file and the brain", async () => {
    const dir = tempGitRepo();
    const out: string[] = [];
    await initCommand(dir, {}, (l) => out.push(l));
    expect(readFileSync(join(dir, "ai-connectors.yaml"), "utf8")).toContain("author: claude");
    expect(readFileSync(join(dir, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
    expect(existsSync(join(dir, "AGENTS.md"))).toBe(true);
    expect(existsSync(join(dir, ".ai-connectors", "brain", "AI Office", "Memory", "Conventions.md"))).toBe(true);
    expect(out.join("\n")).toContain("as a vault in Obsidian");
  });

  it("init keeps your own CLAUDE.md text, adds the shared memory to it, and says how to share it", async () => {
    const dir = tempGitRepo();
    writeFileSync(join(dir, "CLAUDE.md"), "# My rules\n");
    const out: string[] = [];
    await initCommand(dir, { vault: "~/Notes" }, (l) => out.push(l));
    const claude = readFileSync(join(dir, "CLAUDE.md"), "utf8");
    expect(claude.startsWith("# My rules\n")).toBe(true);
    expect(claude).toContain("<!-- ai-connectors:memory start -->");
    expect(claude).toContain(`\`~/Notes/AI Office/${basename(dir)}\``);
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toContain("## Shared memory");
    expect(out.join("\n")).toContain("move the shared instructions from CLAUDE.md into AGENTS.md");
    expect(readFileSync(join(dir, "ai-connectors.yaml"), "utf8")).toContain("vault: ~/Notes");
  });

  it("run prints the hand-offs and status lists the run", async () => {
    const dir = tempGitRepo();
    const out: string[] = [];
    const state = await runCommand(dir, "Add a thing", { adapters: agents() }, (l) => out.push(l));
    expect(state.status).toBe("done");
    const text = out.join("\n");
    expect(text).toContain("> Claude is working on plan...");
    expect(text).toContain("baton: Claude -> Codex");
    expect(text).toContain("Done.");

    const list: string[] = [];
    await statusCommand(dir, undefined, (l) => list.push(l));
    expect(list[0]).toContain("done");
    expect(list[0]).toContain("Add a thing");
  });

  it("doctor reports both agents", async () => {
    const dir = tempGitRepo();
    const out: string[] = [];
    const okAll = await doctorCommand(dir, (l) => out.push(l), agents());
    expect(okAll).toBe(true);
    expect(out.some((l) => l.startsWith("ok   claude fake-claude"))).toBe(true);
    expect(out.some((l) => l.startsWith("ok   git repository"))).toBe(true);
  });
});

describe("office", () => {
  it("serves the page and the run data on localhost", async () => {
    const dir = tempGitRepo();
    const state = await runCommand(dir, "Add a thing", { adapters: agents() }, () => {});
    office = await startOffice(dir, 0);
    expect(office.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const page = await (await fetch(office.url)).text();
    expect(page).toContain("<title>ai-connectors · AI Office</title>");

    const runs = (await (await fetch(`${office.url}/api/runs`)).json()) as Array<{ id: string; status: string }>;
    expect(runs).toEqual([expect.objectContaining({ id: state.id, status: "done" })]);

    const detail = (await (await fetch(`${office.url}/api/runs/${state.id}`)).json()) as { state: { task: string }; events: unknown[] };
    expect(detail.state.task).toBe("Add a thing");
    expect(detail.events.length).toBeGreaterThan(4);

    expect((await fetch(`${office.url}/api/runs/..%2F..%2Fetc`)).status).toBe(400);
    expect((await fetch(`${office.url}/api/runs/nope`)).status).toBe(404);
    expect((await fetch(`${office.url}/api/runs`, { method: "POST" })).status).toBe(405);
  });
});
