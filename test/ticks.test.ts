import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { Recipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { renumbered, worstTicks } from "../src/core/ticks.js";
import type { AppServer } from "../src/desktop/server.js";
import { FakeAgent, minor, officeOn, ok, review, tempGitRepo, ticketForm } from "./helpers.js";

const TEAM = {
  members: [
    { name: "Mia", title: "Project manager", agent: "claude", roles: ["plan", "answer"] },
    { name: "Fay", title: "Frontend developer", agent: "claude", roles: ["code"] },
    { name: "Quinn", title: "QA engineer", agent: "claude", roles: ["review"] },
  ],
};
const one = (pm: Record<string, unknown> = {}) => Recipe.parse({ team: TEAM, pm: { on: true, ...pm }, saving: { on: true, oneSession: true } });
const LIST = ["The button is blue", "A receipt arrives by email", "It works on a phone"];
const built = (over: Record<string, unknown> = {}) => (req: StepRequest) => {
  writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
  return ok(
    {
      outcome: "done", size: "normal", why: "One screen.", touches: [], plan: "", questions: [], estimateTokens: 1000, summary: "Done.", filesChanged: ["notes.txt"],
      decisions: [], lessons: [], title: "Blue button", doneWhen: LIST, ...over,
    },
    { sessionId: "one" },
  );
};
type Say = { point: number; result: "passed" | "failed" | "person"; note?: string };
const checked = (ticks: Say[], findings: Parameters<typeof review>[0] = []) => ok({ ...review(findings), ticks: ticks.map((t) => ({ note: "", ...t })) });
const start = (claude: FakeAgent, recipe = one(), planFirst = false) => {
  const runner = new Runner({ repoDir: tempGitRepo(), adapters: { claude, codex: new FakeAgent("codex") }, retryWaitsMs: [0, 0] });
  return { runner, state: runner.start("T-1 · Blue button", recipe, { pm: { size: null }, writeUp: { planFirst } }) };
};
const said = (ticks: unknown) => (ticks as Array<{ result: string; who: string; by: string } | null>).map((t) => (t ? `${t.result} ${t.who} ${t.by}` : null));

describe("the done-when list, ticked", () => {
  it("has QA's answer for each point, and says so when it gave none", async () => {
    const claude = new FakeAgent("claude").then(built(), checked([{ point: 1, result: "passed" }, { point: 2, result: "person", note: "Pay 1 peso: a receipt should arrive." }]));
    const s = await start(claude).state;
    expect(s.status).toBe("done");
    expect(said(s.ticks)).toEqual(["passed qa Quinn", "person qa Quinn", null]);
    // What only you can check is on your list once, in the same words.
    expect(s.checklist).toEqual(["Pay 1 peso: a receipt should arrive."]);
    expect(s.ticks![1]!.note).toBe(s.checklist![0]);
    expect(claude.calls[1]!.prompt).toMatch(/ticks: one for each of the 3 numbered acceptance criteria/);
    expect(claude.calls[1]!.prompt).not.toContain("report each of these that isn't met as a blocking finding");
  });

  it("sends a point QA fails back to the builder, who can't change the list to get past it", async () => {
    const claude = new FakeAgent("claude").then(
      built(),
      checked([{ point: 1, result: "failed", note: "It is still green." }, { point: 2, result: "passed" }, { point: 3, result: "passed" }]),
      built({ doneWhen: ["It works on a phone"] }),
      checked([1, 2, 3].map((point) => ({ point, result: "passed" as const }))),
    );
    const s = await start(claude).state;
    expect(claude.calls[2]!.prompt).toMatch(/Not met: The button is blue\. It is still green\./);
    expect(s.writeUp!.doneWhen).toEqual(LIST);
    expect(s.status).toBe("done");
    expect(said(s.ticks)).toEqual(LIST.map(() => "passed qa Quinn"));
  });

  it("asks you when a point still fails after the fix round, with the point marked", async () => {
    const no = checked([{ point: 1, result: "failed", note: "Still green." }]);
    const s = await start(new FakeAgent("claude").then(built(), no, built(), no)).state;
    expect(s.pm!.ask).toMatchObject({ kind: "stuck", text: expect.stringContaining("Not met: The button is blue") });
    expect(said(s.ticks)[0]).toBe("failed qa Quinn");
  });

  it("calls it the builder's word on a small ticket without QA, and spends no round on what the builder failed", async () => {
    const claude = new FakeAgent("claude").then(built({ size: "small", ticks: [{ point: 1, result: "passed", note: "" }, { point: 3, result: "failed", note: "The menu needs a redesign." }] }));
    const s = await start(claude).state;
    expect([s.status, claude.calls.length]).toEqual(["done", 1]);
    expect(said(s.ticks)).toEqual(["passed builder Mia", null, "failed builder Mia"]);
  });

  it("never lets a failing test pass as something for you to check", async () => {
    const claude = new FakeAgent("claude").then(built(), checked([{ point: 1, result: "person", note: "The tests fail." }]), built(), checked([{ point: 1, result: "passed" }]));
    const s = await start(claude).state;
    expect(claude.calls).toHaveLength(4);
    expect(s.checklist ?? []).toEqual([]);
  });

  it("starts over when you add something, with a list the session writes again", async () => {
    const claude = new FakeAgent("claude").then(built(), checked([1, 2, 3].map((point) => ({ point, result: "passed" as const }))));
    const { runner, state } = start(claude);
    const first = await state;
    claude.then(built({ doneWhen: [...LIST, "The footer is blue"] }), checked([{ point: 4, result: "passed" }]));
    const s = await runner.resume(first.id, { more: "Also make the footer blue" });
    expect(s.writeUp!.doneWhen).toHaveLength(4);
    expect(said(s.ticks)).toEqual([null, null, null, "passed qa Quinn"]);
  });

  it("shows no old ticks on a new list whose plan waits for you", async () => {
    const plan = (doneWhen: string[]) => built({ outcome: "big", size: "big", plan: "1. Change the button", filesChanged: [], doneWhen });
    const claude = new FakeAgent("claude").then(plan(LIST), built(), checked([1, 2, 3].map((point) => ({ point, result: "passed" as const }))));
    const { runner, state } = start(claude, one(), true);
    const first = await runner.resume((await state).id, {});
    expect(said(first.ticks)).toEqual(LIST.map(() => "passed qa Quinn"));
    claude.then(plan(["The footer is blue", ...LIST]));
    const s = await runner.resume(first.id, { more: "Also make the footer blue" });
    expect(s.pm!.ask).toMatchObject({ kind: "plan" });
    expect(s.writeUp!.doneWhen[0]).toBe("The footer is blue");
    expect(s.ticks ?? null).toBeNull();
  });

  it("goes by the words of a point when the builder numbers its own list another way", () => {
    const tick = (point: number, result: "passed" | "failed" | "person" = "passed") => ({ point, result, note: "" });
    expect(renumbered([tick(1), tick(2)], ["It works on a phone", "Something new"], LIST)).toEqual([tick(3)]);
    expect(renumbered([tick(2)], [], LIST)).toEqual([tick(2)]);
  });

  it("goes by the worst answer when several people check", () => {
    const say = (point: number, result: "passed" | "failed" | "person") => ({ point, result, note: "" });
    expect(worstTicks([[say(1, "passed"), say(2, "person")], [say(1, "failed"), say(2, "passed"), say(3, "passed")]]).map((t) => `${t.point} ${t.result}`)).toEqual(["1 failed", "2 person", "3 passed"]);
  });
});

describe("the ticked list on a ticket", () => {
  let app: AppServer | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("comes from the full team's reviewer too, and a failed point is fixed first", async () => {
    let n = 0;
    const office = await officeOn(tempGitRepo(), (call, req) => {
      if (call !== "review" || !req.prompt.includes("review the code changes")) return;
      n += 1;
      return checked([{ point: 1, result: n === 1 ? "failed" : "passed", note: n === 1 ? "The header is red." : "" }], [minor("Rename a class")]);
    });
    app = office.app;
    await office.engine.createTicket(office.id, ticketForm);
    await office.engine.settle(office.id);
    const t = await office.ticket();
    expect(office.calls).toEqual(["plan", "review", "build", "review", "build", "review"]);
    expect(office.prompts[4]).toContain(`Not met: ${ticketForm.acceptance[0]}. The header is red.`);
    expect(t.status).toBe("needs-approval");
    expect(t.ticks).toEqual([expect.objectContaining({ result: "passed", who: "qa" })]);
  });

  it("says Not checked, not nothing, when nobody answered", async () => {
    const office = await officeOn(tempGitRepo());
    app = office.app;
    await office.engine.createTicket(office.id, ticketForm);
    await office.engine.settle(office.id);
    expect((await office.ticket()).ticks).toEqual([null]);
  });
});
