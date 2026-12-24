// One main agent per office: the project manager (PM) is the one session that runs there, and everyone else in the
// office is its subagent. So the PM's AI is the office's AI, and changing the PM's AI moves the whole office.
import { agentInfo, canEdit, labelOf } from "./agents.js";
import { modelLabel } from "./models.js";
import { findOffice, listOffices, mainOffice, officeOfMember } from "./offices.js";
import { usesOnly, type Office, type Recipe, type TeamMember } from "./recipe.js";
import type { AgentName } from "./schemas.js";
import { agentsUsed, moveMember } from "./solo.js";
import type { RunState } from "./store.js";

/** The AI an agent belongs to: Claude, Codex, or the provider it runs on, so DeepSeek's strong and fast agents are one AI. */
export function aiOf(agent: AgentName): string {
  const a = agentInfo(agent);
  return a.provider ?? a.type;
}

const inOffice = (recipe: Recipe, office: string) => (recipe.team?.members ?? []).filter((m) => officeOfMember(recipe, m) === office);

/** An office's main agent: its lead planner, else its first planner, else the first who does the work. One that can change files goes first. null in an empty office. */
export function mainMember(recipe: Recipe, office: string): TeamMember | null {
  const members = inOffice(recipe, office);
  const lead = (findOffice(recipe, office)?.leadPlanner ?? (office === mainOffice(recipe).id ? recipe.team?.leadPlanner : null))?.toLowerCase();
  const plans = members.filter((m) => m.roles.includes("plan"));
  const order = [...plans.filter((m) => m.name.toLowerCase() === lead), ...plans, ...members.filter((m) => m.roles.includes("code")), ...members];
  return order.find((m) => canEdit(m.cli)) ?? order[0] ?? null;
}

/** Whether an office's main agent does the building too, because nobody else there writes code. */
export function leadBuilds(recipe: Recipe, office: string): boolean {
  if (!recipe.pm.on || findOffice(recipe, office)?.flow === "simple" || inOffice(recipe, office).some((m) => m.roles.includes("code"))) return false;
  const main = mainMember(recipe, office);
  return !!main && main.roles.includes("plan") && canEdit(main.cli);
}

/** The recipe work runs with: a main agent that has nobody to build for it gets that role as well. The saved team stays as it is. */
export function readyForWork(recipe: Recipe): Recipe {
  const names = new Set(listOffices(recipe).filter((o) => leadBuilds(recipe, o.id)).map((o) => mainMember(recipe, o.id)!.name));
  if (!names.size) return recipe;
  const copy = structuredClone(recipe);
  for (const m of copy.team!.members) if (names.has(m.name)) m.roles.push("code");
  return copy;
}

/** The members of an office who are on another AI than its main agent. */
function strangers(recipe: Recipe, office: string): TeamMember[] {
  const main = mainMember(recipe, office);
  return main ? inOffice(recipe, office).filter((m) => aiOf(m.cli) !== aiOf(main.cli)) : [];
}

/** Offices whose workers are on more than one AI, or whose tickets don't run on one main agent yet. */
export function notOnOneAgent(recipe: Recipe): Office[] {
  return listOffices(recipe).filter((o) => strangers(recipe, o.id).length || (o.flow === "development" && inOffice(recipe, o.id).length > 0 && !recipe.pm.on));
}

/** Everyone in the office on its main agent's AI, with the closest models. Changes the recipe in place; one line per worker that moved. */
export function joinMain(recipe: Recipe, office: string): string[] {
  const main = mainMember(recipe, office);
  if (!main || !recipe.team) return [];
  const moving = new Set(strangers(recipe, office).map((m) => m.name));
  const builtIn = main.cli === "claude" || main.cli === "codex";
  const lines: string[] = [];
  recipe.team.members = recipe.team.members.map((m) => {
    if (!moving.has(m.name)) return m;
    const next = builtIn ? moveMember(m, main.cli) : { ...m, cli: main.cli, model: null };
    lines.push(`${m.name}: ${modelLabel(m.cli, m.model)} on ${labelOf(m.cli)} to ${modelLabel(next.cli, next.model)} on ${labelOf(next.cli)}`);
    return next;
  });
  return lines;
}

