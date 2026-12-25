import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dropAttached } from "./attached.js";
import { inTurn, readShared, writeAtomic } from "./files.js";
import { MAIN_OFFICE_ID } from "./offices.js";
import type { GoalPart } from "./goal.js";
import type { InstallStep } from "./packages.js";
import { PICKS, SIZES, type PickedModel, type Size } from "./pmsettings.js";
import { asDescription, type IssueRef } from "./issues.js";
import type { PullRequest } from "./pullrequest.js";
import { STATE_DIR, type RunState } from "./store.js";
import type { PointTick } from "./ticks.js";

/**
 * Tickets: a proper write-up of what you want done, which the project manager (the planner) works
 * from. Each one walks a set path: planned, built, tested, checked by the PM against its acceptance
 * criteria, then kept, pushed and deployed. Critical tickets, and every ticket while autopilot
 * shipping is off, stop for your approval before anything leaves the run.
 */

export const TICKET_TYPES = ["feature", "bug", "change", "chore"] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

export const PRIORITIES = ["low", "normal", "high", "critical"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const TICKET_STATUSES = [
  "new",
  "needs-install",
  "needs-info",
  "planning",
  "planned",
  "in-progress",
  "in-qa",
  "pm-review",
  "needs-approval",
  "needs-go-ahead",
  "on-github",
  "shipped",
  "deployed",
  "failed",
  "closed",
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** What each status reads as, in the app and in notices. */
export const STATUS_LABEL: Record<TicketStatus, string> = {
  new: "New",
  "needs-install": "Needs packages",
  "needs-info": "Needs info",
  planning: "Planning",
  planned: "Planned",
  "in-progress": "In progress",
  "in-qa": "In QA",
  "pm-review": "PM review",
  "needs-approval": "Needs your approval",
  "needs-go-ahead": "Waiting for your go-ahead",
  "on-github": "On GitHub",
  shipped: "Shipped",
  deployed: "Deployed",
  failed: "Failed",
  closed: "Closed",
};

/** The statuses where the ticket waits on you. */
export const WAITS_ON_YOU: TicketStatus[] = ["needs-install", "needs-info", "needs-approval", "needs-go-ahead"];
/** Whether a ticket paused at the usage brake and waits for Go on or Stop here. */
export const atBrake = (t: Pick<Ticket, "status" | "brake">): boolean => t.status === "needs-go-ahead" && !!t.brake;
/** Reads in place of "Needs your approval" while a signed-off ticket only waits for the checkout. */
const WAITING_TO_SHIP = "Waiting to ship";

/** Whether a ticket waits for the checkout and ships without you. `soon`: whether something is still going to ship it. */
export function shipsItself(t: Pick<Ticket, "status" | "shipWhenFree">, soon = true): boolean {
  return soon && t.status === "needs-approval" && !!t.shipWhenFree;
}

/** What a ticket's status reads as. */
export function ticketLabel(t: Pick<Ticket, "status" | "shipWhenFree">, soon = true): string {
  return shipsItself(t, soon) ? WAITING_TO_SHIP : STATUS_LABEL[t.status];
}

/** The board's columns, left to right. */
export type Column = "todo" | "building" | "qa" | "you" | "done";
const COLUMN: Record<TicketStatus, Column> = {
  new: "todo",
  planning: "building",
  planned: "building",
  "in-progress": "building",
  "in-qa": "qa",
  "pm-review": "qa",
  "needs-install": "you",
  "needs-info": "you",
  "needs-approval": "you",
  "needs-go-ahead": "you",
  "on-github": "you",
  failed: "you",
  shipped: "done",
  deployed: "done",
  closed: "done",
};

/** The one column a ticket is in. One that ships by itself is past its review and needs nothing from you. */
export function columnOf(t: Pick<Ticket, "status" | "shipWhenFree">, soon = true): Column {
  return shipsItself(t, soon) ? "qa" : COLUMN[t.status];
}

/** The statuses where nothing more happens unless you start it again. */
export const FINISHED: TicketStatus[] = ["shipped", "deployed", "closed"];

export interface TicketInput {
  title: string;
  type: TicketType;
  description: string;
  acceptance: string[];
  area: string;
  priority: Priority;
  /** The office the ticket is for; missing means the main office. */
  office?: string;
  /** PM mode: the size you picked. Missing lets the PM pick. */
  size?: Size;
  /** PM mode: two or three quick designs to pick from before anything is built. */
  sketch?: true;
  /** The model you picked to build it. Missing means Automatic. */
  model?: string;
}

/** PM mode, as the ticket shows it: its size, the estimate, a running token total, and what the PM asks you. */
export interface TicketPm {
  size: Size | null;
  sizeBy: "pm" | "you" | null;
  estimate: number | null;
  tokens: number;
  limit: number | null;
  /** Tokens by member. */
  workers: Record<string, number>;
  ask: { kind: string; text: string } | null;
  /** The sketches to pick from, by name, while it asks for that. */
  sketches?: string[];
}

/** Why you closed a ticket or took it back: the scorecard goes by it. */
export const WHYS = ["bad", "unneeded", "elsewhere"] as const;
export type Why = (typeof WHYS)[number];

/** History lines the scorecard counts by, so they stay as they are: finished work you sent back, and a ticket autopilot shipped. */
export const SENT_BACK = "Going on with what you added.";
export const AUTO_SHIPPED = "QA and the project manager signed it off, so it went out without asking you.";

export interface TicketEntry {
  at: string;
  status: TicketStatus;
  note: string;
}

export interface Ticket extends TicketInput {
  id: string;
  status: TicketStatus;
  /** The run working on it now, or the last one that did. */
  run: string | null;
  /** The packages its project misses, which you install before any AI starts on it. */
  install?: InstallStep[];
  /** It starts without looking for packages: you said so, or they were just installed. */
  installOk?: boolean;
  /** What the PM asked before planning, still waiting on your answer. */
  questions: string[];
  /** Every question the PM has asked, so an answered one isn't asked again. */
  asked: string[];
  /** Answers you gave, in order. They go to the PM with the ticket. */
  answers: string[];
  history: TicketEntry[];
  /** Signed off on autopilot while the checkout was busy: it ships on its own once that's free. */
  shipWhenFree?: boolean;
  /** PM mode: how the ticket is going, from its run. */
  pm?: TicketPm;
  /** Made from a chat message: the conversation it came from, the message as the router reads it, and whether you asked to see the plan first. */
  chat?: { conversation: string; say: string; plan?: boolean };
  /** One part of a goal that was split: its goal, and its place in it. */
  goal?: GoalPart;
  /** The pull request it was opened as, in place of keeping it here. */
  pr?: PullRequest | null;
  /** The issue on GitHub it was made from. */
  issue?: IssueRef;
  /** What you added after the work started, for the team to do next. */
  more?: string[];
  /** What it asks you at the usage brake, or null when it waits for something else. */
  brake?: string | null;
  /** The plan that waits for your yes. */
  plan?: string | null;
  /** What only you can check before you keep it, like a real sign-in. */
  checklist?: string[];
  /** An answer for each acceptance point, once the work was checked: null for one that nobody answered. */
  ticks?: Array<PointTick | null>;
  /** Why you closed it or took it back, when you said. */
  why?: Why;
  /** What the team says it did, once it's done. */
  summary?: string;
  /** The tokens its work used, as of the last time the team stopped. */
  tokens?: number;
  /** Its place among the tickets still to do, once you put them in your own order. */
  rank?: number;
  createdAt: string;
  updatedAt: string;
}

export const MAX_TITLE = 120;
export const MAX_DESCRIPTION = 4000;
export const MAX_CRITERIA = 12;
/** How many times the PM may come back with questions before it plans with what it has. */
export const MAX_INFO_ROUNDS = 3;

export class TicketError extends Error {}

/**
 * Check a ticket you filled in. A ticket the PM can't work from is turned back with what's missing,
 * so a run never starts from a one-line wish.
 */
export function checkTicket(raw: unknown): TicketInput {
  const r = (raw ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const title = str(r.title);
  const description = str(r.description);
  const area = str(r.area);
  const type = TICKET_TYPES.includes(r.type as TicketType) ? (r.type as TicketType) : null;
  const priority = PRIORITIES.includes(r.priority as Priority) ? (r.priority as Priority) : null;
  const list = Array.isArray(r.acceptance) ? r.acceptance : typeof r.acceptance === "string" ? r.acceptance.split(/\r?\n/) : [];
  const acceptance = list
    .map((x) => str(x).replace(/^[-*•]\s*|^\d+[.)]\s*/, "").trim())
    .filter(Boolean);
  const problems: string[] = [];
  if (!title) problems.push("Give the ticket a title.");
  else if (title.length > MAX_TITLE) problems.push(`Keep the title under ${MAX_TITLE} characters.`);
  if (!type) problems.push("Pick a type: feature, bug, change or chore.");
  if (description.split(/\s+/).filter(Boolean).length < 8) problems.push("Describe what you want in a few sentences, so the project manager understands it: what it's for, and what happens now.");
  else if (description.length > MAX_DESCRIPTION) problems.push(`Keep the description under ${MAX_DESCRIPTION} characters.`);
  if (!acceptance.length) problems.push("Add at least one acceptance criterion: something you can check to say it's done.");
  else if (acceptance.length > MAX_CRITERIA) problems.push(`Keep it to ${MAX_CRITERIA} acceptance criteria or fewer.`);
  if (!priority) problems.push("Pick a priority: low, normal, high or critical.");
  if (problems.length) throw new TicketError(problems.join("\n"));
  const office = str(r.office);
  const size = SIZES.includes(r.size as Size) ? (r.size as Size) : null;
  if (r.size !== undefined && r.size !== null && r.size !== "" && r.size !== "auto" && !size) throw new TicketError("Pick a size: small, normal or big, or let the project manager pick.");
  return { title, type: type!, description, acceptance, area, priority: priority!, ...(office ? { office } : {}), ...(size ? { size } : {}), ...(r.sketch === true ? { sketch: true as const } : {}), ...(pickedModel(r.model) ? { model: pickedModel(r.model) } : {}) };
}

/** The model picked in the Model box, or undefined for Automatic. */
export function pickedModel(raw: unknown): PickedModel | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (!PICKS.includes(raw as PickedModel)) throw new TicketError("Pick Haiku, Sonnet or Opus, or leave it on Automatic.");
  return raw as PickedModel;
}

/** A ticket from one chat message. Its first session writes the real title and the "done when" list. */
export function chatTicket(message: string, office?: string | null): TicketInput {
  const line = message.split("\n").map((l) => l.trim()).find(Boolean) ?? message;
  return { title: line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line, type: "change", description: message, acceptance: [], area: "", priority: "normal", ...(office ? { office } : {}) };
}

/** A chat ticket's task text, before it is written up. */
export function chatTicketTask(t: Pick<Ticket, "id" | "title" | "description">): string {
  return `${t.id} · ${t.title}\n\n${t.description}`;
}

const DONE_WHEN = "\n\nAcceptance criteria:\n";

/** The same task once it is written up, so reviewers check the list and the commit gets the title. */
export function writtenUp(task: string, w: { title: string; doneWhen: string[] }): string {
  const [head] = task.split(DONE_WHEN) as [string];
  const titled = w.title ? head.replace(/^(T-\d+ · ).*/, (_, id: string) => id + w.title) : head;
  return w.doneWhen.length ? `${titled}${DONE_WHEN}${w.doneWhen.map((a, i) => `${i + 1}. ${a}`).join("\n")}` : titled;
}

/** The ticket a run was started for, by its task's first line. A ticket itself remembers only its newest run. */
export function ticketOfRun(r: { task: string }): string | null {
  return /^(T-\d+) · /.exec(r.task)?.[1] ?? null;
}

/** Whether a run may start again by itself. A ticket's run may only while the ticket is open and has no newer run. */
export function mayGoOn(r: { id: string; task: string }, tickets: readonly Ticket[]): boolean {
  const t = tickets.find((x) => x.run === r.id);
  return t ? !FINISHED.includes(t.status) : !ticketOfRun(r);
}

type Worked = Pick<RunState, "id" | "task" | "status" | "worktree" | "changes">;

/** The ticket a run belongs to: its newest run, or an earlier one. */
export function ticketFor(r: Worked, tickets: readonly Ticket[]): Ticket | null {
  const id = ticketOfRun(r);
  return tickets.find((t) => t.run === r.id) ?? tickets.find((t) => t.id === id) ?? null;
}

/** Whether a run still holds changes that its ticket no longer points you to: it was closed, or started over. */
export function leftBehind(r: Worked, t: Ticket): boolean {
  return !!r.worktree && !r.changes && r.status !== "running" && (FINISHED.includes(t.status) || t.run !== r.id);
}

/** The ticket that answers for a run, so the chat needn't. null for finished work its ticket left behind: you keep or throw that away in the chat. */
export function answersFor(r: Worked, tickets: readonly Ticket[]): Ticket | null {
  const t = ticketFor(r, tickets);
  return t && r.status === "done" && leftBehind(r, t) ? null : t;
}

/** The task text a ticket's run works from. The PM plans from it and the reviewers check against it. */
export function ticketTask(t: Ticket): string {
  const lines = [
    `${t.id} · ${t.title}`,
    "",
    `Type: ${t.type}. Priority: ${t.priority}.${t.area ? ` Area: ${t.area}.` : ""}`,
    "",
    t.issue ? asDescription(t.issue, t.description) : t.description,
    ...(t.goal ? ["", `This is part ${t.goal.n} of ${t.goal.of} of a bigger goal: ${t.goal.title}. What the parts before it made is in the code already. The parts after it are tickets of their own, so leave them out.`] : []),
    "",
    "Acceptance criteria:",
    ...t.acceptance.map((a, i) => `${i + 1}. ${a}`),
  ];
  if (t.answers.length) {
    lines.push("", "Answers to the project manager's questions:", ...t.answers.map((a) => `- ${a}`));
  }
  lines.push(
    "",
    "How this ticket is worked: the planner acts as project manager. If something the plan needs is missing from this ticket, " +
      "list it under openQuestions and keep the plan to what you can say now. Reviewers sign off for the project manager: " +
      "check every acceptance criterion.",
  );
  return lines.join("\n");
}

/**
 * The tickets still to do, in the order they run: critical first, then the order you gave them, then the ones
 * you gave no place, high before normal before low and the oldest first within each.
 */
export function inLine(tickets: Ticket[]): Ticket[] {
  const critical = (t: Ticket) => (t.priority === "critical" ? 0 : 1);
  const urgency = (t: Ticket) => PRIORITIES.indexOf(t.priority);
  return tickets
    .filter((t) => t.status === "new")
    .sort((a, b) => critical(a) - critical(b) || (a.rank ?? Infinity) - (b.rank ?? Infinity) || urgency(b) - urgency(a) || a.createdAt.localeCompare(b.createdAt));
}

/** Which ticket goes next in an office (the main one by default). A ticket without an office belongs to the main office, `mainId`. */
export function nextUp(tickets: Ticket[], office?: string | null, mainId: string = MAIN_OFFICE_ID): Ticket | null {
  const want = office ?? mainId;
  return inLine(tickets).find((t) => (t.office ?? mainId) === want) ?? null;
}

function ticketsDir(repoDir: string): string {
  return join(repoDir, STATE_DIR, "local", "tickets");
}

export class TicketStore {
  private dir: string;
  constructor(private repoDir: string) {
    this.dir = ticketsDir(repoDir);
  }

  private async ready(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    // Tickets can quote anything you wrote, so they stay on this computer, like the deploy log.
    const ignore = join(this.dir, "..", ".gitignore");
    if (!existsSync(ignore)) await writeFile(ignore, "*\n");
  }

  async list(): Promise<Ticket[]> {
    let names: string[] = [];
    try {
      names = (await readdir(this.dir)).filter((n) => /^T-\d+\.json$/.test(n));
    } catch {
      return [];
    }
    const out: Ticket[] = [];
    for (const n of names) {
      try {
        out.push(JSON.parse(await readShared(join(this.dir, n))) as Ticket);
      } catch {
        // A half-written or hand-edited file is skipped rather than breaking the list.
      }
    }
    return out.sort((a, b) => num(b.id) - num(a.id));
  }

  async get(id: string): Promise<Ticket | null> {
    if (!/^T-\d+$/.test(id)) return null;
    try {
      return JSON.parse(await readShared(join(this.dir, `${id}.json`))) as Ticket;
    } catch {
      return null;
    }
  }

  async create(input: TicketInput & Pick<Ticket, "chat" | "goal" | "issue">, now = new Date()): Promise<Ticket> {
    await this.ready();
    const all = await this.list();
    const at = now.toISOString();
    const t: Ticket = {
      ...input,
      id: "",
      status: "new",
      run: null,
      questions: [],
      asked: [],
      answers: [],
      history: [{ at, status: "new", note: input.goal ? `Part ${input.goal.n} of ${input.goal.of} of ${input.goal.title}.` : input.issue ? `From issue #${input.issue.number} on GitHub.` : input.chat ? "From the chat." : "Ticket submitted." }],
      createdAt: at,
      updatedAt: at,
    };
    // The file is made only if it isn't there yet, so tickets submitted at the same time get their own ids.
    for (let n = (all.length ? Math.max(...all.map((x) => num(x.id))) : 0) + 1; ; n++) {
      t.id = `T-${n}`;
      try {
        await writeFile(join(this.dir, `${t.id}.json`), JSON.stringify(t, null, 2), { flag: "wx" });
        return t;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
    }
  }

  async save(t: Ticket): Promise<void> {
    await this.ready();
    await writeAtomic(join(this.dir, `${t.id}.json`), JSON.stringify(t, null, 2));
  }

  /**
   * Move a ticket on, with a line for its history. A repeat of the same status and note is skipped. A closed
   * ticket stays as it is, whatever was still going on when you closed it: look at the status that comes back.
   */
  move(id: string, status: TicketStatus, note: string, change: Partial<Ticket> = {}): Promise<Ticket | null> {
    return inTurn(join(this.dir, id), () => this.moveNow(id, status, note, change));
  }

  /** Put the tickets still to do in this order. One that has started meanwhile, or isn't there, is left out. */
  async order(ids: string[]): Promise<void> {
    for (const [i, id] of ids.entries()) {
      if (!/^T-\d+$/.test(id)) continue;
      await inTurn(join(this.dir, id), async () => {
        const t = await this.get(id);
        if (t?.status === "new") await this.save({ ...t, rank: i + 1 });
      });
    }
  }

  /** Add what you typed to a ticket that isn't finished. Once its work has started, the team does it next. */
  add(id: string, text: string, note = "You added to it."): Promise<Ticket | null> {
    return inTurn(join(this.dir, id), async () => {
      const t = await this.get(id);
      if (!t || FINISHED.includes(t.status)) return null;
      t.description += `\n\nThen: ${text}`;
      // Before its first run it is part of the ticket; after that, the team has to hear it as news.
      if (t.run || !["new", "failed", "needs-install"].includes(t.status)) t.more = [...(t.more ?? []), text];
      t.history.push({ at: new Date().toISOString(), status: t.status, note });
      t.updatedAt = new Date().toISOString();
      await this.save(t);
      return t;
    });
  }

  /** Say why you closed a ticket, also when it was closed long ago. */
  judge(id: string, why: Why): Promise<Ticket | null> {
    return inTurn(join(this.dir, id), async () => {
      const t = await this.get(id);
      if (t?.status !== "closed") return null;
      await this.save({ ...t, why });
      return { ...t, why };
    });
  }

  /** Take what you added since, to hand it to the team. Nothing you add meanwhile gets lost. */
  takeMore(id: string): Promise<string[]> {
    return inTurn(join(this.dir, id), async () => {
      const t = await this.get(id), more = t?.more ?? [];
      if (t && more.length) await this.save({ ...t, more: [] });
      return more;
    });
  }

  private async moveNow(id: string, status: TicketStatus, note: string, change: Partial<Ticket>): Promise<Ticket | null> {
    const t = await this.get(id);
    if (!t || t.status === "closed") return t;
    Object.assign(t, change);
    const last = t.history[t.history.length - 1];
    if (!last || last.status !== status || last.note !== note) {
      t.history.push({ at: new Date().toISOString(), status, note });
      if (t.history.length > 60) t.history.splice(0, t.history.length - 60);
    }
    // Its place among the tickets to do was for that turn only.
    if (status !== "new") delete t.rank;
    t.status = status;
    t.updatedAt = new Date().toISOString();
    await this.save(t);
    // Finished with, so are the pictures that came with it, and the same ones on the question before it.
    if (FINISHED.includes(status)) await dropAttached(this.repoDir, t.id, t.chat?.conversation).catch(() => undefined);
    return t;
  }
}

function num(id: string): number {
  return Number(id.slice(2)) || 0;
}
