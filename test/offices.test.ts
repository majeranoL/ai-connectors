import { describe, expect, it } from "vitest";
import { defaultRecipe, parseRecipe, recipeToYaml } from "../src/core/recipe.js";
import { checkOfficeReady, findOffice, listOffices, mainOffice, MAIN_OFFICE_ID, officeNotes, officeOfMember, recipeForOffice } from "../src/core/offices.js";
import { applyQuick } from "../src/cli/commands.js";
import { readyToRun, teamNotes } from "../src/core/team.js";
import { stringify } from "yaml";
import { chatTurn } from "../src/core/chat.js";
import { checkTicket, nextUp, type Ticket } from "../src/core/tickets.js";
import { FakeAgent, tempGitRepo } from "./helpers.js";

const dev = { id: "dev", name: "Development", flow: "development" };
const social = { id: "social", name: "Social media", purpose: "Posts for us" };
const member = (name: string, extra: Record<string, unknown> = {}) => ({ name, agent: "claude", roles: ["code"], ...extra });
const parse = (doc: unknown) => parseRecipe(stringify(doc));

describe("offices in the recipe", () => {
  it("implies one main development office when none are listed", () => {
    expect(listOffices(defaultRecipe())).toEqual([
      { id: "dev", name: "Development", flow: "development", purpose: "", leadPlanner: null, backups: {} },
    ]);
    expect(MAIN_OFFICE_ID).toBe("dev");
    expect(mainOffice(defaultRecipe()).id).toBe("dev");
  });

  it("defaults a listed office to the simple flow", () => {
    const r = parse({ offices: [dev, social] });
    expect(listOffices(r).map((o) => o.flow)).toEqual(["development", "simple"]);
    expect(findOffice(r, "social")?.purpose).toBe("Posts for us");
    expect(findOffice(r, "nope")).toBeNull();
  });

  it("finds the office of a member, defaulting to the main office", () => {
    const r = parse({ offices: [dev, social], team: { members: [member("A"), member("B", { office: "social" })] } });
    expect(r.team!.members.map((m) => officeOfMember(r, m))).toEqual(["dev", "social"]);
  });

  it("rejects bad office lists", () => {
    expect(() => parse({ offices: [dev, { ...social, id: "dev" }] })).toThrow(/dev/);
    expect(() => parse({ offices: [{ ...social, flow: "simple" }] })).toThrow(/development/);
    expect(() => parse({ offices: [dev, social, { ...social, id: "a" }].concat(Array.from({ length: 6 }, (_, i) => ({ ...social, id: `x${i}` }))) })).toThrow();
    expect(() => parse({ offices: [dev, { ...social, id: "Social" }] })).toThrow();
  });

  it("rejects a member whose office is not listed, naming both", () => {
    expect(() => parse({ offices: [dev], team: { members: [member("Ada", { office: "finance" })] } })).toThrow(/Ada.*finance/);
    expect(() => parse({ team: { members: [member("Ada", { office: "finance" })] } })).toThrow(/Ada.*finance/);
    expect(() => parse({ team: { members: [member("Ada", { office: "dev" })] } })).not.toThrow();
  });

  it("allows 40 team members but not 41", () => {
    const many = (n: number) => ({ team: { members: Array.from({ length: n }, (_, i) => member(`M${i}`)) } });
    expect(parse(many(40)).team!.members).toHaveLength(40);
    expect(() => parse(many(41))).toThrow();
  });

  it("writes no offices or office when there are none", () => {
    const text = recipeToYaml(parseRecipe(recipeToYaml(parse({ team: { members: [member("Ada")] } }))));
    expect(text).not.toMatch(/offices:/);
    expect(text).not.toMatch(/office:/);
    expect(recipeToYaml(parse({ offices: [dev, social] }))).toMatch(/offices:/);
  });
});

