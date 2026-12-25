import { listOffices, mainOffice, officeNeeds, requireOffice, type OfficeNeed } from "./offices.js";
import { hasNoAgents, MAX_OFFICES, OFFICE_ID, RecipeError, STARTING_OFFICES, type Office, type Recipe } from "./recipe.js";
import { phasesForTeam, teamFromAgents } from "./team.js";

/**
 * Changes to the company's offices, shared by the CLI and the app. Each one changes the recipe in place and
 * throws a RecipeError with words for the person when the change can't be made. Saving is the caller's.
 */

export type OfficeFlow = Office["flow"];

/** An office id made from its name: "Social media" becomes social-media, unique among the ids taken. */
export function officeIdFor(name: string, taken: string[]): string {
  let base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20)
    .replace(/-+$/, "");
  if (!/^[a-z]/.test(base)) base = base ? `o-${base}`.slice(0, 20) : "office";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

export interface NewOffice {
  /** Left out, the id comes from the name. */
  id?: string;
  name: string;
  purpose?: string;
  flow?: string;
  /** Its workers may search the web. */
  web?: boolean | undefined;
  /** When the recipe has no offices yet: the main office's name and purpose, from what the office picture called it. */
  main?: { name?: string; purpose?: string };
}

/** Adds an office after the others. The first office added writes the main office too, and turns the team on from today's agents. */
export function addOffice(r: Recipe, add: NewOffice): Office {
  const name = add.name?.trim() ?? "";
  if (!name) throw new RecipeError("Give the office a name.");
  if (name.length > 40) throw new RecipeError("Keep the office's name to 40 characters.");
  const purpose = add.purpose?.trim() ?? "";
  if (purpose.length > 300) throw new RecipeError("Keep what the office does to 300 characters.");
  const flow = add.flow ?? "simple";
  if (flow !== "simple" && flow !== "development") throw new RecipeError(`The flow is simple or development, not "${flow}".`);
  const offices = listOffices(r);
  const taken = offices.map((o) => o.id);
  const id = add.id ?? officeIdFor(name, taken);
  if (!OFFICE_ID.test(id)) throw new RecipeError("Office ids use lowercase letters, numbers and dashes, like social.");
  if (taken.includes(id)) throw new RecipeError(`There is already an office called ${id}.`);
  if (offices.length >= MAX_OFFICES) throw new RecipeError(`You can have up to ${MAX_OFFICES} offices.`);
  if (!r.offices.length) {
    r.offices = offices.map((o) => ({ ...o }));
    const main = r.offices[0]!;
    const mainName = add.main?.name?.trim();
    if (mainName) main.name = mainName.slice(0, 40);
    const mainPurpose = add.main?.purpose?.trim();
    if (mainPurpose) main.purpose = mainPurpose.slice(0, 300);
  }
  const office: Office = { id, name, flow, purpose, leadPlanner: null, backups: {}, ...(add.web ? { web: true } : {}) };
  r.offices.push(office);
  // Offices hold team members, so the team comes on from today's agents when there isn't one.
  if (!r.team && !hasNoAgents(r)) {
    r.team = teamFromAgents(r);
    r.phases = phasesForTeam(r.phases);
  }
  return office;
}

/** The ready-made offices this project lacks, by id or by name. Its main office is its Software. */
export function missingOffices(r: Recipe): Array<(typeof STARTING_OFFICES)[number]> {
  const have = listOffices(r);
  return STARTING_OFFICES.slice(1).filter((s) => !have.some((o) => o.id === s.id || o.name.toLowerCase() === s.name.toLowerCase()));
}

/** Adds the ready-made offices this project lacks, empty, as far as they fit. Everyone stays where they work. Returns names. */
export function addStartingOffices(r: Recipe, main?: NewOffice["main"]): { added: string[]; left: string[] } {
  const missing = missingOffices(r), room = MAX_OFFICES - listOffices(r).length;
  for (const o of missing.slice(0, room)) addOffice(r, { ...o, main });
  return { added: missing.slice(0, room).map((o) => o.name), left: missing.slice(room).map((o) => o.name) };
}

