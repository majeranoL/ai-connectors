import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { otherWorkLines } from "../src/core/prompts.js";
import { defaultRecipe, recipeToYaml } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { RunStore } from "../src/core/store.js";
import { AppEngine } from "../src/desktop/engine.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=You", "-c", "user.email=you@example.com", ...args], { cwd: dir, stdio: "pipe" }).toString();

/** A finished run whose build rewrote README.md's first line, then your own commit that rewrote it too. */
async function clashing(resolve: ((cwd: string) => void) | null) {
  const repoDir = tempGitRepo();
  writeFileSync(join(repoDir, "README.md"), "# demo\n\nline two\n");
  git(repoDir, "commit", "-qam", "readme");
  writeFileSync(join(repoDir, ".gitignore"), "ai-connectors.yaml\n.ai-connectors/\nAGENTS.md\nCLAUDE.md\n");
  git(repoDir, "add", ".gitignore");
  git(repoDir, "commit", "-qm", "ignore");
  const recipe = defaultRecipe();
  recipe.approvePlan = false;
  writeFileSync(join(repoDir, "ai-connectors.yaml"), recipeToYaml(recipe));
  const claude = new FakeAgent("claude");
  const codex = new FakeAgent("codex");
  claude.then(ok(work({ plan: "1. Retitle" })));
  codex.then(ok(review()), (req) => {
    writeFileSync(join(req.cwd, "README.md"), "# The demo, retitled by the run\n\nline two\n");
    return ok(work({ summary: "Retitled", filesChanged: ["README.md"] }));
  });
  claude.then(ok(review([], "Fine.")));
  if (resolve) {
    codex.then((req) => {
      resolve(req.cwd);
      return ok(work({ summary: "Kept both titles", filesChanged: ["README.md"] }));
    });
  }
  const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude, codex }) });
  await engine.tools();
  const p = await engine.addProject(repoDir);
  const { run } = await engine.start(p.id, { task: "retitle the readme", full: true });
  await engine.settle(p.id);
  writeFileSync(join(repoDir, "README.md"), "# Your own new title\n\nline two\n");
  git(repoDir, "commit", "-qam", "my title");
  return { repoDir, engine, id: p.id, run, codex };
}

describe("bringing clashing changes up to date", () => {
  it("spots the clash before you press Keep, has the builder sort it out, and then keeps", async () => {
    const { repoDir, engine, id, run, codex } = await clashing((cwd) => writeFileSync(join(cwd, "README.md"), "# Your own new title (retitled by the run)\n\nline two\n"));
    const c = await engine.changes(id, run);
    expect(c.clash).toBe(true);
    const keep = await engine.keep(id, run).then(() => null, (e: Error & { code?: string }) => e);
    expect(keep?.code).toBe("clash");
    expect(keep?.message).toContain("Bring them up to date");
    const up = await engine.catchUp(id, run);
    expect(up).toMatchObject({ conflicts: 1 });
    expect(codex.calls.at(-1)!.prompt).toContain("README.md");
    expect(codex.calls.at(-1)!.access).toBe("write");
    const after = await engine.changes(id, run);
    expect(after.clash).toBe(false);
    expect(after.files.map((f) => f.path)).toEqual(["README.md"]);
    const kept = await engine.keep(id, run);
    expect(kept.files).toBe(1);
    expect(readFileSync(join(repoDir, "README.md"), "utf8")).toContain("(retitled by the run)");
  });

  it("changes nothing when the conflict markers are still there afterwards", async () => {
    const { engine, id, run } = await clashing(() => undefined);
    const before = (await new RunStore((await engine.projects())[0]!.path).load(run)).worktree!;
    const err = await engine.catchUp(id, run).then(() => null, (e: Error) => e);
    expect(err?.message).toContain("Nothing changed");
    const saved = (await new RunStore((await engine.projects())[0]!.path).load(run)).worktree!;
    expect(saved.base).toBe(before.base);
    expect((await engine.changes(id, run)).clash).toBe(true);
  });
});

describe("a clash in a file with no lines to merge", () => {
  it("is left to you, and the builder isn't asked", async () => {
    const repoDir = tempGitRepo();
    writeFileSync(join(repoDir, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
    writeFileSync(join(repoDir, ".gitignore"), "ai-connectors.yaml\n.ai-connectors/\nAGENTS.md\nCLAUDE.md\n");
    git(repoDir, "add", ".");
    git(repoDir, "commit", "-qm", "logo");
    const recipe = defaultRecipe();
    recipe.approvePlan = false;
    writeFileSync(join(repoDir, "ai-connectors.yaml"), recipeToYaml(recipe));
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    claude.then(ok(work({ plan: "1. New logo" })));
    codex.then(ok(review()), (req) => {
      writeFileSync(join(req.cwd, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 9, 9, 9]));
      return ok(work({ summary: "New logo", filesChanged: ["logo.png"] }));
    });
    claude.then(ok(review([], "Fine.")));
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude, codex }) });
    await engine.tools();
    const p = await engine.addProject(repoDir);
    const { run } = await engine.start(p.id, { task: "swap the logo", full: true });
    await engine.settle(p.id);
    writeFileSync(join(repoDir, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 7, 7, 7]));
    git(repoDir, "commit", "-qam", "my logo");
    const calls = codex.calls.length;
    const err = await engine.catchUp(p.id, run).then(() => null, (e: Error) => e);
    expect(err?.message).toContain("logo.png was changed on both sides");
    expect(codex.calls.length).toBe(calls);
    expect((await engine.changes(p.id, run)).clash).toBe(true);
  });
});

describe("offices working side by side", () => {
  it("tell each step what the other offices are changing", async () => {
    expect(otherWorkLines([{ office: "Marketing", task: "Write the launch post", files: ["docs/launch.md"] }]).join("\n")).toContain(
      "- Marketing: Write the launch post (changing docs/launch.md)",
    );
    expect(otherWorkLines([])).toEqual([]);
    const repoDir = tempGitRepo();
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    claude.then(ok(work({ plan: "1. Do it" })), ok(review([], "Fine.")));
    codex.then(ok(review()), ok(work()));
    const runner = new Runner({ repoDir, adapters: { claude, codex }, others: async () => [{ office: "Marketing", task: "Write the launch post", files: ["README.md"] }] });
    await runner.start("Change the readme", defaultRecipe());
    expect(claude.calls[0]!.prompt).toContain("<other-offices>");
    expect(codex.calls[1]!.prompt).toContain("changing README.md");
    // Reviews don't change files, so they don't need it.
    expect(codex.calls[0]!.prompt).not.toContain("<other-offices>");
  });
});
