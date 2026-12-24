import { toolName } from "./agents.js";
import { deskModel, modelLabel } from "./models.js";
import { leadBuilds } from "./officeai.js";
import { checkOfficeReady, listOffices, mainOffice, officeNotes, officeOfCopy, officeOfMember } from "./offices.js";
import { agentLabel } from "./prompts.js";
import { agentSettings, hasNoAgents, RecipeError, type Phase, type Recipe, type Team, type TeamRole } from "./recipe.js";
import type { AgentName, Role } from "./schemas.js";

/** One team member at its desk. worker counts per CLI: the first Claude member is claude#1, the next claude#2. */
export interface TeamDesk {
  agent: AgentName;
  worker: number;
  name: string;
  model: string | null;
  roles: TeamRole[];
  /** Job title, like "Frontend developer", or null. */
  title: string | null;
  /** More words for what it works on. */
  focus: string[];
}

export const ROLE_WORDS: Record<TeamRole, string> = { plan: "plans", code: "writes code", review: "reviews", answer: "answers questions" };
/** A role as a task, for "backup for planning". */
export const BACKUP_WORDS: Record<TeamRole, string> = { plan: "planning", code: "coding", review: "reviews", answer: "answers" };

const KIND_ROLE: Record<Phase["kind"], TeamRole> = { plan: "plan", build: "code", answer: "answer" };

export function teamDesks(team: Team): TeamDesk[] {
  const count: Record<AgentName, number> = {};
  return team.members.map((m) => ({
    agent: m.cli,
    worker: (count[m.cli] = (count[m.cli] ?? 0) + 1),
    name: m.name,
    model: m.model,
    roles: [...m.roles],
    title: m.title ?? null,
    focus: [...(m.focus ?? [])],
  }));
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
  return deskModel(agentSettings(recipe, agent), worker);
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
    members.push({ name, title: null, focus: [], cli: agent, model: a.model, roles: [...roles], skills: [...a.skills], about: a.about });
    if (roles.has("plan") && !leadPlanner) leadPlanner = name;
    const helperRoles = [...roles].filter((r) => r === "review" || r === "code");
    if (!helperRoles.length) continue;
    for (let w = 2; w <= 1 + a.helpers; w++) {
      members.push({ name: agentLabel(agent, w), title: null, focus: [], cli: agent, model: deskModel(a, w), roles: helperRoles, skills: [...a.skills], about: a.about });
    }
  }
  return { members, leadPlanner, mergePlans: "auto", maxAtOnce: 4, backups: {} };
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
  const seen = new Set<AgentName>();
  for (const [agent, role] of picks) {
    // One AI doing both: it keeps the model of the role it plays first.
    if (seen.has(agent)) continue;
    seen.add(agent);
    const desks = teamDesks(team).filter((d) => d.agent === agent);
    const desk = desks.find((d) => d.roles.includes(role)) ?? desks[0];
    if (desk) copy.agents[agent] = { ...agentSettings(copy, agent), model: desk.model, helpers: 0, helperModels: [] };
  }
  for (const p of copy.phases) p.author ??= "claude";
  return copy;
}

/** The member named as a role's backup, if there is one. */
export function backupFor(team: Team, role: TeamRole): TeamDesk | null {
  const name = team.backups?.[role];
  if (!name) return null;
  return teamDesks(team).find((d) => d.name.toLowerCase() === name.toLowerCase()) ?? null;
}

/** How a member came to take a role: it has the role, it's the role's backup, or it stands in. */
export type PickVia = "role" | "backup" | "standin";

export interface UsageCheck {
  /** The CLI has hit its limit. */
  out: (agent: AgentName) => boolean;
  /** The CLI is past the point where work should move. */
  near: (agent: AgentName) => boolean;
  /** Whether work may move to someone without the role at all. */
  swap: boolean;
  /** Members to leave out, by name. */
  skip?: string[];
}

/**
 * Who should take a role right now. In order: the first member with the role who has usage to spare,
 * then the role's backup if it has usage to spare, then a member with the role who is near the limit,
 * then the backup near the limit, then anyone in the team with usage left. null when nobody can.
 */
export function pickMember(team: Team, role: TeamRole, check: UsageCheck): { desk: TeamDesk; via: PickVia } | null {
  const skip = new Set((check.skip ?? []).map((n) => n.toLowerCase()));
  const ok = (d: TeamDesk) => !skip.has(d.name.toLowerCase()) && !check.out(d.agent);
  const role_ = membersFor(team, role).filter(ok);
  const backup = check.swap ? backupFor(team, role) : null;
  const spare = backup && ok(backup) ? backup : null;
  const fresh = role_.find((d) => !check.near(d.agent));
  if (fresh) return { desk: fresh, via: "role" };
  if (spare && !check.near(spare.agent)) return { desk: spare, via: role_.some((d) => d.name === spare.name) ? "role" : "backup" };
  if (role_[0]) return { desk: role_[0], via: "role" };
  if (spare) return { desk: spare, via: "backup" };
  if (!check.swap) return null;
  const stand = teamDesks(team).find(ok);
  return stand ? { desk: stand, via: "standin" } : null;
}

