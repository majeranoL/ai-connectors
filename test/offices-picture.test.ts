import { readFileSync, writeFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { initCommand, officesCommand, teamCommand } from "../src/cli/commands.js";
import { addOffice, companyOf, officeIdFor, officesFromRooms, putInOffice, removeOffice, updateOffice } from "../src/core/company.js";
import { defaultRecipe, loadRecipe, parseRecipe, recipeToYaml, RecipeError, type Recipe } from "../src/core/recipe.js";
import { teamFromAgents } from "../src/core/team.js";
import { cleanOfficeRooms } from "../src/desktop/engine.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { officeApi } from "../src/office/server.js";
import { OFFICE_PAGE } from "../src/office/page.js";
import { OFFICE_SCENE } from "../src/office/scene.js";
import { RunStore } from "../src/core/store.js";
import { tempDir, tempGitRepo } from "./helpers.js";

type Room = { id: string; name: string; about: string; kind: "work" | "break"; agents: string[]; office?: string; side?: string; look?: { color?: string } };
type Design = { rooms: Room[]; main: { name: string; about: string }; items: { k: string; in?: string }[] };
type Company = { offices: { id: string; name: string; purpose: string; flow?: string }[]; members: { name: string; office: string }[] };
type Scene = { followOffices: (d: unknown, c: Company | null) => Design; cleanDesign: (d: unknown) => Design; maxRooms: number };

function scene(): Scene {
  const root: { OfficeScene?: Scene } = {};
  new Function("window", OFFICE_SCENE)(root);
  return root.OfficeScene!;
}

/** A recipe with a two-member team: Pat plans and Dev codes. */
function withTeam(): Recipe {
  const r = defaultRecipe();
  r.team = teamFromAgents(r);
  r.team.members = [
    { name: "Pat", title: null, focus: [], cli: "claude", model: null, roles: ["plan", "answer"], skills: [], about: null },
    { name: "Dev", title: null, focus: [], cli: "codex", model: null, roles: ["code"], skills: [], about: null },
  ];
  r.team.leadPlanner = "Pat";
  return parseRecipe(recipeToYaml(r));
}

describe("changing the company's offices", () => {
  it("makes an office id from its name, unique among the ones taken", () => {
    expect(officeIdFor("Social media", [])).toBe("social-media");
    expect(officeIdFor("Social media", ["social-media"])).toBe("social-media-2");
    expect(officeIdFor("Café Ops!", [])).toBe("cafe-ops");
    expect(officeIdFor("2025 plans", [])).toBe("o-2025-plans");
    expect(officeIdFor("???", [])).toBe("office");
  });

  it("adds an office after the main one, which takes the name the picture gave it", () => {
    const r = withTeam();
    const o = addOffice(r, { name: "Finance", purpose: "Bills and cash flow", main: { name: "Engineering", purpose: "Builds the app" } });
    expect(o).toMatchObject({ id: "finance", flow: "simple", purpose: "Bills and cash flow" });
    expect(r.offices.map((x) => [x.id, x.name, x.flow])).toEqual([["dev", "Engineering", "development"], ["finance", "Finance", "simple"]]);
    expect(r.offices[0]!.purpose).toBe("Builds the app");
    expect(() => parseRecipe(recipeToYaml(r))).not.toThrow();
    expect(() => addOffice(r, { name: " " })).toThrow(RecipeError);
    expect(() => addOffice(r, { name: "Ops", flow: "fast" })).toThrow(/simple or development/);
  });

  it("stops at eight offices", () => {
    const r = withTeam();
    for (let i = 1; i <= 7; i++) addOffice(r, { name: `Office ${i}` });
    expect(() => addOffice(r, { name: "One more" })).toThrow(/up to 8 offices/);
  });

  it("renames an office, the main one included, and says what it does", () => {
    const r = withTeam();
    updateOffice(r, "dev", { name: "Engineering" });
    expect(r.offices.map((o) => o.name)).toEqual(["Engineering"]);
    addOffice(r, { name: "Social" });
    updateOffice(r, "social", { purpose: "Posts every Friday" });
    expect(r.offices[1]!.purpose).toBe("Posts every Friday");
    expect(() => updateOffice(r, "social", { name: "" })).toThrow(/a name/);
    expect(() => updateOffice(r, "nope", { name: "X" })).toThrow(/dev, social/);
  });

  it("puts members in offices and back, and removes an office with its people going to the main office", () => {
    const r = withTeam();
    addOffice(r, { name: "Social" });
    putInOffice(r, "pat", "social");
    expect(r.team!.members.find((m) => m.name === "Pat")!.office).toBe("social");
    // Pat led the main office's planning, which it can't do from another office.
    expect(r.team!.leadPlanner).toBeNull();
    expect(companyOf(r).members).toEqual([{ name: "Pat", office: "social" }, { name: "Dev", office: "dev" }]);
    putInOffice(r, "Pat", "dev");
    expect(r.team!.members.find((m) => m.name === "Pat")!.office).toBeUndefined();
    putInOffice(r, "Dev", "social");
    expect(removeOffice(r, "social").moved).toEqual(["Dev"]);
    expect(r.offices.map((o) => o.id)).toEqual(["dev"]);
    expect(() => removeOffice(r, "dev")).toThrow(/main office/);
    expect(() => putInOffice(r, "Nobody", "dev")).toThrow(/Nobody on the team/);
  });

  it("turns rooms made before offices into offices, with the people put in them", () => {
    const r = withTeam();
    const links = officesFromRooms(
      r,
      [
        { id: "r1", name: "Finance", about: "Bills", agents: ["dev"] },
        { id: "r2", name: "", about: "", agents: [] },
        { id: "r3", name: "", about: "Drafts", agents: ["Pat", "Someone else"] },
      ],
      { name: "HQ", about: "" },
    );
    expect(links).toEqual([{ room: "r1", office: "finance" }, { room: "r3", office: "office-3" }]);
    expect(r.offices.map((o) => [o.id, o.name, o.flow, o.purpose])).toEqual([
      ["dev", "HQ", "development", ""],
      ["finance", "Finance", "simple", "Bills"],
      ["office-3", "Office 3", "simple", "Drafts"],
    ]);
    expect(companyOf(r).members).toEqual([{ name: "Pat", office: "office-3" }, { name: "Dev", office: "finance" }]);
    // Once a project has offices, rooms don't make more.
    expect(officesFromRooms(r, [{ id: "r4", name: "Later", about: "", agents: [] }], { name: "", about: "" })).toEqual([]);
  });
});

describe("the office picture follows the offices", () => {
  const company: Company = {
    offices: [
      { id: "dev", name: "Engineering", purpose: "Builds the app", flow: "development" },
      { id: "social", name: "Social media", purpose: "Posts updates", flow: "simple" },
      { id: "finance", name: "Finance", purpose: "", flow: "simple" },
    ],
    members: [{ name: "Pat", office: "dev" }, { name: "Mia", office: "social" }, { name: "Rex", office: "social" }],
  };

  it("draws a room for each office with its name, purpose and people, plus the break room", () => {
    const d = scene().followOffices({}, company);
    expect(d.main).toMatchObject({ name: "Engineering", about: "Builds the app" });
    expect(d.rooms.map((r) => [r.kind, r.office ?? null, r.name, r.about, r.agents])).toEqual([
      ["work", "social", "Social media", "Posts updates", ["Mia", "Rex"]],
      ["work", "finance", "Finance", "", []],
      ["break", null, "Break room", "", []],
    ]);
  });

  it("keeps a room's look, side and furniture by its office, and drops rooms for no office", () => {
    const s = scene();
    const before = {
      rooms: [
        { id: "r1", name: "Old name", about: "", kind: "work", agents: ["Pat"], office: "social", side: "left", look: { color: "mint" } },
        { id: "r2", name: "Leftover", about: "", kind: "work", agents: [] },
        { id: "r3", name: "Lounge", about: "", kind: "break", agents: [] },
      ],
      items: [{ k: "plant", x: 2, z: 2, r: 0, in: "r1" }, { k: "plant", x: 2, z: 2, r: 0, in: "r2" }],
    };
    const d = s.followOffices(before, company);
    const social = d.rooms.find((r) => r.office === "social")!;
    expect(social).toMatchObject({ id: "r1", name: "Social media", side: "left", look: { color: "mint" }, agents: ["Mia", "Rex"] });
    expect(d.rooms.map((r) => r.name)).toEqual(["Social media", "Finance", "Lounge"]);
    expect(d.items.map((i) => i.in)).toEqual(["r1"]);
    // Following again changes nothing.
    expect(s.followOffices(d, company)).toEqual(d);
  });

  it("joins a room made before offices to the office with its name", () => {
    const d = scene().followOffices({ rooms: [{ id: "r5", name: "finance", about: "", kind: "work", agents: [] }] }, company);
    expect(d.rooms.find((r) => r.office === "finance")!.id).toBe("r5");
  });

  it("keeps rooms as they are without offices, and always has one break room", () => {
    const s = scene();
    const mine = { rooms: [{ id: "r1", name: "Studio", about: "Art", kind: "work", agents: ["Pat"] }], main: { name: "HQ", about: "" } };
    const d = s.followOffices(mine, null);
    expect(d.rooms.map((r) => [r.name, r.kind, r.agents])).toEqual([["Studio", "work", ["Pat"]], ["Break room", "break", []]]);
    expect(d.main.name).toBe("HQ");
    expect(s.followOffices(d, { offices: [], members: [] })).toEqual(d);
  });

  it("cleans the office link the same way in the app as in the office page", () => {
    const raw = [
      { id: "r1", name: "A", kind: "work", agents: [], office: "social" },
      { id: "r2", name: "B", kind: "work", agents: [], office: "social" },
      { id: "r3", name: "C", kind: "work", agents: [], office: "Bad Id" },
      { id: "r4", name: "D", kind: "break", agents: [], office: "finance" },
    ];
    const app = cleanOfficeRooms(raw);
    expect(app.map((r) => r.office ?? null)).toEqual(["social", null, null, null]);
    expect(scene().cleanDesign({ rooms: raw }).rooms.map((r) => r.office ?? null)).toEqual(app.map((r) => r.office ?? null));
  });

  it("gives the page the company with the team", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, { classic: true }, () => {});
    await officesCommand(dir, "add", ["social"], { name: "Social media", purpose: "Posts" }, () => {});
    await teamCommand(dir, "add", ["Mia"], { as: "fullstack", cli: "claude", office: "social" }, () => {});
    const out = (await officeApi(new RunStore(dir), "api/team")).body as { company: Company };
    expect(out.company.offices.map((o) => o.id)).toEqual(["dev", "social"]);
    expect(out.company.members.find((m) => m.name === "Mia")).toEqual({ name: "Mia", office: "social" });
  });

  it("shows Your offices on a page whose script parses, and saves offices through the app", () => {
    for (const m of OFFICE_PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Function(m[1]!)).not.toThrow();
    expect(OFFICE_PAGE).toContain(">Your offices</summary>");
    expect(OFFICE_PAGE).toContain('id="dsAddName"');
    expect(OFFICE_PAGE).toContain("OfficeScene.followOffices(");
    expect(OFFICE_PAGE).toContain('fetch("api/offices"');
  });
});

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});
const KEY = "test-key-picture";
function call(path: string, opts: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: any }> {
  const url = new URL(app!.origin);
  const headers: Record<string, string> = { host: url.host, cookie: `aic_key=${KEY}` };
  if (opts.method && opts.method !== "GET") headers.origin = app!.origin;
  const data = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  if (data) headers["content-type"] = "application/json";
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: Number(url.port), path, method: opts.method ?? "GET", headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: body ? JSON.parse(body) : null }));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

