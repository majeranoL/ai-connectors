// Pressing Pro or Max in Settings: the recipe it would save, and every change in plain words, to read before it saves.
import { ticketBrake } from "./brake.js";
import { splitModel } from "./models.js";
import { usePlan, type PlanName } from "./plans.js";
import { pmProblems } from "./pm.js";
import { presetFor, softwareTeamLean } from "./presets.js";
import { agentSettings, type Recipe } from "./recipe.js";
import { formatTokens } from "./saving.js";
import { setOnly } from "./useonly.js";
import { labelOf } from "./agents.js";

/** Models that use a Pro plan up fast: Opus, Fable and the aliases that pick them. */
const DEAR = /opus|fable|^best$/i;

/** Sonnet in place of a dearer model, at medium effort when it had a higher one: more thinking is more tokens too. */
function cheaper(spec: string | null): string | null {
  const { model, effort } = splitModel(spec);
  if (!model || !DEAR.test(model)) return spec;
  return effort ? `sonnet:${effort === "low" ? "low" : "medium"}` : "sonnet";
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? ""));

/**
 * What pressing a plan does. Pro is for someone whose only AI is Claude on a Pro plan, so it goes all the way: only
 * Claude, one agent if there's nobody yet, Sonnet where Opus was, PM mode in one session, and no plan to approve
 * before a small change. Max sets its own settings and leaves the team alone. Nothing is saved here.
 */
export function pressPlan(before: Recipe, plan: PlanName, skills: ReadonlyArray<{ name: string; description: string }>): { recipe: Recipe; changes: string[] } {
  const changes: string[] = [];
  let r = before;
  if (plan === "pro") {
    if (r.only !== "claude") {
      const left = r.team?.members.filter((m) => m.cli !== "claude") ?? [];
      const from = list([...new Set(left.map((m) => labelOf(m.cli)))]);
      changes.push(`Only Claude works here.${left.length ? ` ${list(left.map((m) => m.name))} ${left.length === 1 ? "moves" : "move"} from ${from} to Claude.` : ""}`);
      r = setOnly(r, "claude").recipe;
    } else r = structuredClone(r);
    if (!r.team?.members.length) {
      const { team } = presetFor(softwareTeamLean(skills), "claude");
      const one = { ...team.members[0]!, about: "Plans each ticket, builds it and answers questions." };
      changes.push(`Adds one agent, ${one.name}. It plans and builds, and a small check follows.`);
      r.team = { ...team, members: [one], leadPlanner: one.name, backups: {} };
    }
    // A check reads only the change, so a small model does.
    const checks = r.team!.members.filter((m) => m.roles.every((x) => x === "review") && !/haiku/i.test(m.model ?? ""));
    if (checks.length) changes.push(`${list(checks.map((m) => m.name))}, who only ${checks.length === 1 ? "checks, uses" : "check, use"} Haiku. In tickets, logins, payments and the like still get their check on Sonnet.`);
    for (const m of checks) m.model = "haiku:medium";
    const dear = r.team!.members.filter((m) => cheaper(m.model) !== m.model);
    const had = before.team?.members.length ? dear : [];
    if (had.length) changes.push(`${list(had.map((m) => m.name))} ${had.length === 1 ? "goes" : "go"} from ${list([...new Set(had.map((m) => capital(splitModel(m.model).model!)))])} to Sonnet. Opus stays in the model menus.`);
    r.team!.members = r.team!.members.map((m) => ({ ...m, model: cheaper(m.model) }));
    const claude = agentSettings(r, "claude");
    if (!claude.model || cheaper(claude.model) !== claude.model) {
      const had = splitModel(claude.model).model;
      claude.model = claude.model ? cheaper(claude.model) : "sonnet";
      changes.push(`Claude's own model, for anyone with none set, ${had ? `goes from ${capital(had)} to` : "becomes"} Sonnet.`);
    }
  }
  const was = before.pm;
  r = usePlan(r, plan);
  const { pm, saving } = r;
  if (plan === "pro") {
    pm.on = true;
    const problems = pmProblems(r);
    if (!before.pm.on || !before.saving.oneSession) changes.push(...(problems.length ? problems : ["The project manager runs tickets, in one Claude session."]));
    if (was.qaModel !== pm.qaModel) changes.push(`QA is the only one who checks apart. It uses ${capital(pm.qaModel!)} when it has no model of its own.`);
    if (r.approvePlan) changes.push("Small changes in the chat start without a plan to approve. You still look over every change before it's kept.");
    r.approvePlan = false;
  } else {
    if (was.pmModel !== pm.pmModel || was.workerModel !== pm.workerModel) changes.push(`The PM runs on ${capital(pm.pmModel)} when it has no model of its own.`);
    if (before.saving.oneSession) changes.push("Each member works in a session of its own again.");
  }
  if (before.saving.on !== saving.on || before.saving.lightStart !== saving.lightStart) changes.push(saving.on ? "Token saving is on, and agents load only the tools they need." : "Token saving is off, and agents load all their tools.");
  if (was.countBy !== pm.countBy || was.limits.small !== pm.limits.small || was.limits.normal !== pm.limits.normal) {
    changes.push(`Limits count ${pm.countBy === "cost" ? "tokens weighted by price" : "every token"}: ${formatTokens(pm.limits.small)} for a small ticket, ${formatTokens(pm.limits.normal)} for a normal one.`);
  }
  const had = ticketBrake(before), brake = ticketBrake(r);
  if (had !== brake) changes.push(brake ? `Each ticket pauses and asks you once it has used ${brake}% of your 5-hour limit.` : `Tickets no longer pause at ${had}% of your 5-hour limit.`);
  return { recipe: r, changes };
}
