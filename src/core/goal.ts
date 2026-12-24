// One goal as a list of small tickets: how it is split, and what holds when each one builds on the one before.
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { writeAtomic } from "./files.js";
import { jsonSchemaFor } from "./schemas.js";
import { STATE_DIR, type RunState } from "./store.js";
import { FINISHED, MAX_CRITERIA, MAX_DESCRIPTION, MAX_TITLE, type Ticket } from "./tickets.js";

export const MAX_PARTS = 8;

/** Its place in a goal, saved with the ticket. */
export interface GoalPart {
  id: string;
  title: string;
  n: number;
  of: number;
}

export interface SplitTicket {
  title: string;
  description: string;
  acceptance: string[];
}

export const Split = z.object({
  title: z.string().describe("The whole goal in at most 8 words."),
  tickets: z.array(
    z.object({
      title: z.string().describe("What this ticket does, in at most 10 words."),
      description: z.string().describe("Two to four plain sentences: what to build, where it shows, and what stays as it is."),
      acceptance: z.array(z.string()).describe("One to five things a person can check to say it's done."),
    }),
  ),
});
export const SPLIT_SCHEMA = jsonSchemaFor(Split);

export function splitPrompt(goal: string, memory: string): string {
  return [
    "A person wants the goal below done in this project. Split it into tickets for a small software team. Only write the list: change no file.",
    `- Use as few tickets as you can, and at most ${MAX_PARTS}. Each ticket costs a session of its own, so don't split what one person would do in one go.`,
    "- Put them in the order they are built. Each one builds on the ones before it, and the app works after each.",
    "- Each ticket can be checked and used by itself. No ticket is only for planning, tests, clean-up or documentation.",
    "- Stay with what the goal asks for. Add nothing to it.",
    "- Look at the code only as far as you need to split it well: a few files, not all of it.",
    "- Write in plain words, in the language the goal is written in.",
    ...(memory.trim() ? ["", "<memory>", memory.trim(), "</memory>"] : []),
    "",
    "<goal>",
    goal,
    "</goal>",
  ].join("\n");
}

/** What the AI wrote, made to fit: no empty ones, no more than fit, nothing longer than a ticket takes. */
export function readSplit(raw: unknown): { title: string; tickets: SplitTicket[] } | null {
  const got = Split.safeParse(raw);
  if (!got.success) return null;
  const tickets = got.data.tickets
    .map((t) => ({ title: t.title.trim().slice(0, MAX_TITLE), description: t.description.trim().slice(0, MAX_DESCRIPTION), acceptance: t.acceptance.map((a) => a.trim()).filter(Boolean).slice(0, MAX_CRITERIA) }))
    .filter((t) => t.title)
    .slice(0, MAX_PARTS);
  return tickets.length ? { title: got.data.title.trim().slice(0, MAX_TITLE) || tickets[0]!.title, tickets } : null;
}

/** A list that waits for your OK. It cost tokens, so it is kept until you make the tickets or throw it away. */
export interface GoalDraft {
  message: string;
  office: string | null;
  title: string;
  tickets: SplitTicket[];
  tokens: number | null;
  at: string;
}

const draftFile = (repoDir: string) => join(repoDir, STATE_DIR, "local", "goal.json");

export async function loadDraft(repoDir: string): Promise<GoalDraft | null> {
  try {
    return JSON.parse(await readFile(draftFile(repoDir), "utf8")) as GoalDraft;
  } catch {
    return null;
  }
}

export async function saveDraft(repoDir: string, d: GoalDraft | null): Promise<void> {
  const file = draftFile(repoDir), dir = join(repoDir, STATE_DIR, "local");
  if (!d) return rm(file, { force: true });
  await mkdir(dir, { recursive: true });
  const ignore = join(dir, ".gitignore");
  if (!existsSync(ignore)) await writeFile(ignore, "*\n");
  await writeAtomic(file, JSON.stringify(d, null, 2));
}

/** The goal's tickets before this one that aren't kept or closed yet, the nearest last. */
export function openBefore(t: Pick<Ticket, "goal">, all: readonly Ticket[]): Ticket[] {
  const g = t.goal;
  return g ? all.filter((x) => x.goal?.id === g.id && x.goal.n < g.n && !FINISHED.includes(x.status)).sort((a, b) => a.goal!.n - b.goal!.n) : [];
}

/**
 * Whether a goal's ticket may start. While you're here, each waits until you kept the one before. While you're away it
 * builds on finished work that still waits for you, so only one that isn't finished holds the rest of its goal.
 */
export function goalReady(t: Pick<Ticket, "goal">, all: readonly Ticket[], away: boolean): boolean {
  const before = openBefore(t, all);
  return !before.length || (away && before.every((x) => x.status === "needs-approval" && !!x.run && !x.more?.length));
}

type Stacked = Pick<RunState, "stack" | "changes">;

/**
 * The tickets whose work holds this ticket's work: built on it, or on one that is. `runOf` gives a ticket's newest run.
 * Leaves out work that was thrown away or undone.
 */
export function builtOn(t: Pick<Ticket, "id" | "goal">, all: readonly Ticket[], runOf: (x: Ticket) => Stacked | undefined): Ticket[] {
  if (!t.goal) return [];
  const on = new Set([t.id]), out: Ticket[] = [];
  for (const x of all.filter((y) => y.goal?.id === t.goal!.id && y.goal.n > t.goal!.n).sort((a, b) => a.goal!.n - b.goal!.n)) {
    const run = runOf(x);
    if (!run?.stack || !on.has(run.stack.ticket) || (run.changes && (!run.changes.kept || run.changes.undone))) continue;
    on.add(x.id);
    out.push(x);
  }
  return out;
}