describe("offices in the app", () => {
  async function open() {
    const configDir = tempDir();
    app = await startApp({ configDir, key: KEY, adapters: () => ({}) as never });
    const dir = tempGitRepo();
    await initCommand(dir, { classic: true }, () => {});
    await teamCommand(dir, "from-agents", [], {}, () => {});
    await teamCommand(dir, "add", ["Mia"], { as: "fullstack", cli: "claude" }, () => {});
    const r = await call("/api/projects", { method: "POST", body: { path: dir } });
    return { dir, configDir, id: r.body.id as string };
  }

  it("adds, renames, staffs and removes offices from the office picture", async () => {
    const { dir, id } = await open();
    const base = `/p/${id}/office/api/offices`;
    expect((await call(base)).body.offices).toEqual([]);
    const added = await call(base, { method: "POST", body: { name: "Social media", purpose: "Posts", flow: "simple", main: { name: "HQ" } } });
    expect(added.status).toBe(200);
    expect(added.body.added).toBe("social-media");
    expect(added.body.offices.map((o: { name: string }) => o.name)).toEqual(["HQ", "Social media"]);
    expect((await call(`${base}/social-media/members`, { method: "PUT", body: { name: "Mia" } })).body.members).toContainEqual({ name: "Mia", office: "social-media" });
    expect((await call(`${base}/dev`, { method: "PUT", body: { purpose: "Builds the app" } })).body.offices[0].purpose).toBe("Builds the app");
    const bad = await call(`${base}/social-media`, { method: "PUT", body: { name: "" } });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/a name/);
    const r = await loadRecipe(dir);
    expect(r.offices.map((o) => o.id)).toEqual(["dev", "social-media"]);
    expect(r.team!.members.find((m) => m.name === "Mia")!.office).toBe("social-media");
    const gone = await call(`${base}/social-media`, { method: "DELETE" });
    expect(gone.body.offices.map((o: { id: string }) => o.id)).toEqual(["dev"]);
    expect((await loadRecipe(dir)).team!.members.find((m) => m.name === "Mia")!.office).toBeUndefined();
    expect((await call(`${base}/dev`, { method: "DELETE" })).body.error).toMatch(/main office/);
  });

  it("turns a design's rooms into offices once, when the office first loads", async () => {
    const { dir, configDir, id } = await open();
    mkdirSync(join(configDir, "office"), { recursive: true });
    const design = {
      theme: "classic", classic: true, room: "auto", items: [], desks: {},
      main: { name: "HQ", about: "" },
      rooms: [
        { id: "r1", name: "Studio", about: "Makes art", kind: "work", agents: ["Mia"], look: { color: "rose" } },
        { id: "r2", name: "Rest", about: "", kind: "break", agents: [] },
      ],
    };
    writeFileSync(join(configDir, "office", `${id}.json`), JSON.stringify(design));
    const got = (await call(`/p/${id}/office/api/design`)).body;
    expect(got.rooms[0]).toMatchObject({ id: "r1", office: "studio", agents: [], look: { color: "rose" } });
    expect(got.main.name).toBe("");
    const r = await loadRecipe(dir);
    expect(r.offices.map((o) => [o.id, o.name, o.purpose])).toEqual([["dev", "HQ", ""], ["studio", "Studio", "Makes art"]]);
    expect(r.team!.members.find((m) => m.name === "Mia")!.office).toBe("studio");
    // Saved once: loading again changes nothing.
    const saved = readFileSync(join(configDir, "office", `${id}.json`), "utf8");
    await call(`/p/${id}/office/api/design`);
    expect(readFileSync(join(configDir, "office", `${id}.json`), "utf8")).toBe(saved);
  });
});
