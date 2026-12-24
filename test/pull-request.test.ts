import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { branchNameFor, pullText, repoOf } from "../src/core/pullrequest.js";
import type { AppServer } from "../src/desktop/server.js";
import { officeOn, ok, planAt, tempDir, tempGitRepo, ticketForm, work } from "./helpers.js";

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

/** A project that is on "GitHub" (a folder) already, with one finished ticket that waits for you. */
const open = async (o: { build?: (req: StepRequest, nth: number) => void; url?: string; pushed?: boolean; ticket?: boolean } = {}) => {
  const dir = tempGitRepo(), hub = tempDir();
  process.env.AI_CONNECTORS_GH_BIN = resolve("test/fixtures/bin/fake-gh.mjs");
  process.env.AI_CONNECTORS_FAKE_GH = hub;
  writeFileSync(join(hub, "in"), "lian");
  const bare = join(hub, "lian", "shop.git");
  mkdirSync(bare, { recursive: true });
  const got = await officeOn(dir, (call, req, nth) => {
    if ("tickets" in ((req.schema as { properties?: object }).properties ?? {})) return ok({ title: "Goal", tickets: [1, 2].map((n) => ({ title: `Part ${n}`, description: `Build part ${n} of the page so people can use it.`, acceptance: [`Part ${n} shows`] })) });
    if (call !== "build") return;
    if (o.build) o.build(req, nth);
    else writeFileSync(join(req.cwd, `made-${nth}.txt`), "made\n");
    return ok(work({ summary: "Members can reset their password.", filesChanged: ["made.txt"] }), { limits: planAt(5) });
  }, (r) => { r.approvePlan = false; r.only = "claude"; });
  apps.push(got.app);
  const git = got.git;
  git("branch", "-M", "main");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  git("config", `url.${hub.replace(/\\/g, "/")}/.insteadOf`, "https://github.com/");
  git("remote", "add", "origin", o.url ?? "https://github.com/lian/shop.git");
  if (o.pushed !== false && !o.url) git("push", "-q", "-u", "origin", "main");
  const there = (...args: string[]) => execFileSync("git", ["-c", "user.name=GitHub", "-c", "user.email=g@example.com", ...args], { cwd: bare, stdio: "pipe" }).toString().trim();
  const pulls = () => (existsSync(join(hub, "pulls.json")) ? JSON.parse(readFileSync(join(hub, "pulls.json"), "utf8")) : []) as Array<Record<string, any>>;
  const answer = (a: object) => writeFileSync(join(hub, "answers.json"), JSON.stringify(a));
  const change = (n: number, to: object) => writeFileSync(join(hub, "pulls.json"), JSON.stringify(pulls().map((p) => (p.number === n ? { ...p, ...to } : p))));
  /** What pressing Merge on GitHub does, squashed into one commit there. */
  const merge = (n: number) => {
    const pull = pulls().find((p) => p.number === n)!;
    const sha = there("commit-tree", `${pull.head}^{tree}`, "-p", "main", "-m", pull.title);
    there("update-ref", "refs/heads/main", sha);
    change(n, { state: "closed", merged: true, merge_commit_sha: sha });
  };
  if (o.ticket !== false) {
    await got.engine.createTicket(got.id, ticketForm);
    await got.engine.settle(got.id);
  }
  const info = (t = "T-1") => got.engine.pullInfo(got.id, t);
  const send = async (more: object = {}, t = "T-1") => { const i = await info(t); return got.engine.openPull(got.id, t, { title: i.title, body: i.body, branch: i.base, head: i.head, ...more }); };
  return { ...got, dir, hub, there, pulls, change, merge, info, send, answer };
};

