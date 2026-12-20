import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentFilesCurrent, syncAgentFiles } from "../src/core/agentfiles.js";
import { Brain } from "../src/core/brain.js";
import { defaultRecipe } from "../src/core/recipe.js";
import { tempGitRepo } from "./helpers.js";

async function brainWith(lessons: number, budget: number) {
  const dir = tempGitRepo();
  const settings = { ...defaultRecipe().brain, memoryBudget: budget };
  const brain = new Brain(dir, settings);
  await brain.ensure();
  writeFileSync(join(brain.baseDir, "Memory", "Conventions.md"), "# Conventions\n\n- Use pnpm, never npm\n- Tabs for indentation\n");
  const lines = Array.from({ length: lessons }, (_, i) => `- Lesson number ${i + 1}: something the team learned the hard way, with some detail`);
  writeFileSync(join(brain.baseDir, "Memory", "Lessons.md"), `# Lessons\n\n${lines.join("\n")}\n`);
  return { dir, brain };
}

describe("memory that grows past its budget", () => {
  it("keeps every rule and the newest lessons, and drops the oldest ones first", async () => {
    const { brain } = await brainWith(200, 3000);
    const text = await brain.readMemory();
    expect(text.length).toBeLessThanOrEqual(3000);
    expect(text).toContain("Use pnpm, never npm");
    expect(text).toContain("Tabs for indentation");
    expect(text).toContain("Lesson number 200:");
    expect(text).not.toContain("Lesson number 1:");
    expect(text).toMatch(/\d+ older lines left out to fit/);
    const size = await brain.memorySize();
    expect(size.chars).toBeGreaterThan(size.budget);
  });

  it("leaves the notes out on request, keeping the decisions", async () => {
    const { brain } = await brainWith(3, 12000);
    writeFileSync(join(brain.baseDir, "Decisions.md"), "# Decisions\n\n- Use Postgres for the queue (claude)\n");
    const text = await brain.readMemory({ notes: false });
    expect(text).not.toContain("Use pnpm");
    expect(text).toContain("Use Postgres for the queue");
  });
});

describe("whether an agent's own instructions file already has the memory", () => {
  it("says yes for the project after a sync, and no for a folder with an older copy", async () => {
    const { dir, brain } = await brainWith(3, 12000);
    await syncAgentFiles(dir, brain);
    expect(await agentFilesCurrent(dir, dir, brain, "codex")).toBe(true);
    expect(await agentFilesCurrent(dir, dir, brain, "claude")).toBe(true);
    const branch = join(dir, "elsewhere");
    mkdirSync(branch);
    expect(await agentFilesCurrent(branch, dir, brain, "codex")).toBe(false);
    writeFileSync(join(brain.baseDir, "Memory", "Lessons.md"), "# Lessons\n\n- A brand new lesson\n");
    expect(await agentFilesCurrent(dir, dir, brain, "codex")).toBe(false);
  });
});
