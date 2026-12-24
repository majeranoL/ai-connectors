// The Pro limiter: on a small plan a project works with one agent in one office, until you allow more. What you allowed
// is kept on this computer, beside the project's runs and out of git. The team stays saved whole. The run gets only
// who may work, so the app, the terminal and a change to the file all meet the same limit.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { agentInfo } from "./agents.js";
import type { Ask, LimitsNow } from "./asks.js";
import { ticketBrake, brakeUsed } from "./brake.js";
import { claudeSays, type ClaudeSays } from "./claudeplan.js";
import { writeAtomic } from "./files.js";
import { mainMember, readyForWork } from "./officeai.js";
import { listed, listOffices, mainOffice, officeOfMember } from "./offices.js";
import { planOf, type PlanName } from "./plans.js";
import { crewOf } from "./pm.js";
import { onlyAgent, RecipeError, STARTING_OFFICES, type Office, type Recipe, type TeamMember } from "./recipe.js";
import { formatTokens } from "./saving.js";
import { alive, localDir, RunStore, STATE_DIR, type RunState } from "./store.js";
import type { AgentName } from "./schemas.js";

export const Allowed = z.object({
  /** Workers beside an office's main agent, by name. */
  workers: z.array(z.string()).default([]),
  /** Offices beside the first one. */
  offices: z.array(z.string()).default([]),
  /** More than one office may work at the same time. */
  together: z.boolean().default(false),
  /** You were asked about the workers the project had before the limiter. */
  asked: z.boolean().default(false),
  /** Which plan is right when Claude Code and Settings say different ones. It counts while both still say the same. */
  plan: z.object({ claude: z.string(), settings: z.string(), use: z.enum(["pro", "max"]) }).nullable().default(null),
});
export type Allowed = z.infer<typeof Allowed>;

const fileOf = (repoDir: string) => join(repoDir, STATE_DIR, "local", "limiter.json");

/** What you allowed here. A file that can't be read allows nothing. */
export async function loadAllowed(repoDir: string): Promise<Allowed> {
  try {
    return Allowed.parse(JSON.parse(await readFile(fileOf(repoDir), "utf8")));
  } catch {
    return Allowed.parse({});
  }
}

export async function saveAllowed(repoDir: string, allowed: Allowed): Promise<void> {
  await localDir(repoDir);
  await writeAtomic(fileOf(repoDir), JSON.stringify(allowed, null, 2) + "\n");
}

/** What the limiter goes by: your yeses, and which plan Claude Code is signed in with. */
export interface Limits {
  allowed: Allowed;
  claude: ClaudeSays;
}

/** Plans that a second session uses up fast. */
const small = (plan: string) => plan === "pro" || plan === "free";

/** Claude Code and Settings name different plans, and you haven't said which is right. */
export function planClash(recipe: Recipe, { allowed, claude }: Limits): { claude: string; settings: PlanName } | null {
  const settings = planOf(recipe);
  if (!claude.plan || !settings || small(claude.plan) === small(settings)) return null;
  const said = allowed.plan;
  return said && said.claude === claude.plan && said.settings === settings ? null : { claude: claude.plan, settings };
}

/** Whether work on this agent is limited. Claude goes by the plan Claude Code names, and by Pro when it names none. A key is paid per use, with no plan to use up. */
export function limits(recipe: Recipe, agent: AgentName, l: Limits): boolean {
  const a = agentInfo(agent);
  if (a.provider || a.type === "custom-api") return false;
  if (a.type === "codex") return planOf(recipe) !== "max";
  if (l.claude.pays === "key") return false;
  if (!l.claude.plan || planClash(recipe, l)) return true;
  const settings = planOf(recipe);
  if (settings && small(l.claude.plan) !== small(settings)) return l.allowed.plan!.use === "pro";
  return small(l.claude.plan);
}

export interface Resting {
  name: string;
  office: string;
}

export interface AtWork {
  recipe: Recipe;
  /** Workers who stay saved but don't work. */
  resting: Resting[];
  /** Offices nobody works in, by id. */
  offices: string[];
  /** Offices on a limited plan that work one at a time, since you didn't allow them to work at the same time. */
  turns: string[];
}

/**
 * The recipe as work may use it. In a limited office that's its main agent, who then plans and builds, the workers you
 * allowed, and one small QA check, which pm.qa turns off. Everyone else rests. Only the first office with a worker
 * works, and any others you allowed.
 */