/** The other of the two AIs an office can move to when its own is at a usage limit. null for one on a provider. */
export function otherAi(agent: AgentName): AgentName | null {
  return agent === "claude" ? "codex" : agent === "codex" ? "claude" : null;
}

/**
 * A ticket that stopped at a usage limit, moved to another AI with its office. It keeps its branch, plan and size, and
 * starts new sessions there, so the new ones hear what the old ones knew.
 */
export function moveRun(state: RunState, to: AgentName): void {
  const { recipe, pm } = state;
  recipe.only = null;
  if (recipe.team) recipe.team.members = recipe.team.members.map((m) => moveMember(m, to));
  Object.assign(state, { sessions: {}, exhausted: [], resumeAt: null });
  if (!pm) return;
  pm.note = [
    `Another AI worked on this ticket until its usage limit. What it changed is on this branch: look at it with git diff${state.worktree ? ` ${state.worktree.base}` : ""} before you go on.`,
    pm.sizing?.plan && `The plan so far:\n${pm.sizing.plan}`,
    pm.commit && `Done so far:\n${pm.commit}`,
    pm.nextPrompt,
    pm.note,
  ].filter(Boolean).join("\n\n");
  pm.nextPrompt = null;
  pm.tries = 0;
}

/** Every office on one main agent: its workers on the PM's AI, and tickets run by the PM. */
export function oneAgentEach(before: Recipe): { recipe: Recipe; lines: string[] } {
  const recipe = structuredClone(before);
  const lines = listOffices(recipe).flatMap((o) => joinMain(recipe, o.id));
  if (!recipe.pm.on) {
    recipe.pm.on = true;
    lines.push("The project manager runs tickets, and calls the others only when needed.");
  }
  return { recipe, lines };
}

/**
 * What a change to the team means for each office's AI. A PM on another AI than before takes the office along: moves
 * says who goes, and the recipe has them moved. problem is a change that can't be saved: a worker on another AI than
 * its PM, or a PM whose AI can't change files. An office that already mixed AIs may stay as it is.
 */
export function settleOffices(before: Recipe, after: Recipe): { recipe: Recipe; moves: Array<{ office: Office; ai: string; lines: string[] }>; problem: string | null } {
  const recipe = structuredClone(after);
  const moves: Array<{ office: Office; ai: string; lines: string[] }> = [];
  // Claude and Codex that shared the work without a team go on together as a team.
  if (!before.team && agentsUsed(before).length > 1) return { recipe, moves, problem: null };
  for (const office of listOffices(recipe)) {
    const main = mainMember(recipe, office.id);
    if (!main) continue;
    const was = findOffice(before, office.id) ? mainMember(before, office.id) : null;
    const old = new Map((before.team?.members ?? []).map((m) => [m.name, m]));
    const planner = inOffice(recipe, office.id).find((m) => m.roles.includes("plan") && !canEdit(m.cli));
    const plannerWas = planner && old.get(planner.name);
    if (planner && !canEdit(main.cli) && !(plannerWas && plannerWas.cli === planner.cli)) {
      return { recipe, moves, problem: `${labelOf(planner.cli)} only chats and can't change files, so ${planner.name} can't lead ${office.name} on it. Pick Claude Code, Codex or a provider that runs through Claude Code.` };
    }
    // An office that moves to another AI ends "only" the one before.
    if (recipe.only && !usesOnly(recipe, main.cli)) recipe.only = null;
    const off = strangers(recipe, office.id);
    if (!off.length) continue;
    if (was && aiOf(was.cli) !== aiOf(main.cli)) {
      const lines = joinMain(recipe, office.id);
      moves.push({ office, ai: labelOf(main.cli), lines });
      continue;
    }
    const fresh = off.find((m) => {
      const o = old.get(m.name);
      return !o || o.cli !== m.cli || officeOfMember(before, o) !== office.id;
    });
    if (fresh) return { recipe, moves, problem: `Everyone in ${office.name} works on ${main.name}'s AI, ${labelOf(main.cli)}. Put ${fresh.name} on ${labelOf(main.cli)} too, or change ${main.name}'s AI to move the whole office.` };
  }
  return { recipe, moves, problem: null };
}
