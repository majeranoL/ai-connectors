import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chatCommand, initCommand, officesCommand, runCommand, teamCommand } from "../src/cli/commands.js";
import { loadRecipe } from "../src/core/recipe.js";
import { FakeAgent, tempGitRepo } from "./helpers.js";

async function project() {
  const dir = tempGitRepo();
  await initCommand(dir, { classic: true }, () => {});
  return dir;
}

async function withSocial() {
  const dir = await project();
  await officesCommand(dir, "add", ["social"], { name: "Social media" }, () => {});
  return dir;
}

describe("offices command", () => {
  it("adds an office, writing the main office first and turning the team on from the current agents", async () => {
    const dir = await project();
    const out: string[] = [];
    await officesCommand(dir, "add", ["social"], { name: "Social media", purpose: "Posts" }, (l) => out.push(l));
    const r = await loadRecipe(dir);
    expect(r.offices.map((o) => [o.id, o.flow])).toEqual([["dev", "development"], ["social", "simple"]]);
    expect(r.offices[1]!.purpose).toBe("Posts");
    expect(r.team).not.toBeNull();
    expect(readFileSync(join(dir, "ai-connectors.yaml"), "utf8")).toMatch(/offices:/);
  });

  it("refuses a duplicate office and a missing name", async () => {
    const dir = await withSocial();
    await expect(officesCommand(dir, "add", ["social"], { name: "Again" }, () => {})).rejects.toThrow(/social/);
    await expect(officesCommand(dir, "add", ["ops"], {}, () => {})).rejects.toThrow(/--name/);
  });

  it("puts a new member in an office, lists it there, and moves it to the main office when the office goes", async () => {
    const dir = await withSocial();
    await teamCommand(dir, "add", ["Mia"], { as: "fullstack", cli: "claude", office: "social" }, () => {});
    expect((await loadRecipe(dir)).team!.members.find((m) => m.name === "Mia")!.office).toBe("social");

    const out: string[] = [];
    await officesCommand(dir, "list", [], {}, (l) => out.push(l));
    expect(out.find((l) => l.startsWith("social"))).toMatch(/Social media.*simple.*Mia/);
    expect(out.find((l) => l.startsWith("dev"))).not.toMatch(/Mia/);

    await expect(officesCommand(dir, "remove", ["dev"], {}, () => {})).rejects.toThrow(/main office/);
    const moved: string[] = [];
    await officesCommand(dir, "remove", ["social"], {}, (l) => moved.push(l));
    expect(moved.join("\n")).toMatch(/Mia/);
    const r = await loadRecipe(dir);
    expect(r.offices.map((o) => o.id)).toEqual(["dev"]);
    expect(r.team!.members.find((m) => m.name === "Mia")!.office).toBeUndefined();
  });

  it("rejects an unknown office on team add, run and chat with the list of offices", async () => {
    const dir = await withSocial();
    const msg = /No office called nope\. Offices: dev, social\./;
    await expect(teamCommand(dir, "add", ["Mia"], { as: "fullstack", cli: "claude", office: "nope" }, () => {})).rejects.toThrow(msg);
    const adapters = { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") };
    await expect(runCommand(dir, "x", { office: "nope", adapters }, () => {})).rejects.toThrow(msg);
    await expect(chatCommand(dir, "hello", { office: "nope", adapters }, () => {})).rejects.toThrow(msg);
    expect(adapters.claude.calls).toHaveLength(0);
  });
});