export function atWork(given: Recipe, l: Limits): AtWork {
  const recipe = structuredClone(given);
  const out: AtWork = { recipe, resting: [], offices: [], turns: [] };
  if (!recipe.team) {
    for (const [id, a] of Object.entries(recipe.agents)) if (limits(given, id, l)) Object.assign(a, { helpers: 0, subagents: false });
    return out;
  }
  const allowed = new Set(l.allowed.workers.map((n) => n.toLowerCase()));
  let first = true;
  for (const office of listOffices(given)) {
    const main = mainMember(given, office.id);
    if (!main || !limits(given, main.cli, l)) continue;
    const mine = (m: TeamMember) => officeOfMember(given, m) === office.id;
    const rests = !first && !l.allowed.offices.includes(office.id);
    first = false;
    if (rests) {
      out.offices.push(office.id);
      for (const m of recipe.team.members.filter(mine)) out.resting.push({ name: m.name, office: office.id });
      continue;
    }
    out.turns.push(office.id);
    limitOffice(recipe, office, main.name, allowed, out);
  }
  if (l.allowed.together) out.turns = [];
  if (out.resting.length) {
    const gone = new Set(out.resting.map((r) => r.name));
    // An office that rests keeps its members here, so work sent there can say why it doesn't start.
    recipe.team.members = recipe.team.members.filter((m) => !gone.has(m.name) || out.offices.includes(officeOfMember(given, m)));
    const names = new Set(recipe.team.members.map((m) => m.name));
    for (const t of [recipe.team, ...recipe.offices]) {
      t.backups = Object.fromEntries(Object.entries(t.backups ?? {}).filter(([, n]) => names.has(n!)));
      if (t.leadPlanner && !names.has(t.leadPlanner)) t.leadPlanner = null;
    }
  }
  return out;
}

function limitOffice(recipe: Recipe, office: Office, mainName: string, allowed: Set<string>, out: AtWork): void {
  const team = recipe.team!;
  const mine = team.members.filter((m) => officeOfMember(recipe, m) === office.id);
  const main = mine.find((m) => m.name === mainName)!;
  const others = mine.filter((m) => m !== main);
  const working = others.filter((m) => allowed.has(m.name.toLowerCase()));
  const add = (role: TeamMember["roles"][number]) => main.roles.includes(role) || main.roles.push(role);
  add("answer");
  if (main.roles.includes("plan") || office.flow === "development") {
    if (office.id === mainOffice(recipe).id) team.leadPlanner = main.name;
    else recipe.offices.find((o) => o.id === office.id)!.leadPlanner = main.name;
  }
  if (!working.some((m) => m.roles.includes("code"))) add("code");
  let checks: TeamMember | undefined;
  if (office.flow === "development") {
    add("plan");
    // The PM can't check its own work, so its own review role would only cost a second look by the same session.
    main.roles = main.roles.filter((x) => x !== "review");
    recipe.pm.on = true;
    if (recipe.pm.qa && !working.some((m) => m.roles.includes("review"))) {
      const saved = crewOf({ ...recipe, team: { ...team, leadPlanner: main.name, members: mine } })?.qa?.desk.name;
      checks = others.find((m) => m.name === saved);
      if (!checks) {
        const name = team.members.some((m) => m.name.toLowerCase() === "qa") ? "QA check" : "QA";
        checks = { name, title: "QA", focus: [], cli: main.cli, model: null, roles: ["review"], skills: [], about: null, ...(main.office ? { office: main.office } : {}) };
        team.members.push(checks);
      }
      checks.model = agentInfo(checks.cli).type === "codex" ? "luna" : "haiku";
      checks.roles = ["review"];
    }
    // Workers you allowed work as the PM's own workers, not as parts of its one session. The ticket pause stays as it was.
    if (working.some((m) => m.roles.includes("code"))) {
      recipe.usage.pauseTicketAt = ticketBrake(recipe);
      recipe.saving.oneSession = false;
    }
  }
  for (const m of others) if (!working.includes(m) && m !== checks) out.resting.push({ name: m.name, office: office.id });
}

/** Why work can't start in this office, or null. */
export function officeRests(recipe: Recipe, work: AtWork, office: string | null | undefined): string | null {
  const id = office || mainOffice(recipe).id;
  if (!work.offices.includes(id)) return null;
  const name = listOffices(recipe).find((o) => o.id === id)?.name ?? id;
  return `${name} rests: on your plan one office works, until you allow more in Settings, under Agents at work.`;
}

