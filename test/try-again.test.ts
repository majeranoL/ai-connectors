import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TicketStore } from "../src/core/tickets.js";
import type { AppServer } from "../src/desktop/server.js";
import { blocking, officeOn, ok, review, tempGitRepo, ticketForm } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const checksCode = (prompt: string) => prompt.includes("review the code changes");

/** A ticket that failed after its rounds: the review of its code finds a problem until `fine` says so. */
async function failed(fine: () => boolean) {
  const dir = tempGitRepo();
  const office = await officeOn(dir, (call, req) => (call === "review" && checksCode(req.prompt) && !fine() ? ok(review([blocking("The colors differ.")])) : undefined));
  app = office.app;
  await office.engine.createTicket(office.id, ticketForm);
  await office.engine.settle(office.id);
  const t = await office.ticket();
  expect(t.status).toBe("failed");
  expect(t.goesOn).toBe(true);
  return { ...office, dir, first: t.run!, before: office.calls.length };
}

describe("Try again on a failed ticket", () => {
  it("goes on in the same run, with the plan and the work it has", async () => {
    let fine = false;
    const { id, engine, ticket, calls, runs, first, before, prompts } = await failed(() => fine);
    fine = true;
    await engine.retryTicket(id, "T-1");
    await engine.settle(id);
    const t = await ticket();
    expect(t).toMatchObject({ status: "needs-approval", run: first });
    // One fix and one check, where a new start pays for a plan, its check, a build and its check.
    expect(calls.slice(before)).toEqual(["build", "review"]);
    expect(prompts.at(-2)).toContain("The colors differ.");
    expect(await runs()).toHaveLength(1);
  });

  it("starts over only when you say so, and leaves the earlier work on its branch", async () => {
    let fine = false;
    const { id, dir, engine, ticket, calls, runs, first, before, git } = await failed(() => fine);
    fine = true;
    await engine.startOverTicket(id, "T-1");
    await engine.settle(id);
    const t = await ticket();
    expect(t.status).toBe("needs-approval");
    expect(t.run).not.toBe(first);
    expect(calls.slice(before)).toEqual(["plan", "review", "build", "review"]);
    expect(t.history.map((h) => h.note)).toContain(`You started it over, from a new plan. The earlier work stays on ai-connectors/${first}.`);
    expect(await runs()).toHaveLength(2);
    expect(git("branch", "--list", `ai-connectors/${first}`)).not.toBe("");
    expect(existsSync(join(dir, ".ai-connectors", "worktrees", first, "work.txt"))).toBe(true);
  });

  it("doesn't run finished work again when only what came after it failed", async () => {
    const office = await officeOn(tempGitRepo());
    app = office.app;
    const { id, engine, ticket, calls } = office;
    await engine.createTicket(id, ticketForm);
    await engine.settle(id);
    const before = calls.length;
    const store = new TicketStore((await office.engine.project(id)).path);
    await store.move("T-1", "failed", "It couldn't be kept.");
    expect((await ticket()).goesOn).toBe(true);
    await engine.retryTicket(id, "T-1");
    await engine.settle(id);
    expect((await ticket()).status).toBe("needs-approval");
    expect(calls).toHaveLength(before);
    await engine.approveTicket(id, "T-1", {});
    expect((await ticket()).status).toBe("shipped");
  });

  it("starts from a new plan when the work is gone, and says so with one button", async () => {
    let fine = false;
    const { id, dir, engine, ticket, git, first, before, calls } = await failed(() => fine);
    git("worktree", "remove", "--force", join(dir, ".ai-connectors", "worktrees", first));
    fine = true;
    expect((await ticket()).goesOn).toBe(false);
    await engine.retryTicket(id, "T-1");
    await engine.settle(id);
    expect((await ticket()).status).toBe("needs-approval");
    expect(calls.slice(before)[0]).toBe("plan");
  });

  it("works on tickets and runs saved by the version before", async () => {
    let fine = false;
    const { id, dir, engine, ticket, first } = await failed(() => fine);
    const file = join(dir, ".ai-connectors", "runs", first, "run.json");
    const old = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    expect("checklist" in old).toBe(true);
    delete old.checklist;
    rmSync(file);
    (await import("node:fs")).writeFileSync(file, JSON.stringify(old));
    fine = true;
    await engine.retryTicket(id, "T-1");
    await engine.settle(id);
    expect(await ticket()).toMatchObject({ status: "needs-approval", run: first });
  });

  it("takes a change you type in the chat along, in the work it has", async () => {
    let fine = false;
    const office = await officeOn(tempGitRepo(), (call) => (call === "review" && !fine ? ok(review([blocking("Too dark.")])) : undefined));
    app = office.app;
    const { id, engine, ticket, calls, prompts, runs } = office;
    const { conversation } = await engine.chat(id, "make the login button blue");
    await engine.settle(id);
    expect((await ticket()).status).toBe("failed");
    const before = calls.length;
    fine = true;
    await engine.chat(id, "make the logout button blue too", conversation);
    await engine.settle(id);
    const t = await ticket();
    expect(t.status).toBe("needs-approval");
    expect(t.more).toEqual([]);
    expect(calls.slice(before)).toEqual(["build", "review"]);
    expect(prompts.at(-2)!.split("Findings:").at(-1)).toContain("make the logout button blue too");
    expect(await runs()).toHaveLength(1);
  });
});
