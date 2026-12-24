import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ExecResult } from "../src/adapters/process.js";
import { lookThroughHistory } from "../src/core/github.js";
import { readSignIn } from "../src/core/connect.js";
import type { AppServer } from "../src/desktop/server.js";
import { officeOn, tempDir, tempGitRepo } from "./helpers.js";

const apps: AppServer[] = [];
afterEach(async () => {
  delete process.env.AI_CONNECTORS_GH_BIN;
  delete process.env.AI_CONNECTORS_FAKE_GH;
  for (const a of apps.splice(0)) {
    await a.engine.stopAll();
    await a.close();
  }
});

const KEY = "sk-ant-" + "a1B2c3D4e5F6g7H8i9J0k1";
const repo = () => {
  const dir = tempGitRepo();
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
  const commit = (files: Record<string, string | Buffer | null>, message = "change") => {
    for (const [f, text] of Object.entries(files)) text === null ? rmSync(join(dir, f)) : writeFileSync(join(dir, f), text);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", message);
  };
  return { dir, git, commit };
};

/** A project with a stand-in `gh`, whose GitHub is a folder. */
const open = async (o: { signedIn?: boolean; before?: (r: ReturnType<typeof repo>) => void } = {}) => {
  const r = repo(), hub = tempDir();
  o.before?.(r);
  process.env.AI_CONNECTORS_GH_BIN = resolve("test/fixtures/bin/fake-gh.mjs");
  process.env.AI_CONNECTORS_FAKE_GH = hub;
  if (o.signedIn !== false) writeFileSync(join(hub, "in"), "lian");
  const got = await officeOn(r.dir);
  apps.push(got.app);
  r.git("config", `url.${hub.replace(/\\/g, "/")}/.insteadOf`, "https://github.com/");
  const calls = () => (existsSync(join(hub, "calls.jsonl")) ? readFileSync(join(hub, "calls.jsonl"), "utf8") : "").split("\n").filter(Boolean).map((l) => (JSON.parse(l) as { args: string[] }).args.join(" "));
  const there = (name: string) => execFileSync("git", ["log", "--format=%s", "main"], { cwd: join(hub, "lian", `${name}.git`), stdio: "pipe" }).toString().trim().split("\n");
  return { ...got, ...r, hub, calls, there, info: () => got.engine.publishInfo(got.id), answer: (a: object) => writeFileSync(join(hub, "answers.json"), JSON.stringify(a)) };
};

describe("looking through every commit for keys", () => {
  it("finds one that was taken out again, in a file, a name or a message, and never repeats it", async () => {
    const { dir, commit } = repo();
    commit({ "a.js": "ok" });
    expect(await lookThroughHistory(dir)).toEqual({ found: [], records: false });
    commit({ "old.js": `key("${KEY}")` });
    commit({ "old.js": null, ".env": "X=1" });
    commit({ ".env": null, "wide.txt": Buffer.from(KEY, "utf16le") }, `use ${KEY}`);
    commit({ "wide.txt": null });
    const { found } = await lookThroughHistory(dir);
    expect(found.map((f) => f.path).sort()).toEqual([".env", "a commit message", "old.js", "wide.txt"]);
    expect(JSON.stringify(found)).not.toContain(KEY);
  });

  it("reads branches that were merged in, and says when the app's own records are in there", async () => {
    const { dir, git, commit } = repo();
    commit({ "a.js": "ok" });
    git("checkout", "-q", "-b", "side");
    commit({ "side.js": KEY });
    commit({ "side.js": null, "AGENTS.md": "<!-- ai-connectors:memory start -->" });
    git("checkout", "-q", "-");
    commit({ "b.js": "ok" });
    git("merge", "-q", "--no-ff", "--no-edit", "side");
    expect(await lookThroughHistory(dir)).toMatchObject({ found: [{ path: "side.js" }], records: true });
  });
});

it("reads GitHub's sign-in, and drops the token it can print", () => {
  const said = (r: Partial<ExecResult>): ExecResult => ({ code: 0, stdout: "", stderr: "", timedOut: false, ...r });
  expect(readSignIn("github", said({ stdout: "Logged in\n - Token: gho_x" }))).toEqual({ state: "in", pays: null, plan: null, ends: null, envKey: false });
  expect(readSignIn("github", said({ code: 1, stderr: "You are not logged into any GitHub hosts." })).state).toBe("out");
  expect(readSignIn("github", said({ code: null, spawnError: "ENOENT" })).state).toBe("unknown");
});