/** What the limiter goes by right now. */
export async function limitsNow(repoDir: string): Promise<LimitsNow> {
  const [allowed, claude, runs] = await Promise.all([loadAllowed(repoDir), claudeSays(), new RunStore(repoDir).list().catch(() => [])]);
  return { allowed, claude, past: pastUse(runs) };
}

/** The recipe any work starts with, in the app and in the terminal: the saved one with only who may work. */
export async function workRecipe(repoDir: string, saved: Recipe): Promise<AtWork> {
  const work = atWork(saved, { allowed: await loadAllowed(repoDir), claude: await claudeSays() });
  return { ...work, recipe: readyForWork(work.recipe) };
}

/** Stops new work in an office that rests. */
export async function mayWork(repoDir: string, saved: Recipe, work: AtWork, office?: string | null): Promise<void> {
  const rests = officeRests(saved, work, office);
  if (rests) throw new RecipeError(rests);
  return onlyOne(repoDir, saved, work, office);
}

/** On a limited plan, stops work beside a run that another program, like a terminal, has going in this project. */
export async function onlyOne(repoDir: string, saved: Recipe, work: AtWork, office?: string | null): Promise<void> {
  if (!work.turns.includes(office || mainOffice(saved).id)) return;
  const other = (await new RunStore(repoDir).list().catch(() => [])).find((r) => r.status === "running" && r.pid !== process.pid && alive(r.pid, r.updatedAt));
  if (other) throw new RecipeError(`Another task is running in this project: "${other.task.slice(0, 60)}". On your plan one works at a time. Wait for it to finish, or allow more in Settings, under Agents at work.`);
}

/** What this project's own finished tickets used, in one line. */
export function pastUse(runs: ReadonlyArray<Pick<RunState, "pm" | "brake" | "status">>): string {
  const done = runs.filter((r) => r.pm && r.pm.tokens > 0 && r.status === "done").slice(0, 5);
  if (!done.length) return "No numbers yet from your own tickets.";
  const range = (xs: number[], word: (n: number) => string) => {
    const [lo, hi] = [Math.min(...xs), Math.max(...xs)];
    return lo === hi ? word(lo) : `${word(lo)} to ${word(hi)}`;
  };
  const shares = done.map((r) => (r.brake ? brakeUsed(r.brake) : 0)).filter((n) => n > 0);
  const tokens = range(done.map((r) => r.pm!.tokens), formatTokens);
  return `Your last ${done.length === 1 ? "ticket" : `${done.length} tickets`} used ${tokens} tokens${done.length > 1 ? " each" : ""}${shares.length ? `, and ${range(shares, (n) => `${n}%`)} of the 5-hour limit` : ""}.`;
}

export const TICK = "I understand this uses more of my limit";

function warning(o: { id: string; title: string; adds: string; recipe: Recipe; past: string; yes?: string; no?: string }): Ask {
  const pause = ticketBrake(o.recipe);
  return {
    id: o.id,
    title: o.title,
    text: o.adds,
    points: [
      "All of them use the same 5-hour and weekly limits, so you reach those sooner.",
      o.past,
      ...(pause ? [`Each ticket still pauses at ${pause}% of your 5-hour limit and asks you.`] : []),
      "Cheaper: stay with one agent. It plans and builds, and a small check follows.",
    ],
    tick: TICK,
    yes: o.yes ?? "Add anyway",
    no: o.no ?? "Stay with one agent",
  };
}

export const workerId = (name: string) => `worker:${name}`;
export const officeId = (id: string) => `office:${id}`;

/** The warning before one more worker works. */
export function workerAsk(recipe: Recipe, name: string, past: string): Ask {
  const m = recipe.team?.members.find((x) => x.name === name);
  const main = m && mainMember(recipe, officeOfMember(recipe, m));
  return warning({ id: workerId(name), title: `Let ${name} work too?`, adds: `${name} starts a context of its own on every ticket it works on: it reads the job and the code again, beside ${main?.name ?? "the main agent"}.`, recipe, past });
}

/** The warning before one more office works. */
export function officeAsk(recipe: Recipe, id: string, past: string): Ask {
  const name = listOffices(recipe).find((o) => o.id === id)?.name ?? id;
  return warning({ id: officeId(id), title: `Let ${name} work as a second office?`, adds: `${name} has its own main agent, in a session of its own, with its own chat and tickets. Each session starts its own context. The offices take turns unless you allow both at once in Settings.`, recipe, past });
}