/** A new name or purpose for an office, the main office included, and whether it may search the web. */
export function updateOffice(r: Recipe, id: string, change: { name?: string; purpose?: string; web?: boolean }): Office {
  const found = requireOffice(r, id);
  if (!r.offices.length) r.offices = listOffices(r).map((o) => ({ ...o }));
  const office = r.offices.find((o) => o.id === found.id)!;
  if (change.name !== undefined) {
    const name = change.name.trim();
    if (!name) throw new RecipeError("Give the office a name.");
    if (name.length > 40) throw new RecipeError("Keep the office's name to 40 characters.");
    office.name = name;
  }
  if (change.purpose !== undefined) {
    const purpose = change.purpose.trim();
    if (purpose.length > 300) throw new RecipeError("Keep what the office does to 300 characters.");
    office.purpose = purpose;
  }
  if (change.web !== undefined) {
    if (office.flow === "development") throw new RecipeError(`${office.name} searches the web with Best quality, in Settings.`);
    if (change.web) office.web = true;
    else delete office.web;
  }
  return office;
}

/** Removes an office that isn't the main one; its members go to the main office. Returns who moved. */
export function removeOffice(r: Recipe, id: string): { office: Office; moved: string[] } {
  const office = requireOffice(r, id);
  if (office.id === mainOffice(r).id) throw new RecipeError(`${office.name} is the main office, so it can't be removed.`);
  const moved: string[] = [];
  for (const m of r.team?.members ?? []) {
    if (m.office === office.id) {
      delete m.office;
      moved.push(m.name);
    }
  }
  r.offices = r.offices.filter((o) => o.id !== office.id);
  return { office, moved };
}

/** Puts a team member in an office. The main office is where members without an office already work. */
export function putInOffice(r: Recipe, name: string, officeId: string): void {
  const member = r.team?.members.find((m) => m.name.toLowerCase() === name.trim().toLowerCase());
  if (!member) throw new RecipeError(`Nobody on the team is called ${name}.`);
  const office = requireOffice(r, officeId);
  // A backup or lead planner of the office it leaves can't stay one there.
  for (const o of r.offices) {
    if (o.id === office.id) continue;
    if (o.leadPlanner === member.name) o.leadPlanner = null;
    for (const [role, who] of Object.entries(o.backups ?? {})) if (who === member.name) delete (o.backups as Record<string, string>)[role];
  }
  if (office.id === mainOffice(r).id) {
    delete member.office;
    return;
  }
  member.office = office.id;
  // The team's own lead planner and backups are the main office's, so they can't name someone who left it.
  if (r.team) {
    if (r.team.leadPlanner === member.name) r.team.leadPlanner = null;
    for (const [role, who] of Object.entries(r.team.backups)) if (who === member.name) delete (r.team.backups as Record<string, string>)[role];
  }
}

/** The company as the office picture reads it: each office and who it still needs, and who works in which. */
export function companyOf(r: Recipe): { offices: { id: string; name: string; purpose: string; flow: OfficeFlow; needs: OfficeNeed; web?: boolean | undefined }[]; members: { name: string; office: string }[] } {
  const main = mainOffice(r).id;
  return {
    offices: r.offices.map((o) => ({ id: o.id, name: o.name, purpose: o.purpose, flow: o.flow, needs: officeNeeds(r, o), web: o.web })),
    members: (r.team?.members ?? []).map((m) => ({ name: m.name, office: m.office ?? main })),
  };
}

/** A room the office picture had before offices, as much of it as turning it into an office needs. */
export interface RoomBefore {
  id: string;
  name: string;
  about: string;
  agents: string[];
}

/**
 * Turns rooms made before offices into offices: each room you named or put someone in becomes a simple office
 * with its name and what you said happens there, and the team members you put in it work there. The main
 * office takes the name you gave it in the picture. Changes the recipe in place; returns which room became
 * which office (empty when nothing changed, so there is nothing to save).
 */
export function officesFromRooms(r: Recipe, rooms: RoomBefore[], main: { name: string; about: string }): { room: string; office: string }[] {
  if (r.offices.length) return [];
  const links: { room: string; office: string }[] = [];
  let n = 0;
  for (const room of rooms) {
    if (!room.name.trim() && !room.agents.length) continue;
    if (listOffices(r).length >= MAX_OFFICES) break;
    n++;
    const office = addOffice(r, {
      name: room.name.trim() || `Office ${n + 1}`,
      purpose: room.about.slice(0, 300),
      flow: "simple",
      main: { name: main.name, purpose: main.about },
    });
    links.push({ room: room.id, office: office.id });
    for (const who of room.agents) {
      const member = r.team?.members.find((m) => m.name.toLowerCase() === who.trim().toLowerCase());
      if (member && !member.office) putInOffice(r, member.name, office.id);
    }
  }
  return links;
}
