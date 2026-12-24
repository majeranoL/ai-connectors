import type { ChatSettings, Recipe, Team, TeamMember, TeamRole } from "./recipe.js";
import { BACKUP_WORDS, backupFor, membersFor, pickMember, ROLE_WORDS, teamDesks, withoutTeam, type TeamDesk } from "./team.js";
import { bestFit, focusScore, focusWords } from "./presets.js";
import { AGENTS, type AgentName } from "./schemas.js";
import { AGENT_LABEL, canEdit, toolName } from "./agents.js";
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
  /** With a team: the member who does the work, and the member who checks it. */
  name?: string | null;
  reviewerName?: string | null;
}

const NAME = AGENT_LABEL;

type RouteRecipe = Pick<Recipe, "chat" | "usage"> &
  Partial<Pick<Recipe, "team" | "swapOnLimit" | "only" | "pm">> & { agents?: Record<string, { provider?: string | undefined }> };

/** The agent ids this recipe sets up: Claude and Codex first, then any the person added. */
function agentIds(recipe: RouteRecipe): AgentName[] {
  const added = Object.keys(recipe.agents ?? {}).filter((id) => !AGENTS.includes(id));
  return [...AGENTS, ...added];
}

/** The agent that runs everything with only set: the agent it names, or the first agent on the provider it names. */
function onlyOf(recipe: RouteRecipe): AgentName | null {
  const only = recipe.only ?? null;
  if (!only || !recipe.agents || recipe.agents[only]) return only;
  return Object.keys(recipe.agents).find((id) => recipe.agents![id]!.provider === only) ?? only;
}

/**
 * Who takes a message over from this agent, in order: usage.fallback, or every other agent set up.
 * A change needs an agent that can edit files. With only Claude and Codex, that's the other one.
 */
function nextAgent(recipe: RouteRecipe, agent: AgentName, needsEdit: boolean, ok: (a: AgentName) => boolean = () => true): AgentName | null {
  const ids = agentIds(recipe);
  const list = recipe.usage.fallback ?? ids;
  return list.find((a) => a !== agent && ids.includes(a) && (!needsEdit || canEdit(a)) && ok(a)) ?? null;
}

const QUESTION_START =
  /^(what|why|how|where|when|which|who|whose|is|are|was|were|does|do|did|has|have|should|would|will|explain|describe|tell me|show me|summari[sz]e|list|compare|walk me through|help me understand|any idea|what's|whats|how's)\b/i;
const CHANGE_VERB =
  "fix|add|change|update|rename|remove|delete|write|create|make|refactor|implement|move|replace|bump|upgrade|convert|clean ?up|tidy|format|improve|optimi[sz]e|speed up|split|merge|extract|wire|hook up|set up|setup|build|generate|translate|port|patch|debug|resolve|handle|support|test|document|comment|put|redesign|rewrite|migrate|integrate|turn|switch|swap|hide|show(?! me| us)|let(?! me| us)|allow|enable|disable|use|center|align|shorten|increase|reduce|adjust|correct|undo|revert";
const CHANGE_START = new RegExp(`^(?:(?:can|could|would|will) you |please |pls |let's |go ahead and |now |then |also |and )*(?:${CHANGE_VERB})\\b`, "i");
const BIG_HINTS =
  /\b(new feature|from scratch|whole (?:app|project|system|codebase)|entire (?:app|project|system|codebase)|end[- ]to[- ]end|migrate|migration|redesign|rewrite|re-architect|architecture|multi[- ]step|several (?:files|parts|steps)|full (?:feature|system|flow)|authentication system|payment(?:s)? (?:flow|system)|dashboard|integrate with)\b/i;

/** The same guess for the page, which offers to split a big message while you type it. */
export const LOOKS_BIG = { ask: CHANGE_START.source, words: BIG_HINTS.source, chars: 600, items: 3 };

