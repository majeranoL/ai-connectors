// Haiku on small tickets, once you press Try it. It has to earn the job: Sonnet checks the first few, and two that go
// badly out of the last five hand small tickets back. It goes only by what you did with the finished work.
import { agentInfo } from "./agents.js";
import { splitModel } from "./models.js";
import { topicsInFiles, worksAsOne } from "./onesession.js";
import { crewOf, pmModel, pmSettings, sensitiveTopics, usesPm, type Crew } from "./pm.js";
import { ALWAYS_QA, type PmSettings, type Size } from "./pmsettings.js";
import type { Recipe } from "./recipe.js";
import { family, makers, version, wentWell, type Judged } from "./scorecard.js";

export const CHEAP = "haiku";

/** How many of its first tickets a stronger model checks, and the newest so many it is judged by. */
export const PROOF = 5;
/** This many bad ones among them, and it loses the job. */
const TOO_BAD = 2;

/** checking: a stronger model checks its work. trusted: it kept the job. back: it lost it. */
export type Stage = "checking" | "trusted" | "back";

/** Why it handed a ticket over. size: more than a small one. topic: a login, a payment and the like. stuck: it couldn't get it right. you: you asked. */
export type Left = "size" | "topic" | "stuck" | "you";
export const LEFT_WORDS: Record<Left, string> = {
  size: "it isn't a small ticket",
  topic: "it touches something that always stays on your usual model",
  stuck: "Haiku didn't get it right",
  you: "you asked for it",
};

/** Haiku's part in one ticket. */
export interface HaikuPart {
  /** A stronger model checks the change. */
  check: boolean;
  /** It built the ticket, so how that goes counts for it. */
  built?: boolean;
  /** It handed the ticket over. */
  left?: Left;
}

export interface Trial {
  stage: Stage;
  /** Its small tickets you decided on since you pressed Try it. */
  n: number;
  well: number;
}

/** How it is doing on small tickets that ended after `since`, in every project given. A new version of it starts from none. */
export function trialOf(items: readonly Judged[], since: string): Trial {
  const its = items.flatMap((x) => {
    const run = x.runs.find((r) => r.id === x.ticket.run), by = makers(run)?.builder;
    if (!run || !(run.pm?.haiku?.built || (by && family(by) === "Haiku")) || (run.pm?.size ?? x.ticket.size) !== "small") return [];
    const at = run.changes?.at ?? x.ticket.updatedAt;
    return [{ x, run, version: by ? version(by) : null, at, made: by?.at ?? at }];
  });
  const newest = its.filter((i) => i.version).sort((a, b) => b.made.localeCompare(a.made))[0]?.version ?? null;
  const ended = its
    .filter((i) => i.at >= since && (!i.version || i.version === newest))
    .sort((a, b) => a.at.localeCompare(b.at))
    // One it got stuck on was saved by a stronger model, however you liked the result.
    .flatMap((i) => (wentWell(i.x) === null ? [] : [wentWell(i.x)! && i.run.pm?.haiku?.left !== "stuck"]));
  const lost = ended.some((_, i) => ended.slice(Math.max(0, i + 1 - PROOF), i + 1).filter((well) => !well).length >= TOO_BAD);
  return { stage: lost ? "back" : ended.length < PROOF ? "checking" : "trusted", n: ended.length, well: ended.filter(Boolean).length };
}

/** The same settings, with the topics that never go to it always among those that are watched. */
export function watched(settings: PmSettings): PmSettings {
  return { ...settings, alwaysQa: [...new Set([...settings.alwaysQa, ...ALWAYS_QA])] };
}

const TOPIC_WORDS = /\b(?:log[- ]?(?:in|out)|logged[- ]in|sign[- ]?(?:in|up|out)|auth\w*|passwords?|passcode|permissions?|roles?|tokens?|sessions?|pay|pays|paid|paying|payments?|payouts?|billing|bills?|invoices?|check[- ]?out|refunds?|delet\w*|eras\w+|purg\w+|wip(?:e|es|ing)|databases?|migrat\w+|schemas?|sql|prisma)\b/i;

/** Whether the words of a ticket are about something that stays on the usual model. A wrong yes only means Sonnet builds it. */
export function sensitiveWords(text: string, settings: PmSettings): boolean {
  const own = settings.alwaysQa.filter((t) => !ALWAYS_QA.includes(t)).map((t) => t.toLowerCase());
  return TOPIC_WORDS.test(text) || own.some((t) => text.toLowerCase().includes(t));
}

/** Whether what it did, by its own word or by the files, touches one of those. */
export function sensitiveWork(touches: readonly string[], files: readonly string[], settings: PmSettings): boolean {
  const all = watched(settings);
  return sensitiveTopics({ touches: [...touches] }, all).length > 0 || topicsInFiles(files, all.alwaysQa).length > 0;
}

/** What its first look is told besides the rule on size. */
export const TOPIC_LINE = "- The same goes for a ticket of any size that touches logins, payments, deleting data or the database: change no file and answer with outcome big.";

/** Whether a ticket's model can be picked here: one Claude session does the whole office's work. */
export function picksModel(recipe: Recipe): boolean {
  const crew = crewOf(recipe);
  if (!crew || !usesPm(recipe) || !worksAsOne(recipe, crew)) return false;
  const a = agentInfo(crew.pm.agent);
  return a.type === "claude" && !a.provider;
}

/** The model that builds here when Haiku doesn't, by name, like "Sonnet". */
export function usualModel(crew: Crew, settings: PmSettings): string {
  const m = splitModel(pmModel(crew, settings)).model ?? "sonnet";
  return /sonnet|opus|fable|haiku/i.exec(m)?.[0].toLowerCase().replace(/^./, (c) => c.toUpperCase()) ?? m;
}

/** What stands in the way of trying Haiku in this office. own: its builder has a model you picked. qa: nobody can check it. null: nothing. */
export function trialProblem(recipe: Recipe): { kind: "own" | "qa"; name: string } | null {
  const crew = crewOf(recipe)!;
  if (!crew.qa) return { kind: "qa", name: "" };
  return crew.pm.model ? { kind: "own", name: crew.pm.name } : null;
}

/** Whether Haiku may take the first look at this ticket. */
export function mayTry(recipe: Recipe, task: string): boolean {
  const settings = pmSettings(recipe);
  return picksModel(recipe) && !trialProblem(recipe) && usualModel(crewOf(recipe)!, settings) !== "Haiku" && !sensitiveWords(task, settings);
}

/** Whether each of a model's newest tickets of a size went well, up to 5, newest first. */
export function lastOf(items: readonly Judged[], size: Size, model: string): boolean[] {
  return items
    .flatMap((x) => {
      const run = x.runs.find((r) => r.id === x.ticket.run), by = makers(run), well = wentWell(x);
      return well !== null && by && !by.planner && family(by.builder) === model && (run!.pm?.size ?? x.ticket.size) === size ? [{ well, at: run!.changes?.at ?? x.ticket.updatedAt }] : [];
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, PROOF)
    .map((x) => x.well);
}
