import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ClaudeAdapter } from "../src/adapters/claude.js";
import { CodexAdapter, parseCodexOutput } from "../src/adapters/codex.js";
import { execFileCapture, type Exec, type ExecResult } from "../src/adapters/process.js";
import { Connect, readSignIn, signInScript, signedOutOf, type OpenWindow } from "../src/core/connect.js";
import { AppEngine } from "../src/desktop/engine.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { appWindow } from "./app-window.js";
import { FakeAgent, tempDir, tempGitRepo } from "./helpers.js";
import { initCommand } from "../src/cli/commands.js";

const said = (r: Partial<ExecResult>): ExecResult => ({ code: 0, stdout: "", stderr: "", timedOut: false, ...r });
const json = (o: unknown, code = 0) => said({ code, stdout: JSON.stringify(o) });
const NOW = new Date("2026-12-24T00:00:00Z");
const until = async (ok: () => unknown, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (await ok()) return;
  throw new Error("It never happened.");
};

describe("reading a sign-in from the program's own status", () => {
  it("tells a plan from a key in Claude Code, and keeps nothing else", () => {
    const plan = readSignIn("claude", json({ loggedIn: true, authMethod: "claude.ai", email: "me@example.com", orgId: "o", loginExpiresAt: "2027-01-10T00:00:00Z" }), NOW);
    expect(plan).toEqual({ state: "in", pays: "plan", plan: null, ends: "2027-01-10T00:00:00.000Z", envKey: false });
    expect(readSignIn("claude", json({ loggedIn: true, authMethod: "api_key", apiKeySource: "ANTHROPIC_API_KEY" }), NOW)).toEqual({ state: "in", pays: "key", plan: null, ends: null, envKey: true });
    expect(readSignIn("claude", json({ loggedIn: true, authMethod: "third_party" }), NOW)).toMatchObject({ state: "in", pays: null });
  });

  it("knows signed out from ended from couldn't check", () => {
    expect(readSignIn("claude", json({ loggedIn: false, authMethod: "none" }, 1), NOW).state).toBe("out");
    expect(readSignIn("claude", json({ loggedIn: true, authMethod: "claude.ai", loginExpiresAt: "2026-12-01T00:00:00Z" }), NOW).state).toBe("ended");
    for (const r of [said({ code: 1, stderr: "unknown command auth" }), said({ stdout: "null" }), said({ code: null, timedOut: true }), said({ code: null, spawnError: "ENOENT" })]) {
      expect(readSignIn("claude", r, NOW).state).toBe("unknown");
    }
  });

  it("reads Codex's words, and drops the piece of the key it prints", () => {
    const key = readSignIn("codex", said({ stderr: "WARNING: x\nAPI key configured - sk-abcde***12345\n" }), NOW);
    expect(key).toEqual({ state: "in", pays: "key", plan: null, ends: null, envKey: false });
    expect(readSignIn("codex", said({ stderr: "Logged in using ChatGPT\n" }), NOW)).toMatchObject({ state: "in", pays: "plan" });
    expect(readSignIn("codex", said({ code: 1, stderr: "Not logged in\n" }), NOW).state).toBe("out");
    expect(readSignIn("codex", said({ code: 2, stderr: "error: unrecognized subcommand" }), NOW).state).toBe("unknown");
  });
});

describe("a ticket the sign-in stopped", () => {
  it("is known by the message each program gives", () => {
    const codex = parseCodexOutput("", "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header", 1);
    expect(signedOutOf((codex as { message: string }).message)).toBe("codex");
    expect(signedOutOf("Claude Code isn't signed in on this computer. Connect it")).toBe("claude");
    expect(signedOutOf("The login page returns 401 Unauthorized")).toBeNull();
  });
});

/** Connect with every program and window replaced. */
function rig(exec: Exec, more: Partial<ConstructorParameters<typeof Connect>[0]> = {}) {
  const opened: string[] = [], connected: string[] = [];
  const c = new Connect({
    dir: join(tempDir(), "signin"), exec, platform: "linux", program: (ai) => ai, pollMs: 10,
    openWindow: async (dir, script) => void opened.push(readFileSync(join(dir, script), "utf8")),
    onConnected: (ai) => connected.push(ai), afterInstall: async () => true, ...more,
  });
  return { c, opened, connected };
}