export const TOGETHER = "together";
export function togetherAsk(recipe: Recipe, past: string): Ask {
  return warning({ id: TOGETHER, title: "Let offices work at the same time?", adds: "Now a second office waits until the first is done. At the same time, two sessions use your limit side by side.", recipe, past, yes: "Allow it", no: "Keep taking turns" });
}

export const BEST = "best";
/** The warning before normal and big tickets work at best quality. */
export function bestAsk(recipe: Recipe, past: string): Ask {
  const pause = ticketBrake(recipe);
  const codex = agentInfo(mainMember(recipe, mainOffice(recipe).id)?.cli ?? "claude").type === "codex";
  return {
    id: BEST,
    title: "Turn on best quality?",
    text: `Normal and big tickets get a plan on ${codex ? "Sol" : "Opus"}, a build on ${codex ? "Astra" : "Sonnet"} and a stronger check. They can use your installed skills, the web and the tools you tick. Small tickets stay as they are.`,
    points: [
      `${codex ? "Sol" : "Opus"} uses your limit faster than ${codex ? "Astra" : "Sonnet"}, and a plan of its own reads more of your code.`,
      past,
      ...(pause ? [`Each ticket still pauses at ${pause}% of your 5-hour limit and asks you.`] : []),
      "Cheaper: leave it off, and turn it on only for work that needs it.",
    ],
    tick: TICK,
    yes: "Turn it on",
    no: "Leave it off",
  };
}

export const KEEP = "keep-workers";
/** The one question to a project that had more workers than the limiter lets work. */
export function keepAsk(recipe: Recipe, work: AtWork, past: string): Ask {
  const offices = work.offices.map((id) => listOffices(recipe).find((o) => o.id === id)?.name ?? id);
  const who = [...work.resting.map((r) => r.name), ...offices.map((n) => `the ${n} office`)];
  return warning({ id: KEEP, title: "Keep everyone working?", adds: `${listed(who)} would work beside your main agent. Each worker and office starts a context of its own.`, recipe, past, yes: "Keep them working", no: "Go to one agent" });
}

/**
 * What a change to the team would put to work that you haven't allowed: a worker beside the main agent, or one more
 * office. Someone who rests already and stays saved asks nothing, and a new name for an old worker is no new worker.
 */
export function newAtWork(before: Recipe, after: Recipe, l: Limits): { id: string; ask: (past: string) => Ask }[] {
  const was = atWork(before, l), now = atWork(after, l);
  const old = new Set(listOffices(before).map((o) => o.id));
  const asks: { id: string; ask: (past: string) => Ask }[] = [];
  const like = onlyAgent(after) ?? mainMember(before, mainOffice(before).id)?.cli ?? "claude";
  for (const o of listOffices(after)) {
    // The ready-made offices come empty and use nothing, so they ask at their first worker.
    const added = !old.has(o.id) && !STARTING_OFFICES.some((s) => s.id === o.id) && !mainMember(after, o.id) && !l.allowed.offices.includes(o.id) && limits(after, like, l);
    if (added || (now.offices.includes(o.id) && !was.offices.includes(o.id))) asks.push({ id: officeId(o.id), ask: (past) => officeAsk(after, o.id, past) });
  }
  const renamed = renames(before, after);
  const rested = new Set(was.resting.map((r) => renamed.get(r.name) ?? r.name));
  for (const r of now.resting) if (!rested.has(r.name) && !now.offices.includes(r.office)) asks.push({ id: workerId(r.name), ask: (past) => workerAsk(after, r.name, past) });
  return asks;
}

const namesOf = (r: Recipe) => (r.team?.members ?? []).map((m) => m.name);

/** New names by old ones. As many came as left, so those are the same number of workers, in the order they stand. */
function renames(before: Recipe, after: Recipe): Map<string, string> {
  const [was, now] = [namesOf(before), namesOf(after)];
  const left = was.filter((n) => !now.includes(n)), came = now.filter((n) => !was.includes(n));
  return left.length === came.length ? new Map(left.map((n, i) => [n, came[i]!])) : new Map();
}

/** Your yeses after a change: a renamed worker keeps its own, and one who left takes it along. */
export function carryOver(before: Recipe, after: Recipe, allowed: Allowed): Allowed {
  const now = namesOf(after), renamed = renames(before, after);
  const offices = new Set(listOffices(after).map((o) => o.id));
  return {
    ...allowed,
    workers: allowed.workers.map((n) => renamed.get(n) ?? n).filter((n) => now.includes(n)),
    offices: allowed.offices.filter((id) => offices.has(id)),
  };
}
