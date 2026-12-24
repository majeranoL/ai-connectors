import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { initCommand, skillsCommand, teamCommand } from "../src/cli/commands.js";
import { Brain } from "../src/core/brain.js";
import { defaultRecipe, parseRecipe, recipeToYaml, type Recipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { findSkills, skillsForPrompt, SKILL_BUDGET } from "../src/core/skills.js";
import { teamFromAgents } from "../src/core/team.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

function skill(root: string, folder: string, name: string | null, description: string, body: string) {
  mkdirSync(join(root, folder), { recursive: true });
  const front = name === null ? "" : `---\nname: ${name}\ndescription: "${description}"\n---\n`;
  writeFileSync(join(root, folder, "SKILL.md"), `${front}${body}\n`);
}

function recipe(change: (doc: any) => void): Recipe {
  const doc = parse(recipeToYaml(defaultRecipe()));
  change(doc);
  return parseRecipe(stringify(doc));
}

describe("skills", () => {
  it("finds Claude, Codex and shared skills in the project and the home folder, the project's first", () => {
    const repo = tempGitRepo();
    const home = tempDir();
    skill(join(repo, ".claude", "skills"), "db", "db-migrations", "Use for schema changes", "Write a migration and a rollback.");
    skill(join(home, ".claude", "skills"), "db-home", "db-migrations", "The home copy", "Home body");
    skill(join(home, ".codex", "skills"), "tests", "test-first", "Write the test before the code", "Red, green, refactor.");
    skill(join(home, ".agents", "skills"), "plain", null, "", "No frontmatter here.");
    mkdirSync(join(home, ".claude", "skills", "empty"), { recursive: true });

    const found = findSkills(repo, home);
    expect(found.map((s) => s.name)).toEqual(["db-migrations", "plain", "test-first"]);
    expect(found[0]!.description).toBe("Use for schema changes");
    expect(found[0]!.from).toMatch(/project/);
    expect(found[2]!.from).toMatch(/Codex/);
  });

  it("puts the picked skills' instructions in the prompt within a budget, and names the missing ones", () => {
    const home = tempDir();
    skill(join(home, ".claude", "skills"), "big", "big", "Long one", "x".repeat(SKILL_BUDGET + 500));
    skill(join(home, ".claude", "skills"), "small", "small", "Short one", "Do the small thing.");
    const all = findSkills(tempDir(), home);
    const { skills, missing } = skillsForPrompt(["small", "gone", "big"], all);
    expect(missing).toEqual(["gone"]);
    expect(skills[0]).toEqual({ name: "small", description: "Short one", body: "Do the small thing." });
    expect(skills[1]!.body).toContain("the rest is in");
    expect(skills[1]!.body.replace(join(home, ".claude", "skills", "big", "SKILL.md"), "").length).toBeLessThan(SKILL_BUDGET + 200);
  });

  it("finds skills Claude synced from your account: loose ones, and a plugin's in folders of their own", () => {
    const home = tempDir();
    skill(join(home, ".claude", "skills", "synced", "account-1"), "unslop", "unslop", "Use when changing screens", "Look at the page.");
    const plugin = join(home, ".claude", "plugins", "synced", "account-1", "plugin-id");
    skill(join(plugin, "skills", "engineering"), "tdd", "tdd", "Use for new logic", "Red, green.");
    skill(join(plugin, "skills"), "grill", "grill", "Use before a feature", "Ask.");
    mkdirSync(join(plugin, ".claude-plugin"));
    writeFileSync(join(plugin, ".claude-plugin", "plugin.json"), '{"name":"matts-skills"}');
    skill(join(home, ".claude", "plugins", "synced", "account-1", "no-manifest", "skills"), "plain", "plain", "", "Plain.");
    // What Claude keeps for itself isn't a plugin.
    skill(join(home, ".claude", "plugins", "synced", "account-1", ".staging", "skills"), "half", "half", "", "Half.");
    skill(join(home, ".claude", "plugins", "cache", "market", "tools", "1.0.0", "skills", "misc"), "deep", "deep", "", "Deep.");

    const found = findSkills(tempGitRepo(), home);
    expect(found.map((s) => [s.name, s.claudeName, s.from])).toEqual([
      ["deep", "tools:deep", "your Claude Code plugin tools"],
      ["grill", "matts-skills:grill", "your Claude Code plugin matts-skills"],
      ["plain", null, "a plugin synced from your Claude account"],
      ["tdd", "matts-skills:tdd", "your Claude Code plugin matts-skills"],
      ["unslop", null, "the skills synced from your Claude account"],
    ]);
  });

  it("tells the agent to read a cut skill whole before it starts, when the work fits it", () => {
    const home = tempDir();
    for (const n of ["one", "two", "three"]) skill(join(home, ".claude", "skills"), n, n, "Long", "x".repeat(4000));
    const { skills } = skillsForPrompt(["one", "two", "three"], findSkills(tempDir(), home), { each: 2500, total: 5100 });
    for (const s of skills) {
      expect(s.body).toContain(`read all of ${join(home, ".claude", "skills", s.name, "SKILL.md")} before you start`);
      expect(s.body).toMatch(/when the work fits this skill/i);
    }
    expect(skills[2]!.body).not.toContain("xxx");
  });

  it("keeps skills and what each agent or member does in ai-connectors.yaml", () => {
    const r = recipe((d) => {
      d.agents.claude.skills = ["db-migrations"];
      d.agents.claude.about = "Plans the database work.";
    });
    const back = parseRecipe(recipeToYaml(r));
    expect(back.agents.claude.skills).toEqual(["db-migrations"]);
    expect(back.agents.claude.about).toBe("Plans the database work.");
    expect(back.agents.codex.skills).toEqual([]);
    expect(back.agents.codex.about).toBeNull();
    // Starting a team from the agents carries them over to the lead members.
    const team = teamFromAgents(back);
    const lead = team.members.find((m) => m.cli === "claude")!;
    expect(lead.skills).toEqual(["db-migrations"]);
    expect(lead.about).toBe("Plans the database work.");
  });

  it("gives each agent its own skills and what it does, in its own prompt only", async () => {
    const repo = tempGitRepo();
    const home = tempDir();
    skill(join(home, ".claude", "skills"), "db", "db-migrations", "Use for schema changes", "Always write a rollback.");
    skill(join(repo, ".codex", "skills"), "ui", "ui-review", "Use when reviewing screens", "Check the empty states.");
    const r = recipe((d) => {
      d.agents.claude.skills = ["db-migrations"];
      d.agents.claude.about = "Plans the database work. Leaves payments alone.";
      d.agents.codex.skills = ["ui-review", "not-here"];
      d.phases = [{ name: "plan", kind: "plan", author: "claude", reviewer: "codex", maxRounds: 1, worktree: false }];
    });
    const claude = new FakeAgent("claude").then(ok(work({ plan: "Add a table" })));
    const codex = new FakeAgent("codex").then(ok(review()));
    const state = await new Runner({ repoDir: repo, home, adapters: { claude, codex } }).start("Add a table", r);
    expect(state.status).toBe("done");

    const cp = claude.calls[0]!.prompt;
    expect(cp).toContain("What you do here, in the person's words: Plans the database work. Leaves payments alone.");
    expect(cp).toContain('<skill name="db-migrations">');
    expect(cp).toContain("Always write a rollback.");
    expect(cp).not.toContain("Check the empty states.");

    const xp = codex.calls[0]!.prompt;
    expect(xp).toContain('<skill name="ui-review">');
    expect(xp).toContain("Check the empty states.");
    expect(xp).not.toContain("What you do here");
    expect(xp).not.toContain("Always write a rollback.");

    // And the vault says who does what.
    const teamNote = readFileSync(join(new Brain(repo, r.brain).baseDir, "Team.md"), "utf8");
    expect(teamNote).toContain("db-migrations");
    expect(teamNote).toContain("Plans the database work. Leaves payments alone.");
  });

  it("gives each team member its own skills", async () => {
    const repo = tempGitRepo();
    const home = tempDir();
    skill(join(repo, ".claude", "skills"), "db", "db-migrations", "Use for schema changes", "Always write a rollback.");
    const r = recipe((d) => {
      d.team = {
        members: [
          { name: "Opus planner", cli: "claude", model: "opus", roles: ["plan", "review"], skills: ["db-migrations"], about: "Plans only." },
          { name: "Codex coder", cli: "codex", model: null, roles: ["code", "review"] },
        ],
      };
      d.phases = [{ name: "plan", kind: "plan", review: false, maxRounds: 1, worktree: false }];
    });
    const claude = new FakeAgent("claude").then(ok(work({ plan: "Add a table" })));
    const codex = new FakeAgent("codex");
    const state = await new Runner({ repoDir: repo, home, adapters: { claude, codex } }).start("Add a table", r);
    expect(state.status).toBe("done");
    const cp = claude.calls[0]!.prompt;
    expect(cp).toContain("You are Opus planner");
    expect(cp).toContain("What you do here, in the person's words: Plans only.");
    expect(cp).toContain("Always write a rollback.");
    const teamNote = readFileSync(join(new Brain(repo, r.brain).baseDir, "Team.md"), "utf8");
    expect(teamNote).toContain("| Opus planner | Claude Code | opus | plan, review | db-migrations | Plans only. |");
  });

  it("lists skills and gives a team member some from the command line", async () => {
    const repo = tempGitRepo();
    const home = tempDir();
    const said: string[] = [];
    const print = (l: string) => said.push(l);
    await skillsCommand(repo, print, home);
    expect(said[0]).toMatch(/No skills found yet/);
    skill(join(repo, ".claude", "skills"), "db", "db-migrations", "Use for schema changes", "Write a rollback.");
    said.length = 0;
    await skillsCommand(repo, print, home);
    expect(said[0]).toBe("db-migrations  (this project's Claude Code skills): Use for schema changes");

    await initCommand(repo, {}, () => {});
    await teamCommand(repo, "set", ["Coder:claude:default:code,review", "Helper:claude:default:plan"], {}, () => {});
    await teamCommand(repo, "add", ["Planner"], { cli: "claude", roles: "plan,review", skills: "db-migrations", about: "Plans only." }, () => {});
    said.length = 0;
    await teamCommand(repo, "skills", ["Coder", "db-migrations,nope"], {}, print);
    expect(said.join("\n")).toMatch(/Not found on this computer yet: nope/);
    await teamCommand(repo, "about", ["Coder", "Writes the code."], {}, print);
    said.length = 0;
    await teamCommand(repo, "list", [], {}, print);
    const out = said.join("\n");
    expect(out).toContain("Planner skills: db-migrations");
    expect(out).toContain("Planner does: Plans only.");
    expect(out).toContain("Coder does: Writes the code.");
  });
});
