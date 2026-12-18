import type { Phase, Recipe, Team, TeamRole } from "./recipe.js";
import { classify } from "./router.js";
import { focusScore, focusWords } from "./presets.js";
import { isReviewed, membersFor } from "./team.js";
import { AGENTS } from "./schemas.js";
import type { RunState } from "./store.js";

/**
 * Token saving: settings that keep each run small, an estimate of what a run will use, and a
 * budget that stops a run before it goes over.
 */

/** What token saving trims: characters of shared memory, earlier chat messages, and skill text per member. */
export const LEAN = { memory: 4000, history: 4, skillEach: 2500, skillsTotal: 6000, maxRounds: 2 };

/** A guess for one step when this project has no finished steps to go by yet. */
export const DEFAULT_STEP_TOKENS = 60_000;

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
  for (const a of AGENTS) {
    r.agents[a].helpers = 0;
    r.agents[a].subagents = false;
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

/** Average tokens per step in this project's earlier runs, or null when there are none yet. */
export function tokensPerStep(runs: ReadonlyArray<Pick<RunState, "cost">>): number | null {
  let tokens = 0;
  let steps = 0;
  for (const r of runs.slice(0, 20)) {
    for (const a of AGENTS) {
      tokens += r.cost[a]?.tokens ?? 0;
      steps += r.cost[a]?.tokens ? r.cost[a].steps : 0;
    }
  }
  return steps ? Math.round(tokens / steps) : null;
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
  return { authors: 1, reviewers: reviewer ? 1 + (recipe.agents[reviewer].helpers ?? 0) : 0 };
}

/** About how many tokens a run of this recipe will use, from this project's own average step when there is one. */
export function estimateRun(recipe: Recipe, perStep: number | null): Estimate {
  let steps = 0;
  let most = 0;
  for (const phase of recipe.phases) {
    const { authors, reviewers } = stepsFor(recipe, phase);
    steps += authors + reviewers;
    most += authors + reviewers * phase.maxRounds + (reviewers ? phase.maxRounds - 1 : 0);
  }
  const each = perStep ?? DEFAULT_STEP_TOKENS;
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

/** Tokens the run has used so far, and steps finished, across both agents. */
export function spentSoFar(state: Pick<RunState, "cost">): { tokens: number; steps: number } {
  let tokens = 0;
  let steps = 0;
  for (const a of AGENTS) {
    tokens += state.cost[a]?.tokens ?? 0;
    steps += state.cost[a]?.steps ?? 0;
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
  const next = tokens ? Math.round(tokens / steps) : perStep ?? DEFAULT_STEP_TOKENS;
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
