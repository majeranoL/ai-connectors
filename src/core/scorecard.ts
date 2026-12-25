// How your finished tickets went: which you kept, what each used, and which model built it. It reads what the app
// saved while they ran, and goes only by what you did with the work, so no AI grades anything and it uses no tokens.
import { brakeUsed } from "./brake.js";
import { modelShortName, splitModel } from "./models.js";
import type { Size } from "./pmsettings.js";
import type { RunState, StepUse } from "./store.js";
import { AUTO_SHIPPED, SENT_BACK, type Ticket, type Why } from "./tickets.js";
import { modelWeight } from "./tokens.js";

/** A ticket with all its runs, the newest one being the run it names. */
export interface Judged {
  project: string;
  ticket: Ticket;
  runs: RunState[];
}

/** first: kept as it came. fixed: after one fix. refixed: after more. */
export type End = "first" | "fixed" | "refixed" | "undone" | "bad";
const WELL: End[] = ["first", "fixed"];

/** Fewer tickets than this say too little to compare two models. */
export const FEW = 5;
/** The newest so many tickets are held against as many before them. */
const LATEST = 10;

export interface ModelLine {
  size: Size | null;
  model: string;
  n: number;
  well: number;
  tokens: number | null;
  percent: number | null;
}

export interface Closed {
  id: string;
  title: string;
  project: string;
}

export interface Scorecard {
  counted: number;
  well: number;
  ends: Record<End, number>;
  /** The middle ticket's tokens by price, and its share of the 5-hour limit. null when no ticket saved them. */
  tokens: number | null;
  percent: number | null;
  models: ModelLine[];
  change: { before: { well: number; tokens: number | null }; after: { well: number; tokens: number | null } } | null;
  /** Closed tickets you haven't said why about. They don't count. */
  ask: Closed[];
  /** The ones you answered, with your answer, so you can change it. */
  said: Array<Closed & { why: Why }>;
  /** Tickets that shipped without asking you. */
  auto: number;
}

/** How one ticket ended. null when there is nothing to judge: it's still open, or it changed nothing. */
function endOf({ ticket: t, runs }: Judged): End | "auto" | "ask" | "unneeded" | null {
  const run = runs.find((r) => r.id === t.run), c = run?.changes;
  if (!run || (t.status !== "closed" && t.status !== "shipped" && t.status !== "deployed")) return null;
  const fixes = t.history.filter((h) => h.note === SENT_BACK).length;
  const kept: End = fixes === 0 ? "first" : fixes === 1 ? "fixed" : "refixed";
  if (c?.kept && !c.undone) return t.history.some((h) => h.note.startsWith(AUTO_SHIPPED)) ? "auto" : kept;
  if (t.status !== "closed") return null;
  if (t.why === "bad") return c?.undone ? "undone" : "bad";
  return t.why === "elsewhere" ? kept : (t.why ?? "ask");
}

/** Whether a ticket went well by what you did with it. null when you haven't said, or there is nothing to judge. */
export function wentWell(x: Judged): boolean | null {
  const end = endOf(x);
  return !end || end === "auto" || end === "ask" || end === "unneeded" ? null : WELL.includes(end);
}

const isPlan = (u: StepUse) => u.job === "sizing" || /^plan\b/i.test(u.job);
export const isMaker = (u: StepUse) => u.job === "the whole ticket" || u.job === "build" || isPlan(u) || (/ (author|fix)$/.test(u.job));

/** The step that built it, the one that planned it when a stronger model did, and the one that finished it after Haiku. */
export function makers(run: RunState | undefined): { builder: StepUse; planner: StepUse | null; after?: StepUse } | null {
  const uses = (run?.use ?? []).filter(isMaker);
  // How a ticket goes counts for the model that built it, also when another one fixed it later.
  const haiku = run?.pm?.haiku?.built ? uses.filter((u) => family(u) === "Haiku").at(-1) : undefined;
  if (haiku) return { builder: haiku, planner: null, ...(uses.at(-1) !== haiku ? { after: uses.at(-1)! } : {}) };
  const builder = uses.filter((u) => !isPlan(u)).at(-1) ?? uses.at(-1);
  if (!builder) return null;
  const top = uses.reduce((a, b) => (modelWeight(b.model) > modelWeight(a.model) ? b : a));
  return { builder, planner: modelWeight(top.model) > modelWeight(builder.model) ? top : null };
}

/** A model's name without its version, like "Sonnet" for sonnet and claude-sonnet-5-6. */
export const family = (u: StepUse) => {
  const m = u.model ?? u.ran ?? null;
  return /haiku|sonnet|opus|fable/i.exec(m ?? "")?.[0].replace(/^./, (c) => c.toUpperCase()) ?? modelShortName(u.agent, splitModel(m).model);
};
export const version = (u: StepUse) => /^claude-\w+-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(u.ran ?? u.model ?? "")?.slice(1).filter(Boolean).join(".") ?? null;

