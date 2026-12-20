import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyQuick, memoryCommand, runCommand } from "../src/cli/commands.js";
import { END, START, syncAgentFiles, upsertBlock } from "../src/core/agentfiles.js";
import { Brain } from "../src/core/brain.js";
import { defaultRecipe, RecipeError } from "../src/core/recipe.js";
import { FakeAgent, ok, review, tempGitRepo, work } from "./helpers.js";

const brainOf = (dir: string) => new Brain(dir, defaultRecipe().brain);
const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");

describe("shared memory in AGENTS.md and CLAUDE.md", () => {
  it("replaces only its own section and leaves your text alone", () => {
    const first = upsertBlock("# Mine\n\nKeep this.\n", `${START}\nold\n${END}`);
    expect(first).toBe(`# Mine\n\nKeep this.\n\n${START}\nold\n${END}\n`);
    const second = upsertBlock(first + "\nAfter.\n", `${START}\nnew\n${END}`);
    expect(second).toContain("Keep this.");
    expect(second).toContain("new");
    expect(second).not.toContain("old");
    expect(second).toContain("After.");
  });

  it("writes the memory into AGENTS.md, makes CLAUDE.md import it, and does nothing when nothing changed", async () => {
    const dir = tempGitRepo();
    const brain = brainOf(dir);
    await brain.ensure();
    await brain.remember("rule", "Use pnpm, not npm", "you");
    const first = await syncAgentFiles(dir, brain);
    expect(first.changed.sort()).toEqual(["AGENTS.md", "CLAUDE.md"]);
    expect(read(dir, "CLAUDE.md")).toBe("@AGENTS.md\n");
    const agents = read(dir, "AGENTS.md");
    expect(agents).toContain("- Use pnpm, not npm (you, ");
    expect(agents).toContain("`.ai-connectors/brain/AI Office`");
    expect(agents).toContain('ai-connectors memory add "<one line>" --from claude');
    expect(agents).not.toContain("add your first convention");
    const again = await syncAgentFiles(dir, brain);
    expect(again.changed).toEqual([]);
  });

  it("adds the memory to a CLAUDE.md that doesn't import AGENTS.md", async () => {
    const dir = tempGitRepo();
    writeFileSync(join(dir, "CLAUDE.md"), "# Claude only\n");
    const brain = brainOf(dir);
    await brain.ensure();
    await syncAgentFiles(dir, brain);
    expect(read(dir, "CLAUDE.md")).toMatch(/^# Claude only\n\n<!-- ai-connectors:memory start -->/);
  });
});

describe("lessons", () => {
  it("saves a lesson once, as one tidy line", async () => {
    const dir = tempGitRepo();
    const brain = brainOf(dir);
    expect(await brain.remember("lesson", "  - The auth tests need\nREDIS_URL set ", "claude")).toEqual(["The auth tests need REDIS_URL set"]);
    expect(await brain.remember("lesson", "the auth tests need REDIS_URL set", "codex")).toEqual([]);
    const notes = await brain.memoryNotes(10_000);
    expect(notes).toContain("### Lessons\n- The auth tests need REDIS_URL set (claude, ");
  });

  it("keeps what an agent learned, shows it in the log and AGENTS.md, and gives it to the next run", async () => {
    const dir = tempGitRepo();
    const claude = new FakeAgent("claude").then(
      ok(work({ plan: "Plan" })),
      ok({ ...review(), lessons: ["Run npm run lint before tests"] }),
      ok(work({ plan: "Plan 2" })),
      ok(review()),
    );
    const codex = new FakeAgent("codex").then(
      ok(review()),
      ok(work({ lessons: ["Migrations live in db/migrate"] })),
      ok(review()),
      ok(work()),
    );
    const out: string[] = [];
    const first = await runCommand(dir, "Add a thing", { adapters: { claude, codex } }, (l) => out.push(l));
    expect(first.status).toBe("done");
    const log = out.join("\n");
    expect(log).toContain('Codex saved a lesson to shared memory: "Migrations live in db/migrate"');
    expect(log).toContain('Claude saved a lesson to shared memory: "Run npm run lint before tests"');
    expect(log).toContain("Shared memory copied into AGENTS.md and CLAUDE.md.");
    expect(read(dir, "AGENTS.md")).toContain("- Migrations live in db/migrate (codex, ");

    await runCommand(dir, "Add another thing", { adapters: { claude, codex } }, () => undefined);
    // The planner works in the project, whose CLAUDE.md (through AGENTS.md) holds today's memory, so the
    // notes aren't sent a second time in the prompt: it points there instead.
    const plan = claude.calls[2]!;
    expect(plan.cwd).toBe(dir);
    expect(plan.prompt).toContain("memory notes (rules and lessons) are in CLAUDE.md");
    expect(plan.prompt).not.toContain("Migrations live in db/migrate");
    expect(read(dir, "AGENTS.md")).toContain("Run npm run lint before tests");
    expect(plan.prompt).toContain("lessons go into the project's shared memory");
  });

  it("still sends the notes when the agent's folder has an older copy, like a branch made before a lesson", async () => {
    const dir = tempGitRepo();
    const claude = new FakeAgent("claude").then(ok(work({ plan: "Plan" })), ok(review()));
    const codex = new FakeAgent("codex").then(ok(review()), ok(work({ lessons: ["Migrations live in db/migrate"] })));
    await runCommand(dir, "Add a thing", { adapters: { claude, codex } }, () => undefined);
    // The build of the next run works on a branch copy made from the last commit, which has no AGENTS.md.
    claude.then(ok(work({ plan: "Plan 2" })), ok(review()));
    codex.then(ok(review()), ok(work()));
    await runCommand(dir, "Add another thing", { adapters: { claude, codex } }, () => undefined);
    const build = codex.calls[3]!;
    expect(build.cwd).not.toBe(dir);
    expect(build.prompt).toContain("Migrations live in db/migrate");
  });

  it("leaves AGENTS.md alone when agentFiles is off", async () => {
    const dir = tempGitRepo();
    writeFileSync(join(dir, "ai-connectors.yaml"), "phases:\n  - { name: build, kind: build, author: codex }\nbrain: { agentFiles: false }\n");
    const codex = new FakeAgent("codex").then(ok(work({ lessons: ["Something"] })));
    await runCommand(dir, "Do it", { adapters: { claude: new FakeAgent("claude"), codex } }, () => undefined);
    expect(() => read(dir, "AGENTS.md")).toThrow();
  });
});

describe("memory command", () => {
  it("adds lessons and rules, shows them, and refuses an unknown sender", async () => {
    const dir = tempGitRepo();
    const out: string[] = [];
    await memoryCommand(dir, "add", ["Use", "pnpm"], { rule: true }, (l) => out.push(l));
    await memoryCommand(dir, "add", ["Seed data is in fixtures/"], { from: "codex" }, (l) => out.push(l));
    await memoryCommand(dir, "add", ["use pnpm"], { rule: true }, (l) => out.push(l));
    expect(out).toEqual([
      "Saved to Memory/Conventions.md.",
      "Copied the shared memory into AGENTS.md and CLAUDE.md.",
      "Saved to Memory/Lessons.md.",
      "Copied the shared memory into AGENTS.md.",
      "That's already in shared memory.",
    ]);
    const shown: string[] = [];
    await memoryCommand(dir, undefined, [], {}, (l) => shown.push(l));
    expect(shown.join("\n")).toContain("- Seed data is in fixtures/ (codex, ");
    await expect(memoryCommand(dir, "add", ["x"], { from: "gemini" }, () => undefined)).rejects.toThrow(RecipeError);
    const synced: string[] = [];
    await memoryCommand(dir, "sync", [], {}, (l) => synced.push(l));
    expect(synced).toEqual(["AGENTS.md already has the current memory."]);
  });
});

describe("quick asks", () => {
  it("turns the recipe into one build and one review by the other side", () => {
    const r = defaultRecipe();
    applyQuick(r, { quick: true, by: "Claude" });
    expect(r.phases).toEqual([{ name: "quick", kind: "build", author: "claude", reviewer: "codex", maxRounds: 1, worktree: true }]);
    const solo = defaultRecipe();
    applyQuick(solo, { quick: true, review: false, here: true });
    expect(solo.phases[0]).toMatchObject({ author: "codex", reviewer: null, worktree: false });
    expect(() => applyQuick(defaultRecipe(), { by: "claude" })).toThrow(/only work with --quick/);
    expect(() => applyQuick(defaultRecipe(), { quick: true, by: "gemini" })).toThrow(RecipeError);
  });

  it("does the task with no plan step, then one review", async () => {
    const dir = tempGitRepo();
    const claude = new FakeAgent("claude").then(ok(work({ summary: "Fixed the typo." })));
    const codex = new FakeAgent("codex").then(ok(review()));
    const state = await runCommand(dir, "Fix the typo", { quick: true, by: "claude", adapters: { claude, codex } }, () => undefined);
    expect(state.status).toBe("done");
    expect(claude.calls).toHaveLength(1);
    expect(claude.calls[0]!.prompt).toContain("do the task directly");
    expect(codex.calls).toHaveLength(1);
    expect(codex.calls[0]!.prompt).toContain("review the code changes");
  });

  it("can skip the review and work in this checkout", async () => {
    const dir = tempGitRepo();
    const codex = new FakeAgent("codex").then(ok(work()));
    const state = await runCommand(dir, "Bump the version", { quick: true, review: false, here: true, adapters: { claude: new FakeAgent("claude"), codex } }, () => undefined);
    expect(state.status).toBe("done");
    expect(state.worktree).toBeNull();
    expect(codex.calls[0]!.cwd).toBe(dir);
  });
});
