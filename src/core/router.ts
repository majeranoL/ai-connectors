import type { ChatSettings, Recipe, TeamRole } from "./recipe.js";
import { withoutTeam } from "./team.js";
import { AGENTS, type AgentName, otherAgent } from "./schemas.js";
import { liveWindows, type LimitReading } from "./usage.js";

/** question: answer without touching files. change: one agent edits, the other checks. big: the full plan, build and review. */
export type MessageKind = "question" | "change" | "big";

export interface Route {
  kind: MessageKind;
  /** Who does the work. */
  agent: AgentName;
  /** Who checks it, or null. */
  reviewer: AgentName | null;
  /** The message without @claude, @codex, /ask, /do or /plan. */
  text: string;
  /** Why, in plain words, for the person and the logs. */
  reason: string;
}

const NAME: Record<AgentName, string> = { claude: "Claude", codex: "Codex" };

const QUESTION_START =
  /^(what|why|how|where|when|which|who|whose|is|are|was|were|does|do|did|has|have|should|would|will|explain|describe|tell me|show me|summari[sz]e|list|compare|walk me through|help me understand|any idea|what's|whats|how's)\b/i;
const CHANGE_VERB =
  "fix|add|change|update|rename|remove|delete|write|create|make|refactor|implement|move|replace|bump|upgrade|convert|clean ?up|tidy|format|improve|optimi[sz]e|speed up|split|merge|extract|wire|hook up|set up|setup|build|generate|translate|port|patch|debug|resolve|handle|support|test|document|comment";
const CHANGE_START = new RegExp(`^(?:(?:can|could|would|will) you |please |pls |go ahead and |now |then |also |and )*(?:${CHANGE_VERB})\\b`, "i");
const BIG_HINTS =
  /\b(new feature|from scratch|whole (?:app|project|system|codebase)|entire (?:app|project|system|codebase)|end[- ]to[- ]end|migrate|migration|redesign|rewrite|re-architect|architecture|multi[- ]step|several (?:files|parts|steps)|full (?:feature|system|flow)|authentication system|payment(?:s)? (?:flow|system)|dashboard|integrate with)\b/i;

/** Guess what kind of message this is. The person can always say /ask, /do or /plan. */
export function classify(text: string): { kind: MessageKind; reason: string } {
  const t = text.trim();
  const lines = t.split("\n").filter((l) => l.trim());
  const listItems = lines.filter((l) => /^\s*(?:[-*]|\d+[.)])\s+/.test(l)).length;
  const asksToDo = CHANGE_START.test(t);
  if (asksToDo && (BIG_HINTS.test(t) || t.length > 600 || listItems >= 3)) return { kind: "big", reason: "a bigger piece of work" };
  if (asksToDo) return { kind: "change", reason: "a change to the code" };
  if (QUESTION_START.test(t) || t.endsWith("?")) return { kind: "question", reason: "a question" };
  // Unclear: answering never edits anything, so it's the safe guess.
  return { kind: "question", reason: "not clearly a change, so I'll answer without editing" };
}

/** The highest live usage percentage for an agent, or null if unknown. */
export function usedPercent(reading: LimitReading | undefined, now: Date): number | null {
  const w = liveWindows(reading, now)[0];
  return w ? w.usedPercent : null;
}

export interface RouteOptions {
  limits?: Partial<Record<AgentName, LimitReading>>;
  now?: Date;
}

/**
 * Decide who handles one chat message, in this order:
 * 1. @claude or @codex in the message, and /ask, /do or /plan.
 * 2. The chat settings in ai-connectors.yaml (who answers, who changes code).
 * 3. Usage: an agent past its hand-over point gives the message to the other one.
 */
