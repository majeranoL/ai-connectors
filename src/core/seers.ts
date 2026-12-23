// Who may get a message with pictures: only members whose model can look at them.
import { labelOf, toolName } from "./agents.js";
import { AttachedError, canSee } from "./attached.js";
import { crewOf, usesPm } from "./pm.js";
import { membersFor, teamDesks, type TeamDesk } from "./team.js";
import type { Recipe, TeamRole } from "./recipe.js";
import { route, type Route, type RouteOptions } from "./router.js";
import type { AgentName } from "./schemas.js";

const sees = (recipe: Recipe, d: Pick<TeamDesk, "agent" | "model">) => canSee(recipe, d.agent, d.model);

/** The recipe with answering and coding left to the members who can look at pictures, or as it is when none can. */
export function forSeers(recipe: Recipe): Recipe {
  const team = recipe.team;
  if (!team) return recipe;
  const blind = new Set(teamDesks(team).filter((d) => !sees(recipe, d)).map((d) => d.name));
  const left = (role: TeamRole) => membersFor(team, role).some((d) => !blind.has(d.name));
  if (!blind.size) return recipe;
  const gone = (["answer", "code"] as const).filter(left);
  const pm = membersFor(team, "plan")[0];
  return {
    ...recipe,
    // PM mode answers questions through the PM; one who can't look leaves them to somebody who can.
    ...(recipe.pm && pm && blind.has(pm.name) ? { pm: { ...recipe.pm, chatAlone: false } } : {}),
    team: {
      ...team,
      members: team.members.map((m) => (blind.has(m.name) ? { ...m, roles: m.roles.filter((r) => !(gone as string[]).includes(r)) } : m)),
      backups: Object.fromEntries(Object.entries(team.backups).filter(([, name]) => !name || !blind.has(name))),
    },
  };
}

function nobody(who: Array<{ name: string; agent: AgentName; model?: string | null | undefined }>): AttachedError {
  const names = who.slice(0, 3).map((w) => `${w.name} is on ${toolName(w.agent)}${w.model ? ` with ${w.model}` : ""}`).join(", ");
  return new AttachedError(`Whoever would do this can't look at pictures${names ? `: ${names}` : ""}. Take the pictures off and say it in words, or pick a model that can on the Team page, like Claude or Codex. Nothing was sent.`);
}

/** Without a team, the steps say who builds. */
function builders(recipe: Recipe): Array<{ name: string; agent: AgentName; model: string | null }> {
  return recipe.phases.filter((p) => p.kind === "build").map(({ author = "claude" }) => ({ name: labelOf(author), agent: author, model: recipe.agents[author]?.model ?? null }));
}

/** Refuse a ticket with pictures when nobody who would build it can look at them. */
export function checkSeers(recipe: Recipe): void {
  const crew = usesPm(recipe) ? crewOf(recipe) : null;
  const who = crew ? [crew.pm] : recipe.team ? membersFor(recipe.team, "code") : builders(recipe);
  if (!who.some((d) => sees(recipe, d))) throw nobody(who);
}

/** Route a message that has pictures: to somebody who can look at them, or to nobody, with the reason. */
export function routeSeen(message: string, recipe: Recipe, opts: RouteOptions = {}): Route {
  const r = route(message, forSeers(recipe), opts);
  const named = /^(?:\/\w+\s+)?@/.test(message.trim());
  if (r.kind !== "question" && !named && (r.kind === "big" || usesPm(recipe))) {
    checkSeers(recipe);
    return r;
  }
  const model = r.name ? recipe.team?.members.find((m) => m.name === r.name)?.model : undefined;
  if (!canSee(recipe, r.agent, model)) throw nobody([{ name: r.name ?? labelOf(r.agent), agent: r.agent, model }]);
  return r;
}