describe("recipeForOffice", () => {
  const two = (socialMembers: Record<string, unknown>[] = [member("Mia", { roles: ["code"] }), member("Rex", { roles: ["review"] })], extra: Record<string, unknown> = {}) =>
    parse({
      offices: [dev, { ...social, leadPlanner: "Mia", maxAtOnce: 2 }],
      team: { leadPlanner: "PM", maxAtOnce: 5, members: [member("PM", { roles: ["plan"] }), member("Frontend"), ...socialMembers.map((m) => ({ office: "social", ...m }))] },
      ...extra,
    });

  it("keeps only the office's members, in order", () => {
    const r = two();
    expect(recipeForOffice(r, "social").team!.members.map((m) => m.name)).toEqual(["Mia", "Rex"]);
    expect(recipeForOffice(r).team!.members.map((m) => m.name)).toEqual(["PM", "Frontend"]);
  });

  it("gives a simple office simple steps, with QA and deploy off", () => {
    const r = two();
    r.qa.tests = true;
    r.qa.start = "npm run dev";
    r.qa.url = "http://localhost:3000";
    r.deploy.command = "ship it";
    r.tickets.autoShip = true;
    const s = recipeForOffice(r, "social");
    expect(s.phases).toEqual([expect.objectContaining({ name: "work", kind: "build", maxRounds: 2, worktree: false })]);
    expect(s.phases).toHaveLength(1);
    expect(s.qa).toMatchObject({ tests: false, start: null, url: null });
    expect(s.deploy.command).toBeNull();
    expect(s.tickets.autoShip).toBe(true);
    expect(r.deploy.command).toBe("ship it");
  });

  it("adds a plan step when someone in the office plans", () => {
    const r = two([member("Mia"), member("Pia", { roles: ["plan"] })]);
    expect(recipeForOffice(r, "social").phases.map((p) => p.name)).toEqual(["plan", "work"]);
  });

  it("keeps the development office's steps and uses each office's own settings", () => {
    const r = two();
    expect(recipeForOffice(r).phases).toEqual(r.phases);
    const d = recipeForOffice(r, "dev").team!;
    expect([d.leadPlanner, d.maxAtOnce]).toEqual(["PM", 5]);
    const s = recipeForOffice(r, "social").team!;
    expect([s.leadPlanner, s.maxAtOnce]).toEqual(["Mia", 2]);
    const plain = two(undefined, {});
    plain.offices[1] = { ...plain.offices[1]!, leadPlanner: null, maxAtOnce: undefined, backups: {} };
    const p = recipeForOffice(plain, "social").team!;
    expect([p.leadPlanner, p.maxAtOnce, p.backups]).toEqual([null, 5, {}]);
  });

  it("throws for an unknown office, listing the ids", () => {
    expect(() => recipeForOffice(two(), "nope")).toThrow("No office called nope. Offices: dev, social.");
  });

  it("returns a copy and leaves a classic recipe alone", () => {
    const r = two();
    const before = JSON.stringify(r);
    recipeForOffice(r, "social");
    expect(JSON.stringify(r)).toBe(before);
    const d = defaultRecipe();
    expect(recipeForOffice(d)).toEqual(d);
    expect(recipeForOffice(d, "dev")).toEqual(d);
  });

  it("notes an office with nobody who does the work, or nobody at all", () => {
    const r = two([member("Mia", { roles: ["review"] })]);
    expect(teamNotes(r).join(" ")).toMatch(/Nobody in Social media does the work yet\. Give someone the Writes code role\./);
    const empty = two([]);
    expect(officeNotes(empty)).toEqual(["Nobody works in Social media yet. Empty offices use no tokens."]);
    expect(teamNotes(parse({ team: { members: [member("A")] } })).join(" ")).not.toMatch(/Nobody in Development/);
    // A second development office with a writer but nobody to plan: its tickets can't start.
    const docs = parse({ offices: [dev, { id: "docs", name: "Docs", flow: "development" }], team: { members: [member("PM", { roles: ["plan", "code"] }), member("Quill", { office: "docs" })] } });
    expect(officeNotes(docs)).toEqual(["Nobody in Docs plans yet, so its tickets can't start. Add a project manager there."]);
    // A simple office does without a planner.
    expect(officeNotes(two([member("Mia")]))).toEqual([]);
  });

  it("refuses to run a simple office with no doer, naming it", () => {
    const r = two([member("Rex", { roles: ["review"] })]);
    expect(() => readyToRun(recipeForOffice(r, "social"))).toThrow("Nobody in Social media does the work yet.");
    expect(() => readyToRun(recipeForOffice(two(), "social"))).not.toThrow();
  });

  it("lets a quick ask in a simple office through, and checks the office where its copy is made", () => {
    const copy = recipeForOffice(two(), "social");
    checkOfficeReady(copy);
    applyQuick(copy, { quick: true });
    expect(copy.team).toBeNull();
    expect(() => readyToRun(copy)).not.toThrow();
    expect(() => checkOfficeReady(recipeForOffice(two([]), "social"))).toThrow("Nobody in Social media does the work yet.");
    expect(() => checkOfficeReady(recipeForOffice(two([member("Rex", { roles: ["review"] })]), "social"))).toThrow("Nobody in Social media does the work yet.");
    // Offices but no team: nobody is in the simple office.
    expect(() => checkOfficeReady(recipeForOffice(parse({ offices: [dev, social] }), "social"))).toThrow("Nobody in Social media does the work yet.");
    expect(() => checkOfficeReady(recipeForOffice(parse({ offices: [dev, social] }), "dev"))).not.toThrow();
    expect(() => checkOfficeReady(defaultRecipe())).not.toThrow();
  });

  it("leaves the project's test command out of a simple office", () => {
    const r = two(undefined, { test: "npm test" });
    expect(recipeForOffice(r, "social").test).toBeNull();
    expect(recipeForOffice(r, "dev").test).toBe("npm test");
  });

  it("keeps a member's office through a save and reload", () => {
    const r = parse({ offices: [dev, social], team: { members: [member("Ada"), member("Mia", { office: "social" })] } });
    const back = parseRecipe(recipeToYaml(r));
    expect(back.team!.members.map((m) => m.office)).toEqual([undefined, "social"]);
  });
});

