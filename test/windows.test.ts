import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findOnWindows, installDirs, resolveCommand, shimTarget } from "../src/adapters/resolve.js";
import { execFileCapture } from "../src/adapters/process.js";
import { ClaudeAdapter } from "../src/adapters/claude.js";
import { CodexAdapter } from "../src/adapters/codex.js";
import type { AgentAdapter } from "../src/adapters/types.js";
import { doctorCommand } from "../src/cli/commands.js";
import { tempDir } from "./helpers.js";

// What npm's cmd-shim writes for a global install, trimmed to the lines that matter.
const CODEX_SHIM = [
  "@ECHO off",
  "GOTO start",
  ":find_dp0",
  "SET dp0=%~dp0",
  "EXIT /b",
  ":start",
  "SETLOCAL",
  "CALL :find_dp0",
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ") ELSE (",
  '  SET "_prog=node"',
  "  SET PATHEXT=%PATHEXT:;.JS;=;%",
  ")",
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
].join("\r\n");

const NPM = "C:\\Users\\lian\\AppData\\Roaming\\npm";
const NODEJS = "C:\\Program Files\\nodejs";

function fakeWindows(files: Record<string, string>) {
  const lower = new Map(Object.entries(files).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    platform: "win32" as const,
    env: { Path: `${NODEJS};${NPM}`, PATHEXT: ".COM;.EXE;.BAT;.CMD;.VBS;.JS" },
    exists: (p: string) => lower.has(p.toLowerCase()),
    readText: (p: string) => {
      const text = lower.get(p.toLowerCase());
      if (text === undefined) throw new Error("missing");
      return text;
    },
    nodePath: null,
  };
}

describe("starting the agents on Windows", () => {
  it("runs an npm wrapper's script with node instead of the .cmd file", () => {
    const opts = fakeWindows({ [`${NPM}\\codex.cmd`]: CODEX_SHIM, [`${NODEJS}\\node.exe`]: "" });
    expect(resolveCommand("codex", opts)).toEqual({
      command: `${NODEJS}\\node.exe`,
      prefix: [`${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`],
    });
  });

  it("prefers the node.exe that sits next to the wrapper", () => {
    const opts = fakeWindows({ [`${NPM}\\codex.cmd`]: CODEX_SHIM, [`${NPM}\\node.exe`]: "", [`${NODEJS}\\node.exe`]: "" });
    expect(resolveCommand("codex", opts).command).toBe(`${NPM}\\node.exe`);
  });

  it("runs a native .exe as it is, and finds it before a .cmd in a later folder", () => {
    const opts = fakeWindows({ [`${NODEJS}\\claude.exe`]: "", [`${NPM}\\claude.cmd`]: CODEX_SHIM });
    expect(resolveCommand("claude", opts)).toEqual({ command: `${NODEJS}\\claude.exe`, prefix: [] });
  });

  it("runs a wrapper that points at an .exe directly", () => {
    const shim = '"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe" %*';
    const opts = fakeWindows({ [`${NPM}\\claude.cmd`]: shim });
    expect(resolveCommand("claude", opts)).toEqual({
      command: `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`,
      prefix: [],
    });
  });

  it("refuses a batch file it can't read safely, with a way out", () => {
    const opts = fakeWindows({ [`${NPM}\\claude.cmd`]: "@echo off\r\nsomething-else %*" });
    const launch = resolveCommand("claude", opts);
    expect(launch.error).toContain("AI_CONNECTORS_CLAUDE_BIN");
  });

  it("says Node.js is missing when a script has nothing to run it", () => {
    const opts = fakeWindows({ [`${NPM}\\codex.cmd`]: CODEX_SHIM });
    expect(resolveCommand("codex", opts).error).toContain("Node.js");
  });

  it("leaves a program it can't find to the usual 'not installed' message", () => {
    expect(resolveCommand("codex", fakeWindows({}))).toEqual({ command: "codex", prefix: [] });
  });

  it("runs a .js or .mjs path with node, on any system", () => {
    expect(resolveCommand("C:\\tools\\fake.mjs", fakeWindows({ "C:\\tools\\fake.mjs": "", [`${NODEJS}\\node.exe`]: "" }))).toEqual({
      command: `${NODEJS}\\node.exe`,
      prefix: ["C:\\tools\\fake.mjs"],
    });
    expect(resolveCommand("/opt/fake.mjs", { platform: "linux", nodePath: "/usr/bin/node" })).toEqual({
      command: "/usr/bin/node",
      prefix: ["/opt/fake.mjs"],
    });
    expect(resolveCommand("claude", { platform: "linux" })).toEqual({ command: "claude", prefix: [] });
  });

  it("finds programs with an explicit path and reads the wrapper's target", () => {
    expect(findOnWindows("D:\\bin\\codex", { PATHEXT: ".EXE;.CMD" }, (p) => p.toLowerCase() === "d:\\bin\\codex.cmd")).toBe("D:\\bin\\codex.cmd");
    expect(shimTarget(CODEX_SHIM)).toBe("node_modules\\@openai\\codex\\bin\\codex.js");
    expect(shimTarget("@echo off")).toBe(null);
  });
});

