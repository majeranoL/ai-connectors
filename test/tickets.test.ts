import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepOutcome, StepRequest } from "../src/adapters/types.js";
import { initCommand } from "../src/cli/commands.js";
import { loadRecipe, recipeToYaml, RECIPE_FILE } from "../src/core/recipe.js";
import { TICKET_STATUSES, checkTicket, columnOf, inLine, nextUp, ticketTask, TicketStore, type Ticket, type TicketStatus } from "../src/core/tickets.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { officeApi } from "../src/office/server.js";
import { OFFICE_PAGE } from "../src/office/page.js";
import { RunStore } from "../src/core/store.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

const good = {
  title: "Add a notes file",
  type: "feature",
  description: "We need a notes file at the top of the repo so the team has one place to write things down.",
  acceptance: "- notes.txt exists at the top\n- it says notes",
  area: "repo root",
  priority: "normal",
};

describe("tickets", () => {
  it("turns back a ticket the project manager can't work from, saying what's missing", () => {
    expect(() => checkTicket({ title: "fix", description: "fix it", priority: "urgent" })).toThrow(
      /Pick a type[\s\S]*Describe what you want[\s\S]*acceptance criterion[\s\S]*Pick a priority/,
    );
    const t = checkTicket(good);
    expect(t.acceptance).toEqual(["notes.txt exists at the top", "it says notes"]);
    expect(t.type).toBe("feature");
  });

  it("lines tickets up critical first, then oldest first", () => {
    const t = (id: string, priority: string, createdAt: string, status = "new") => ({ id, priority, createdAt, status }) as Ticket;
    const pick = nextUp([t("T-1", "low", "1"), t("T-2", "normal", "2"), t("T-3", "critical", "3"), t("T-4", "critical", "4"), t("T-5", "critical", "0", "shipped")]);
    expect(pick?.id).toBe("T-3");
  });

  it("follows your own order once you set it, with critical tickets still on top", async () => {
    const store = new TicketStore(tempDir());
    const add = (title: string, priority: string) => store.create(checkTicket({ ...good, title, priority }));
    for (const [title, priority] of [["One", "low"], ["Two", "high"], ["Three", "normal"], ["Four", "critical"]] as const) await add(title, priority);
    const line = async () => inLine(await store.list()).map((t) => t.id);
    expect(await line()).toEqual(["T-4", "T-2", "T-3", "T-1"]);
    await store.order(["T-1", "T-3", "T-4", "T-2"]);
    expect(await line()).toEqual(["T-4", "T-1", "T-3", "T-2"]);
    expect(nextUp((await store.list()).filter((t) => t.id !== "T-4"))!.id).toBe("T-1");
    // A ticket that comes later joins at the end, and one already started is left alone.
    await add("Five", "high");
    await store.move("T-3", "planning", "Started.");
    await store.order(["T-3", "T-2", "T-1", "T-9", "../T-1"]);
    expect(await line()).toEqual(["T-4", "T-2", "T-1", "T-5"]);
    expect((await store.get("T-3"))!.status).toBe("planning");
    // One that failed and is tried again lost its old place, so it doesn't jump the line.
    await store.move("T-2", "planning", "Started.");
    await store.move("T-2", "failed", "It broke.");
    await store.move("T-2", "new", "Back in line to try again.");
    expect(await line()).toEqual(["T-4", "T-1", "T-2", "T-5"]);
  });

  it("puts every ticket in exactly one column of the board", () => {
    const at = (status: TicketStatus) => columnOf({ status });
    expect(TICKET_STATUSES.map((s) => [s, at(s)])).toEqual([
      ["new", "todo"], ["needs-install", "you"], ["needs-info", "you"], ["planning", "building"], ["planned", "building"], ["in-progress", "building"], ["in-qa", "qa"], ["pm-review", "qa"],
      ["needs-approval", "you"], ["needs-go-ahead", "you"], ["on-github", "you"], ["shipped", "done"], ["deployed", "done"], ["failed", "you"], ["closed", "done"],
    ]);
    // Signed off and shipping by itself: nothing for you to do. Once nothing is going to ship it, it's yours.
    const ships = { status: "needs-approval", shipWhenFree: true } as const;
    expect([columnOf(ships), columnOf(ships, false)]).toEqual(["qa", "you"]);
  });

  it("gives a ticket without an office to the main office, whatever its id", () => {
    const t = (id: string, office?: string) => ({ id, priority: "normal", createdAt: id, status: "new", ...(office ? { office } : {}) }) as Ticket;
    const list = [t("T-1", "social"), t("T-2"), t("T-3", "eng")];
    expect(nextUp(list, "eng", "eng")?.id).toBe("T-2");
    expect(nextUp(list, null, "eng")?.id).toBe("T-2");
    expect(nextUp(list, "social", "eng")?.id).toBe("T-1");
    expect(nextUp([t("T-3", "eng")], "eng", "eng")?.id).toBe("T-3");
    expect(nextUp([t("T-2")], "dev", "eng")).toBeNull();
  });

  it("gives tickets submitted at the same time their own ids", async () => {
    const store = new TicketStore(tempDir());
    const made = await Promise.all([1, 2, 3, 4].map(() => store.create(checkTicket(good))));
    expect(made.map((t) => t.id).sort()).toEqual(["T-1", "T-2", "T-3", "T-4"]);
    expect(await store.list()).toHaveLength(4);
  });

  it("writes the ticket out for the PM, with the criteria the review checks", async () => {
    const store = new TicketStore(tempDir());
    const t = await store.create(checkTicket(good));
    expect(t.id).toBe("T-1");
    const text = ticketTask({ ...t, answers: ["Plain text is fine"] });
    expect(text.startsWith("T-1 · Add a notes file")).toBe(true);
    expect(text).toContain("1. notes.txt exists at the top");
    expect(text).toContain("- Plain text is fine");
    expect(text).toMatch(/openQuestions/);
    expect(text).toMatch(/check every acceptance criterion/);
    expect((await store.create(checkTicket(good))).id).toBe("T-2");
  });
});

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/**
 * Stand-ins for both CLIs that answer by what each step asks for: a review, a build (write access)
 * or a plan. The planner asks one question the first time.
 */
