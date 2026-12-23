import { afterEach, describe, expect, it } from "vitest";
import type { Exec } from "../src/adapters/process.js";
import type { AgentCheck } from "../src/adapters/types.js";
import { findTools, mergePath } from "../src/core/tools.js";
import { AppEngine } from "../src/desktop/engine.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import { FakeAgent, tempDir } from "./helpers.js";

class Missing extends FakeAgent {
  override async check(): Promise<AgentCheck & { version: string }> {
    return { ok: false, message: "spawn codex ENOENT" } as AgentCheck & { version: string };
  }
}

const gitOk: Exec = async () => ({ code: 0, stdout: "git version 2.47.1.windows.1\n", stderr: "", timedOut: false });
const gitMissing: Exec = async () => ({ code: null, stdout: "", stderr: "", timedOut: false, spawnError: "spawn git ENOENT" });

describe("first-run check", () => {
  it("reports each tool, and gives Windows install commands when one is missing", async () => {
    const tools = await findTools({ adapters: { claude: new FakeAgent("claude"), codex: new Missing("codex") }, exec: gitOk, platform: "win32" });
    expect(tools.map((t) => [t.name, t.ok, t.version])).toEqual([
      ["claude", true, "fake-claude 1.0"],
      ["codex", false, null],
      ["git", true, "2.47.1.windows.1"],
    ]);
    const codex = tools[1]!;
    expect(codex.problem).toBe("spawn codex ENOENT");
    expect(codex.install).toEqual(['powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"', "npm install -g @openai/codex"]);
    expect(codex.after).toContain("Sign in with ChatGPT");
    expect(tools[0]!.install[0]).toBe("irm https://claude.ai/install.ps1 | iex");
  });

  it("treats git as recommended, and uses the system's own commands elsewhere", async () => {
    const tools = await findTools({ adapters: { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") }, exec: gitMissing, platform: "darwin" });
    const git = tools[2]!;
    expect(git).toMatchObject({ ok: false, required: false, problem: "spawn git ENOENT" });
    expect(git.install).toEqual(["xcode-select --install"]);
    expect(tools[0]!.install[0]).toBe("curl -fsSL https://claude.ai/install.sh | bash");
  });

  it("merges a fresh Windows PATH with the app's own, without repeats", () => {
    expect(mergePath("C:\\Windows;C:\\Users\\me\\.local\\bin", "C:\\windows\\;C:\\app\\bin")).toBe("C:\\Windows;C:\\Users\\me\\.local\\bin;C:\\app\\bin");
    expect(mergePath("  ;", "C:\\app")).toBeNull();
  });

  describe("in the app", () => {
    const saved = process.env.PATH;
    afterEach(() => {
      process.env.PATH = saved;
    });

    it("takes Claude Code alone as enough, and re-reads PATH on Windows when asked to check again", async () => {
      const calls: string[] = [];
      const exec: Exec = async (command, args) => {
        calls.push(command);
        if (command === "powershell.exe") return { code: 0, stdout: "C:\\Windows;C:\\Users\\me\\AppData\\Roaming\\npm\r\n", stderr: "", timedOut: false };
        return gitOk(command, args, { cwd: "." });
      };
      const engine = new AppEngine({
        configDir: tempDir(),
        exec,
        platform: "win32",
        adapters: () => ({ claude: new FakeAgent("claude"), codex: new Missing("codex") }),
      });
      process.env.PATH = "C:\\app";
      const first = await engine.tools();
      // Only Claude Code is here: that's enough, and Codex becomes optional.
      expect(first.ok).toBe(true);
      expect(first.alone).toBe("claude");
      const codex = first.tools.find((t) => t.name === "codex")!;
      expect(codex.required).toBe(false);
      expect(codex.optional).toMatch(/uses only Claude/);
      expect(first.platform).toBe("win32");
      expect(calls).toEqual(["git"]);
      await engine.tools(true);
      expect(calls).toEqual(["git", "powershell.exe", "git"]);
      expect(process.env.PATH).toBe("C:\\Windows;C:\\Users\\me\\AppData\\Roaming\\npm;C:\\app");
    });

    it("has a first-run screen", () => {
      expect(APP_PAGE).toContain("Before you start");
      expect(APP_PAGE).toContain('id="toolsagain"');
      expect(APP_PAGE).toContain("/api/tools");
    });
  });
});
