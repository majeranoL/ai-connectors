import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { tempDir, tempGitRepo } from "./helpers.js";

const run = promisify(execFile);
const root = fileURLToPath(new URL("..", import.meta.url));
const cli = join(root, "dist", "cli", "index.js");
const bin = (name: string) => join(root, "test", "fixtures", "bin", name);

// Runs the built CLI as a real process against stand-in `claude` and `codex` programs,
// so argument passing, process handling and output parsing are tested together.
describe.skipIf(!existsSync(cli))("end to end (built CLI, stand-in agents)", () => {
  it("plans, reviews, builds in a worktree and reviews again", async () => {
    const repo = tempGitRepo();
    const env = {
      ...process.env,
      AI_CONNECTORS_CLAUDE_BIN: bin("fake-claude.mjs"),
      AI_CONNECTORS_CODEX_BIN: bin("fake-codex.mjs"),
      AI_CONNECTORS_FAKE_CLAUDE_UTILIZATION: "0.5",
      CODEX_HOME: tempDir(),
    };

    const doctor = await run("node", [cli, "doctor"], { cwd: repo, env });
    expect(doctor.stdout).toContain("ok   claude 9.9.9 (Fake Claude Code)");
    expect(doctor.stdout).toContain("ok   codex codex-cli 9.9.9");

    const { stdout } = await run("node", [cli, "run", "Write a hello file"], { cwd: repo, env });
    expect(stdout).toContain("Claude: Claude planned it.");
    expect(stdout).toContain("Codex: Codex built it.");
    expect(stdout).toContain("Done.");

    const id = /^Run (\S+)/m.exec(stdout)?.[1];
    expect(id).toBeTruthy();
    const state = JSON.parse(readFileSync(join(repo, ".ai-connectors", "runs", id!, "run.json"), "utf8"));
    expect(state.status).toBe("done");
    expect(state.sessions).toEqual({ claude: "fake-claude-session", codex: "fake-codex-thread" });
    expect(existsSync(join(state.worktree.path, "from-codex.txt"))).toBe(true);
    expect(existsSync(join(repo, "from-codex.txt"))).toBe(false);
    expect(state.cost.codex.tokens).toBe(240);
    expect(state.cost.claude.tokens).toBe(120);
    expect(state.limits.claude.windows[0].usedPercent).toBe(50);
    expect(state.limits.codex.windows[0].usedPercent).toBe(30);

    const status = await run("node", [cli, "status", id!], { cwd: repo, env });
    expect(status.stdout).toContain("status:  done");
    expect(status.stdout).toContain(`branch:  ai-connectors/${id}`);
    expect(status.stdout).toContain("Claude: 50% of the 5-hour limit used");
    expect(status.stdout).toContain("Codex: 30% of the 5-hour limit used");

    const usage = await run("node", [cli, "usage"], { cwd: repo, env });
    expect(usage.stdout).toContain("[#####-----] Claude: 50% of the 5-hour limit used");
    expect(usage.stdout).toContain("weekly limit 12%");
  });
});
