import { leadBuilds } from "./officeai.js";
import type { Size } from "./pm.js";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Runner } from "./runner.js";
import type { RunState } from "./store.js";
import { Phase, RecipeError, type Office, type Recipe, type TeamMember } from "./recipe.js";

/** The id of the main office, which a recipe without offices implies. */
export const MAIN_OFFICE_ID = "dev";

function impliedMain(): Office {
  return { id: MAIN_OFFICE_ID, name: "Development", flow: "development", purpose: "", leadPlanner: null, backups: {} };
}

/** The recipe's offices; one main development office when none are listed. */
export function listOffices(recipe: Recipe): Office[] {
  return recipe.offices.length ? recipe.offices : [impliedMain()];
}

/** The first office. */
export function mainOffice(recipe: Recipe): Office {
  return listOffices(recipe)[0]!;
}

export function findOffice(recipe: Recipe, id: string): Office | null {
  return listOffices(recipe).find((o) => o.id === id) ?? null;
}

/** The office with this id, or a RecipeError that names the offices there are. */
export function requireOffice(recipe: Recipe, id: string): Office {
  const office = findOffice(recipe, id);
  if (!office) throw new RecipeError(`No office called ${id}. Offices: ${listOffices(recipe).map((o) => o.id).join(", ")}.`);
  return office;
}

/**
 * The name of the office when it must never change your checkout itself: a development office that isn't
 * the main one. Its changes always go on a branch of their own, whatever chat.here, --here or a step says,
 * so it can work while you keep, push or deploy the main office's work. null for any other office.
 */
export function ownBranchOffice(recipe: Recipe, officeId?: string | null): string | null {
  if (!officeId || officeId === mainOffice(recipe).id) return null;
  const office = findOffice(recipe, officeId);
  return office && office.flow === "development" ? office.name : null;
}

export const needsGit = (office: string): string => `${office} works on its own branch, so this project needs git with at least one commit first.`;

/** The id of the office a member works in: its own, or the main office. */
export function officeOfMember(recipe: Recipe, m: TeamMember): string {
  return m.office ?? mainOffice(recipe).id;
}

/** Office copies remember which office they are for, so the checks can name it. Not part of the saved recipe. */
const copyOf = new WeakMap<object, Office>();

/** The office a copy from recipeForOffice was made for, or null for any other recipe. */
export function officeOfCopy(recipe: object): Office | null {
  return copyOf.get(recipe) ?? null;
}

/**
 * The recipe as one office sees it: only its members, its lead planner, backups and limit, and for a
 * simple office the simple steps with QA and deploy off. Always a fresh copy; the input is untouched.
 * null or no id means the main office.
 */
export function recipeForOffice(recipe: Recipe, officeId?: string | null): Recipe {
  const office = officeId ? requireOffice(recipe, officeId) : mainOffice(recipe);
  const copy = JSON.parse(JSON.stringify(recipe)) as Recipe;
  if (!recipe.offices.length && !recipe.team) return copy;
  const main = office.id === mainOffice(recipe).id;
  const team = copy.team;
  if (team) {
    team.members = team.members.filter((m) => officeOfMember(recipe, m) === office.id);
    const hasBackups = Object.keys(office.backups ?? {}).length > 0;
    team.leadPlanner = office.leadPlanner ?? (main ? team.leadPlanner : null);
    team.backups = hasBackups || !main ? { ...office.backups } : team.backups;
    team.maxAtOnce = office.maxAtOnce ?? team.maxAtOnce;
  }
  if (office.flow === "simple") {
    const planner = !!team?.members.some((m) => m.roles.includes("plan"));
    copy.phases = [
      ...(planner ? [Phase.parse({ name: "plan", kind: "plan", maxRounds: 2, worktree: false })] : []),
      Phase.parse({ name: "work", kind: "build", maxRounds: 2, worktree: false }),
    ];
    copy.qa = { ...copy.qa, tests: false, start: null, url: null };
    copy.deploy = { ...copy.deploy, command: null };
    // Office work isn't code: the project's tests don't apply to it.
    copy.test = null;
  }
  copyOf.set(copy, office);
  return copy;
}

