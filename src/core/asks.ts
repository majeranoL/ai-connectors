// Changes to the team that need your yes first. The app and the terminal save through the same check, so neither can
// go around it: a change that needs a yes is refused with the question, and goes through once its id comes back.
import { atWork, BEST, bestAsk, carryOver, keepAsk, newAtWork, officeAsk, officeId, togetherAsk, workerAsk, workerId, type Allowed, type Limits } from "./limiter.js";
import { settleOffices } from "./officeai.js";
import { planOf } from "./plans.js";
import { RecipeError, type Recipe } from "./recipe.js";

export interface Ask {
  /** What a yes is for. Sent back in allow. */
  id: string;
  title: string;
  text: string;
  points: string[];
  /** A sentence to tick before the button works. */
  tick: string | null;
  yes: string;
  no: string;
}

export class NeedsYes extends RecipeError {
  constructor(readonly ask: Ask) {
    super(ask.title);
  }
}

/** What the limiter needs to judge a change: your yeses, Claude Code's plan, and what your past tickets used, in one line. */
export type LimitsNow = Limits & { past: string };

/**
 * The team as it may be saved: a PM on another AI takes its office along, and nobody new works on a small plan before
 * your yes. Answers with your yeses as they are then. Throws NeedsYes, or a RecipeError with what's wrong.
 */
export function checkChange(before: Recipe, after: Recipe, allow: readonly string[], now: LimitsNow): { recipe: Recipe; allowed: Allowed } {
  const { recipe, moves, problem } = settleOffices(before, after);
  if (problem) throw new RecipeError(problem);
  for (const m of moves) {
    const id = `move:${m.office.id}:${m.ai}`;
    if (allow.includes(id)) continue;
    throw new NeedsYes({
      id,
      title: `Move ${m.office.name} to ${m.ai}?`,
      text: "Everyone in an office works on its project manager's AI, so they move too:",
      points: m.lines,
      tick: null,
      yes: "Move the office",
      no: "Leave it as it is",
    });
  }
  if (recipe.pm.best && !before.pm.best && !allow.includes(BEST)) throw new NeedsYes(bestAsk(recipe, now.past));
  const resting = atWork(before, now);
  let allowed = carryOver(before, recipe, now.allowed);
  for (;;) {
    const next = newAtWork(before, recipe, { ...now, allowed })[0];
    if (!next) break;
    if (!allow.includes(next.id)) throw new NeedsYes(next.ask(now.past));
    allowed = letWork(recipe, allowed, next.id);
    // A project whose every worker came in this way has nothing left to be asked about.
    if (!resting.resting.length && !resting.offices.length) allowed.asked = true;
  }
  return { recipe, allowed };
}

/** One more worker or office at work. A developer you let work builds the normal tickets, or it would only wait for big ones. */
function letWork(recipe: Recipe, allowed: Allowed, id: string): Allowed {
  const what = id.slice(id.indexOf(":") + 1);
  if (id.startsWith("office:")) return { ...allowed, offices: [...allowed.offices, what] };
  if (recipe.team?.members.find((m) => m.name === what)?.roles.includes("code")) recipe.pm.pmBuildsNormal = false;
  return { ...allowed, workers: [...allowed.workers, what] };
}

export type LimitChange = "one" | "keep" | "together" | "turns" | "plan:pro" | "plan:max" | `worker:${string}` | `office:${string}`;

/**
 * A change to what you allowed, from Settings or the terminal: back to one agent, keep everyone, one worker or office,
 * offices at the same time or in turns, or which plan is right. Whatever lets more work throws NeedsYes first.
 */
export function changeAllowed(given: Recipe, change: string, allow: readonly string[], now: LimitsNow): { recipe: Recipe; allowed: Allowed } {
  const recipe = structuredClone(given);
  const { allowed, past } = now;
  const same = { recipe, allowed };
  const ask = (a: Ask) => {
    if (!allow.includes(a.id)) throw new NeedsYes(a);
  };
  if (change === "one") return { recipe, allowed: { ...allowed, workers: [], offices: [], together: false, asked: true } };
  if (change === "turns") return { recipe, allowed: { ...allowed, together: false } };
  if (change === "together") {
    ask(togetherAsk(recipe, past));
    return { recipe, allowed: { ...allowed, together: true } };
  }
  if (change === "plan:pro" || change === "plan:max") {
    const settings = planOf(recipe), claude = now.claude.plan;
    if (!settings || !claude) return same;
    return { recipe, allowed: { ...allowed, plan: { claude, settings, use: change === "plan:pro" ? "pro" : "max" } } };
  }
  const work = atWork(recipe, now);
  if (change === "keep") {
    if (!work.resting.length && !work.offices.length) return { recipe, allowed: { ...allowed, asked: true } };
    ask(keepAsk(recipe, work, past));
    let all = { ...allowed, asked: true };
    for (const id of work.offices) all = letWork(recipe, all, officeId(id));
    // Workers of an office that rested come to light once it works.
    for (const r of atWork(recipe, { ...now, allowed: all }).resting) all = letWork(recipe, all, workerId(r.name));
    return { recipe, allowed: all };
  }
  const worker = change.startsWith("worker:") && work.resting.find((r) => workerId(r.name) === change);
  if (worker) {
    if (work.offices.includes(worker.office)) throw new RecipeError(`${worker.name}'s office rests. Let the office work first.`);
    ask(workerAsk(recipe, worker.name, past));
    return { recipe, allowed: letWork(recipe, allowed, change) };
  }
  const office = change.startsWith("office:") && work.offices.find((id) => officeId(id) === change);
  if (office) {
    ask(officeAsk(recipe, office, past));
    return { recipe, allowed: letWork(recipe, allowed, change) };
  }
  if (/^(worker|office):/.test(change)) return same;
  throw new RecipeError(`That isn't a change to who works: ${change}.`);
}
