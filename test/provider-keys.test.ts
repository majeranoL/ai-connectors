import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaudeAdapter, providerEnv } from "../src/adapters/claude.js";
import type { ExecOptions } from "../src/adapters/process.js";
import { teamCommand } from "../src/cli/commands.js";
import { keyProblem, keysFile, KeyStore, lookupKey } from "../src/core/keys.js";
import { providerKey, resolveProvider } from "../src/core/providers.js";
import { defaultRecipe, loadRecipe, recipeToYaml } from "../src/core/recipe.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import { FakeAgent, tempDir, tempGitRepo } from "./helpers.js";

const SECRET = "sk-test-0123456789abcdef";
const APP_KEY = "test-key-123";
const ds = resolveProvider("deepseek")!;

let app: AppServer | undefined;
let savedEnv: string | undefined;
let savedFile: string | undefined;

beforeEach(() => {
  // A fresh key file per test, and no DEEPSEEK_API_KEY unless a test sets one.
  savedFile = process.env.AI_CONNECTORS_KEYS_FILE;
  process.env.AI_CONNECTORS_KEYS_FILE = join(tempDir("aic-keys-"), "keys.json");
  savedEnv = process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  process.env.AI_CONNECTORS_KEYS_FILE = savedFile;
  if (savedEnv === undefined) delete process.env.DEEPSEEK_API_KEY;
  else process.env.DEEPSEEK_API_KEY = savedEnv;
});