describe("connecting", () => {
  it("runs the program's own sign-in, and forgets what it printed", async () => {
    const ran: Array<[string, string[]]> = [];
    const { c, connected } = rig(async (cmd, args) => { ran.push([cmd, args]); return said({ stdout: "https://claude.ai/oauth/authorize?code=secret" }); });
    c.signIn("claude", "plan");
    expect(c.jobs().claude).toMatchObject({ kind: "sign-in", state: "working", window: false });
    await until(() => !c.jobs().claude);
    expect(ran).toEqual([["claude", ["auth", "login"]]]);
    expect(connected).toEqual(["claude"]);
  });

  it("offers the pay-per-use and company ways", async () => {
    const ran: string[][] = [];
    const { c } = rig(async (_, args) => { ran.push(args); return said({}); });
    c.signIn("claude", "key");
    await until(() => !c.jobs().claude);
    c.signIn("claude", "company");
    await until(() => !c.jobs().claude);
    expect(ran).toEqual([["auth", "login", "--console"], ["auth", "login", "--sso"]]);
    expect(() => c.signIn("codex", "company")).toThrow(/can't sign in that way/);
  });

  it("says a sign-in didn't finish without repeating the program's words", async () => {
    const { c, connected } = rig(async () => said({ code: 1, stderr: "Couldn't log in: https://claude.ai/x?code=secret" }));
    c.signIn("claude", "plan");
    await until(() => c.jobs().claude?.state === "failed");
    expect(JSON.stringify(c.jobs())).not.toMatch(/secret|https/);
    expect(c.jobs().claude!.note).toMatch(/didn't finish/);
    expect(connected).toEqual([]);
  });

  it("signs in to GitHub only in a window of its own, and says nothing of what its status prints", async () => {
    let signedIn = false;
    const { c, opened, connected } = rig(async () => said(signedIn ? { stdout: "- Token: gho_secret" } : { code: 1, stderr: "You are not logged into any GitHub hosts." }));
    expect(() => c.signIn("github", "plan")).toThrow(/can't sign in that way/);
    c.signIn("github", "own");
    await until(() => opened.length);
    expect(opened[0]).toContain("'auth' 'login' '--hostname' 'github.com'");
    expect(JSON.stringify(c.github())).not.toContain("secret");
    signedIn = true;
    await until(() => !c.github());
    expect(connected).toEqual(["github"]);
  });

  it("stops on Cancel and after its time, and takes one sign-in at a time", async () => {
    const waits: Exec = (_, __, o) => new Promise((done) => {
      if (o.timeoutMs) setTimeout(() => done(said({ code: null, timedOut: true })), o.timeoutMs);
      o.signal?.addEventListener("abort", () => done(said({ code: null, aborted: true })));
    });
    const { c } = rig(waits, { waitMs: 60 });
    c.signIn("codex", "plan");
    expect(() => c.signIn("codex", "plan")).toThrow(/already/);
    c.cancel("codex");
    expect(c.jobs().codex).toBeNull();
    c.signIn("codex", "plan");
    await until(() => c.jobs().codex?.state === "failed");
    expect(c.jobs().codex!.note).toMatch(/took too long/);
  });

  it("goes on in the program's own window, which ends the first try", async () => {
    let aborted = 0, signedIn = false;
    const { c, opened, connected } = rig((_, args, o) => args.includes("status")
      ? Promise.resolve(json({ loggedIn: signedIn, authMethod: signedIn ? "claude.ai" : "none" }, signedIn ? 0 : 1))
      : new Promise((done) => o.signal?.addEventListener("abort", () => { aborted++; done(said({ code: null, aborted: true })); })));
    c.signIn("claude", "plan");
    c.signIn("claude", "plan", true);
    await until(() => opened.length);
    expect(aborted).toBe(1);
    expect(c.jobs().claude).toMatchObject({ state: "working", window: true });
    expect(opened[0]).toContain("'claude' 'auth' 'login'");
    signedIn = true;
    await until(() => !c.jobs().claude);
    expect(connected).toEqual(["claude"]);
  });

  it("gives the command when no window opens", async () => {
    const { c } = rig(async () => json({ loggedIn: false }, 1), { openWindow: async () => { throw new Error("no terminal"); } });
    c.signIn("codex", "plan", true);
    await until(() => c.jobs().codex?.state === "failed");
    expect(c.jobs().codex).toMatchObject({ command: "codex login" });
  });

  it("really runs a program in the script it opens, on this system", async () => {
    const dir = join(tempDir(), "sign in & more");
    mkdirSync(dir);
    const program = join(dir, "it's a program.mjs"), mark = join(dir, "ran.txt");
    writeFileSync(program, `import { writeFileSync } from "node:fs"; if (process.argv.includes("login")) writeFileSync(${JSON.stringify(mark)}, process.argv.slice(2).join(" "));`);
    const run: OpenWindow = async (at, script, env) => {
      const win = process.platform === "win32";
      execFileSync(win ? "cmd.exe" : "sh", win ? ["/d", "/c", `.\\${script}`] : [`./${script}`], { cwd: at, env: { ...process.env, ...env }, stdio: "ignore" });
    };
    const c = new Connect({ dir: join(dir, "s"), exec: async () => json({ loggedIn: true, authMethod: "claude.ai" }), program: () => program, pollMs: 10, openWindow: run, onConnected: () => {}, afterInstall: async () => true });
    c.signIn("claude", "plan", true);
    await until(() => !c.jobs().claude);
    expect(readFileSync(mark, "utf8")).toBe("auth login");
  });

  it("writes no path into the Windows script, so an unusual user name can't break it", () => {
    const s = signInScript("win32", { program: "C:\\Users\\R&D\\claude.exe", args: ["auth", "login"], done: "C:\\Users\\R&D\\done", label: "Claude Code" });
    expect(s.text).not.toContain("R&D");
    expect(s.env).toMatchObject({ AIC_PROGRAM: "C:\\Users\\R&D\\claude.exe", AIC_DONE: "C:\\Users\\R&D\\done" });
  });
});

describe("installing", () => {
  it("runs exactly the command that was shown, for a fixed list of programs", async () => {
    const ran: Array<[string, string[]]> = [];
    const exec: Exec = async (cmd, args) => { ran.push([cmd, args]); return said({}); };
    const win = rig(exec, { platform: "win32" }).c, mac = rig(exec, { platform: "darwin" }).c;
    win.install("claude"); win.install("codex"); mac.install("claude");
    await until(() => !win.jobs().claude && !win.jobs().codex && !mac.jobs().claude);
    expect(ran.map(([cmd, args]) => [cmd, args.at(-1)])).toEqual([
      ["powershell.exe", "irm https://claude.ai/install.ps1 | iex"],
      ["powershell.exe", 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"'],
      ["bash", "curl -fsSL https://claude.ai/install.sh | bash"],
    ]);
  });

  it("goes by whether the program is there afterwards, and shows why not", async () => {
    const { c } = rig(async () => said({ stderr: "curl: (6) Could not resolve host\n" }), { afterInstall: async () => false });
    c.install("codex");
    await until(() => c.jobs().codex?.state === "failed");
    expect(c.jobs().codex).toMatchObject({ kind: "install", command: "curl -fsSL https://chatgpt.com/codex/install.sh | sh" });
    expect(c.jobs().codex!.output).toContain("Could not resolve host");
  });
});

describe("in the app", () => {
  let server: AppServer | undefined;
  const old = { ...process.env };
  afterEach(async () => { await server?.engine.stopAll(); await server?.close(); server = undefined; process.env = { ...old }; });
  const bin = resolve("test/fixtures/bin");
  const adapters = (exec?: Exec) => () => ({
    claude: new ClaudeAdapter({ command: join(bin, "fake-claude.mjs"), ...(exec ? { exec } : {}) }),
    codex: new CodexAdapter({ command: join(bin, "fake-codex.mjs"), ...(exec ? { exec } : {}) }),
  });

  it("goes from not connected to connected with the real programs' commands", async () => {
    process.env.AI_CONNECTORS_FAKE_SIGNIN = tempDir();
    const engine = new AppEngine({ configDir: tempDir(), adapters: adapters() });
    const of = async (n: string) => (await engine.tools()).tools.find((t) => t.name === n)!.signIn;
    expect(await of("claude")).toMatchObject({ state: "out" });
    expect(await of("codex")).toMatchObject({ state: "out" });
    await engine.connect({ ai: "claude", do: "sign-in" });
    await engine.connect({ ai: "codex", do: "sign-in" });
    await until(() => !engine.connecting().claude && !engine.connecting().codex);
    expect(await of("claude")).toMatchObject({ state: "in", pays: "plan" });
    expect(await of("codex")).toMatchObject({ state: "in", pays: "plan" });
  });

  it("asks for a new sign-in after a ticket was refused, until one works", async () => {
    process.env.AI_CONNECTORS_FAKE_SIGNIN = tempDir();
    let refuse = true;
    const exec: Exec = async (_, args) => {
      if (args.includes("--version")) return said({ stdout: "9" });
      if (args[0] === "auth") return json({ loggedIn: true, authMethod: "claude.ai" });
      return refuse ? said({ code: 1, stdout: JSON.stringify({ type: "result", is_error: true, result: "Please run /login" }) }) : json({ type: "result", result: '{"a":1}' });
    };
    const engine = new AppEngine({ configDir: tempDir(), adapters: adapters(exec) });
    const step = () => engine.adaptersFor({} as never).claude.run({ prompt: "x", cwd: ".", access: "read", schema: {} } as never);
    const state = async () => (await engine.tools()).tools[0]!.signIn!.state;
    expect(await state()).toBe("in");
    await step();
    expect(await state()).toBe("ended");
    // Connecting the other one says nothing about this one.
    await engine.connect({ ai: "codex", do: "sign-in" });
    await until(() => !engine.connecting().codex);
    expect(await state()).toBe("ended");
    refuse = false;
    await step();
    expect(await state()).toBe("in");
  });

  it.skipIf(process.platform === "win32")("finds what the installers put in the home folder, and never looks in the folder it runs in", async () => {
    const home = tempDir();
    mkdirSync(join(home, ".local", "bin"), { recursive: true });
    const engine = new AppEngine({ configDir: tempDir(), home, exec: async () => said({}), adapters: () => ({ claude: new FakeAgent("claude"), codex: new FakeAgent("codex") }) });
    process.env.PATH = "";
    await engine.tools();
    expect(process.env.PATH).toBe(join(home, ".local", "bin"));
  });

  it("takes only a known AI and a known act, and never a command", async () => {
    const engine = new AppEngine({ configDir: tempDir(), adapters: adapters() });
    for (const b of [{ ai: "gemini", do: "sign-in" }, { ai: "claude", do: "run" }, { ai: "claude", do: "sign-in", way: "--evil" }, { ai: ["claude"], do: "install" }, {}, { ai: "constructor", do: "sign-in" }, { ai: "claude", do: "sign-in", way: "toString" }]) {
      await expect(engine.connect(b)).rejects.toThrow();
    }
    expect(engine.connecting()).toEqual({ claude: null, codex: null });
  });

  it("waits while that AI is on a ticket", async () => {
    const repo = tempGitRepo();
    await initCommand(repo, { classic: true }, () => {});
    let go!: () => void;
    const claude = new FakeAgent("claude").then(() => new Promise((r) => { go = () => r({ kind: "error", message: "x" } as never); }) as never);
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude, codex: new FakeAgent("codex") }) });
    const p = await engine.addProject(repo);
    const run = engine.start(p.id, { task: "Add a page" }).catch(() => undefined);
    await until(() => claude.calls.length);
    await expect(engine.connect({ ai: "claude", do: "sign-in" })).rejects.toThrow(/working on a ticket/);
    go(); await run; await engine.stopAll();
  });

  it("answers only the app's own window", async () => {
    server = await startApp({ configDir: tempDir(), key: "k", adapters: adapters() });
    const post = (headers: Record<string, string>) => fetch(`${server!.origin}/api/connect`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: '{"ai":"claude","do":"install"}' });
    expect((await post({})).status).toBe(401);
    expect((await post({ cookie: "aic_key=k", origin: "https://evil.example" })).status).toBe(403);
    expect(server.engine.connecting()).toEqual({ claude: null, codex: null });
  });
});