describe("what a pull request is made of", () => {
  it("knows a GitHub project by its address, and nothing else", () => {
    for (const url of ["https://github.com/lian/shop.git", "https://github.com/lian/shop", "https://token@github.com/lian/shop.git", "git@github.com:lian/shop.git", "ssh://git@github.com/lian/shop.git"]) expect(repoOf(url)).toBe("lian/shop");
    for (const url of ["https://gitlab.com/lian/shop.git", "https://github.com.evil.dev/lian/shop", "https://evil.dev/github.com/lian/shop", "/srv/lian/shop.git", "https://github.com/lian/shop/../../x", ""]) expect(repoOf(url)).toBeNull();
  });

  it("gets a plain name and a text from the ticket, with no credit to an AI", () => {
    expect(branchNameFor("T-12", "Résumé: add a “list” of invoices & payments, for members who are signed in")).toBe("t-12-resume-add-a-list-of-invoices-payments");
    expect(branchNameFor("T-3", "修复")).toBe("t-3");
    const text = pullText({ title: "Reset a password", summary: "Members can reset it.", acceptance: ["An email arrives", "The old one stops working"] });
    expect(text).toEqual({ title: "Reset a password", body: "Members can reset it.\n\n**Done when**\n\n- An email arrives\n- The old one stops working\n" });
  });
});

describe("opening a pull request in place of Keep", () => {
  it("shows the text first, sends one branch with a plain name, and leaves your own branch alone", async () => {
    const o = await open();
    const before = o.git("rev-parse", "HEAD"), main = o.there("rev-parse", "main");
    const i = await o.info();
    expect(i).toMatchObject({ blocked: null, repo: "lian/shop", base: "main", title: ticketForm.title, body: expect.stringMatching(/^Members can reset their password\.\n\n\*\*Done when/), github: { login: "lian" } });
    expect(o.pulls()).toEqual([]);
    const t = await o.send({ title: "My title", body: "My words" });
    expect(t).toMatchObject({ status: "on-github", pr: { number: 7, url: "https://github.com/lian/shop/pull/7", repo: "lian/shop", base: "main" } });
    expect(o.pulls()).toMatchObject([{ title: "My title", body: "My words", base: "main", head: t.pr!.branch, repo: "repos/lian/shop/pulls" }]);
    expect(t.pr!.branch).toMatch(/^t-1-[a-z0-9-]+$/);
    expect(o.there("diff", "--name-only", "main", t.pr!.branch)).toBe("made-1.txt");
    expect([o.git("rev-parse", "HEAD"), o.there("rev-parse", "main")]).toEqual([before, main]);
    // It's done here until GitHub's side moves, so the next ticket may start.
    await o.engine.createTicket(o.id, { ...ticketForm, title: "Another one" });
    await o.engine.settle(o.id);
    expect((await o.ticket(2)).status).toBe("needs-approval");
  });

  it("only from a project on GitHub, and only when your branch is there already", async () => {
    const other = await open({ url: "https://gitlab.com/lian/shop.git" });
    expect((await other.info()).blocked).toContain("github.com");
    const o = await open({ pushed: false });
    expect((await o.info()).blocked).toContain("Push");
    await expect(o.send()).rejects.toThrow("Push");
    o.git("push", "-q", "-u", "origin", "main");
    expect((await o.info()).blocked).toBeNull();
    o.git("commit", "-q", "--allow-empty", "-m", "mine");
    expect((await o.info()).blocked).toContain("1 commit");
  });

  it("holds back a key anywhere in the work until you say so", async () => {
    // Past where a shown diff is cut, so only a full read finds it.
    const o = await open({ build: (req) => writeFileSync(join(req.cwd, "big.txt"), "x\n".repeat(150_000) + KEY) });
    const t = await o.ticket();
    await expect(o.send()).rejects.toMatchObject({ warnings: [{ path: "big.txt" }] });
    expect(o.there("branch", "--list")).not.toContain("t-1");
    expect((await o.ticket()).status).toBe(t.status);
    expect(await o.send({ anyway: true })).toMatchObject({ status: "on-github" });
  });

  it("can be pressed again after GitHub turned it down, and finds one it opened already", async () => {
    const o = await open();
    o.answer({ pullFails: "gh: Server Error (HTTP 500)" });
    await expect(o.send()).rejects.toThrow("Press it again");
    expect((await o.ticket()).status).toBe("needs-approval");
    o.answer({});
    const t = await o.send();
    expect(o.there("for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").sort()).toEqual(["main", t.pr!.branch]);
    await expect(o.send()).rejects.toThrow("isn't waiting for your approval");
  });

  it("refuses an empty title, and a branch that moved since you looked", async () => {
    const o = await open();
    await expect(o.send({ title: " " })).rejects.toThrow("title");
    await expect(o.send({ head: "0".repeat(40) })).rejects.toThrow("changed since you looked");
  });

  it("goes in order in a goal: the next one only once the one before is in your branch", async () => {
    const o = await open({ ticket: false, build: (req) => writeFileSync(join(req.cwd, `part-${/Part (\d)/.exec(req.prompt)![1]}.txt`), "x") });
    await o.engine.splitGoal(o.id, { message: "Build it" });
    await o.engine.settle(o.id);
    await o.engine.setAway(o.id, { on: true });
    await o.engine.makeGoal(o.id, { tickets: (await o.engine.goal(o.id)).draft!.tickets });
    await o.engine.settle(o.id);
    await expect(o.send({}, "T-2")).rejects.toThrow("T-1 first");
    await o.send({}, "T-1");
    await expect(o.send({}, "T-2")).rejects.toThrow("T-1 first");
    o.merge(7);
    expect((await o.engine.getLatest(o.id, "T-1")).status).toBe("shipped");
    await o.send({}, "T-2");
    expect(o.pulls().map((p) => p.number)).toEqual([7, 8]);
  });
});

