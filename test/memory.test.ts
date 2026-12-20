import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { initCommand, memoryCommand } from "../src/cli/commands.js";
import { Brain } from "../src/core/brain.js";
import { chatTurn, rememberRequest } from "../src/core/chat.js";
import { disagreements, OUTSIDE, queryWords, stances, stripSource, undoText } from "../src/core/memory.js";
import { defaultRecipe } from "../src/core/recipe.js";
import { OFFICE_PAGE } from "../src/office/page.js";
import { OFFICE_SCENE } from "../src/office/scene.js";
import { FakeAgent, tempDir, tempGitRepo } from "./helpers.js";

function brainIn(dir = tempDir()) {
  return new Brain(dir, defaultRecipe().brain);
}
const lessons = (b: Brain) => readFileSync(join(b.baseDir, "Memory", "Lessons.md"), "utf8");

describe("notes that disagree", () => {
  it("reads what a line says yes or no to", () => {
    expect(stances("- Use pnpm, not npm (you, 2026-12-16)")).toEqual({ yes: ["pnpm"], no: ["npm"] });
    expect(stances("Don't use lodash in new code")).toEqual({ yes: [], no: ["lodash"] });
    expect(stances("Never run the e2e tests on CI")).toEqual({ yes: [], no: ["e2e"] });
    expect(stances("Prefer vitest over jest")).toEqual({ yes: ["vitest"], no: ["jest"] });
    expect(stances("Run npm test before you push")).toEqual({ yes: ["npm"], no: [] });
    expect(stances("The staging server is slow on Mondays")).toEqual({ yes: [], no: [] });
  });

  it("pairs a yes with a no about the same thing, and leaves unrelated lines alone", () => {
    const found = disagreements([
      { file: "Conventions.md", text: "- Use pnpm, not npm" },
      { file: "Lessons.md", text: "- Run npm test before you push (claude, [[ai-office/Runs/r1/Baton|r1]])" },
      { file: "Conventions.md", text: "- Don't use tabs" },
      { file: "Lessons.md", text: "- Use 2 spaces for indents" },
    ]);
    expect(found).toHaveLength(1);
    expect(found[0]!.about).toBe("npm");
    expect(found[0]!.yes.file).toBe("Lessons.md");
    expect(found[0]!.no.text).toContain("not npm");
    expect(stripSource(found[0]!.yes.text)).toBe("Run npm test before you push");
  });
});

describe("memory history and undo", () => {
  it("records who added what, and undoes one change while keeping later ones", async () => {
    const b = brainIn();
    await b.remember("lesson", "The staging server is slow on Mondays", "you");
    await b.remember("lesson", "Auth tests need REDIS_URL", "claude");
    await b.remember("rule", "Use pnpm, not npm", "you");
    const h = await b.history();
    expect(h.map((c) => [c.id, c.who, c.file])).toEqual([
      [3, "you", "Conventions.md"],
      [2, "claude", "Lessons.md"],
      [1, "you", "Lessons.md"],
    ]);
    expect(h[1]!.what).toBe('Added a lesson: "Auth tests need REDIS_URL"');

    const undo = await b.undo(1);
    expect(undo.undoOf).toBe(1);
    expect(undo.what).toBe('Undid #1: Added a lesson: "The staging server is slow on Mondays"');
    expect(lessons(b)).not.toContain("staging server");
    expect(lessons(b)).toContain("Auth tests need REDIS_URL");
    await expect(b.undo(1)).rejects.toThrow("already undone");
    expect((await b.history()).find((c) => c.id === 1)!.undone).toBe(true);

    // The undo is a change too, so it can be undone.
    await b.undo(undo.id);
    expect(lessons(b)).toContain("The staging server is slow on Mondays");
    expect(lessons(b)).toContain("Auth tests need REDIS_URL");
    await expect(b.undo(99)).rejects.toThrow("no memory change #99");
  });

  it("notices an edit made outside ai-connectors and records it on its own", async () => {
    const b = brainIn();
    await b.remember("lesson", "First lesson", "you");
    const file = join(b.baseDir, "Memory", "Lessons.md");
    writeFileSync(file, readFileSync(file, "utf8") + "- Typed in Obsidian\n");
    await b.remember("lesson", "Second lesson", "codex");
    const h = await b.history();
    expect(h.map((c) => c.who)).toEqual(["codex", OUTSIDE, "you"]);
    expect(h[1]!.what).toBe("Edited Lessons (added 1 line)");
    await b.undo(h[1]!.id);
    expect(lessons(b)).not.toContain("Typed in Obsidian");
    expect(lessons(b)).toContain("Second lesson");
  });

  it("undoes a new note by removing it, and says when later edits already took a change back", async () => {
    const b = brainIn();
    await b.ensure();
    const made = await b.writeMemoryFile("Stack.md", "# Stack\n\n- Postgres 16\n", "you");
    expect(made!.what).toBe("Created Stack");
    await b.undo(made!.id);
    expect(existsSync(join(b.baseDir, "Memory", "Stack.md"))).toBe(false);

    await b.remember("lesson", "Gone soon", "you");
    const id = (await b.history())[0]!.id;
    const file = join(b.baseDir, "Memory", "Lessons.md");
    writeFileSync(file, readFileSync(file, "utf8").replace(/- Gone soon.*\n/, ""));
    await expect(b.undo(id)).rejects.toThrow("Nothing to undo");
  });

  it("puts a removed line back where it was", () => {
    const change = { id: 1, at: "", file: "A.md", who: "you", what: "", before: "# A\n- one\n- two\n- three\n", after: "# A\n- one\n- three\n" };
    expect(undoText(change, "# A\n- one\n- three\n- four\n")).toBe("# A\n- one\n- two\n- three\n- four\n");
    expect(undoText(change, change.after)).toBe(change.before);
  });
});

