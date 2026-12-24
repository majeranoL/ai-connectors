// Working while you're away: when the line of tickets stops by itself. It only reads numbers the AIs already sent, so it uses no tokens.
import { labelOf } from "./agents.js";
import { liveWindows, windowLabel, type LimitReading, type LimitWindow } from "./usage.js";

export const AWAY_AT = 50;
export const AWAY_TICKETS = 3;
/** This many failed tickets in a row mean something is wrong that the next one would hit too, like an ended sign-in. */
const FAILS = 2;

/** One time you switched it on, kept in memory: closing the app switches it off. */
export interface Away {
  /** The percentage of the 5-hour limit where all work stops. null once you switched it off yourself. */
  at: number | null;
  /** How many tickets it starts when an AI gives no percentage. */
  tickets: number;
  started: number;
  failed: number;
  /** The AIs that worked since. */
  used: Set<string>;
}

export class AwayError extends Error {}

export function newAway(raw: { at?: unknown; tickets?: unknown }): Away {
  const whole = (v: unknown, or: number, max: number, what: string): number => {
    const n = v === undefined || v === null || v === "" ? or : Number(v);
    if (!Number.isInteger(n) || n < 1 || n > max) throw new AwayError(`${what} is a whole number from 1 to ${max}.`);
    return n;
  };
  return { at: whole(raw.at, AWAY_AT, 100, "Where it stops"), tickets: whole(raw.tickets, AWAY_TICKETS, 50, "How many tickets"), started: 0, failed: 0, used: new Set() };
}

const isFiveHour = (w: LimitWindow) => w.name === "five_hour" || w.windowMinutes === 300;

/** Why no further ticket starts, in plain words, or null to go on. `agents` are the AIs that could work on the next one. */
export function awayStop(a: Away, agents: Iterable<string>, limits: Partial<Record<string, LimitReading>>, warnAt: number, now: Date): string | null {
  if (a.failed >= FAILS) return "Two tickets in a row failed, so it stopped before using more.";
  for (const id of new Set([...agents, ...a.used])) {
    for (const w of liveWindows(limits[id], now)) {
      const most = isFiveHour(w) ? a.at : warnAt;
      if (most !== null && w.usedPercent >= most) return `${labelOf(id)} is at ${Math.round(w.usedPercent)}% of its ${isFiveHour(w) ? "5-hour limit" : windowLabel(w)}, and it stops at ${most}%.`;
    }
  }
  // Without a percentage there is no telling how much is left, so the number of tickets is the limit.
  if (a.started >= a.tickets && [...a.used].some((id) => !liveWindows(limits[id], now).some(isFiveHour))) {
    return `It started ${a.started} ${a.started === 1 ? "ticket" : "tickets"}, which is the most when an AI doesn't say how much of its limit is used.`;
  }
  return null;
}