/**
 * Before work goes to an office: a simple office needs someone in it who does the work. Call it on a copy from
 * recipeForOffice before anything else (like a quick ask) changes the copy's team. Other recipes pass.
 */
export function checkOfficeReady(recipe: Pick<Recipe, "team">, need: "work" | "anyone" = "work"): void {
  const office = officeOfCopy(recipe);
  const members = recipe.team?.members ?? [];
  // A question needs only someone in the office; work needs someone who does it.
  const ready = need === "anyone" ? members.length > 0 : members.some((m) => m.roles.includes("code"));
  if (office?.flow === "simple" && !ready) {
    throw new RecipeError(`Nobody in ${office.name} does the work yet.`);
  }
}

/** Who an office has to hire before it can take work: a development office a project manager, any other office its first worker. */
export type OfficeNeed = "pm" | "worker" | null;

export function officeNeeds(recipe: Recipe, office: Office): OfficeNeed {
  // Without a team, Claude and Codex share the work.
  if (!recipe.team) return null;
  const mine = recipe.team.members.filter((m) => officeOfMember(recipe, m) === office.id);
  if (office.flow === "development") return mine.some((m) => m.roles.includes("plan")) ? null : "pm";
  return mine.length ? null : "worker";
}

/** What an office with nobody in it answers to a message. null when someone works there. */
export function emptyOffice(recipe: Recipe, office: Office): string | null {
  if (!recipe.team || recipe.team.members.some((m) => officeOfMember(recipe, m) === office.id)) return null;
  return office.flow === "development" ? `${office.name} needs a project manager first. No AI started.` : `Nobody works in ${office.name} yet. Add a worker first. No AI started.`;
}

/** Names in a sentence: "A, B and C". */
export const listed = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? ""));

/** Things worth saying about offices: ones with nobody to do the work, or, for a development office, nobody to plan it. */
export function officeNotes(recipe: Recipe): string[] {
  const notes: string[] = [], empty: string[] = [];
  const members = recipe.team?.members ?? [];
  for (const o of listOffices(recipe)) {
    const mine = members.filter((m) => officeOfMember(recipe, m) === o.id);
    if (!mine.length && o.flow === "development") notes.push(`${o.name} needs a project manager before it can take a ticket.`);
    else if (!mine.length) empty.push(o.name);
    else if (!mine.some((m) => m.roles.includes("code")) && !leadBuilds(recipe, o.id)) notes.push(`Nobody in ${o.name} does the work yet. Give someone the Writes code role.`);
    // A development office plans first, so its tickets can't start without someone who plans.
    else if (o.flow === "development" && !mine.some((m) => m.roles.includes("plan"))) notes.push(`Nobody in ${o.name} plans yet, so its tickets can't start. Add a project manager there.`);
  }
  if (empty.length) notes.push(`Nobody works in ${listed(empty)} yet. Empty offices use no tokens.`);
  return notes;
}

/** The folder a simple office works in, made on first use along with the .gitignore that keeps it out of git. */
export async function officeDir(repoDir: string, id: string): Promise<string> {
  const root = join(repoDir, ".ai-connectors", "offices");
  const dir = join(root, id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(root, ".gitignore"), "*\n!.gitignore\n", { flag: "wx" }).catch(() => undefined);
  return dir;
}

/** Start a run for one office: its copy of the recipe, and for a simple office its own folder. */
export async function startInOffice(
  runner: Runner,
  repoDir: string,
  task: string,
  recipe: Recipe,
  office?: string | null,
  extra: { conversation?: string | null; pm?: { size: Size | null } | null; ticket?: boolean; points?: string[]; stack?: { ticket: string; commit: string }; outside?: boolean } = {},
): Promise<RunState> {
  // A copy already narrowed to this office (and maybe planned on since) is used as it is.
  const made = officeOfCopy(recipe);
  const narrowed = !!made && (!office || office === made.id);
  const copy = narrowed ? recipe : recipeForOffice(recipe, office);
  if (!narrowed) checkOfficeReady(copy);
  const chosen = narrowed ? made! : office ? findOffice(recipe, office)! : mainOffice(recipe);
  const workDir = chosen.flow === "simple" ? await officeDir(repoDir, chosen.id) : null;
  return runner.start(task, copy, { ...extra, office: chosen.id, workDir });
}
