import { describe, expect, it } from "vitest";
import { defaultRecipe, parseRecipe, recipeToYaml } from "../src/core/recipe.js";
import { findOffice, listOffices, mainOffice, MAIN_OFFICE_ID, officeOfMember } from "../src/core/offices.js";
import { stringify } from "yaml";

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
