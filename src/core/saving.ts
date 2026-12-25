import type { Phase, Recipe, Team, TeamRole } from "./recipe.js";
import { classify } from "./router.js";
import { focusScore, focusWords } from "./presets.js";
import { isReviewed, membersFor } from "./team.js";
import type { RunState } from "./store.js";
import { modelWeight } from "./tokens.js";

/**
 * Token saving: settings that keep each run small, an estimate of what a run will use, and a
 * budget that stops a run before it goes over.
 */

/** What token saving trims: characters of shared memory, earlier chat messages, and skill text per member. */
export const LEAN = { memory: 4000, history: 4, skillEach: 2500, skillsTotal: 6000, maxRounds: 2 };

/** What a Claude Code session starts with, measured Dec 24, and about how many calls a step makes. Each call reads the start again. */
const START_TOKENS = { light: 15_000, full: 47_000 };
const CALLS_PER_STEP = 6;

const startsLight = (r: Recipe) => !!r.saving?.lightStart || !!(r.pm?.on && r.pm.lightStart);

/** A guess for one step when this project has no finished steps to go by yet. */
export function firstGuess(recipe: Recipe): number {
  return START_TOKENS[startsLight(recipe) ? "light" : "full"] * CALLS_PER_STEP;
}

/**
 * The recipe a run uses with token saving on: one member per step, no helpers or subagents,
 * shorter memory and chat history, and at most two review rounds. The saved recipe stays as it is.
 */
export function lean(recipe: Recipe): Recipe {
  if (!recipe.saving?.on) return recipe;
  const r = structuredClone(recipe);
  r.brain.memoryBudget = Math.min(r.brain.memoryBudget, LEAN.memory);
  r.chat.history = Math.min(r.chat.history, LEAN.history);
  for (const p of r.phases) p.maxRounds = Math.min(p.maxRounds, LEAN.maxRounds);
  for (const a of Object.values(r.agents)) {
    a.helpers = 0;
    a.subagents = false;
  }
  if (r.team) r.team.maxAtOnce = 1;
  return r;
}

/**
 * The team with the members of one role put in order of how well their job fits the text, so the
 * one member who works on a step is the one whose job it is. The lead planner stays first for plans.
 */
export function fitOrder(team: Team, role: TeamRole, text: string): Team {
  if (role === "plan" && team.leadPlanner) return team;
  const score = new Map(team.members.map((m) => [m.name, m.roles.includes(role) ? focusScore(focusWords(m.title, m.focus), text) : 0]));
  const members = team.members
    .map((m, i) => ({ m, i }))
    .sort((a, b) => score.get(b.m.name)! - score.get(a.m.name)! || a.i - b.i)
    .map((x) => x.m);
  return { ...team, members };
}

/** Token saving sends a small task straight to one coder and one check, like a quick ask. */
export function quickByDefault(task: string, recipe: Recipe): boolean {
  return !!recipe.saving?.on && classify(task).kind !== "big";
}

/** Average tokens per step in this project's earlier runs that worked the way this recipe does, or null when there are none yet. */
export function tokensPerStep(runs: ReadonlyArray<Pick<RunState, "cost" | "recipe">>, like: Recipe): number | null {
  const way = (r: Recipe) => `${startsLight(r)} ${!!r.saving?.oneSession}`;
  let tokens = 0;
  let steps = 0;
  for (const r of runs.filter((x) => way(x.recipe) === way(like)).slice(0, 20)) {
    for (const c of Object.values(r.cost)) {
      tokens += c?.tokens ?? 0;
      steps += c?.tokens ? c.steps : 0;
    }
  }
  return steps ? Math.round(tokens / steps) : null;
}

/** Whether the PM was asked for a guess. One session that builds right away isn't, and before Dec 25 its number was kept as if it were one. */
const gaveGuess = ({ pm, recipe }: Finished) =>
  pm!.start === undefined ? !recipe.saving?.oneSession || pm!.size === "big" || !!pm!.planFirst || !!pm!.deep : pm!.guess !== undefined;