describe("after GitHub merged it", () => {
  it("Get the latest brings your branch up to date and closes the ticket", async () => {
    const o = await open();
    await o.send();
    expect(await o.engine.pullState(o.id, "T-1")).toEqual({ state: "open" });
    await expect(o.engine.getLatest(o.id, "T-1")).rejects.toThrow("isn't merged");
    o.merge(7);
    expect(await o.engine.pullState(o.id, "T-1")).toEqual({ state: "merged" });
    expect((await o.ticket()).status).toBe("on-github");
    expect((await o.engine.getLatest(o.id, "T-1")).status).toBe("shipped");
    expect(o.git("rev-parse", "HEAD")).toBe(o.there("rev-parse", "main"));
    expect(existsSync(join(o.dir, "made-1.txt"))).toBe(true);
    expect(o.git("branch", "--list", "ai-connectors/*")).toBe("");
    // GitHub's own Revert undoes it, not this app's Undo.
    expect((await o.ticket()).undo).toBeNull();
  });

  it("changes nothing when your branch has commits of its own, or the update would touch your open work", async () => {
    const o = await open();
    await o.send();
    o.merge(7);
    writeFileSync(join(o.dir, "made-1.txt"), "mine");
    await expect(o.engine.getLatest(o.id, "T-1")).rejects.toThrow("made-1.txt");
    expect(readFileSync(join(o.dir, "made-1.txt"), "utf8")).toBe("mine");
    execFileSync("git", ["add", "."], { cwd: o.dir });
    o.git("commit", "-q", "-m", "mine");
    const head = o.git("rev-parse", "HEAD");
    await expect(o.engine.getLatest(o.id, "T-1")).rejects.toThrow("git pull");
    expect(o.git("rev-parse", "HEAD")).toBe(head);
    expect((await o.ticket()).status).toBe("on-github");
  });

  it("takes nothing from a ticket's record that isn't this project's own", async () => {
    const o = await open();
    await o.send();
    const file = join(o.dir, ".ai-connectors", "local", "tickets", "T-1.json"), t = JSON.parse(readFileSync(file, "utf8"));
    for (const bad of [{ remote: "--upload-pack=touch x" }, { repo: "evil/shop" }, { base: "--force" }, { number: "7/../../x" }]) {
      writeFileSync(file, JSON.stringify({ ...t, pr: { ...t.pr, ...bad } }));
      await expect(o.engine.getLatest(o.id, "T-1")).rejects.toThrow("another project");
    }
  });

  it("one that was closed there without merging can come back here", async () => {
    const o = await open();
    await o.send();
    await expect(o.engine.takeBack(o.id, "T-1")).rejects.toThrow("still open");
    o.change(7, { state: "closed" });
    expect(await o.engine.takeBack(o.id, "T-1")).toMatchObject({ status: "needs-approval", pr: null });
    await o.engine.approveTicket(o.id, "T-1", {});
    expect((await o.ticket()).status).toBe("shipped");
  });

  it("throwing it away here leaves the pull request on GitHub as it is", async () => {
    const o = await open();
    await o.send();
    const t = await o.engine.closeTicket(o.id, "T-1");
    expect(t).toMatchObject({ status: "closed" });
    expect(t.history.at(-1)!.note).toContain("still there");
    expect(o.pulls()[0]!.state).toBe("open");
  });
});