describe("publishing a project to GitHub", () => {
  it("makes it private unless you choose public, and pushes only your branch", async () => {
    const o = await open({ before: (r) => { r.git("branch", "-M", "main"); r.git("branch", "other"); } });
    const st = await o.info();
    expect(st).toMatchObject({ blocked: null, github: { here: true, login: "lian" }, branch: "main", found: [] });
    expect(st.commits).toBeGreaterThan(0);
    const res = await o.engine.publish(o.id, { name: "my-shop", head: st.head });
    expect(res).toEqual({ url: "https://github.com/lian/my-shop", public: false, pushed: st.commits, problem: null });
    expect(o.calls()).toContain("repo create lian/my-shop --private");
    expect(o.there("my-shop")).toHaveLength(st.commits);
    expect(execFileSync("git", ["branch", "--list"], { cwd: join(o.hub, "lian/my-shop.git") }).toString().trim()).toMatch(/^(\* )?main$/);
    expect(o.git("remote", "get-url", "--push", "origin")).toContain("lian/my-shop");
    // Published once: from here it's Push.
    expect((await o.info()).blocked).toContain("Push to GitHub");
    await expect(o.engine.publish(o.id, { name: "again", head: st.head })).rejects.toThrow("Push to GitHub");
  });

  it("goes public only when you chose it, and never with a key anywhere in its history", async () => {
    const fine = await open({ before: (r) => r.git("branch", "-M", "main") });
    expect(await fine.engine.publish(fine.id, { name: "open", public: true, head: (await fine.info()).head })).toMatchObject({ public: true });
    expect(fine.calls()).toContain("repo create lian/open --public");

    const o = await open({ before: (r) => { r.git("branch", "-M", "main"); r.commit({ "k.js": KEY }); r.commit({ "k.js": null }); } });
    const st = await o.info();
    expect(st.found).toHaveLength(1);
    await expect(o.engine.publish(o.id, { name: "x", public: true, head: st.head })).rejects.toThrow("only be private");
    expect(o.calls().some((c) => c.startsWith("repo create"))).toBe(false);
    expect(await o.engine.publish(o.id, { name: "x", head: st.head })).toMatchObject({ public: false, problem: null });
  });

  it("sends nothing when GitHub says it's public but you chose private", async () => {
    const o = await open({ before: (r) => r.git("branch", "-M", "main") });
    o.answer({ makesPublic: true });
    await expect(o.engine.publish(o.id, { name: "x", head: (await o.info()).head })).rejects.toThrow("Nothing was sent");
    expect(o.git("remote")).toBe("");
    expect(() => o.there("x")).toThrow();
  });

  it("takes no name that isn't one, no name you have already, and no commit you didn't see", async () => {
    const o = await open({ before: (r) => r.git("branch", "-M", "main") });
    const { head } = await o.info();
    for (const name of ["", "--public", "a/b", "a b", "..", "x.git"]) await expect(o.engine.publish(o.id, { name, head })).rejects.toThrow("name");
    await o.engine.publish(o.id, { name: "one", head });
    o.git("remote", "remove", "origin");
    await expect(o.engine.publish(o.id, { name: "one", head })).rejects.toThrow("already have a project named one");
    o.commit({ "new.js": "x" });
    await expect(o.engine.publish(o.id, { name: "two", head })).rejects.toThrow("changed since you looked");
  });

  it("says who has to sign in, and starts GitHub's own sign-in in its own window", async () => {
    const o = await open({ signedIn: false });
    expect((await o.info()).github).toMatchObject({ here: true, login: null });
    await expect(o.engine.publish(o.id, { name: "x", head: (await o.info()).head })).rejects.toThrow("Sign in to GitHub first");
    await o.engine.connect({ ai: "github", do: "window" });
    expect((await o.info()).github.job).toMatchObject({ window: true, command: expect.stringMatching(/^gh auth login --hostname github\.com .*--web$/) });
    await o.engine.connect({ ai: "github", do: "cancel" });
    expect((await o.info()).github.job).toBeNull();
    process.env.AI_CONNECTORS_GH_BIN = join(tempDir(), "nothing-here");
    expect((await o.info()).github).toMatchObject({ here: false, login: null });
    expect((await o.info()).github.install.command).toMatch(/gh|GitHub\.cli/);
  });

  it("keeps what was made when the push fails, and says to push again", async () => {
    const o = await open({ before: (r) => r.git("branch", "-M", "main") });
    o.git("config", `url.${o.hub.replace(/\\/g, "/")}/nowhere/.pushInsteadOf`, "https://github.com/");
    const res = await o.engine.publish(o.id, { name: "x", head: (await o.info()).head });
    expect(res.problem).toContain("Push to GitHub");
    expect(o.git("remote")).toBe("origin");
  });
});
