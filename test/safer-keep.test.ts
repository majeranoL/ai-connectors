import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { logProblem, problemReport, redact } from "../src/core/applog.js";
import { KeyStore, lookupKey, useKeyCipher } from "../src/core/keys.js";
import { defaultRecipe, recipeToYaml } from "../src/core/recipe.js";
import { checkChanges } from "../src/core/safety.js";
import { RunStore } from "../src/core/store.js";
import { AppEngine } from "../src/desktop/engine.js";
import { localHost, startOffice } from "../src/office/server.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

// Fake keys, put together at run time so no key-shaped text sits in the repository.
const FAKE_SK = ["sk", "abcdefghijklmnopqrstuvwxyz123456"].join("-");
const file = (path: string, status: "added" | "changed" | "deleted" = "added") => ({ path, added: 1, removed: 0, status });

describe("the safety check before keeping", () => {
  it("names key files, key-looking lines, huge files and folders that never go in git", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "big.bin"), Buffer.alloc(6 * 1024 * 1024));
    const diff = [
      "diff --git a/src/config.ts b/src/config.ts",
      "+++ b/src/config.ts",
      `+export const KEY = "${FAKE_SK}";`,
      "+++ b/README.md",
      "+Use sk-... from your DeepSeek page.",
    ].join("\n");
    const w = await checkChanges(dir, {
      files: [file(".env"), file(".env.example"), file("big.bin"), file("node_modules/x/index.js"), file("src/config.ts", "changed"), file("old.pem", "deleted"), file("README.md")],
      diff,
    });
    expect(w.map((x) => x.path)).toEqual([".env", "big.bin", "node_modules/x/index.js", "src/config.ts"]);
    expect(w.find((x) => x.path === "src/config.ts")!.why).toContain("API key");
  });

  it("holds a keep until you say keep anyway, and the changes show why", async () => {
    const repoDir = tempGitRepo();
    writeFileSync(join(repoDir, "ai-connectors.yaml"), recipeToYaml(defaultRecipe()));
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    claude.then(ok(work({ plan: "1. Add config" })));
    codex.then(ok(review()), (req) => {
      writeFileSync(join(req.cwd, ".env"), `DEEPSEEK_API_KEY=${FAKE_SK}\n`);
      writeFileSync(join(req.cwd, "hello.txt"), "hi\n");
      return ok(work({ summary: "Added config", filesChanged: [".env", "hello.txt"] }));
    });
    claude.then(ok(review([], "Fine.")));
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude, codex }) });
    await engine.tools();
    const p = await engine.addProject(repoDir);
    const s = await engine.settings(p.id);
    s.recipe.approvePlan = false;
    await engine.saveSettings(p.id, s.recipe);
    const { run } = await engine.start(p.id, { task: "add a config file", full: true });
    await engine.settle(p.id);
    expect((await new RunStore(repoDir).load(run)).status).toBe("done");
    const c = await engine.changes(p.id, run);
    expect(c.warnings.map((x) => x.path)).toEqual([".env"]);
    const held = await engine.keep(p.id, run).then(() => null, (e: Error) => e);
    expect(held?.message).toContain(".env");
    expect(readFileSync(join(repoDir, "README.md"), "utf8")).toBe("# demo\n");
    const kept = await engine.keep(p.id, run, true);
    expect(kept.files).toBe(2);
  });
});

describe("saved keys", () => {
  it("are encrypted once the app gives a cipher, and the command line says why it can't open them", () => {
    const store = new KeyStore(join(tempDir(), "keys.json"));
    store.set("PLAIN_KEY", "plain-key-12345");
    useKeyCipher({ encrypt: (v) => Buffer.from(`x${v}`).toString("base64"), decrypt: (v) => Buffer.from(v, "base64").toString().slice(1) });
    try {
      store.sealAll();
      store.set("DEEPSEEK_API_KEY", "sk-secret-12345678");
      const raw = readFileSync(store.file, "utf8");
      expect(raw).not.toContain("sk-secret-12345678");
      expect(raw).not.toContain("plain-key-12345");
      expect(store.get("DEEPSEEK_API_KEY")).toBe("sk-secret-12345678");
      expect(lookupKey("DEEPSEEK_API_KEY", {}, store)).toBe("sk-secret-12345678");
    } finally {
      useKeyCipher(null);
    }
    // The command line, with no cipher: the key is there but locked.
    expect(store.get("DEEPSEEK_API_KEY")).toBeNull();
    expect(store.locked("DEEPSEEK_API_KEY")).toBe(true);
    // Removing it still works without opening it.
    expect(store.remove("DEEPSEEK_API_KEY")).toBe(true);
  });
});

describe("the problem log", () => {
  it("writes problems with keys blanked out, and the report carries them", () => {
    const log = join(tempDir(), "logs", "app.log");
    logProblem("task", new Error(`DeepSeek said 401 for key ${FAKE_SK}`), log);
    logProblem("app", "Authorization: Bearer abcdef123456789", log);
    const text = readFileSync(log, "utf8");
    expect(text).toContain("[task] Error: DeepSeek said 401");
    expect(text).not.toContain(FAKE_SK);
    expect(text).not.toContain("abcdef123456789");
    const report = problemReport({ version: "9.9.9", tools: ["Claude Code: 2.1.0"] }, log);
    expect(report).toContain("version: 9.9.9");
    expect(report).toContain("Claude Code: 2.1.0");
    expect(report).toContain("DeepSeek said 401");
    expect(redact("token=abcdef1234567")).toBe("token=[hidden]");
  });
});

describe("the command line's office page", () => {
  it("answers only to this computer's own names", async () => {
    expect(localHost("127.0.0.1:4317", 4317)).toBe(true);
    expect(localHost("localhost:4317", 4317)).toBe(true);
    expect(localHost("evil.example:4317", 4317)).toBe(false);
    const dir = tempGitRepo();
    mkdirSync(join(dir, ".ai-connectors", "runs"), { recursive: true });
    const office = await startOffice(dir, 0);
    try {
      const port = Number(new URL(office.url).port);
      const status = (host: string) =>
        new Promise<number>((resolve, reject) => {
          const rq = request({ host: "127.0.0.1", port, path: "/api/runs", headers: { host } }, (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          });
          rq.on("error", reject);
          rq.end();
        });
      expect(await status(`127.0.0.1:${port}`)).toBe(200);
      expect(await status(`rebind.example:${port}`)).toBe(403);
    } finally {
      await office.close();
    }
  });
});
