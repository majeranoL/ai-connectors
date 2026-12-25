// The "done when" list, ticked: for each point of a ticket, whether it's met and who says so.
import { forPerson, isFailure, lineKey } from "./baton.js";
import type { TestPoint } from "./browsertest.js";
import type { Ask, Finding, Tick } from "./schemas.js";

/** One point's answer. No answer is null: it reads "Not checked", never passed. */
export interface PointTick {
  result: Tick["result"];
  /** Whose word it is: QA's (or a reviewer's), the builder's own when nobody else checked, or the PM's, passing on QA's. */
  who: "qa" | "builder" | "pm";
  by: string;
  /** Why it failed, or what you have to try. For "person" it is the line on your checklist, word for word. */
  note: string;
}

const clean = (note: string) => note.replace(/\s+/g, " ").trim().slice(0, 300);

/** What a check says, with a failure that was passed on to you put back as one. */
export function settledTicks(ticks: readonly Tick[]): Tick[] {
  return ticks.map((t) => ({ ...t, note: clean(t.note), ...(t.result === "person" && isFailure(t.note) ? { result: "failed" as const } : {}) }));
}

/** The points that aren't met, as findings, so they go back to the builder like any blocking problem. */
export function failedPoints(points: readonly string[], ticks: readonly Tick[]): Finding[] {
  return ticks.flatMap((t) => (t.result === "failed" && points[t.point - 1] ? [{ severity: "blocking" as const, file: null, note: `Not met: ${points[t.point - 1]!.replace(/\.$/, "")}. ${t.note}`.trim() }] : []));
}

/** What the ticket's own text asks for and the change doesn't do, as findings. A list the builder wrote can leave a line out, so the text counts too. */
export function missedAsks(asks: readonly Ask[]): Finding[] {
  return asks.flatMap((a) => (a.met || !clean(a.ask) ? [] : [{ severity: "blocking" as const, file: null, note: `The ticket asks for this and it isn't done: "${clean(a.ask)}". ${clean(a.where)}`.trim() }]));
}

/** Files that set a project up: a ticket about something else has no business in them. */
const SETUP = /(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|bun\.lockb?|tsconfig[^/]*\.json|[^/]+\.config\.[cm]?[jt]s|\.npmrc|\.gitignore|Dockerfile|docker-compose[^/]*\.ya?ml)$|^\.github\//;

export function setupFiles(files: readonly string[]): string[] {
  return files.filter((f) => SETUP.test(f));
}

/** One answer for each point. What only you can check goes on your checklist too. */
export function ticksFor(state: { checklist?: string[] }, points: readonly string[], ticks: readonly Tick[], who: PointTick["who"], by: string): Array<PointTick | null> {
  return points.map((p, i) => {
    const t = ticks.find((x) => x.point === i + 1);
    if (!t) return null;
    if (t.result !== "person") return { result: t.result, who, by, note: t.result === "failed" ? t.note : "" };
    const line = t.note || p;
    forPerson(state, [line]);
    return { result: t.result, who, by, note: state.checklist?.find((c) => lineKey(c) === lineKey(line)) ?? line };
  });
}

/** Several checks of one change: the worst answer for each point counts. */
export function worstTicks(all: ReadonlyArray<readonly Tick[]>): Tick[] {
  const rank = { failed: 0, person: 1, passed: 2 };
  const by = new Map<number, Tick>();
  for (const t of all.flat()) if (!by.has(t.point) || rank[t.result] < rank[by.get(t.point)!.result]) by.set(t.point, t);
  return [...by.values()];
}

/** Ticks numbered by the list a session wrote, renumbered by the list that counts. */
export function renumbered(ticks: readonly Tick[], from: readonly string[], to: readonly string[]): Tick[] {
  if (!from.length) return [...ticks];
  return ticks.flatMap((t) => {
    const at = to.indexOf((from[t.point - 1] ?? "").trim());
    return at < 0 ? [] : [{ ...t, point: at + 1 }];
  });
}

/**
 * What QA saw in the browser, on the list. Broken counts over any earlier answer. Works fills a point nobody checked,
 * backs up a builder's or QA's pass, and lifts a failure the last browser test (`last`) found, but not one from reading the change.
 */
export function browserTicks(ticks: ReadonlyArray<PointTick | null>, points: readonly string[], tested: readonly TestPoint[], last: readonly TestPoint[], by: string): Array<PointTick | null> {
  const failure = (p: TestPoint) => clean(p.saw) || "It didn't work in the browser.";
  return points.map((text, i) => {
    const was = ticks[i] ?? null;
    const p = tested.find((x) => x.text === text);
    if (p?.went === "broken") return { result: "failed", who: "qa", by, note: failure(p) };
    if (p?.went !== "works" || was?.result === "person") return was;
    const before = last.find((x) => x.text === text);
    if (was?.result === "failed" && !(before?.went === "broken" && was.note === failure(before))) return was;
    return { result: "passed", who: "qa", by, note: "" };
  });
}