function team(opts: { question?: string; secret?: boolean; reviewFindings?: () => ReturnType<typeof review>["findings"] } = {}) {
  let plans = 0;
  const answer = (req: StepRequest): StepOutcome => {
    const props = (req.schema as { properties?: Record<string, unknown> }).properties ?? {};
    if ("findings" in props) return ok(review(opts.reviewFindings?.() ?? [], "Meets every criterion."));
    if (req.access === "write") {
      writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
      if (opts.secret) writeFileSync(join(req.cwd, ".env"), "TOKEN=abc\n");
      return ok(work({ summary: "Added notes.txt", filesChanged: ["notes.txt"] }));
    }
    plans += 1;
    return ok(work({ summary: "The plan", plan: "1. Add notes.txt", openQuestions: plans === 1 && opts.question ? [opts.question] : [] }));
  };
  const many = (a: FakeAgent) => {
    for (let i = 0; i < 30; i++) a.then(answer);
    return a;
  };
  return { claude: many(new FakeAgent("claude")), codex: many(new FakeAgent("codex")) };
}

async function project(adapters: ReturnType<typeof team>, setup: (dir: string) => void = () => {}) {
  app = await startApp({ configDir: tempDir(), key: "k", adapters: () => adapters });
  const dir = tempGitRepo();
  await initCommand(dir, { classic: true }, () => {});
  setup(dir);
  const g = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
  g("add", "-A");
  g("commit", "-q", "-m", "Set up ai-connectors");
  const p = await app.engine.addProject(dir);
  return { dir, id: p.id, g };
}