describe("memory search", () => {
  it("finds lines across memory, decisions, runs and conversations, memory first", async () => {
    const b = brainIn();
    await b.remember("lesson", "Auth tests need REDIS_URL set", "claude");
    writeFileSync(join(b.baseDir, "Decisions.md"), "---\ntags: [x]\n---\n\n# Decisions\n\n- Keep the auth tests in one folder (codex)\n");
    const steps = join(b.baseDir, "Runs", "r1", "Steps");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(steps, { recursive: true });
    writeFileSync(join(steps, "01 plan author (claude).md"), "# plan\n\nThe auth tests are flaky on Windows.\n");
    mkdirSync(join(b.baseDir, "Conversations"), { recursive: true });
    writeFileSync(join(b.baseDir, "Conversations", "c1.md"), "**You:** why do the auth tests fail?\n");

    const { hits, total } = await b.search("auth tests");
    expect(total).toBe(4);
    expect(hits.map((h) => h.kind)).toEqual(["memory", "decision", "run", "conversation"]);
    expect(hits[0]!.file).toBe("Memory/Lessons.md");
    expect(hits[1]).toMatchObject({ file: "Decisions.md", line: 7 });
    expect(hits[2]!.file).toBe("Runs/r1/Steps/01 plan author (claude).md");
    expect((await b.search("redis windows")).hits).toHaveLength(0);
    expect(queryWords('"auth tests" Windows')).toEqual(["auth tests", "windows"]);
  });

  it("tells the agents when notes disagree", async () => {
    const b = brainIn();
    await b.remember("rule", "Use pnpm, not npm", "you");
    await b.remember("lesson", "Run npm test before you push", "claude");
    const mem = await b.readMemory();
    expect(mem).toContain("### Notes that may disagree");
    expect(mem).toContain('About npm: "Run npm test before you push" (Lessons) and "Use pnpm, not npm" (Conventions).');
  });
});

describe("memory from the terminal and the chat", () => {
  it("searches, lists history and undoes from the memory command", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, {}, () => {});
    const out: string[] = [];
    const say = (l: string) => out.push(l);
    await memoryCommand(dir, "add", ["Use pnpm, not npm"], { rule: true }, say);
    await memoryCommand(dir, "add", ["Run npm test before you push"], { from: "claude" }, say);
    expect(out.join("\n")).toContain("! It may disagree with another note. About npm:");

    out.length = 0;
    await memoryCommand(dir, "search", ["npm", "test"], {}, say);
    expect(out[0]).toBe('1 line mentions "npm test":');
    expect(out[1]).toContain("Memory/Lessons.md:");

    out.length = 0;
    await memoryCommand(dir, "history", [], {}, say);
    expect(out[0]).toMatch(/^ {2}#2 .* claude: Added a lesson: "Run npm test before you push"$/);

    out.length = 0;
    await memoryCommand(dir, "undo", ["#2"], {}, say);
    expect(out[0]).toBe('Undid #2: Added a lesson: "Run npm test before you push".');
    out.length = 0;
    await memoryCommand(dir, "show", [], {}, say);
    expect(out.join("\n")).not.toContain("may disagree");
    await expect(memoryCommand(dir, "undo", ["2"], {}, say)).rejects.toThrow("already undone");
    await expect(memoryCommand(dir, "undo", [], {}, say)).rejects.toThrow("Say which change to undo");
  });

  it("warns in the chat when a new note disagrees, and takes it back on forget that", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, {}, () => {});
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    const opts = { repoDir: dir, recipe: defaultRecipe(), adapters: { claude, codex } };
    expect(rememberRequest("forget that")).toEqual({ kind: "forget", text: "" });
    expect(rememberRequest("/forget")).toEqual({ kind: "forget", text: "" });
    expect(rememberRequest("forget that we use Redis?")).toBeNull();

    const first = await chatTurn("make it a rule that we use pnpm, not npm", opts);
    const second = await chatTurn("remember that you should run npm test before every push", { ...opts, conversation: first.conversation.id });
    expect(second.reply.text).toContain('It may disagree with "We use pnpm, not npm" in Conventions');
    const back = await chatTurn("forget that", { ...opts, conversation: first.conversation.id });
    expect(back.reply.text).toBe(
      'Took back the newest memory change: Added a lesson: "You should run npm test before every push". The rest of the memory is as it was.',
    );
    expect(back.route).toBeNull();
    expect(claude.calls).toHaveLength(0);
    expect(codex.calls).toHaveLength(0);
    const b = new Brain(dir, defaultRecipe().brain);
    expect(lessons(b)).not.toContain("npm test");
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).not.toContain("npm test before every push");
  });
});