/** Guess what kind of message this is. The person can always say /ask, /do or /plan. */
export function classify(text: string): { kind: MessageKind; reason: string } {
  const t = text.trim();
  const lines = t.split("\n").filter((l) => l.trim());
  const listItems = lines.filter((l) => /^\s*(?:[-*]|\d+[.)])\s+/.test(l)).length;
  const asksToDo = CHANGE_START.test(t);
  if (asksToDo && (BIG_HINTS.test(t) || t.length > LOOKS_BIG.chars || listItems >= LOOKS_BIG.items)) return { kind: "big", reason: "a bigger piece of work" };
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
 * 1. @claude, @codex or a team member's @name in the message, and /ask, /do or /plan.
 * 2. With a team: the member whose role fits (answer for questions, code for changes, review to check).
 *    Without one: the chat settings in ai-connectors.yaml (who answers, who changes code).
 * 3. Usage: someone past the hand-over point gives the message to the next member with the role,
 *    then to the role's backup, then to the other agent.
 */
export function route(
  message: string,
  recipe: RouteRecipe,
  opts: RouteOptions = {},
): Route {
  const now = opts.now ?? new Date();
  const chat: ChatSettings = recipe.chat;
  const team = recipe.team ?? null;
  let text = message.trim();
  let pinned: AgentName | null = null;
  let pinnedMember: TeamDesk | null = null;
  let forced: MessageKind | null = null;

  // Longest names first, so "@Opus planner" isn't read as "@Opus".
  const named = team ? [...teamDesks(team)].sort((a, b) => b.name.length - a.name.length) : [];
  // Leading @agent or @member and /command, in either order.
  for (let i = 0; i < 2; i++) {
    const member = named.find((d) => text.toLowerCase().startsWith(`@${d.name.toLowerCase()}`) && /^(?:$|[\s,:])/.test(text.slice(d.name.length + 1)));
    if (member) {
      pinnedMember = member;
      text = text.slice(member.name.length + 1).replace(/^[,:]?\s*/, "");
    } else {
      const at = /^@([a-z][a-z0-9_-]{0,39})\b[,:]?\s*/i.exec(text);
      const id = at ? agentIds(recipe).find((a) => a.toLowerCase() === at[1]!.toLowerCase()) : undefined;
      if (at && id) {
        pinned = id;
        text = text.slice(at[0].length);
      }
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

  const used = Object.fromEntries(agentIds(recipe).map((a) => [a, usedPercent(opts.limits?.[a], now)])) as Record<AgentName, number | null>;
  const over = (a: AgentName) => recipe.usage.swapAt !== null && (used[a] ?? 0) >= recipe.usage.swapAt;
  const pct = (a: AgentName) => `${Math.round(used[a] ?? 0)}%`;

  const only = onlyOf(recipe);
  if (only && pinned && pinned !== only) {
    why.push(`this project uses only ${NAME[only]}, so ${NAME[only]} takes it instead of ${NAME[pinned]}`);
    pinned = null;
  }
  // PM mode: chat questions go to the PM alone, unless you name someone.
  const pmFirst = team && recipe.pm?.on && recipe.pm.chatAlone ? (membersFor(team, "plan")[0] ?? null) : null;
  if (team) return teamRoute(team, { kind, text, why, pinned, pinnedMember, chat, over, pct, used, swap: recipe.swapOnLimit ?? true, pmFirst });

  let agent: AgentName;
  if (only && !pinned) {
    agent = only;
    if (kind === "big") why.push("it starts with a plan");
  } else if (pinned) {
    agent = pinned;
    why.push(`you asked for ${NAME[pinned]}`);
    if (kind !== "question" && !canEdit(pinned)) {
      // A provider's plain API can't edit files, so the change goes to an agent that can.
      const by = (chat.change !== "auto" && canEdit(chat.change) ? chat.change : null) ?? nextAgent(recipe, pinned, true);
      if (by) {
        why.push(`${NAME[pinned]} can only answer, not edit files, so ${NAME[by]} makes the change`);
        agent = by;
      }
    }
  } else {
    const setting = kind === "question" ? chat.answer : chat.change;
    if (setting === "auto") {
      agent = (used.claude ?? 0) <= (used.codex ?? 0) ? "claude" : "codex";
      why.push(`${NAME[agent]} has more usage left`);
    } else {
      agent = setting;
    }
    if (kind === "big") why.push("it starts with a plan");
    const next = !only && over(agent) ? nextAgent(recipe, agent, kind !== "question", (a) => !over(a)) : null;
    if (next) {
      why.push(`${NAME[agent]} is at ${pct(agent)} of its limit, so ${NAME[next]} takes it`);
      agent = next;
    }
  }

  // With one AI only, that AI checks the change too, in a fresh session.
  let reviewer: AgentName | null = kind === "change" && chat.review ? (only ?? nextAgent(recipe, agent, false) ?? agent) : null;
  if (reviewer && over(reviewer)) {
    why.push(`${NAME[reviewer]} is nearly out of usage, so there's no second check this time`);
    reviewer = null;
  }
  return { kind, agent, reviewer, text, reason: why.join("; ") };
}

interface TeamRouteInput {
  /** PM mode: the PM, who answers chat questions alone. */
  pmFirst?: TeamDesk | null;
  kind: MessageKind;
  text: string;
  why: string[];
  pinned: AgentName | null;
  pinnedMember: TeamDesk | null;
  chat: ChatSettings;
  over: (a: AgentName) => boolean;
  pct: (a: AgentName) => string;
  used: Record<AgentName, number | null>;
  swap: boolean;
}

/** The team's way: the member whose role fits the message does it, and a member who reviews checks a change. */
function teamRoute(team: Team, t: TeamRouteInput): Route {
  const { kind, why } = t;
  const role: TeamRole = kind === "question" ? "answer" : kind === "change" ? "code" : "plan";
  const out = (a: AgentName) => (t.used[a] ?? 0) >= 100;
  let desk: TeamDesk | null = null;

  if (kind === "big") {
    why.push("the whole team works on it, starting with a plan");
    const lead = pickMember(team, "plan", { out, near: t.over, swap: t.swap }) ?? null;
    const d = lead?.desk ?? membersFor(team, "plan")[0] ?? teamDesks(team)[0]!;
    if (t.pinnedMember || t.pinned) why.push("big tasks go to the whole team, so the @name only counts for questions and changes");
    return { kind, agent: d.agent, reviewer: null, text: t.text, reason: why.join("; "), name: d.name, reviewerName: null };
  }

  if (t.pinnedMember) {
    desk = t.pinnedMember;
    why.push(`you asked for ${desk.name}`);
  } else if (t.pinned) {
    const side = teamDesks(team).filter((d) => d.agent === t.pinned);
    desk = side.find((d) => d.roles.includes(role)) ?? side[0] ?? null;
    if (desk) why.push(`you asked for ${NAME[t.pinned]}, so ${desk.name} takes it`);
    else why.push(`nobody in the team uses ${toolName(t.pinned)}`);
  }
  if (!desk && kind === "question" && t.pmFirst && !out(t.pmFirst.agent) && !t.over(t.pmFirst.agent)) {
    desk = t.pmFirst;
    why.push(`${desk.name} is the PM, who answers questions in PM mode`);
  }
  if (!desk) {
    // Job titles: frontend work goes to the frontend developer, if more than one member has the role.
    const ready = membersFor(team, role).filter((d) => !out(d.agent) && !t.over(d.agent));
    const fit = ready.length > 1 ? bestFit(ready, t.text) : null;
    if (fit) {
      desk = fit.desk;
      why.push(`it's about ${fit.matched.slice(0, 3).join(", ")}, which is ${desk.name}'s job${desk.title && desk.title.toLowerCase() !== desk.name.toLowerCase() ? ` as ${desk.title}` : ""}`);
    }
  }
  if (!desk) {
    const pick = pickMember(team, role, { out, near: t.over, swap: t.swap });
    const holders = membersFor(team, role);
    desk = pick?.desk ?? holders[0] ?? teamDesks(team)[0]!;
    const first = holders[0];
    if (!first) {
      why.push(`nobody in the team ${ROLE_WORDS[role]}, so ${desk.name} takes it`);
    } else if (desk.name === first.name) {
      why.push(`${desk.name} ${ROLE_WORDS[role]}`);
    } else {
      const state = out(first.agent) ? "is out of usage" : `is at ${t.pct(first.agent)} of its limit`;
      const how = pick?.via === "backup" ? `${desk.name}, the backup for ${BACKUP_WORDS[role]}, takes it` : `${desk.name} takes it`;
      why.push(`${first.name} ${state}, so ${how}`);
    }
  }

  let reviewerName: string | null = null;
  let reviewer: AgentName | null = null;
  if (kind === "change" && t.chat.review) {
    const coder = desk;
    // A member on the other CLI first: a second AI catches more than a second look from the same one.
    const all = membersFor(team, "review").filter((d) => d.name !== coder.name);
    // Within that, the reviewer whose job fits the change looks first.
    const fits = (d: TeamDesk) => focusScore(focusWords(d.title, d.focus), t.text);
    const byFit = (list: TeamDesk[]) => list.map((d, i) => ({ d, i, f: fits(d) })).sort((a, b) => b.f - a.f || a.i - b.i).map((x) => x.d);
    const others = [...byFit(all.filter((d) => d.agent !== coder.agent)), ...byFit(all.filter((d) => d.agent === coder.agent))];
    let check = others.find((d) => !t.over(d.agent)) ?? null;
    const backup = backupFor(team, "review");
    if (!check && t.swap && backup && backup.name !== coder.name && !t.over(backup.agent)) check = backup;
    if (check) {
      reviewerName = check.name;
      reviewer = check.agent;
    } else if (others.length) {
      why.push(`${others[0]!.name} is nearly out of usage, so there's no second check this time`);
    }
  }
  return { kind, agent: desk.agent, reviewer, text: t.text, reason: why.join("; "), name: desk.name, reviewerName };
}

/**
 * The recipe for one chat message. Big tasks keep the project's own steps (and team).
 * Questions and small changes go to the routed agent alone, with the model its team member uses.
 */
export function recipeForRoute(recipe: Recipe, r: Route): Recipe {
  if (recipe.team && r.name && r.kind !== "big") return teamRecipeFor(recipe, recipe.team, r);
  if (r.kind === "question") {
    const copy = withoutTeam(recipe, [[r.agent, "answer"]]);
    copy.phases = [{ name: "answer", kind: "answer", author: r.agent, reviewer: null, maxRounds: 1, worktree: false }];
    return copy;
  }
  if (r.kind === "change") {
    const picks: Array<[AgentName, TeamRole]> = [[r.agent, "code"]];
    if (r.reviewer) picks.push([r.reviewer, "review"]);
    const copy = withoutTeam(recipe, picks);
    // When you approve plans first, the agent writes a short plan before it touches a file, and the change
    // goes on its own branch, so you can keep it or throw it away.
    copy.phases = [{ name: "change", kind: "build", author: r.agent, reviewer: r.reviewer, maxRounds: 2, worktree: !recipe.chat.here || !!recipe.approvePlan }];
    if (recipe.approvePlan) copy.phases.unshift({ name: "plan", kind: "plan", author: r.agent, reviewer: null, maxRounds: 1, worktree: false });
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

/**
 * A small team for one chat message: the routed member first, then the others with the same role and
 * the role's backup to take over if a limit hits mid-way, then the member who checks it.
 */
function teamRecipeFor(recipe: Recipe, team: Team, r: Route): Recipe {
  const copy: Recipe = JSON.parse(JSON.stringify(recipe)) as Recipe;
  const role: TeamRole = r.kind === "question" ? "answer" : "code";
  const byName = (n: string): TeamMember => team.members.find((m) => m.name === n)!;
  const members: TeamMember[] = [{ ...byName(r.name!), roles: [role] }];
  const add = (name: string) => {
    if (name !== r.reviewerName && !members.some((m) => m.name === name)) members.push({ ...byName(name), roles: [role] });
  };
  for (const d of membersFor(team, role)) add(d.name);
  const backup = backupFor(team, role);
  if (backup) add(backup.name);
  if (r.reviewerName) members.push({ ...byName(r.reviewerName), roles: ["review"] });
  // When you approve plans first (the app's default), the member who makes the change writes a short plan
  // before it touches a file, and the change goes on its own branch for you to keep or throw away, as without a team.
  const plansFirst = r.kind !== "question" && !!recipe.approvePlan;
  if (plansFirst) members[0] = { ...members[0]!, roles: ["plan", role] };
  copy.team = { members, leadPlanner: plansFirst ? members[0]!.name : null, mergePlans: "auto", maxAtOnce: team.maxAtOnce, backups: {} };
  copy.phases =
    r.kind === "question"
      ? [{ name: "answer", kind: "answer", reviewer: null, review: false, maxRounds: 1, worktree: false }]
      : [
          ...(plansFirst ? [{ name: "plan", kind: "plan" as const, reviewer: null, review: false, maxRounds: 1, worktree: false }] : []),
          { name: "change", kind: "build", reviewer: null, review: !!r.reviewerName, maxRounds: 2, worktree: !recipe.chat.here || plansFirst },
        ];
  return copy;
}