export function route(message: string, recipe: Pick<Recipe, "chat" | "usage">, opts: RouteOptions = {}): Route {
  const now = opts.now ?? new Date();
  const chat: ChatSettings = recipe.chat;
  let text = message.trim();
  let pinned: AgentName | null = null;
  let forced: MessageKind | null = null;

  // Leading @agent and /command, in either order.
  for (let i = 0; i < 2; i++) {
    const at = /^@(claude|codex)\b[,:]?\s*/i.exec(text);
    if (at) {
      pinned = at[1]!.toLowerCase() as AgentName;
      text = text.slice(at[0].length);
    }
    const cmd = /^\/(ask|do|plan)\b\s*/i.exec(text);
    if (cmd) {
      forced = ({ ask: "question", do: "change", plan: "big" } as const)[cmd[1]!.toLowerCase() as "ask" | "do" | "plan"];
      text = text.slice(cmd[0].length);
    }
  }
  text = text.trim();

  const guessed = classify(text);
  let kind: MessageKind = forced ?? guessed.kind;
  if (kind === "big" && chat.bigTasks === "change") kind = "change";
  const why: string[] = [forced ? `you asked for ${forced === "question" ? "an answer" : forced === "change" ? "a change" : "the full plan, build and review"}` : guessed.reason];

  const used = Object.fromEntries(AGENTS.map((a) => [a, usedPercent(opts.limits?.[a], now)])) as Record<AgentName, number | null>;
  const over = (a: AgentName) => recipe.usage.swapAt !== null && (used[a] ?? 0) >= recipe.usage.swapAt;

  let agent: AgentName;
  if (pinned) {
    agent = pinned;
    why.push(`you asked for ${NAME[pinned]}`);
  } else {
    const setting = kind === "question" ? chat.answer : chat.change;
    if (setting === "auto") {
      agent = (used.claude ?? 0) <= (used.codex ?? 0) ? "claude" : "codex";
      why.push(`${NAME[agent]} has more usage left`);
    } else {
      agent = setting;
    }
    if (kind === "big") why.push("it starts with a plan");
    if (over(agent) && !over(otherAgent(agent))) {
      why.push(`${NAME[agent]} is at ${Math.round(used[agent] ?? 0)}% of its limit, so ${NAME[otherAgent(agent)]} takes it`);
      agent = otherAgent(agent);
    }
  }

  let reviewer: AgentName | null = kind === "change" && chat.review ? otherAgent(agent) : null;
  if (reviewer && over(reviewer)) {
    why.push(`${NAME[reviewer]} is nearly out of usage, so there's no second check this time`);
    reviewer = null;
  }
  return { kind, agent, reviewer, text, reason: why.join("; ") };
}

/**
 * The recipe for one chat message. Big tasks keep the project's own steps (and team).
 * Questions and small changes go to the routed agent alone, with the model its team member uses.
 */
export function recipeForRoute(recipe: Recipe, r: Route): Recipe {
  if (r.kind === "question") {
    const copy = withoutTeam(recipe, [[r.agent, "answer"]]);
    copy.phases = [{ name: "answer", kind: "answer", author: r.agent, reviewer: null, maxRounds: 1, worktree: false }];
    return copy;
  }
  if (r.kind === "change") {
    const picks: Array<[AgentName, TeamRole]> = [[r.agent, "code"]];
    if (r.reviewer) picks.push([r.reviewer, "review"]);
    const copy = withoutTeam(recipe, picks);
    copy.phases = [{ name: "change", kind: "build", author: r.agent, reviewer: r.reviewer, maxRounds: 2, worktree: !recipe.chat.here }];
    return copy;
  }
  const copy: Recipe = JSON.parse(JSON.stringify(recipe)) as Recipe;
  if (copy.team) return copy;
  // The first step goes to whoever the router picked, so usage and @mentions still count.
  const first = copy.phases[0];
  const from = first?.author;
  if (from && from !== r.agent) {
    const swap = (a: AgentName) => (a === from ? r.agent : a === r.agent ? from : a);
    copy.phases = copy.phases.map((p) => ({ ...p, author: p.author ? swap(p.author) : p.author, reviewer: p.reviewer ? swap(p.reviewer) : null }));
  }
  return copy;
}
