import type { Office, Recipe, TeamMember } from "./recipe.js";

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

/** The id of the office a member works in: its own, or the main office. */
export function officeOfMember(recipe: Recipe, m: TeamMember): string {
  return m.office ?? mainOffice(recipe).id;
}
