import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { forPerson, settled } from "../src/core/baton.js";
import { Recipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { ticketTask } from "../src/core/tickets.js";
import type { AppServer } from "../src/desktop/server.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import { blocking, COMMUNITY, communityRepo, FakeAgent, installCommunity, officeOn, ok, review, tempGitRepo, ticketForm } from "./helpers.js";

const person = (note: string) => ({ severity: "person" as const, file: null, note });
const SIGN_IN = "Sign in with a real account: you should land on the dashboard.";

describe("what only the person can check", () => {
  it("never holds a failure: that goes back to the team", () => {
    const failures = ["3 tests fail in the backend.", "The build is broken.", "Tests are still failing", "`npm test` in frontend failed (exit code 1)", "There are failing tests", "The tests don't pass"];
    for (const note of failures) expect(settled([person(note)])[0]!.severity, note).toBe("blocking");
    const fine = [SIGN_IN, "Test a failed sign-in with your own account: it should say the password is wrong.", "The tests don't cover a real payment: pay 1 peso and check the receipt arrives.", "Look at it on a real phone."];
    for (const note of fine) expect(settled([person(note)])[0]!.severity, note).toBe("person");
    const state: { checklist?: string[] } = {};
    expect(forPerson(state, [SIGN_IN, "sign in with a real account, you should land on the dashboard", "The build is broken."])).toBe("The build is broken.");
    expect(state.checklist).toEqual([SIGN_IN]);
  });
});

describe("a ticket whose review needs the person", () => {
  let app: AppServer | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });
  const open = async (...args: Parameters<typeof officeOn>) => {
    const office = await officeOn(...args);
    app = office.app;
    await office.engine.createTicket(office.id, ticketForm);
    await office.engine.settle(office.id);
    return office;
  };

  it("ends at Needs your approval with the list on it, with no fix round and no step more", async () => {
    const { ticket, calls, prompts, git, id, engine } = await open(tempGitRepo(), (call, req) => (call === "review" && req.prompt.includes("review the code changes") ? ok(review([person(SIGN_IN)])) : undefined));
    const t = await ticket();
    expect(t.status).toBe("needs-approval");
    expect(t.checklist).toEqual([SIGN_IN]);
    expect(t.history.at(-1)!.note).toContain("One thing is left that only you can check.");
    expect(calls).toEqual(["plan", "review", "build", "review"]);
    expect(prompts.at(-1)).toContain('Use "person" for');
    await engine.approveTicket(id, "T-1", {});
    expect((await ticket()).status).toBe("shipped");
    expect(git("ls-files")).toContain("work.txt");
  });

  it("still sends a real failure back, also one a reviewer passed on to the person", async () => {
    const { ticket, calls, prompts } = await open(tempGitRepo(), (call, req, nth) => {
      if (call !== "review" || !req.prompt.includes("review the code changes")) return;
      return ok(review(nth === 2 ? [person("The build is broken."), person(SIGN_IN)] : []));
    });
    expect(calls).toEqual(["plan", "review", "build", "review", "build", "review"]);
    const fix = prompts[4]!.split("Findings:").at(-1)!;
    expect(fix).toContain("The build is broken.");
    expect(fix).not.toContain(SIGN_IN);
    expect((await ticket()).checklist).toEqual([SIGN_IN]);
  });

  it("fails, with no list, when a blocking problem stays", async () => {
    const { ticket } = await open(tempGitRepo(), (call, req) => (call === "review" && req.prompt.includes("review the code changes") ? ok(review([blocking("The colors differ."), person(SIGN_IN)])) : undefined));
    expect((await ticket()).status).toBe("failed");
  });

  it("never ships on autopilot with something left to check", async () => {
    const autoShip = (r: Recipe) => void (r.tickets = { ...r.tickets, autoShip: true });
    const { ticket } = await open(tempGitRepo(), (call, req) => (call === "review" && req.prompt.includes("review the code changes") ? ok(review([person(SIGN_IN)])) : undefined), autoShip);
    expect(await ticket()).toMatchObject({ status: "needs-approval", shipsItself: false });
  });

  it("lists tests that couldn't run, and never tests that failed", async () => {
    const dir = communityRepo();
    installCommunity(dir, ["", COMMUNITY.back]);
    const office = await officeOn(dir, (call, req) => {
      if (call === "build") writeFileSync(join(req.cwd, COMMUNITY.back, "result.txt"), "pass\n");
    });
    app = office.app;
    await office.engine.createTicket(office.id, ticketForm);
    await office.engine.settle(office.id);
    await office.engine.installTicket(office.id, "T-1", { skip: true });
    await office.engine.settle(office.id);
    const t = await office.ticket();
    expect(t.status).toBe("needs-approval");
    expect(t.checklist).toEqual(["Run the tests: `npm test` in Community-os-frontend couldn't run on this computer."]);
    expect(office.prompts.at(-1)).toContain("on the person's checklist already");
    await app.close();

    const failing = communityRepo();
    installCommunity(failing);
    const second = await open(failing, (call, req) => {
      if (call === "build") writeFileSync(join(req.cwd, COMMUNITY.back, "result.txt"), "fail\n");
    });
    const f = await second.ticket();
    expect(f.status).toBe("failed");
    expect(f.checklist ?? []).toEqual([]);
  }, 60_000);

  it("shows the list with boxes to tick on the approval box, and tells reviewers how to use it", () => {
    expect(APP_PAGE).toContain("Only you can check this");
    expect(ticketTask({ ...ticketForm, id: "T-1", answers: [] } as never)).toContain("severity person");
  });
});

describe("the same in PM mode", () => {
  const TEAM = {
    members: [
      { name: "Paula", agent: "claude", roles: ["plan"] },
      { name: "Devin", agent: "claude", roles: ["code"] },
      { name: "Quinn", agent: "claude", roles: ["review"] },
    ],
  };
  const run = async (forPersonList: string[]) => {
    const claude = new FakeAgent("claude");
    claude.then((req) => {
      writeFileSync(join(req.cwd, "login.txt"), "x\n");
      return ok({ outcome: "done", size: "small", why: "one file", touches: [], plan: "", questions: [], estimateTokens: 0, summary: "Done.", filesChanged: ["login.txt"], decisions: [], lessons: [], forPerson: forPersonList });
    }, ok(review()));
    const recipe = Recipe.parse({ team: TEAM, pm: { on: true, alwaysQa: [] }, saving: { on: true, oneSession: true } });
    return new Runner({ repoDir: tempGitRepo(), adapters: { claude, codex: new FakeAgent("codex") } }).start("Restyle it", recipe, { pm: { size: "small" } });
  };

  it("keeps the session's list on the run", async () => {
    const state = await run([SIGN_IN]);
    expect(state.status).toBe("done");
    expect(state.checklist).toEqual([SIGN_IN]);
  });

  it("asks you, instead of listing it, when the session says something fails", async () => {
    const state = await run(["The build is broken."]);
    expect(state.status).toBe("paused");
    expect(state.pm?.ask?.text).toContain("The build is broken. Go ahead for another try");
    expect(state.checklist).toEqual([]);
  });
});