describe("one desk per team member in the office", () => {
  type Seat = { a: string; x: number; dz: number; hw: number };
  function scene() {
    const root: { OfficeScene?: { setDesign: (d: object) => unknown; layout: (agents: object) => Record<string, Seat>; draw: (...a: unknown[]) => unknown; newAnim: () => object; DEF: object } } = {};
    new Function("window", OFFICE_SCENE)(root);
    return root.OfficeScene!;
  }
  // A desk's footprint on the floor, chair included.
  const box = (s: Seat) => ({ x0: s.x - s.hw, x1: s.x + s.hw, z0: -3.86 + s.dz, z1: -2.1 + s.dz });
  const overlap = (p: ReturnType<typeof box>, q: ReturnType<typeof box>) => p.x0 < q.x1 && q.x0 < p.x1 && p.z0 < q.z1 && q.z0 < p.z1;

  it("keeps the old helper desks where they were", () => {
    const seats = scene().layout({ claude: {}, codex: {}, "claude#2": {}, "codex#2": {}, "claude#3": {}, "codex#3": {} });
    expect(seats["claude#2"]).toMatchObject({ x: -1.2, dz: 0 });
    expect(seats["codex#3"]).toMatchObject({ x: 3.6, dz: 4.3 });
  });

  it("seats twelve members without desks overlapping each other, the brain or the walls", () => {
    for (const split of [6, 9, 11]) {
      const agents: Record<string, object> = { claude: {}, codex: {} };
      for (let n = 2; n <= split; n++) agents[`claude#${n}`] = {};
      for (let n = 2; n <= 12 - split + (split === 11 ? 0 : 0); n++) agents[`codex#${n}`] = {};
      const office = scene();
      office.setDesign({ room: "cozy" });
      const seats = office.layout(agents);
      const ids = Object.keys(seats);
      expect(ids.length).toBe(Math.min(12, Object.keys(agents).length));
      for (let i = 0; i < ids.length; i++) {
        const p = box(seats[ids[i]!]!);
        expect(p.x0).toBeGreaterThanOrEqual(-5.8);
        expect(p.x1).toBeLessThanOrEqual(5.8);
        expect(p.z1).toBeLessThan(4.8);
        // The brain's pedestal: radius 0.8 around (0, 0.9).
        const nx = Math.max(p.x0, Math.min(0, p.x1)), nz = Math.max(p.z0, Math.min(0.9, p.z1));
        expect(Math.hypot(nx, nz - 0.9)).toBeGreaterThan(0.8);
        for (let j = i + 1; j < ids.length; j++) expect(overlap(p, box(seats[ids[j]!]!))).toBe(false);
      }
    }
  });

  it("draws a full team, and labels desks with roles", () => {
    const s = scene();
    const agents: Record<string, object> = { claude: { state: "working" }, codex: { state: "working" } };
    for (let n = 2; n <= 6; n++) agents[`claude#${n}`] = { state: n % 2 ? "working" : "waiting", role: "plans" };
    for (let n = 2; n <= 6; n++) agents[`codex#${n}`] = { state: "waiting", role: "reviews" };
    const fills = { n: 0 };
    const ctx = new Proxy({}, { get: (_t, k) => (k === "fill" ? () => fills.n++ : k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
    s.draw(ctx, 900, 600, { ...(s.DEF as object), zoom: 1, panX: 0, panY: 0 }, { agents, phases: [] }, 1, s.newAnim(), true);
    expect(fills.n).toBeGreaterThan(1500);
    expect(OFFICE_PAGE).toContain("leads planning");
    expect(OFFICE_PAGE).toContain("backup for ");
  });
});