describe("tickets and chat know their office", () => {
  const ticket = (id: string, priority: Ticket["priority"], office?: string): Ticket =>
    ({ id, priority, status: "new", createdAt: "2026-01-01T00:00:00Z", ...(office ? { office } : {}) }) as Ticket;

  it("picks the next ticket within one office, old tickets counting as the main office", () => {
    const list = [ticket("T-1", "critical", "social"), ticket("T-2", "normal"), ticket("T-3", "low", "dev")];
    expect(nextUp(list, "dev")!.id).toBe("T-2");
    expect(nextUp(list)!.id).toBe("T-2");
    expect(nextUp(list, "social")!.id).toBe("T-1");
    expect(nextUp(list, "other")).toBeNull();
  });

  it("keeps the office on a checked ticket", () => {
    const raw = { title: "T", type: "chore", description: "one two three four five six seven eight", acceptance: ["x"], priority: "low" };
    expect(checkTicket({ ...raw, office: "social" }).office).toBe("social");
    expect("office" in checkTicket(raw)).toBe(false);
  });

  it("routes a question to the office's own doer", async () => {
    const r = parse({
      offices: [dev, social],
      team: { members: [member("Frontend", { roles: ["code", "answer"] }), { office: "social", ...member("Mia") }] },
    });
    const pick = async (office?: string) => {
      let name: string | null | undefined;
      const stop = new Error("stop");
      await chatTurn("How does it work?", {
        repoDir: tempGitRepo(),
        recipe: r,
        adapters: { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") },
        office,
        onRoute: (i) => {
          name = i.route.name;
          throw stop;
        },
      }).catch((e) => {
        if (e !== stop) throw e;
      });
      return name;
    };
    expect(await pick("social")).toBe("Mia");
    expect(await pick()).toBe("Frontend");
  });
});