/** A project with a remote and a deploy command that leaves a file behind when it runs. */
async function shipping() {
  const remote = tempDir(), outside = tempDir(), mark = join(outside, "deployed");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main"], { cwd: remote, stdio: "pipe" });
  writeFileSync(join(outside, "deploy.cjs"), `require("fs").writeFileSync(${JSON.stringify(mark)}, "")\n`);
  const command = `node "${join(outside, "deploy.cjs")}"`;
  const made = await project(team());
  const recipe = await loadRecipe(made.dir);
  recipe.deploy = { command, timeoutMinutes: 1 };
  writeFileSync(join(made.dir, RECIPE_FILE), recipeToYaml(recipe));
  made.g("commit", "-q", "-am", "Set the deploy command");
  made.g("remote", "add", "origin", remote);
  made.g("push", "-q", "-u", "origin", "main");
  return { ...made, command, engine: app!.engine, deployed: () => existsSync(mark), onRemote: () => execFileSync("git", ["rev-parse", "main"], { cwd: remote }).toString().trim() };
}

/** A ticket the team finished, waiting for you. */
async function signedOff(engine: AppServer["engine"], id: string): Promise<Ticket> {
  const t = await engine.createTicket(id, good);
  await engine.settle(id);
  expect((await engine.tickets(id)).tickets.find((x) => x.id === t.id)!.status).toBe("needs-approval");
  return t;
}

const statuses = (t: Ticket) => t.history.map((h) => h.status);