/** One line per member, for the terminal and the checks. */
export function describeTeam(team: Team): string[] {
  const lead = membersFor(team, "plan")[0]?.name ?? null;
  return teamDesks(team).map((d) => {
    const cli = toolName(d.agent);
    const tags = [d.name === lead && d.roles.includes("plan") && membersFor(team, "plan").length > 1 ? "lead planner" : ""];
    for (const role of ["plan", "code", "review", "answer"] as const) {
      if (backupFor(team, role)?.name === d.name) tags.push(`backup for ${BACKUP_WORDS[role]}`);
    }
    const shown = tags.filter(Boolean);
    return `${d.name}${d.title && d.title.toLowerCase() !== d.name.toLowerCase() ? `, ${d.title}` : ""} (${cli}, ${modelLabel(d.agent, d.model)}): ${d.roles.map((r) => ROLE_WORDS[r]).join(", ")}${shown.length ? `; ${shown.join(", ")}` : ""}`;
  });
}

/** What to tell someone who sends a task before the project has any agents. */
export const NO_AGENTS_MESSAGE =
  "This project has no AI agents yet, only the shared brain. Add one on the Team page (or with ai-connectors team add --as frontend), give it a name and a job, then send the task again.";

/** The same, in the app's own words: the app has buttons for it, so it names no terminal command. */
export const NO_AGENTS_APP_MESSAGE =
  "This project has no AI agents yet, only the shared brain. Pick who does the work above the chat, or press + Worker in the office, then send the task again.";

/** Stops a run, a quick ask or a chat message before it starts when there's nobody to do the work. */
export function needAgents(recipe: { team: Team | null }): void {
  if (hasNoAgents(recipe)) throw new RecipeError(NO_AGENTS_MESSAGE);
}

/** The job to suggest for a role nobody has, in the words of the jobs a new agent can take. */
const JOB_FOR: Record<TeamRole, string> = { plan: "a project manager", code: "a developer", review: "a code reviewer", answer: "a helper" };

/** The Team page's column for each role. */
const TICK_WORDS: Record<TeamRole, string> = { plan: "Plans", code: "Codes", review: "Reviews", answer: "Answers" };

/** Steps nobody in the team can do yet, one line each. A team being built one agent at a time can have these. */
export function teamGaps(recipe: Recipe): string[] {
  const team = recipe.team;
  if (!team || !team.members.length) return [];
  const out: string[] = [];
  for (const p of recipe.phases) {
    const role = KIND_ROLE[p.kind];
    if (team.members.some((m) => m.roles.includes(role))) continue;
    // A project manager with nobody to build for it builds.
    if (role === "code" && (officeOfCopy(recipe) ? [officeOfCopy(recipe)!] : listOffices(recipe)).some((o) => leadBuilds(recipe, o.id))) continue;
    out.push(`Nobody in the team ${ROLE_WORDS[role]} yet, so the ${p.name} step can't run. Add ${JOB_FOR[role]} on the Team page, or tick ${TICK_WORDS[role]} for someone.`);
  }
  return out;
}

/** Before a run: there are agents, and someone for every step. */
export function readyToRun(recipe: Recipe): void {
  // A quick ask turns the team off in its copy; checkOfficeReady checked the office before that.
  if (recipe.team) checkOfficeReady(recipe);
  needAgents(recipe);
  const gaps = teamGaps(recipe);
  if (gaps.length) throw new RecipeError(gaps.join("\n"));
}

/** Things worth saying about a team that is valid but may not do what was meant. */
export function teamNotes(recipe: Recipe): string[] {
  const team = recipe.team;
  if (!team) return [];
  if (!team.members.length) return ["No AI agents yet, only the shared brain. Add your first agent and give it a job, like a project manager or a front-end developer."];
  // With nobody in the main office, what it needs says it all.
  const main = mainOffice(recipe), hiring = recipe.offices.length > 0 && !team.members.some((m) => officeOfMember(recipe, m) === main.id);
  const notes: string[] = hiring ? [] : [...teamGaps(recipe)];
  if (!hiring && !team.members.some((m) => m.roles.includes("review"))) notes.push("Nobody in the team reviews, so steps go unchecked.");
  if (!team.members.some((m) => m.roles.includes("answer"))) notes.push("Nobody in the team answers questions, so the chat asks the first member with usage left.");
  const planners = membersFor(team, "plan").length;
  if (planners > team.maxAtOnce) notes.push(`${planners} members plan, but at most ${team.maxAtOnce} work at once, so ${planners - team.maxAtOnce} of them sit plans out.`);
  for (const role of ["plan", "code", "review", "answer"] as const) {
    const backup = backupFor(team, role);
    if (!backup) continue;
    const holders = membersFor(team, role);
    // With one AI or one provider only, there's no other account to back up onto.
    if (!recipe.only && holders.length && holders.every((d) => d.agent === backup.agent)) {
      notes.push(
        `${backup.name} is the backup for ${BACKUP_WORDS[role]}, but it uses ${toolName(backup.agent)} like everyone it backs up, so it runs low at the same time. A backup on the other CLI helps more.`,
      );
    }
  }
  const clis = new Set(team.members.map((m) => m.cli));
  for (const cli of clis) {
    const n = team.members.filter((m) => m.cli === cli).length;
    if (n > 3) notes.push(`${n} members use ${toolName(cli)}; the office shows the first 3 at desks for now. They all share that account's usage.`);
  }
  if (recipe.offices.length) notes.push(...officeNotes(recipe));
  return notes;
}