describe("sending prompts on standard input", () => {
  it("delivers a prompt far past Windows' command-line limit", async () => {
    const dir = tempDir();
    const script = join(dir, "echo-length.mjs");
    writeFileSync(script, 'let n = 0; process.stdin.on("data", (c) => (n += c.length)); process.stdin.on("end", () => console.log(n));\n');
    const prompt = "x".repeat(100_000);
    const res = await execFileCapture(script, [], { cwd: dir, input: prompt, timeoutMs: 20_000 });
    expect(res.spawnError).toBeUndefined();
    expect(res.stdout.trim()).toBe("100000");
  });

  it("gets the whole prompt to the stand-in Claude", async () => {
    const dir = tempDir();
    const log = join(dir, "prompts.log");
    const prev = process.env.AI_CONNECTORS_FAKE_PROMPT_LOG;
    process.env.AI_CONNECTORS_FAKE_PROMPT_LOG = log;
    try {
      const bin = fileURLToPath(new URL("./fixtures/bin/fake-claude.mjs", import.meta.url));
      const out = await new ClaudeAdapter({ command: bin }).run({
        prompt: "y".repeat(50_000),
        cwd: dir,
        access: "read",
        schema: { type: "object", properties: { summary: { type: "string" } } },
      });
      expect(out.kind).toBe("ok");
      expect(readFileSync(log, "utf8").trim()).toBe("50000");
    } finally {
      if (prev === undefined) delete process.env.AI_CONNECTORS_FAKE_PROMPT_LOG;
      else process.env.AI_CONNECTORS_FAKE_PROMPT_LOG = prev;
    }
  });
});

describe("finding a fresh install on Windows", () => {
  const HOME = "C:\\Users\\Mark";
  const env = {
    Path: NODEJS,
    PATHEXT: ".COM;.EXE;.BAT;.CMD",
    USERPROFILE: HOME,
    APPDATA: `${HOME}\\AppData\\Roaming`,
    LOCALAPPDATA: `${HOME}\\AppData\\Local`,
  };

  it("looks in the installers' folders when an open terminal's PATH doesn't have them yet", () => {
    const files = new Set([`${HOME}\\.local\\bin\\claude.exe`.toLowerCase()]);
    const exists = (p: string) => files.has(p.toLowerCase());
    expect(findOnWindows("claude", env, exists)).toBe(`${HOME}\\.local\\bin\\claude.exe`);
    expect(resolveCommand("claude", { platform: "win32", env, exists, nodePath: null })).toEqual({
      command: `${HOME}\\.local\\bin\\claude.exe`,
      prefix: [],
    });
  });

  it("still prefers PATH, and lists the installers' own folders too", () => {
    const files = new Set([`${NODEJS}\\claude.exe`, `${HOME}\\.local\\bin\\claude.exe`].map((f) => f.toLowerCase()));
    expect(findOnWindows("claude", env, (p) => files.has(p.toLowerCase()))).toBe(`${NODEJS}\\claude.exe`);
    expect(installDirs(env)).toEqual([
      `${HOME}\\.local\\bin`,
      `${HOME}\\AppData\\Roaming\\npm`,
      `${HOME}\\AppData\\Local\\Microsoft\\WinGet\\Links`,
      `${HOME}\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin`,
    ]);
    expect(installDirs({})).toEqual([]);
  });
});

describe("doctor --live", () => {
  const bin = (name: string) => fileURLToPath(new URL(`./fixtures/bin/${name}`, import.meta.url));

  it("tries a real step and a resumed step with each agent", async () => {
    const dir = tempDir();
    const lines: string[] = [];
    const adapters = {
      claude: new ClaudeAdapter({ command: bin("fake-claude.mjs") }),
      codex: new CodexAdapter({ command: bin("fake-codex.mjs"), sessionsDir: tempDir() }),
    };
    const ok = await doctorCommand(dir, (l) => lines.push(l), adapters, { live: true });
    expect(lines.join("\n")).toContain("ok   claude live: answered and picked its session up again");
    expect(lines.join("\n")).toContain("ok   codex live: answered and picked its session up again");
    expect(ok).toBe(true);
  });

  it("says what failed, and only suggests the live check without --live", async () => {
    const lines: string[] = [];
    const broken: AgentAdapter = {
      name: "codex",
      check: async () => ({ ok: true, version: "1" }),
      run: async () => ({ kind: "error", message: "Not signed in" }),
    };
    const adapters = { claude: new ClaudeAdapter({ command: bin("fake-claude.mjs") }), codex: broken };
    expect(await doctorCommand(tempDir(), (l) => lines.push(l), adapters, { live: true })).toBe(false);
    expect(lines).toContain("FAIL codex live: Not signed in");

    const plain: string[] = [];
    await doctorCommand(tempDir(), (l) => plain.push(l), adapters);
    expect(plain.some((l) => l.includes("live:"))).toBe(false);
    expect(plain.some((l) => l.includes("doctor --live"))).toBe(true);
  });

  it("says how to install a missing agent and skips its live check", async () => {
    const lines: string[] = [];
    const missing: AgentAdapter = {
      name: "codex",
      check: async () => ({ ok: false, message: "spawn codex ENOENT" }),
      run: async () => {
        throw new Error("should not run");
      },
    };
    const adapters = { claude: new ClaudeAdapter({ command: bin("fake-claude.mjs") }), codex: missing };
    expect(await doctorCommand(tempDir(), (l) => lines.push(l), adapters, { live: true, platform: "win32" })).toBe(false);
    expect(lines).toContain("FAIL codex: Codex isn't installed, or isn't on PATH yet.");
    expect(lines).toContain('       install it with: powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"');
    expect(lines.some((l) => l.startsWith("       then: Open a new terminal, run codex once"))).toBe(true);
    expect(lines).toContain("skip codex live: install it first (see above).");
    expect(lines.some((l) => l.startsWith("ok   claude live: answered and picked its session up again"))).toBe(true);
  });
});