describe("tickets in the app", () => {
  it("has the PM ask what's missing, plans again with your answer, then waits for your approval", async () => {
    const agents = team({ question: "Should it be plain text or Markdown?" });
    const { dir, id } = await project(agents);
    const engine = app!.engine;

    await expect(engine.createTicket(id, { ...good, acceptance: [] })).rejects.toThrow(/acceptance criterion/);
    const t = await engine.createTicket(id, good);
    await engine.settle(id);
    let now = (await engine.tickets(id)).tickets.find((x) => x.id === t.id)!;
    expect(now.status).toBe("needs-info");
    expect(now.questions).toEqual(["Should it be plain text or Markdown?"]);
    expect(existsSync(join(dir, "notes.txt"))).toBe(false);
    // The project list says it waits on you, and the plain plan card doesn't also ask.
    let listed = (await engine.projects()).find((p) => p.id === id)!;
    expect(listed.tickets).toMatchObject({ waiting: 1, latest: { id: "T-1", label: "Needs info" } });
    expect(listed.waiting).toBeNull();

    await engine.answerTicket(id, t.id, "Plain text");
    await engine.settle(id);
    now = (await engine.tickets(id)).tickets[0]!;
    expect(now.status).toBe("needs-approval");
    expect(statuses(now)).toEqual(expect.arrayContaining(["new", "planning", "needs-info", "planned", "in-progress", "pm-review", "needs-approval"]));
    // The answer went to the PM, and the reviewers were told to check the criteria.
    const prompts = [...agents.claude.calls, ...agents.codex.calls].map((c) => c.prompt);
    expect(prompts.some((p) => p.includes("Plain text"))).toBe(true);
    expect(prompts.some((p) => p.includes("1. notes.txt exists at the top"))).toBe(true);
    // Nothing leaves the run until you approve.
    expect(existsSync(join(dir, "notes.txt"))).toBe(false);
    listed = (await engine.projects()).find((p) => p.id === id)!;
    expect(listed.tickets?.waiting).toBe(1);

    // The office shows the ticket and where it stands next to its run.
    const office = await officeApi(new RunStore(dir), `api/runs/${now.run}`);
    expect((office.body as { ticket: unknown }).ticket).toMatchObject({ id: "T-1", status: "needs-approval", label: "Needs your approval" });
    expect(OFFICE_PAGE).toContain('id="ticket"');
    // Its notice points to the Tickets page, not to Keep in the chat.
    expect((office.body as { waiting: unknown }).waiting).toMatchObject({ kind: "ticket", ticket: "approval" });
    expect(OFFICE_PAGE).toContain("on the Tickets page");
    const runs = (await officeApi(new RunStore(dir), "api/runs")).body as Array<{ id: string; ticket: string | null }>;
    expect(runs.find((r) => r.id === now.run)!.ticket).toBe("T-1");
    expect(APP_PAGE).toContain("return !r.ticket &&");
    // Before you approve, the ticket card shows what it would keep: the files, the tests and the diff.
    const changes = await engine.changes(id, now.run!);
    expect(changes.files.map((f) => f.path)).toContain("notes.txt");
    expect(changes.diff).toContain("notes.txt");
    expect(APP_PAGE).toContain('"/changes?run=" + encodeURIComponent(t.run)');
    expect(APP_PAGE).toContain('id="pmnote"');
    // + Worker asks for a planner only in an office that plans: a simple office works without one.
    expect(APP_PAGE).toContain('var noPlan = teamOffices().length > 1 && !simple &&');
    const done = await engine.approveTicket(id, t.id, {});
    expect(done.status).toBe("shipped");
    expect(done.history.at(-1)!.note).toMatch(/You approved it\. Kept on main\. There's no remote to push to\. No deploy command is set\./);
    expect(readFileSync(join(dir, "notes.txt"), "utf8").trim()).toBe("notes");
    expect(((await officeApi(new RunStore(dir), `api/runs/${now.run}`)).body as { waiting: unknown }).waiting).toBeNull();
  });

  it("undoes a kept ticket on your branch only, and tells the team", async () => {
    const { dir, id, g, command, engine, deployed, onRemote } = await shipping();
    const t = await signedOff(engine, id);
    await expect(engine.undoInfo(id, t.id)).rejects.toThrow("no kept changes");
    const { branch, head, remote } = await engine.pushInfo(id);
    expect((await engine.approveTicket(id, t.id, { branch, head, remote: remote!.name, deploy: command })).status).toBe("deployed");
    expect(deployed()).toBe(true);
    const shown = async () => (await engine.tickets(id)).tickets.find((x) => x.id === t.id)!;
    expect((await shown()).undo).toEqual({ done: false });

    const info = await engine.undoInfo(id, t.id), sent = onRemote();
    expect(info).toMatchObject({ blocked: null, target: "main", files: ["notes.txt"], pushed: true, deployed: true, after: [], database: [], packages: false });
    await expect(engine.undoTicket(id, t.id, {})).rejects.toThrow("changed since you looked");
    expect(existsSync(join(dir, "notes.txt"))).toBe(true);
    const done = await engine.undoTicket(id, t.id, { head: info.head });
    expect([done.status, done.history.at(-1)!.note]).toEqual(["closed", expect.stringMatching(/^Undone: a new commit on main .* until you push\. .* until you deploy again\.$/)]);
    expect([existsSync(join(dir, "notes.txt")), onRemote(), g("log", "-1", "--format=%s")]).toEqual([false, sent, expect.stringMatching(/^Undo: /)]);
    expect((await shown()).undo).toEqual({ done: true });
    await expect(engine.undoTicket(id, t.id, { head: g("rev-parse", "HEAD") })).rejects.toThrow("undone already");
    expect((await engine.memory(id)).folder).toBeTruthy();
    const decisions = g("ls-files", "-o", "-c", "--", "*Decisions.md").split("\n").filter(Boolean)[0] ?? ".ai-connectors/brain/AI Office/Decisions.md";
    expect(readFileSync(join(dir, decisions), "utf8")).toContain("Undid T-1, Add a notes file");
  });

  it("stops an approval at a file that may hold a password or a key, until you say to keep it anyway", async () => {
    const { dir, id } = await project(team({ secret: true }));
    const engine = app!.engine;
    const t = await engine.createTicket(id, good);
    await engine.settle(id);
    expect((await engine.changes(id, (await engine.tickets(id)).tickets[0]!.run!)).warnings!.map((w) => w.path)).toEqual([".env"]);
    const held = await engine.approveTicket(id, t.id, {});
    expect(held.status).toBe("needs-approval");
    expect(held.history.at(-1)!.note).toMatch(/\.env[\s\S]*Press Keep to keep it anyway, or throw it away\./);
    expect(existsSync(join(dir, "notes.txt"))).toBe(false);
    // Only a plain yes counts, not just anything that is there.
    expect((await engine.approveTicket(id, t.id, { anyway: "no" })).status).toBe("needs-approval");
    expect((await engine.approveTicket(id, t.id, { anyway: true })).status).toBe("shipped");
    expect(existsSync(join(dir, ".env"))).toBe(true);
  });

  it("only keeps a ticket's changes, unless you ticked the push or the deploy", async () => {
    const { dir, id, g, onRemote, engine, deployed } = await shipping();
    const start = onRemote();
    const kept = await signedOff(engine, id);
    // Nothing ticked: it lands on your branch and stays on this computer.
    const done = await engine.approveTicket(id, kept.id, { branch: "main", head: g("rev-parse", "HEAD") });
    expect(done.status).toBe("shipped");
    expect(done.history.at(-1)!.note).toBe("You approved it. Kept on main. Not pushed. Not deployed.");
    expect(existsSync(join(dir, "notes.txt"))).toBe(true);
    expect([onRemote(), deployed()]).toEqual([start, false]);
  });

  it("deploys without pushing when only the deploy is ticked, and only from the commit you were shown", async () => {
    const { dir, id, g, onRemote, engine, deployed, command } = await shipping();
    const start = onRemote();
    const t = await signedOff(engine, id);
    const head = g("rev-parse", "HEAD");
    for (const seen of [{ branch: "main", head: "0".repeat(40) }, { branch: "other", head }]) {
      await expect(engine.approveTicket(id, t.id, { ...seen, deploy: command })).rejects.toThrow(/changed since you looked, so nothing was kept or deployed/);
    }
    for (const seen of [{ deploy: command }, { remote: "origin", branch: "main" }]) await expect(engine.approveTicket(id, t.id, seen)).rejects.toThrow(/Say which branch and commit/);
    expect([existsSync(join(dir, "notes.txt")), deployed()]).toEqual([false, false]);
    const done = await engine.approveTicket(id, t.id, { branch: "main", head, deploy: command });
    expect(done.status).toBe("deployed");
    expect(done.history.at(-1)!.note).toMatch(/^You approved it\. Kept on main\. Not pushed\. Deployed main at /);
    expect([onRemote(), deployed()]).toEqual([start, true]);
  });

  it.each(["deploy", "push"])("keeps the changes but doesn't %s when a commit lands on your branch while it keeps them", async (what) => {
    const { id, g, onRemote, engine, deployed, command } = await shipping();
    const start = onRemote();
    const t = await signedOff(engine, id);
    const head = g("rev-parse", "HEAD");
    // A commit from outside the app, right between the look at the branch and the merge.
    const e = engine as unknown as { vaultInside(p: string): Promise<string[]> };
    const real = e.vaultInside.bind(engine);
    e.vaultInside = async (p) => {
      if (g("rev-parse", "HEAD") === head) g("commit", "-q", "--allow-empty", "-m", "Not on show");
      return real(p);
    };
    const done = await engine.approveTicket(id, t.id, { branch: "main", head, ...(what === "deploy" ? { deploy: command } : { remote: "origin" }) });
    expect(done.history.at(-1)!.note).toMatch(what === "deploy" ? /Kept on main.*Your branch moved while I kept them, so I didn't deploy/ : /Kept on main, but not pushed: .*isn't where I expected/);
    expect([onRemote(), deployed()]).toEqual([start, false]);
  });

  it("finishes a change from the chat with the same boxes as a ticket", async () => {
    const { dir, id, g, onRemote, engine, deployed } = await shipping();
    const start = onRemote();
    const { run } = await engine.start(id, { task: "Add a notes file", quick: true });
    await engine.settle(id);
    await engine.approve(id, run).catch(() => undefined);
    await engine.settle(id);
    const head = g("rev-parse", "HEAD");
    await expect(engine.finish(id, run, { branch: "main", head: "0".repeat(40), remote: "origin" })).rejects.toThrow(/nothing was kept or pushed/);
    expect(existsSync(join(dir, "notes.txt"))).toBe(false);
    expect(await engine.finish(id, run, { branch: "main", head, remote: "origin" })).toEqual({ status: "shipped", note: "Kept on main and pushed 2 commits to origin/main. Not deployed." });
    expect(onRemote()).not.toBe(start);
    expect(onRemote()).toBe(g("rev-parse", "HEAD"));
    expect(deployed()).toBe(false);
  });

  it("ships a signed-off ticket on its own with autopilot on, but holds a critical one for you", async () => {
    const remote = tempDir();
    execFileSync("git", ["init", "-q", "--bare", "-b", "main"], { cwd: remote, stdio: "pipe" });
    const { dir, id, g } = await project(team(), (d) => {
      const r = readFileSync(join(d, RECIPE_FILE), "utf8");
      writeFileSync(join(d, RECIPE_FILE), r);
    });
    const recipe = await loadRecipe(dir);
    recipe.tickets = { autoShip: true };
    recipe.deploy = { command: 'node -e "console.log(1)"', timeoutMinutes: 1 };
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
    g("commit", "-q", "-am", "Autopilot on");
    g("remote", "add", "origin", remote);
    g("push", "-q", "-u", "origin", "main");
    const engine = app!.engine;

    const critical = await engine.createTicket(id, { ...good, title: "Critical notes", priority: "critical" });
    await engine.settle(id);
    let all = (await engine.tickets(id)).tickets;
    expect(all.find((x) => x.id === critical.id)!.status).toBe("needs-approval");
    expect(all.find((x) => x.id === critical.id)!.history.at(-1)!.note).toMatch(/It's critical, so it waits for your approval/);

    // While it waits, the next ticket waits too, so nothing builds on a branch about to change.
    const normal = await engine.createTicket(id, good);
    await engine.settle(id);
    expect((await engine.tickets(id)).tickets.find((x) => x.id === normal.id)!.status).toBe("new");

    // Closing the critical one throws its changes away, and the next one goes all the way out.
    await engine.closeTicket(id, critical.id);
    await engine.settle(id);
    all = (await engine.tickets(id)).tickets;
    expect(all.find((x) => x.id === critical.id)!.status).toBe("closed");
    const shipped = all.find((x) => x.id === normal.id)!;
    expect(shipped.status).toBe("deployed");
    expect(shipped.history.at(-1)!.note).toMatch(/it went out without asking you\. Kept on main and pushed \d+ commits? to origin\/main\./);
    expect(execFileSync("git", ["rev-parse", "main"], { cwd: remote }).toString().trim()).toBe(g("rev-parse", "HEAD"));
  });

  it("runs the tickets to do in the order you put them", async () => {
    const { id } = await project(team());
    const engine = app!.engine;
    const critical = await engine.createTicket(id, { ...good, priority: "critical" });
    await engine.settle(id);
    // The critical one waits for approval, so these wait in line.
    const [a, b] = [await engine.createTicket(id, { ...good, title: "First in" }), await engine.createTicket(id, { ...good, title: "Second in" })];
    const all = async () => await engine.tickets(id);
    expect((await all()).line).toEqual([a.id, b.id]);
    expect((await all()).tickets.map((t) => [t.id, t.column]).sort()).toEqual([[critical.id, "you"], [a.id, "todo"], [b.id, "todo"]]);
    for (const bad of [undefined, "T-1", [1], ["T-1 "], ["../T-1"], Array(5001).fill("T-1")]) await expect(engine.orderTickets(id, bad)).rejects.toThrow(/order/);

    const res = await fetch(`${app!.origin}/api/projects/${id}/tickets/order`, { method: "POST", headers: { "content-type": "application/json", cookie: "aic_key=k", origin: app!.origin }, body: JSON.stringify({ ids: [b.id, a.id] }) });
    expect([res.status, await res.json()]).toEqual([200, { line: [b.id, a.id] }]);
    await engine.closeTicket(id, critical.id);
    await engine.settle(id);
    expect((await all()).tickets.find((t) => t.id === b.id)!.status).toBe("needs-approval");
    expect((await all()).line).toEqual([a.id]);
  });

  it("keeps a ticket that waits out a usage limit in line, saying when it goes on, instead of failing it", async () => {
    const later = new Date(Date.now() + 2 * 3600_000).toISOString();
    const out: StepOutcome = { kind: "limit", message: "You've hit your usage limit", limits: { at: new Date().toISOString(), windows: [{ name: "five_hour", usedPercent: 100, resetsAt: later, windowMinutes: 300 }] } };
    const agents = { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") };
    for (let i = 0; i < 6; i++) { agents.claude.then(out); agents.codex.then(out); }
    const { id } = await project(agents as unknown as ReturnType<typeof team>);
    const engine = app!.engine;
    const t = await engine.createTicket(id, good);
    await engine.settle(id);
    const now = (await engine.tickets(id)).tickets.find((x) => x.id === t.id)!;
    expect(now.status).not.toBe("failed");
    const note = now.history.at(-1)!.note;
    expect(note).toMatch(/^Waiting for a usage limit to reset\./);
    expect(note).toMatch(/limit resets .*picks the task back up by itself/);
    expect(note).not.toMatch(/ai-connectors resume|Pick it up once/);
    await engine.stopAll();
  });

  it("marks a ticket failed with the reason when the team can't finish it, and lets you try again", async () => {
    const agents = team({ reviewFindings: () => [{ severity: "blocking", file: null, note: "Criterion 2 isn't met." }] });
    const { id } = await project(agents);
    const engine = app!.engine;
    const t = await engine.createTicket(id, good);
    await engine.settle(id);
    let now: Ticket = (await engine.tickets(id)).tickets[0]!;
    expect(now.status).toBe("failed");
    expect(now.history.at(-1)!.note).toMatch(/^It (paused|stopped):/);
    await expect(engine.approveTicket(id, t.id, {})).rejects.toThrow(/isn't waiting for your approval/);
    now = await engine.retryTicket(id, t.id);
    expect(["new", "in-progress"]).toContain(now.status);
    await engine.settle(id);
  });

  it("has a Tickets page with the form, the list and the autopilot switch", () => {
    for (const id of ['id="tickets"', 'id="tkform"', 'id="tktitle"', 'id="tkacceptance"', 'id="tkpriority"', 'id="tklist"', 'id="autoship"']) {
      expect(APP_PAGE).toContain(id);
    }
    expect(APP_PAGE).toContain('"/tickets"');
    // Three boxes to fill in; what has a sensible answer already sits behind More.
    const form = APP_PAGE.slice(APP_PAGE.indexOf('id="tkform"'), APP_PAGE.indexOf('id="tksubmit"')), more = form.indexOf('id="tkmore"');
    expect(form.slice(0, more).match(/<(?:input|textarea|select)\b/g)).toHaveLength(3);
    for (const id of ["tktype", "tkpriority", "tksize", "tkarea", "tksketch", "tkissueopen"]) expect(form.indexOf(`id="${id}"`)).toBeGreaterThan(more);
  });
});