describe("what the screens say", () => {
  type Any = Record<string, any>;
  const tool = (name: string, signIn: Any | null, more: Any = {}): Any => ({ name, label: name === "claude" ? "Claude Code" : "Codex", maker: "Maker", required: true, ok: !!signIn, version: "1", problem: signIn ? null : "ENOENT", why: "Why.", install: ["install it"], after: "", link: "https://example.com", signIn, ...more });
  const into = (state: string, more: Any = {}) => ({ state, pays: null, plan: null, ends: null, envKey: false, ...more });
  async function page(tools: Any[], jobs: Any = { claude: null, codex: null }) {
    const s = { tools, jobs };
    const w = await appWindow((method, path) => {
      if (path.startsWith("/api/tools")) return { ok: s.tools.some((t) => t.ok), platform: "win32", alone: null, tools: s.tools };
      if (path === "/api/connect") return s.jobs;
      if (path === "/api/projects") return [];
      return {};
    });
    return { w, s, start: () => w.$("st-ais").innerHTML as string };
  }

  it("gives each status its words and its button", async () => {
    const { start } = await page([tool("claude", into("out")), tool("codex", null)]);
    expect(start()).toMatch(/Claude Code[\s\S]*Not connected[\s\S]*data-ai-act="sign-in"[\s\S]*>Connect</);
    expect(start()).toMatch(/Codex[\s\S]*Not installed[\s\S]*data-ai-act="ask"[\s\S]*>Install</);
    const b = await page([tool("claude", into("in", { pays: "plan" })), tool("codex", into("in", { pays: "key" }))]);
    expect(b.start()).toContain("Connected, your plan");
    expect(b.start()).toContain("Connected, API key, paid per use");
    const c = await page([tool("claude", into("ended")), tool("codex", into("unknown"))]);
    expect(c.start()).toMatch(/data-ai-act="sign-in"[^>]*>Sign in again</);
    expect(c.start()).toMatch(/Couldn&#39;t check[\s\S]*data-ai-act="check"/);
  });

  it("says when a key on the computer wins over the plan", async () => {
    const { start } = await page([tool("claude", into("in", { pays: "key", envKey: true })), tool("codex", null)]);
    expect(start()).toContain("ANTHROPIC_API_KEY");
  });

  it("installs only after the command was shown and OK'd", async () => {
    const { w, start } = await page([tool("claude", null), tool("codex", into("in"))]);
    const press = (act: string) => w.press("st-ais", { "data-ai-act": act, "data-ai": "claude" });
    const sent = () => w.calls.filter((c) => c.method === "POST");
    await press("ask");
    expect(start()).toContain("install it");
    expect(start()).toContain("Maker");
    expect(sent()).toEqual([]);
    await press("install");
    expect(sent()).toEqual([{ method: "POST", path: "/api/connect", body: { ai: "claude", do: "install" } }]);
  });

  it("shows Cancel and the way out while it waits, then the new status", async () => {
    const { w, s, start } = await page([tool("claude", into("out")), tool("codex", into("in"))]);
    s.jobs = { claude: { kind: "sign-in", state: "working", way: "plan", window: false }, codex: null };
    await w.press("st-ais", { "data-ai-act": "sign-in", "data-ai": "claude" });
    expect(start()).toContain("Finish in your browser");
    expect(start()).toMatch(/data-ai-act="cancel"/);
    expect(start()).toMatch(/Browser didn&#39;t work\?|Browser didn't work\?/);
    s.jobs = { claude: null, codex: null };
    s.tools = [tool("claude", into("in", { pays: "plan" })), tool("codex", into("in"))];
    await w.tick();
    expect(start()).toContain("Connected, your plan");
  });

  it("never saves or changes a setting on a press", async () => {
    const { w } = await page([tool("claude", into("out")), tool("codex", null)]);
    for (const at of ["st-ais", "set-ais", "tools"]) for (const act of ["sign-in", "ask", "more", "check", "cancel"]) await w.press(at, { "data-ai-act": act, "data-ai": "claude" });
    expect(w.calls.filter((c) => c.method !== "GET").map((c) => c.path)).toEqual(expect.arrayContaining(["/api/connect"]));
    expect(w.calls.some((c) => c.method !== "GET" && c.path !== "/api/connect")).toBe(false);
  });
});