type Finished = Pick<RunState, "status" | "recipe" | "pm">;
const middle = (xs: readonly number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
/** What this project's ten newest finished tickets used, counted the way this recipe counts. */
const usedBefore = (runs: readonly Finished[], recipe: Recipe) =>
  runs.filter((r) => r.status === "done" && r.recipe.pm?.countBy === recipe.pm?.countBy && (r.pm?.tokens ?? 0) > 0).map((r) => r.pm!.tokens).slice(0, 10);

/**
 * About the least a PM ticket comes to: the building session and QA's. By price a session's start is saved to the cache
 * at twice a fresh token's price, and reading files and writing come on top. Set by the login ticket measured Dec 25,
 * on Opus: 106k for its first building call and 24k for QA on Sonnet. models: the builder's, then QA's when it checks.
 */
export function ticketFloor(recipe: Recipe, models: ReadonlyArray<string | null | undefined>): number {
  const start = START_TOKENS[startsLight(recipe) ? "light" : "full"];
  const byPrice = recipe.pm?.countBy === "cost";
  return Math.round(models.reduce((n, m, i) => n + start * (byPrice ? modelWeight(m) * (i ? 1.75 : 3.5) : i ? 2 : CALLS_PER_STEP), 0));
}

/** What a ticket will likely use before any AI has read it: the middle one of this project's finished tickets, else the least one comes to. */
export function startEstimate(runs: readonly Finished[], recipe: Recipe, floor: number): number {
  return Math.round(middle(usedBefore(runs, recipe)) ?? floor);
}

/** The PM's guess, corrected, and never below what a ticket comes to at least: here, when a cheaper one has finished, else by the measured floor. */
export function honestEstimate(guess: number, runs: readonly Finished[], recipe: Recipe, floor: number): number {
  return Math.round(Math.max(guess * estimateFix(runs, recipe), Math.min(floor, ...usedBefore(runs, recipe))));
}

/**
 * What to multiply the PM's own guess by: how far this project's newest finished tickets came from it, the middle one
 * of ten. With none yet, the two tickets measured Dec 24 came to 2.2 and 2.6 times the guess, counted by price.
 */
export function estimateFix(runs: readonly Finished[], recipe: Recipe): number {
  const by = recipe.pm?.countBy;
  const off = runs
    .filter((r) => r.status === "done" && r.recipe.pm?.countBy === by && r.pm && gaveGuess(r))
    .map((r) => (r.pm ? r.pm.tokens / (r.pm.guess ?? r.pm.sizing?.estimateTokens ?? 0) : 0))
    .filter((x) => x > 0 && Number.isFinite(x))
    .slice(0, 10)
    .sort((a, b) => a - b);
  if (!off.length) return by === "cost" ? 2 : 1;
  return Math.min(10, Math.max(0.5, off[Math.floor(off.length / 2)]!));
}

export interface Estimate {
  /** Steps if every review passes the first time. */
  steps: number;
  /** Steps if every phase uses all its review rounds. */
  most: number;
  perStep: number;
  /** perStep is a guess, not this project's own average. */
  guessed: boolean;
  tokens: number;
  mostTokens: number;
}

function stepsFor(recipe: Recipe, phase: Phase): { authors: number; reviewers: number } {
  const team = recipe.team;
  if (team) {
    const role: TeamRole = phase.kind === "plan" ? "plan" : phase.kind === "build" ? "code" : "answer";
    const holders = Math.max(1, Math.min(membersFor(team, role).length, team.maxAtOnce));
    // Several planners each write a plan, then the lead merges them.
    const authors = role === "plan" && holders > 1 ? holders + 1 : role === "code" ? holders : 1;
    const reviewers = isReviewed(recipe, phase) ? Math.max(1, Math.min(membersFor(team, "review").length, team.maxAtOnce)) : 0;
    return { authors, reviewers };
  }
  const reviewer = phase.reviewer;
  return { authors: 1, reviewers: reviewer ? 1 + (recipe.agents[reviewer]?.helpers ?? 0) : 0 };
}

/** About how many tokens a run of this recipe will use, from this project's own average step when there is one. A ticket in one session is that session and QA's check, however many phases the recipe has. */
export function estimateRun(recipe: Recipe, perStep: number | null, oneSession = false): Estimate {
  let steps = oneSession ? 2 : 0;
  let most = oneSession ? 2 * (1 + recipe.pm.fixRounds) : 0;
  for (const phase of oneSession ? [] : recipe.phases) {
    const { authors, reviewers } = stepsFor(recipe, phase);
    steps += authors + reviewers;
    most += authors + reviewers * phase.maxRounds + (reviewers ? phase.maxRounds - 1 : 0);
  }
  const each = perStep ?? firstGuess(recipe);
  return { steps, most, perStep: each, guessed: perStep === null, tokens: steps * each, mostTokens: most * each };
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  return n.toLocaleString("en-US");
}

/** One line on what a run will likely use, for the terminal and the app. */
export function describeEstimate(e: Estimate, budget: number | null): string {
  const range = e.most > e.steps ? `about ${formatTokens(e.tokens)} to ${formatTokens(e.mostTokens)} tokens` : `about ${formatTokens(e.tokens)} tokens`;
  const basis = e.guessed ? `a first guess of ${formatTokens(e.perStep)} a step` : `${formatTokens(e.perStep)} a step in your earlier runs`;
  const steps = e.most > e.steps ? `${e.steps} to ${e.most} steps` : `${e.steps} step${e.steps === 1 ? "" : "s"}`;
  const cap = budget ? ` Your budget for this run is ${formatTokens(budget)} tokens.` : "";
  return `This run will likely use ${range} (${steps}, at ${basis}).${cap}`;
}

/** Tokens the run has used so far, and steps finished, across every agent. */
export function spentSoFar(state: Pick<RunState, "cost">): { tokens: number; steps: number } {
  let tokens = 0;
  let steps = 0;
  for (const c of Object.values(state.cost)) {
    tokens += c?.tokens ?? 0;
    steps += c?.steps ?? 0;
  }
  return { tokens, steps };
}

/**
 * Why the run should stop before its next step, or null to go on. It stops once the budget is used
 * up, or when the next step would likely pass it, going by this run's own average step so far.
 * The first step always runs.
 */
export function overBudget(state: Pick<RunState, "cost" | "recipe" | "id" | "budgetStep">, perStep: number | null): string | null {
  const limit = state.recipe.saving?.runTokens;
  if (!limit) return null;
  const { tokens, steps } = spentSoFar(state);
  // The first step always runs: until then there's only a guess, and the estimate already said it.
  if (!steps && tokens < limit) return null;
  const next = tokens ? Math.round(tokens / steps) : perStep ?? firstGuess(state.recipe);
  if (tokens < limit && tokens + next <= limit) return null;
  const how = `Pick it up to give it another ${formatTokens(state.budgetStep ?? limit)} tokens, or run \`ai-connectors resume ${state.id} --budget <tokens>\`.`;
  if (tokens >= limit) return `this run has used ${formatTokens(tokens)} tokens, which reaches your ${formatTokens(limit)}-token budget. ${how}`;
  return `this run has used ${formatTokens(tokens)} of your ${formatTokens(limit)}-token budget, and the next step would likely take about ${formatTokens(next)} more. ${how}`;
}

/** A token count as people write it: 300000, 300k, 1.5m. null for "none" or "off". undefined when it can't be read. */
export function parseTokens(text: string): number | null | undefined {
  const t = text.trim().toLowerCase().replace(/[,_\s]/g, "");
  if (t === "none" || t === "off" || t === "0") return null;
  const m = /^(\d+(?:\.\d+)?)([km]?)$/.exec(t);
  if (!m) return undefined;
  const n = Math.round(Number(m[1]) * (m[2] === "m" ? 1_000_000 : m[2] === "k" ? 1000 : 1));
  return n > 0 ? n : undefined;
}