const middle = (xs: Array<number | null>): number | null => {
  const s = xs.filter((x): x is number => x !== null).sort((a, b) => a - b), m = s.length / 2;
  return !s.length ? null : s.length % 2 ? s[Math.floor(m)]! : (s[m - 1]! + s[m]!) / 2;
};
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** What a run took of the 5-hour limit: the usage brake's count, which knows a reset, else step by step. */
function percentOf(run: RunState): number | null {
  if (run.brake?.window) return brakeUsed(run.brake);
  const five = (run.use ?? []).flatMap((u) => u.limits["five_hour"] ?? []);
  return five.length ? sum(five.map((w) => Math.max(0, w.to - w.from))) : null;
}

const SIZE_ORDER: Array<Size | null> = ["small", "normal", "big", null];

export function scorecard(items: readonly Judged[], o: { days: number | null; now?: Date }): Scorecard {
  const since = o.days === null ? 0 : (o.now ?? new Date()).getTime() - o.days * 86_400_000;
  const ask: Scorecard["ask"] = [], said: Scorecard["said"] = [];
  let auto = 0;
  const done = items
    .map((x) => ({ ...x, run: x.runs.find((r) => r.id === x.ticket.run) }))
    .map((x) => ({ ...x, at: x.run?.changes?.at ?? x.ticket.updatedAt }))
    .filter((x) => Date.parse(x.at) >= since)
    .sort((a, b) => b.at.localeCompare(a.at))
    .flatMap((x) => {
      const end = endOf(x), { id, title, why } = x.ticket;
      if (end === "auto") auto++;
      if (end === "ask") ask.push({ id, title, project: x.project });
      if (end && why) said.push({ id, title, project: x.project, why });
      if (!end || end === "auto" || end === "ask" || end === "unneeded") return [];
      const uses = x.runs.flatMap((r) => r.use ?? []), shares = x.runs.map(percentOf).filter((n): n is number => n !== null);
      return [{ end, well: WELL.includes(end), size: x.run?.pm?.size ?? x.ticket.size ?? null, by: makers(x.run), tokens: uses.length ? sum(uses.map((u) => u.use.weighted)) : null, percent: shares.length ? sum(shares) : null }];
    });

  // A version only shows once there are two of a model, so tickets from before versions were saved stay with the rest.
  const versions = new Map<string, Set<string>>();
  for (const u of done.flatMap((d) => (d.by ? [d.by.builder, d.by.planner, d.by.after].filter((u): u is StepUse => !!u) : []))) {
    const v = version(u);
    if (v) versions.set(family(u), (versions.get(family(u)) ?? new Set()).add(v));
  }
  const name = (u: StepUse) => ((versions.get(family(u))?.size ?? 0) > 1 ? `${family(u)} ${version(u) ?? "(version not saved)"}` : family(u));
  const label = (d: (typeof done)[number]) => (!d.by ? "Not saved" : d.by.after ? `${name(d.by.builder)} builds, ${name(d.by.after)} fixes` : d.by.planner ? `${name(d.by.planner)} plans, ${name(d.by.builder)} builds` : name(d.by.builder));

  const lines = new Map<string, { size: Size | null; model: string; all: typeof done }>();
  for (const d of done) {
    const model = label(d), key = `${d.size} ${model}`;
    const line = lines.get(key) ?? { size: d.size, model, all: [] };
    line.all.push(d);
    lines.set(key, line);
  }
  const wells = (xs: typeof done) => xs.filter((d) => d.well).length;
  const part = (xs: typeof done) => ({ well: wells(xs), tokens: middle(xs.map((d) => d.tokens)) });
  const ends: Record<End, number> = { first: 0, fixed: 0, refixed: 0, undone: 0, bad: 0 };
  for (const d of done) ends[d.end]++;
  return {
    counted: done.length,
    well: wells(done),
    ends,
    tokens: middle(done.map((d) => d.tokens)),
    percent: middle(done.map((d) => d.percent)),
    models: [...lines.values()]
      .map((l) => ({ size: l.size, model: l.model, n: l.all.length, well: wells(l.all), tokens: middle(l.all.map((d) => d.tokens)), percent: middle(l.all.map((d) => d.percent)) }))
      .sort((a, b) => SIZE_ORDER.indexOf(a.size) - SIZE_ORDER.indexOf(b.size) || Number(a.model === "Not saved") - Number(b.model === "Not saved") || b.n - a.n),
    change: done.length >= 2 * LATEST ? { before: part(done.slice(LATEST, 2 * LATEST)), after: part(done.slice(0, LATEST)) } : null,
    ask,
    said,
    auto,
  };
}
