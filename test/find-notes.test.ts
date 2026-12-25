import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Brain } from "../src/core/brain.js";
import { wordScores } from "../src/core/find.js";
import { BrainSettings } from "../src/core/recipe.js";
import { tempDir } from "./helpers.js";

const brain = () => new Brain(tempDir(), BrainSettings.parse({}));
const report = (lessons: string[]) => ({ summary: "", plan: null, parts: null, decisions: [], filesChanged: [], tests: { command: null, passed: null }, openQuestions: [], next: "", lessons });
const learn = (b: Brain, ...lessons: string[]) => b.writeStep({ id: "r1", task: "t", repoDir: "/shop", baton: { step: 1, phase: "build", agent: "codex", round: 0 } } as any, "author", report(lessons));

describe("finding the notes for a task", () => {
  it("gets a note by its other words and by another ending, and leaves those words out of the prompt", async () => {
    const b = brain();
    await learn(b, "The login page checks the token in auth.guard.ts (also: sign in, access)", "Dues are billed on the 1st (also: association fees)");
    const found = await b.readMemory({ focus: "Fix the sign-in screen" });
    expect(found).toContain("- The login page checks the token in auth.guard.ts (codex");
    expect(found).not.toMatch(/Dues|also:/);
    expect(await b.readMemory({ focus: "Billing is wrong" })).toContain("Dues are billed");
    expect(await b.memoryNotes(6000)).not.toContain("also:");
  });

  it("knows a lesson it has, whatever other words come with it", async () => {
    const b = brain();
    expect(await learn(b, "Money is in centavos (also: peso)")).toHaveLength(1);
    expect(await learn(b, "Money is in centavos (also: amounts)")).toEqual([]);
  });

  it("shows the closest notes on the Memory page when no line has every word, with the line they are on", async () => {
    const b = brain();
    await learn(b, "Dues are billed on the 1st (also: association fees)");
    const { hits, total } = await b.search("unpaid association fee reminder");
    expect(total).toBe(1);
    const file = readFileSync(join(b.baseDir, "Memory", "Lessons.md"), "utf8").split("\n");
    expect([hits[0]!.file, file[hits[0]!.line - 1]]).toEqual(["Memory/Lessons.md", expect.stringContaining("Dues are billed")]);
    expect((await b.search("zebra")).hits).toEqual([]);
  });

  it("finds the right note among the first five for at least 23 of the 40 test questions", () => {
    const read = (f: string) => readFileSync(new URL(`./fixtures/memory-questions/${f}`, import.meta.url), "utf8").trim().split(/\r?\n/);
    const notes = read("notes.txt"), questions = read("questions.txt").map((l) => l.split("\t")[1]!);
    const right = questions.filter((q, i) => {
      const s = wordScores(notes, q);
      return s[i]! > 0 && s.filter((x) => x > s[i]!).length < 5;
    });
    expect(questions).toHaveLength(notes.length);
    expect(right.length).toBeGreaterThanOrEqual(23);
  });
});
