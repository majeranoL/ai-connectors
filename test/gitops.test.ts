import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { pushCommand } from "../src/cli/commands.js";
import { cleanCommitMessage, gitHelperFor, pushBranch, PushError, pushHint, pushStatus, safeUrl } from "../src/core/gitops.js";
import { defaultRecipe, parseRecipe, recipeToYaml, type Recipe } from "../src/core/recipe.js";
import { tempDir, tempGitRepo } from "./helpers.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd, stdio: "pipe" }).toString().trim();

function recipe(change: (doc: any) => void): Recipe {
  const doc = parse(recipeToYaml(defaultRecipe()));
  change(doc);
  return parseRecipe(stringify(doc));
}

/** A repo with a local bare "GitHub" it already pushed main to. */
function repoWithRemote() {
  const repo = tempGitRepo();
  const remote = tempDir();
  git(remote, "init", "-q", "--bare", "-b", "main");
  git(repo, "remote", "add", "origin", remote);
  git(repo, "push", "-q", "-u", "origin", "main");
  return { repo, remote };
}

describe("git helper", () => {
  it("is the first agent or team member with Handles git ticked", () => {
    expect(gitHelperFor(defaultRecipe())).toBeNull();
    expect(gitHelperFor(recipe((d) => (d.agents.codex.git = true)))).toMatchObject({ agent: "codex", name: "Codex" });
    const team = recipe((d) => {
      d.team = {
        members: [
          { name: "Planner", cli: "claude", roles: ["plan", "review"] },
          { name: "Gitter", cli: "codex", model: "luna", roles: ["code", "review"], git: true, about: "Keeps history tidy." },
        ],
      };
      d.phases = [{ name: "build", kind: "build", maxRounds: 1, worktree: true }];
    });
    expect(gitHelperFor(team)).toEqual({ agent: "codex", model: "luna", name: "Gitter", about: "Keeps history tidy." });
  });

  it("keeps the commit message free of attribution lines and the subject short", () => {
    const msg = cleanCommitMessage(
      { subject: "Add a null check to start()", body: "Guards against a missing app.\n\nCo-authored-by: Claude <noreply@anthropic.com>\n🤖 Generated with a tool" },
      "fallback",
    );
    expect(msg).toBe("Add a null check to start()\n\nGuards against a missing app.");
    expect(cleanCommitMessage({ subject: "x".repeat(100), body: "" }, "f").length).toBeLessThanOrEqual(72);
    expect(cleanCommitMessage({ subject: "Co-authored-by: someone", body: "" }, "Plain subject")).toBe("Plain subject");
  });
});

describe("pushing", () => {
  it("shows what would be pushed, pushes only what you confirmed, and never forces", async () => {
    const { repo, remote } = repoWithRemote();
    let st = await pushStatus(repo);
    expect(st.blocked).toMatch(/Nothing to push/);

    writeFileSync(join(repo, "a.txt"), "a\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "Add a.txt");
    st = await pushStatus(repo);
    expect(st).toMatchObject({ branch: "main", upstream: "origin/main", ahead: 1, blocked: null, remote: { name: "origin" } });
    expect(st.commits.map((c) => c.subject)).toEqual(["Add a.txt"]);

    // A commit made after you looked isn't pushed on that look.
    const looked = st.head!;
    writeFileSync(join(repo, "b.txt"), "b\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "Add b.txt");
    await expect(pushBranch(repo, { remote: "origin", branch: "main", head: looked })).rejects.toThrow(/changed since you looked/);
    expect(git(remote, "rev-parse", "main")).not.toBe(looked);

    st = await pushStatus(repo);
    const res = await pushBranch(repo, { remote: "origin", branch: "main", head: st.head! });
    expect(res).toMatchObject({ pushed: 2, to: "origin/main" });
    expect(git(remote, "rev-parse", "main")).toBe(st.head);
    expect((await pushStatus(repo)).blocked).toMatch(/Nothing to push/);
  });

  it("refuses when GitHub has commits you don't, and says to pull", async () => {
    const { repo, remote } = repoWithRemote();
    const other = tempDir();
    git(other, "clone", "-q", remote, ".");
    writeFileSync(join(other, "theirs.txt"), "t\n");
    git(other, "add", ".");
    git(other, "commit", "-q", "-m", "Theirs");
    git(other, "push", "-q", "origin", "main");
    writeFileSync(join(repo, "mine.txt"), "m\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "Mine");
    const st = await pushStatus(repo);
    const err = await pushBranch(repo, { remote: "origin", branch: "main", head: st.head! }).catch((e) => e);
    expect(err).toBeInstanceOf(PushError);
    expect(err.message).toMatch(/Pull them first/);
    expect(git(remote, "log", "-1", "--format=%s", "main")).toBe("Theirs");
  });

  it("says what to do with no remote, and hides passwords in addresses", async () => {
    const repo = tempGitRepo();
    expect((await pushStatus(repo)).blocked).toMatch(/isn.t on GitHub yet/);
    expect(safeUrl("https://me:ghp_secret@github.com/me/repo.git")).toBe("https://github.com/me/repo.git");
    expect(pushHint("fatal: could not read Username for 'https://github.com': terminal prompts disabled")).toMatch(/couldn't sign in/);
  });

  it("asks before pushing from the command line", async () => {
    const { repo, remote } = repoWithRemote();
    writeFileSync(join(repo, "a.txt"), "a\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "Add a.txt");
    const said: string[] = [];
    expect(await pushCommand(repo, {}, (l) => said.push(l), async () => "n")).toBe(false);
    expect(said).toContain("Not pushed.");
    expect(git(remote, "log", "-1", "--format=%s", "main")).toBe("init");
    let asked = "";
    expect(await pushCommand(repo, {}, (l) => said.push(l), async (q) => ((asked = q), "y"))).toBe(true);
    expect(asked).toBe("Push it to origin/main? [y/N] ");
    expect(git(remote, "log", "-1", "--format=%s", "main")).toBe("Add a.txt");
  });
});
