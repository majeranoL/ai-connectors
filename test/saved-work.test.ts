import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RunStore } from "../src/core/store.js";
import { TicketStore } from "../src/core/tickets.js";
import type { AppServer } from "../src/desktop/server.js";
import { officeApi } from "../src/office/server.js";
import { blocking, officeOn, ok, review, tempGitRepo, ticketForm } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const ownerOf = async (dir: string, run: string) => ((await officeApi(new RunStore(dir), "api/runs")).body as Array<{ id: string; ticket: string | null }>).find((r) => r.id === run)!.ticket;

describe("a ticket that left work behind", () => {
  it("says where a closed ticket's finished work from an earlier run is, and lets you keep it in the chat", async () => {
    const dir = tempGitRepo();
    const office = await officeOn(dir);
    app = office.app;
    const { id, engine, ticket, git } = office;
    await engine.createTicket(id, ticketForm);
    await engine.settle(id);
    const first = (await ticket()).run!;
    expect((await ticket()).saved).toEqual([]);
    expect(await ownerOf(dir, first)).toBe("T-1");
    // What the version before left of a ticket that was tried again: its run is forgotten.
    await new TicketStore(dir).move("T-1", "new", "Back in line to try again.", { run: null });
    await engine.closeTicket(id, "T-1");
    const t = await ticket();
    const branch = `ai-connectors/${first}`;
    expect(t.saved).toEqual([{ run: first, branch, path: join(dir, ".ai-connectors", "worktrees", first), files: 1, finished: true }]);
    expect(t.history.at(-1)!.note).toContain(`Work from an earlier run is still saved on ${branch}.`);
    expect(await ownerOf(dir, first)).toBeNull();
    // It doesn't hold up the next ticket.
    await engine.createTicket(id, { ...ticketForm, title: "Another one" });
    await engine.settle(id);
    expect((await ticket(2)).status).toBe("needs-approval");
    await engine.closeTicket(id, "T-2");
    await engine.keep(id, first);
    expect((await ticket()).saved).toEqual([]);
    expect(git("ls-files")).toContain("work.txt");
  });

  it("says it on a ticket you started over, too, and stops once that work is thrown away", async () => {
    let fine = false;
    const dir = tempGitRepo();
    const office = await officeOn(dir, (call, req) => (call === "review" && req.prompt.includes("review the code changes") && !fine ? ok(review([blocking("No.")])) : undefined));
    app = office.app;
    const { id, engine, ticket } = office;
    await engine.createTicket(id, ticketForm);
    await engine.settle(id);
    const first = (await ticket()).run!;
    fine = true;
    await engine.startOverTicket(id, "T-1");
    await engine.settle(id);
    expect((await ticket()).saved).toMatchObject([{ run: first, files: 1, finished: false }]);
    // Unfinished work isn't offered as a task to pick up in the chat: its ticket went another way.
    expect(await ownerOf(dir, first)).toBe("T-1");
    await engine.discard(id, first);
    expect((await ticket()).saved).toEqual([]);
  });

  it("says nothing on a closed ticket whose changes were thrown away", async () => {
    const dir = tempGitRepo();
    const office = await officeOn(dir);
    app = office.app;
    await office.engine.createTicket(office.id, ticketForm);
    await office.engine.settle(office.id);
    const t = await office.engine.closeTicket(office.id, "T-1");
    expect(t.history.at(-1)!.note).toBe("Closed. Any changes it made were thrown away.");
    expect((await office.ticket()).saved).toEqual([]);
    expect(existsSync(join(dir, "work.txt"))).toBe(false);
  });
});
