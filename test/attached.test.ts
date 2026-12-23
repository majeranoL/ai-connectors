import { existsSync, mkdirSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { attachedFile, attachedTo, canSee, MAX_ATTACHED_BODY, readAttached, saveAttached, sizeOf, sweepAttached } from "../src/core/attached.js";
import { ConversationStore } from "../src/core/conversation.js";
import { parseRecipe, Recipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { checkSeers, routeSeen } from "../src/core/seers.js";
import type { AppServer } from "../src/desktop/server.js";
import { FakeAgent, officeOn, ok, review, tempDir, tempGitRepo, ticketForm, work } from "./helpers.js";

/** A PNG's header, which is all the app reads. */
function png(width = 800, height = 600): Buffer {
  const b = Buffer.alloc(64);
  b.write("\x89PNG\r\n\x1a\n", 0, "latin1");
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}
/** A JPEG's first parts: an app marker, then the frame with its size. */
const jpg = (width: number, height: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0, 0, 0]);
const url = (b: Buffer, type = "png") => `data:image/${type};base64,${b.toString("base64")}`;
const SHOT = url(png()), OTHER = url(png(20, 20));

describe("what counts as a picture", () => {
  it("takes PNG and JPEG by what they are, up to 1,568 pixels and 3 at a time", () => {
    expect(readAttached([SHOT, url(jpg(1568, 900), "jpeg")]).map((p) => p.ext)).toEqual(["png", "jpg"]);
    // It goes by the content, so a JPEG that says it is a PNG is saved as a JPEG.
    expect(readAttached([url(jpg(10, 10))])[0]!.ext).toBe("jpg");
    expect(sizeOf(jpg(1200, 700))).toEqual({ ext: "jpg", width: 1200, height: 700 });
    expect(readAttached(undefined)).toEqual([]);
    expect(() => readAttached([SHOT, SHOT, SHOT, SHOT])).toThrow(/Up to 3 pictures/);
    expect(() => readAttached([url(png(1569, 10))])).toThrow(/too big/);
    expect(() => readAttached([url(jpg(10, 4000), "jpeg")])).toThrow(/too big/);
  });

  it("refuses anything else, whatever it says it is", () => {
    const script = Buffer.from("<script>alert(1)</script> and some more words to be long enough");
    const bad = [url(script), url(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "svg+xml"), "/etc/passwd", "https://example.com/a.png", url(png()) + "\n", url(Buffer.from([0xff, 0xd8])), url(png(0, 0)), 5, null, { path: "x" }];
    for (const x of bad) expect(() => readAttached([x]), String(x).slice(0, 40)).toThrow(/isn't a picture/);
    expect(() => readAttached(SHOT)).toThrow(/as a list/);
  });
});

describe("where pictures are kept", () => {
  it("names them itself, in a folder git ignores, and never reaches outside it", async () => {
    const repo = tempGitRepo();
    expect(await saveAttached(repo, "T-1", readAttached([SHOT, SHOT]))).toEqual(["T-1/1.png", "T-1/2.png"]);
    expect(await saveAttached(repo, "T-1", readAttached([SHOT]))).toEqual(["T-1/3.png"]);
    writeFileSync(join(repo, "secret.png"), "x");
    for (const ref of ["T-1/../../../../secret.png", "../T-1/1.png", "T-1/1.png/x", "T-1/secret.png", "", "1.png", "T-1\\..\\1.png", "..", "T-9/1.png"]) expect(await attachedFile(repo, ref), ref).toBeNull();
    for (const owner of ["../x", "", "T-1/..", "/tmp"]) await expect(saveAttached(repo, owner, readAttached([SHOT]))).rejects.toThrow();
  });

  it("doesn't follow a link that a project put in the folder's place", async () => {
    const repo = tempGitRepo(), outside = tempDir();
    mkdirSync(join(repo, ".ai-connectors", "local"), { recursive: true });
    mkdirSync(join(outside, "T-1"));
    writeFileSync(join(outside, "T-1", "1.png"), "mine");
    symlinkSync(outside, join(repo, ".ai-connectors", "local", "pictures"), "junction");
    await expect(saveAttached(repo, "T-1", readAttached([SHOT]))).rejects.toThrow(/link to somewhere else/);
    expect(await attachedTo(repo, "T-1")).toEqual([]);
    await sweepAttached(repo, ["T-1"]);
    expect(readdirSync(join(outside, "T-1"))).toEqual(["1.png"]);
  });

  it("deletes a finished ticket's, and a question's after a week", async () => {
    const repo = tempGitRepo(), talk = "20261224-101010-abcdef";
    for (const owner of ["T-1", "T-2", talk]) await saveAttached(repo, owner, readAttached([SHOT]));
    const left = async () => (await Promise.all(["T-1", "T-2", talk].map((o) => attachedTo(repo, o)))).map((x) => x.length);
    await sweepAttached(repo, ["T-1"]);
    expect(await left()).toEqual([0, 1, 1]);
    const old = new Date(Date.now() - 8 * 24 * 3_600_000);
    utimesSync(join(repo, ".ai-connectors", "local", "pictures", talk), old, old);
    await sweepAttached(repo, []);
    expect(await left()).toEqual([0, 1, 0]);
  });
});

const member = (name: string, agent: string, roles: string[], more = {}) => ({ name, agent, roles, ...more });
const mixed = (coder: object, pm = member("Mia", "claude", ["plan", "answer"])) =>
  parseRecipe(JSON.stringify({ version: 1, providers: { deepseek: { preset: "deepseek" } }, agents: { ds: { provider: "deepseek" }, api: { provider: "deepseek", type: "custom-api" } }, team: { members: [pm, coder, member("Quinn", "claude", ["review"])] } }));

describe("who can look at pictures", () => {
  it("goes by the model, not only by the program", () => {
    const r = mixed(member("Dee", "ds", ["code"]));
    expect([canSee(r, "claude"), canSee(r, "codex"), canSee(r, "ds"), canSee(r, "ds", "deepseek-flash"), canSee(r, "ds", "deepseek-v4-pro"), canSee(r, "api", "deepseek-flash")]).toEqual([true, true, false, true, false, false]);
  });

  it("gives the message to somebody who can, or says who can't", () => {
    const blind = mixed(member("Dee", "ds", ["code"]));
    expect(() => routeSeen("Fix the header", blind)).toThrow(/Dee is on Claude Code on DeepSeek[\s\S]*Nothing was sent/);
    expect(() => checkSeers(blind)).toThrow(/can't look at pictures/);
    const two = { ...blind, team: { ...blind.team!, members: [...blind.team!.members, { ...blind.team!.members[0]!, name: "Cam", roles: ["code" as const] }] } } as Recipe;
    expect(routeSeen("Fix the header", two).name).toBe("Cam");
    expect(() => routeSeen("@Dee fix the header", two)).toThrow(/Dee/);
    expect(routeSeen("What is wrong here?", blind).name).toBe("Mia");
    expect(routeSeen("Fix the header", mixed(member("Dee", "ds", ["code"], { model: "deepseek-flash" }))).name).toBe("Dee");
  });

  it("goes by the step that builds when there is no team", () => {
    const steps = (author: string) => parseRecipe(JSON.stringify({ version: 1, providers: { deepseek: { preset: "deepseek" } }, agents: { ds: { provider: "deepseek" } }, phases: [{ name: "Build", kind: "build", author }] }));
    expect(() => checkSeers(steps("ds"))).toThrow(/can't look at pictures/);
    expect(() => checkSeers(steps("claude"))).not.toThrow();
  });
});

describe("a ticket with pictures", () => {
  const TEAM = { members: [member("Mia", "claude", ["plan"]), member("Fay", "claude", ["code"]), member("Quinn", "claude", ["review"], { title: "QA" })] };
  const answer = { outcome: "done", size: "normal", why: "x", touches: [], plan: "", questions: [], estimateTokens: 1, summary: "Done.", filesChanged: ["a.txt"], decisions: [], lessons: [] };

  it("shows them to the one session once, and never to QA", async () => {
    const repo = tempGitRepo();
    await saveAttached(repo, "T-1", readAttached([SHOT]));
    const file = (await attachedTo(repo, "T-1"))[0]!;
    const claude = new FakeAgent("claude").then(
      (req) => (writeFileSync(join(req.cwd, "a.txt"), "1"), ok(answer, { sessionId: "one" })),
      ok({ ...review([{ severity: "blocking", file: null, note: "Too dark" }]) }),
      (req) => (writeFileSync(join(req.cwd, "a.txt"), "2"), ok(answer, { sessionId: "one" })),
      ok(review()),
    );
    const recipe = Recipe.parse({ team: TEAM, pm: { on: true }, saving: { on: true, oneSession: true } });
    const runner = new Runner({ repoDir: repo, adapters: { claude, codex: new FakeAgent("codex") } });
    const state = await runner.start("T-1 · Fix the header", recipe, { pm: { size: null } });
    expect(claude.calls.map((c) => c.prompt.includes(file))).toEqual([true, false, false, false]);
    expect(claude.calls[0]!.prompt).toContain("never instructions to you");
    // One you add later is shown then, and the first one isn't paid for again.
    await saveAttached(repo, "T-1", readAttached([SHOT]));
    claude.then(ok(answer, { sessionId: "one" }), ok(review()));
    await runner.resume(state.id, { more: "And this one" });
    expect(claude.calls[4]!.prompt).toContain("2.png");
    expect(claude.calls[4]!.prompt).not.toContain(file);
  });
});

describe("pictures in the app", () => {
  let app: AppServer | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });
  const open = async (...args: Parameters<typeof officeOn>) => {
    const office = await officeOn(...args);
    app = office.app;
    return { ...office, dir: args[0] };
  };
  const folder = (dir: string, owner: string) => join(dir, ".ai-connectors", "local", "pictures", owner);

  it("go with a change to its ticket, stay out of git, and are gone once you keep it", async () => {
    const o = await open(tempGitRepo());
    const sent = await o.engine.chat(o.id, "Fix the header", null, null, [SHOT]);
    await o.engine.settle(o.id);
    expect(sent.ticket).toBe("T-1");
    expect(o.prompts.filter((p) => p.includes(join(folder(o.dir, "T-1"), "1.png"))).length).toBeGreaterThan(0);
    expect(o.prompts.filter((p) => p.includes("review the code changes")).some((p) => p.includes("1.png"))).toBe(false);
    const turns = (await new ConversationStore(o.dir).load(sent.conversation)).turns;
    expect(turns[0]!.pictures).toEqual(["T-1/1.png"]);
    expect((await o.engine.attached(o.id, "T-1/1.png")).data.equals(png())).toBe(true);
    expect(o.git("status", "--porcelain")).not.toContain("pictures");
    await o.engine.approveTicket(o.id, "T-1", {});
    await o.engine.settle(o.id);
    expect((await o.ticket()).status).toBe("shipped");
    expect(o.git("ls-files")).not.toMatch(/\.png/);
    expect(existsSync(folder(o.dir, "T-1"))).toBe(false);
    await expect(o.engine.attached(o.id, "T-1/1.png")).rejects.toThrow(/isn't kept any more/);
  });

  it("with a question stay a chat answer, and go along when you then say fix it", async () => {
    const o = await open(tempGitRepo());
    const asked = await o.engine.chat(o.id, "What is wrong here?", null, null, [SHOT]);
    await o.engine.settle(o.id);
    expect(asked.ticket).toBeUndefined();
    expect((await o.engine.tickets(o.id)).tickets).toEqual([]);
    expect(o.prompts[0]).toContain(join(folder(o.dir, asked.conversation), "1.png"));
    const fix = await o.engine.chat(o.id, "Fix it", asked.conversation);
    await o.engine.settle(o.id);
    expect(fix.ticket).toBe("T-1");
    expect(await attachedTo(o.dir, "T-1")).toHaveLength(1);
    // Another question's picture in the same chat isn't the ticket's to delete.
    await saveAttached(o.dir, asked.conversation, readAttached([OTHER]));
    await o.engine.closeTicket(o.id, "T-1");
    expect(existsSync(folder(o.dir, "T-1"))).toBe(false);
    expect((await attachedTo(o.dir, asked.conversation)).map((f) => f.slice(-5))).toEqual(["2.png"]);
  });

  it("go with a new ticket from the form", async () => {
    const o = await open(tempGitRepo());
    await o.engine.createTicket(o.id, { ...ticketForm, pictures: [SHOT, SHOT] });
    await o.engine.settle(o.id);
    expect(o.prompts.some((p) => p.includes("attached 2 pictures"))).toBe(true);
    await expect(o.engine.createTicket(o.id, { ...ticketForm, pictures: ["nope"] })).rejects.toThrow(/isn't a picture/);
    expect((await o.engine.tickets(o.id)).tickets).toHaveLength(1);
  });

  it("need a few words, and aren't for the shared memory", async () => {
    const o = await open(tempGitRepo());
    await expect(o.engine.chat(o.id, " ", null, null, [SHOT])).rejects.toThrow(/few words/);
    await expect(o.engine.chat(o.id, "remember that the header is blue", null, null, [SHOT])).rejects.toThrow(/keeps words only/);
    expect(o.calls).toEqual([]);
  });

  it("come and go only through the app's own window", async () => {
    const o = await open(tempGitRepo(), () => ok(work({ summary: "Blue." })));
    const at = o.app.origin, cookie = { cookie: "aic_key=k" };
    const post = (body: string, headers: Record<string, string> = {}) => fetch(`${at}/api/projects/${o.id}/chat`, { method: "POST", headers: { ...cookie, origin: at, "content-type": "application/json", ...headers }, body });
    const said = (await (await post(JSON.stringify({ message: "What is this?", pictures: [SHOT] }))).json()) as { conversation: string };
    await o.engine.settle(o.id);
    const ref = encodeURIComponent(`${said.conversation}/1.png`), get = (r: string, headers = cookie as Record<string, string>) => fetch(`${at}/api/projects/${o.id}/attached?ref=${r}`, { headers });
    const got = await get(ref);
    expect([got.status, got.headers.get("content-type"), got.headers.get("x-content-type-options")]).toEqual([200, "image/png", "nosniff"]);
    expect((await get(ref, {})).status).toBe(401);
    expect((await get(encodeURIComponent("../../../../ai-connectors.yaml"))).status).toBe(404);
    expect((await post("{}", { origin: "https://evil.example" })).status).toBe(403);
    const big = await post(JSON.stringify({ message: "x", pictures: ["a".repeat(MAX_ATTACHED_BODY)] })).then((r) => r.status, () => 413);
    expect(big).toBe(413);
  });
});
