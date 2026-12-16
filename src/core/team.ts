import { deskModel, modelLabel } from "./models.js";
import { agentLabel } from "./prompts.js";
import type { Phase, Recipe, Team, TeamRole } from "./recipe.js";
import type { AgentName, Role } from "./schemas.js";

/** One team member at its desk. worker counts per CLI: the first Claude member is claude#1, the next claude#2. */
export interface TeamDesk {
  agent: AgentName;
  worker: number;
  name: string;
  model: string | null;
  roles: TeamRole[];
}

export const ROLE_WORDS: Record<TeamRole, string> = { plan: "plans", code: "writes code", review: "reviews", answer: "answers questions" };

const KIND_ROLE: Record<Phase["kind"], TeamRole> = { plan: "plan", build: "code", answer: "answer" };

export function teamDesks(team: Team): TeamDesk[] {
  const count: Record<AgentName, number> = { claude: 0, codex: 0 };
  return team.members.map((m) => ({ agent: m.cli, worker: ++count[m.cli], name: m.name, model: m.model, roles: [...m.roles] }));
}

/** The role a step needs: reviews need reviewers; plan, build and answer steps need planners, coders and answerers. */
export function roleFor(kind: Phase["kind"], stage: Role): TeamRole {
  return stage === "review" ? "review" : KIND_ROLE[kind];
}

/** The lead planner first, then everyone else with the role, in team order. */
export function membersFor(team: Team, role: TeamRole): TeamDesk[] {
  const all = teamDesks(team).filter((d) => d.roles.includes(role));
  if (role !== "plan" || !team.leadPlanner) return all;
  const lead = team.leadPlanner.toLowerCase();
  return [...all.filter((d) => d.name.toLowerCase() === lead), ...all.filter((d) => d.name.toLowerCase() !== lead)];
}

export function findDesk(recipe: Recipe, agent: AgentName, worker = 1): TeamDesk | undefined {
  return recipe.team ? teamDesks(recipe.team).find((d) => d.agent === agent && d.worker === worker) : undefined;
}

/** What a desk is called: the member's name with a team, else "Claude", "Codex 2" and so on. */
export function deskName(recipe: Recipe, agent: AgentName, worker = 1): string {
  return findDesk(recipe, agent, worker)?.name ?? agentLabel(agent, worker);
}

/** The model a desk runs. null means the CLI's own default. */
export function deskModelFor(recipe: Recipe, agent: AgentName, worker = 1): string | null {
  if (recipe.team) return findDesk(recipe, agent, worker)?.model ?? null;
  return deskModel(recipe.agents[agent], worker);
}

/** Whether a phase gets reviewed. With a team: unless review is false, and only if someone reviews. */
export function isReviewed(recipe: Recipe, phase: Phase): boolean {
  if (!recipe.team) return phase.reviewer !== null;
  return phase.review !== false && recipe.team.members.some((m) => m.roles.includes("review"));
}

/**
 * Today's setup as a team: each side's lead gets the roles its side has in the steps,
 * and each helper reviews and builds next to its lead, as it does now.
 */
export function teamFromAgents(recipe: Recipe): Team {
  const members: Team["members"] = [];
  let leadPlanner: string | null = null;
  for (const agent of ["claude", "codex"] as const) {
    const roles = new Set<TeamRole>();
    for (const p of recipe.phases) {
      if (p.author === agent) roles.add(KIND_ROLE[p.kind]);
      if (p.reviewer === agent) roles.add("review");
    }
    const answer = recipe.chat.answer;
    if (answer === agent || answer === "auto") roles.add("answer");
    if (!roles.size) continue;
    const a = recipe.agents[agent];
    const name = agentLabel(agent);
    members.push({ name, cli: agent, model: a.model, roles: [...roles] });
    if (roles.has("plan") && !leadPlanner) leadPlanner = name;
    const helperRoles = [...roles].filter((r) => r === "review" || r === "code");
    if (!helperRoles.length) continue;
    for (let w = 2; w <= 1 + a.helpers; w++) {
      members.push({ name: agentLabel(agent, w), cli: agent, model: deskModel(a, w), roles: helperRoles });
    }
  }
  return { members, leadPlanner, mergePlans: "auto", maxAtOnce: 4 };
}

/** Steps written for one Claude and one Codex, made to read the same with a team. */
export function phasesForTeam(phases: Phase[]): Phase[] {
  return phases.map((p) => ({ ...p, ...(p.reviewer === null ? { review: false } : {}) }));
}

/**
 * For chat replies, which still go to one Claude and one Codex until the chat learns the team:
 * each side runs the model of its first member with the role it plays.
 */
export function withoutTeam(recipe: Recipe, picks: Array<[AgentName, TeamRole]>): Recipe {
  const copy: Recipe = JSON.parse(JSON.stringify(recipe)) as Recipe;
  const team = copy.team;
  if (!team) return copy;
  copy.team = null;
  for (const [agent, role] of picks) {
    const desks = teamDesks(team).filter((d) => d.agent === agent);
    const desk = desks.find((d) => d.roles.includes(role)) ?? desks[0];
    if (desk) copy.agents[agent] = { ...copy.agents[agent], model: desk.model, helpers: 0, helperModels: [] };
  }
  for (const p of copy.phases) p.author ??= "claude";
  return copy;
}

/** One line per member, for the terminal and the checks. */
export function describeTeam(team: Team): string[] {
  const lead = membersFor(team, "plan")[0]?.name ?? null;
  return teamDesks(team).map((d) => {
    const cli = d.agent === "claude" ? "Claude Code" : "Codex";
    const tags = [d.name === lead && d.roles.includes("plan") && membersFor(team, "plan").length > 1 ? "lead planner" : ""].filter(Boolean);
    return `${d.name} (${cli}, ${modelLabel(d.agent, d.model)}): ${d.roles.map((r) => ROLE_WORDS[r]).join(", ")}${tags.length ? `; ${tags.join(", ")}` : ""}`;
  });
}

/** Things worth saying about a team that is valid but may not do what was meant. */
export function teamNotes(recipe: Recipe): string[] {
  const team = recipe.team;
  if (!team) return [];
  const notes: string[] = [];
  if (!team.members.some((m) => m.roles.includes("review"))) notes.push("Nobody in the team reviews, so steps go unchecked.");
  if (!team.members.some((m) => m.roles.includes("answer"))) notes.push("Nobody in the team answers questions, so the chat uses the first member of each side.");
  const planners = membersFor(team, "plan").length;
  if (planners > team.maxAtOnce) notes.push(`${planners} members plan, but at most ${team.maxAtOnce} work at once, so ${planners - team.maxAtOnce} of them sit plans out.`);
  const clis = new Set(team.members.map((m) => m.cli));
  for (const cli of clis) {
    const n = team.members.filter((m) => m.cli === cli).length;
    if (n > 3) notes.push(`${n} members use ${cli === "claude" ? "Claude Code" : "Codex"}; the office shows the first 3 at desks for now. They all share that account's usage.`);
  }
  return notes;
}