describe("the key store", () => {
  it("saves, reads and removes a key, readable only by its owner", () => {
    const store = new KeyStore();
    expect(store.file).toBe(process.env.AI_CONNECTORS_KEYS_FILE);
    expect(store.get("DEEPSEEK_API_KEY")).toBeNull();
    store.set("DEEPSEEK_API_KEY", `  ${SECRET}\n`);
    expect(store.get("DEEPSEEK_API_KEY")).toBe(SECRET);
    if (process.platform !== "win32") expect(statSync(store.file).mode & 0o777).toBe(0o600);
    expect(store.remove("DEEPSEEK_API_KEY")).toBe(true);
    expect(store.remove("DEEPSEEK_API_KEY")).toBe(false);
    expect(store.get("DEEPSEEK_API_KEY")).toBeNull();
    // With no keys left the file goes too.
    expect(existsSync(store.file)).toBe(false);
  });

  it("turns down what isn't a key, without repeating it", () => {
    const store = new KeyStore();
    expect(() => store.set("DEEPSEEK_API_KEY", "sk-has a space-1234")).toThrow(/no spaces/);
    expect(() => store.set("DEEPSEEK_API_KEY", "short")).toThrow(/doesn't look like/);
    expect(() => store.set("not a name", SECRET)).toThrow(/isn't a key name/);
    expect(keyProblem("")).toMatch(/Paste/);
    expect(keyProblem("line\nbreak-1234567")).not.toContain("break-1234567");
  });

  it("reads a broken file as no keys, and saving mends it", () => {
    const store = new KeyStore();
    store.set("MOONSHOT_API_KEY", SECRET);
    writeFileSync(store.file, "{ not json");
    expect(store.get("MOONSHOT_API_KEY")).toBeNull();
    store.set("MOONSHOT_API_KEY", SECRET);
    expect(store.get("MOONSHOT_API_KEY")).toBe(SECRET);
  });

  it("lives in the home folder unless moved", () => {
    expect(keysFile({}, "/home/lian")).toBe(join("/home/lian", ".ai-connectors", "keys.json"));
    expect(keysFile({ AI_CONNECTORS_KEYS_FILE: "/tmp/k.json" }, "/home/lian")).toBe("/tmp/k.json");
  });
});

describe("where a provider's key comes from", () => {
  it("uses the environment variable first, then the saved key", () => {
    new KeyStore().set("DEEPSEEK_API_KEY", SECRET);
    expect(lookupKey("DEEPSEEK_API_KEY", {})).toBe(SECRET);
    expect(lookupKey("DEEPSEEK_API_KEY", { DEEPSEEK_API_KEY: "sk-from-env-123456" })).toBe("sk-from-env-123456");
    expect(providerKey(ds, {})).toBe(SECRET);
  });

  it("hands the saved key to Claude Code on the provider, and nothing to anyone else", () => {
    new KeyStore().set("DEEPSEEK_API_KEY", SECRET);
    const env = providerEnv(ds, "deepseek-v4-pro", { PATH: "/bin", ANTHROPIC_API_KEY: "anthropic-key" });
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe(SECRET);
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    // The saved key is never copied into this process's own environment.
    expect(process.env.DEEPSEEK_API_KEY).toBeUndefined();
  });

  it("lets the start-up check see a saved key, and says where to add one", async () => {
    const exec = async (_c: string, _a: string[], _o: ExecOptions) => ({ code: 0, stdout: "2.1.0", stderr: "", timedOut: false });
    const a = new ClaudeAdapter({ id: "ds-pro", provider: ds, exec, env: {} });
    const before = await a.check();
    expect(before.ok).toBe(false);
    expect(before.message).toMatch(/Settings, under Your AIs/);
    expect(before.message).toContain("DEEPSEEK_API_KEY");
    new KeyStore().set("DEEPSEEK_API_KEY", SECRET);
    expect((await a.check()).ok).toBe(true);
  });
});

interface Res {
  status: number;
  body: string;
}

function call(path: string, opts: { method?: string; body?: unknown; origin?: string } = {}): Promise<Res> {
  const url = new URL(app!.origin);
  const headers: Record<string, string> = { host: url.host, cookie: `aic_key=${APP_KEY}` };
  if (opts.method && opts.method !== "GET") headers.origin = opts.origin ?? app!.origin;
  let data: string | undefined;
  if (opts.body !== undefined) {
    data = JSON.stringify(opts.body);
    headers["content-type"] = "application/json";
  }
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: Number(url.port), path, method: opts.method ?? "GET", headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}
const json = (r: Res) => JSON.parse(r.body) as any;

/** Every file under a folder, .git included, as text. */
function allText(dir: string): string {
  let out = "";
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    out += statSync(p).isDirectory() ? allText(p) : readFileSync(p, "latin1");
  }
  return out;
}

async function appWithProject(): Promise<{ repoDir: string; configDir: string; id: string }> {
  const repoDir = tempGitRepo();
  writeFileSync(join(repoDir, "ai-connectors.yaml"), recipeToYaml(defaultRecipe()));
  const configDir = tempDir();
  const agents = () => ({ claude: new FakeAgent("claude"), codex: new FakeAgent("codex") });
  app = await startApp({ configDir, key: APP_KEY, adapters: agents, home: tempDir() });
  const p = json(await call("/api/projects", { method: "POST", body: { path: repoDir } }));
  return { repoDir, configDir, id: p.id };
}

describe("provider keys in the app", () => {
  it("saves a key outside the project and never sends it back", async () => {
    const { repoDir, configDir, id } = await appWithProject();
    const yamlBefore = readFileSync(join(repoDir, "ai-connectors.yaml"), "utf8");

    const listed = json(await call(`/api/projects/${id}/settings`));
    const row = listed.keys.find((k: any) => k.id === "deepseek");
    expect(row).toMatchObject({ label: "DeepSeek", env: "DEEPSEEK_API_KEY", saved: false, fromEnv: false, office: true });
    expect(listed.keys.map((k: any) => k.id)).toEqual(expect.arrayContaining(["deepseek", "kimi", "mimo", "openrouter"]));
    // Ollama runs on this computer and takes no key.
    expect(listed.keys.map((k: any) => k.id)).not.toContain("ollama");

    const saved = await call(`/api/projects/${id}/keys/deepseek`, { method: "PUT", body: { key: SECRET } });
    expect(saved.status).toBe(200);
    expect(saved.body).not.toContain(SECRET);
    expect(json(saved).keys.find((k: any) => k.id === "deepseek").saved).toBe(true);
    expect(json(saved).message).toMatch(/Saved your DeepSeek key/);
    expect(new KeyStore().get("DEEPSEEK_API_KEY")).toBe(SECRET);

    for (const path of [`/api/projects/${id}/settings`, `/api/projects/${id}/keys`, "/api/projects"]) {
      expect((await call(path)).body).not.toContain(SECRET);
    }
    expect(readFileSync(join(repoDir, "ai-connectors.yaml"), "utf8")).toBe(yamlBefore);
    expect(allText(repoDir)).not.toContain(SECRET);
    expect(allText(configDir)).not.toContain(SECRET);

    const removed = await call(`/api/projects/${id}/keys/deepseek`, { method: "DELETE" });
    expect(json(removed).keys.find((k: any) => k.id === "deepseek").saved).toBe(false);
    expect(new KeyStore().get("DEEPSEEK_API_KEY")).toBeNull();
  });

  it("says an environment variable that is set wins", async () => {
    const { id } = await appWithProject();
    process.env.DEEPSEEK_API_KEY = "sk-from-env-123456";
    const res = json(await call(`/api/projects/${id}/keys/deepseek`, { method: "PUT", body: { key: SECRET } }));
    expect(res.message).toMatch(/DEEPSEEK_API_KEY is also set/);
    expect(res.keys.find((k: any) => k.id === "deepseek")).toMatchObject({ saved: true, fromEnv: true });
  });

  it("turns down a bad key, an unknown provider and another site", async () => {
    const { id } = await appWithProject();
    const bad = await call(`/api/projects/${id}/keys/deepseek`, { method: "PUT", body: { key: "sk-has a space-1234" } });
    expect(bad.status).toBe(400);
    expect(bad.body).not.toContain("sk-has");
    expect((await call(`/api/projects/${id}/keys/deepseek`, { method: "PUT", body: {} })).status).toBe(400);
    expect((await call(`/api/projects/${id}/keys/nobody`, { method: "PUT", body: { key: SECRET } })).status).toBe(404);
    expect((await call(`/api/projects/${id}/keys/deepseek`, { method: "PUT", body: { key: SECRET }, origin: "https://evil.example" })).status).toBe(403);
    expect(new KeyStore().get("DEEPSEEK_API_KEY")).toBeNull();
  });
});

describe("the DeepSeek office button", () => {
  it("saves the same team as `team preset deepseek`", async () => {
    const { repoDir, id } = await appWithProject();
    const before = json(await call(`/api/projects/${id}/settings`));
    expect(before.offices.map((o: any) => o.id)).toEqual(["deepseek", "kimi", "mimo"]);
    expect(before.offices[0]).toMatchObject({ label: "DeepSeek", strong: "deepseek-v4-pro", fast: "deepseek-flash", keyReady: false });

    const res = await call(`/api/projects/${id}/office`, { method: "POST", body: { provider: "deepseek" } });
    expect(res.status).toBe(200);
    const body = json(res);
    expect(body.lines.join("\n")).toMatch(/Saved the software team on DeepSeek Pro and DeepSeek Flash/);
    expect(body.lines.join("\n")).toMatch(/Add your DeepSeek key in Settings, under Your AIs/);
    expect(body.recipe.only).toBe("deepseek");
    expect(body.offices[0].on).toBe(true);

    const fromApp = await loadRecipe(repoDir);
    const cliDir = tempGitRepo();
    writeFileSync(join(cliDir, "ai-connectors.yaml"), recipeToYaml(defaultRecipe()));
    await teamCommand(cliDir, "preset", ["deepseek"], {}, () => {});
    const fromCli = await loadRecipe(cliDir);
    expect(fromApp.agents).toEqual(fromCli.agents);
    // Skills depend on what's installed in each home folder, so compare who does what.
    const shape = (r: typeof fromApp) => r.team!.members.map((m) => ({ name: m.name, title: m.title, cli: m.cli, model: m.model, roles: m.roles }));
    expect(shape(fromApp)).toEqual(shape(fromCli));
    expect(fromApp.team!.maxAtOnce).toBe(fromCli.team!.maxAtOnce);
    expect(fromApp.phases).toEqual(fromCli.phases);
    expect(fromApp.usage.fallback).toEqual(["ds-pro", "ds-flash"]);
    expect(fromApp.saving.on).toBe(true);
  });

  it("knows when the key is ready, and turns down a provider that can't run an office", async () => {
    const { id } = await appWithProject();
    await call(`/api/projects/${id}/keys/deepseek`, { method: "PUT", body: { key: SECRET } });
    const s = json(await call(`/api/projects/${id}/settings`));
    expect(s.offices[0].keyReady).toBe(true);
    const res = json(await call(`/api/projects/${id}/office`, { method: "POST", body: { provider: "deepseek" } }));
    expect(res.lines.join("\n")).not.toMatch(/Add your DeepSeek key/);
    expect((await call(`/api/projects/${id}/office`, { method: "POST", body: { provider: "openrouter" } })).status).toBe(400);
    expect((await call(`/api/projects/${id}/office`, { method: "POST", body: {} })).status).toBe(400);
  });

  it("has the key form and the office buttons on the page", () => {
    expect(APP_PAGE).toContain('id="keyrows"');
    expect(APP_PAGE).toContain('id="officerow"');
    expect(APP_PAGE).toContain('type="password" autocomplete="off"');
  });
});
