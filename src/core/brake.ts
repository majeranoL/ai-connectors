// The usage brake: a ticket stops and asks you once your 5-hour Claude limit has moved so much since it started.
// It only reads the percentages Claude Code sends while it works, so it uses no tokens.
import { PLANS } from "./plans.js";
import type { Recipe } from "./recipe.js";
import { liveWindows, type LimitReading } from "./usage.js";

const WINDOW = "five_hour";
/** Two reset times closer than this are the same window. */
const SAME_WINDOW_MS = 60_000;
/** A reading this new still says where the limit stands. */
const RECENT_MS = 10 * 60_000;

/** Where a ticket stands with the brake, saved with its run. All numbers are percent of the 5-hour limit. */
export interface BrakeState {
  /** What it may use before it asks, and what Go on adds. null with the brake off: it only counts. */
  step: number | null;
  /** It asks once it used this much. */
  allow: number | null;
  /** What it used up to `from`: before a reset, or before it last rested. */
  before: number;
  /** The window it works in now, from its first reading there. null until Claude Code sends one. */
  window: { from: number; now: number; resetsAt: string | null } | null;
  /** What it asks you while it waits, or null. */
  ask: string | null;
  /** The percentage of the whole limit where work stopped while you were away, if that is what stopped it. */
  away?: number;
}

/** How much of the 5-hour limit a ticket may use before it asks, or null when the brake is off. Left out of the file, it goes by the plan: only Pro works in one session. */
export function ticketBrake(recipe: Pick<Recipe, "usage" | "saving">): number | null {
  const set = recipe.usage?.pauseTicketAt;
  return set !== undefined ? set : recipe.saving?.oneSession ? PLANS.pro.pauseTicketAt : PLANS.max.pauseTicketAt;
}

export function newBrake(step: number | null): BrakeState {
  return { step, allow: step, before: 0, window: null, ask: null };
}

const round = (n: number) => Math.round(n * 10) / 10;

export function brakeUsed(b: BrakeState): number {
  return round(b.before + (b.window ? b.window.now - b.window.from : 0));
}

export function brakeHit(b: BrakeState): boolean {
  return b.allow !== null && brakeUsed(b) >= b.allow;
}

/** How much of the 5-hour limit a ticket used, and of how much with the brake on. */
export interface LimitUsed {
  used: number;
  of: number | null;
}

/** What to show on the ticket while it works. null until Claude Code said how the limit stands. */
export function limitUsed(b: BrakeState | null | undefined): LimitUsed | null {
  return b && (b.window || b.before) ? { used: brakeUsed(b), of: b.allow } : null;
}

/** Take in what Claude Code just said. Sessions working side by side can send readings out of order, so an older one is left alone. */
export function readBrake(b: BrakeState, reading: LimitReading): void {
  const w = reading.windows.find((x) => x.name === WINDOW);
  if (!w || !Number.isFinite(w.usedPercent)) return;
  const at = b.window;
  if (!at) {
    b.window = { from: w.usedPercent, now: w.usedPercent, resetsAt: w.resetsAt };
    return;
  }
  const later = at.resetsAt && w.resetsAt ? Date.parse(w.resetsAt) - Date.parse(at.resetsAt) : w.usedPercent < at.now ? Infinity : 0;
  if (later > SAME_WINDOW_MS) {
    b.before = brakeUsed(b);
    b.window = { from: 0, now: w.usedPercent, resetsAt: w.resetsAt };
  } else if (later > -SAME_WINDOW_MS) at.now = Math.max(at.now, w.usedPercent);
}

/**
 * Start counting from what Claude Code said just before the ticket starts or goes on. Its next reading comes only
 * after the first answer, so without this that answer's share is missed. An older one would count what you used since.
 */
export function startBrake(b: BrakeState, last: LimitReading | undefined, now: Date): void {
  if (last && now.getTime() - Date.parse(last.at) < RECENT_MS) readBrake(b, { ...last, windows: liveWindows(last, now) });
}

/** The ticket stopped working for a while: what the limit does until its next reading isn't its doing. */
export function restBrake(b: BrakeState): void {
  b.before = brakeUsed(b);
  b.window = null;
}

/** You said go on: as much again, from where it is. */
export function goOnBrake(b: BrakeState): void {
  restBrake(b);
  if (b.step !== null) b.allow = b.before + b.step;
  b.ask = null;
  delete b.away;
}

/** What a ticket at the brake tells you. */
export function brakeText(b: BrakeState): string {
  if (b.away) return `Your 5-hour limit reached ${b.away}%, where you said to stop while you're away. The work so far is saved.`;
  const span = b.window && !b.before ? `, from ${round(b.window.from)}% to ${round(b.window.now)}%` : "";
  return `This ticket has used ${brakeUsed(b)}% of your 5-hour limit${span}. Your other Claude use in that time counts too. The work so far is saved. Go on gives it ${b.step}% more.`;
}
