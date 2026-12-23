import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { missingPackages } from "../src/core/packages.js";
import { RECIPE_FILE } from "../src/core/recipe.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import { COMMUNITY, communityRepo, installCommunity, officeOn, tempDir, tempGitRepo, ticketForm } from "./helpers.js";

const { back, front } = COMMUNITY;
const BOTH = [{ dir: "", command: "npm install" }, { dir: back, command: "npm ci" }, { dir: front, command: "npm ci" }];

describe("packages a project's tests need", () => {
  it("are missing in each folder that has tests, and at the top, until they are installed", () => {
    const dir = communityRepo();
    expect(missingPackages(dir)).toEqual(BOTH);
    installCommunity(dir, ["", back]);
    expect(missingPackages(dir)).toEqual([{ dir: front, command: "npm ci" }]);
    installCommunity(dir, [front]);
    expect(missingPackages(dir)).toEqual([]);
    // One package that was added since the last install counts too.
    rmSync(join(dir, front, "node_modules", "vitest"), { recursive: true });
    expect(missingPackages(dir)).toEqual([{ dir: front, command: "npm ci" }]);
  });

  it("are installed the way the project does it: its own package manager, once at the top for workspaces", () => {
    const dir = tempDir();
    const write = (at: string, body: object) => {
      mkdirSync(join(dir, at), { recursive: true });
      writeFileSync(join(dir, at, "package.json"), JSON.stringify(body));
    };
    write("apps/web", { scripts: { test: "x" }, dependencies: { react: "1" } });
    write("", { packageManager: "pnpm@10.0.0" });
    writeFileSync(join(dir, "pnpm-workspace.yaml"), "packages: [apps/*]\n");
    expect(missingPackages(dir)).toEqual([{ dir: "", command: "pnpm install" }]);
    // What sits at the top counts for the folders under it.
    mkdirSync(join(dir, "node_modules", "react"), { recursive: true });
    expect(missingPackages(dir)).toEqual([]);
  });

  it("aren't asked for when there are no tests to run with them", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { react: "1" } }));
    expect(missingPackages(dir)).toEqual([]);
    expect(missingPackages(tempGitRepo())).toEqual([]);
  });
});

describe("a ticket on a project without its packages", () => {
  let app: AppServer | undefined;
  const path = process.env.PATH;
  beforeEach(() => {
    // A stand-in npm: "ci" and "install" put a package in place, or fail when the folder says so.
    const bin = tempDir();
    writeFileSync(
      join(bin, "npm.cjs"),
      `const fs = require("fs"), path = require("path");
if (process.argv[2] === "test") { process.exit(0); }
fs.appendFileSync(process.env.NPM_LOG, process.argv.slice(2).join(" ") + " in " + path.basename(process.cwd()) + "\\n");
if (fs.existsSync("broken.txt")) { console.error("npm error code E404"); process.exit(1); }
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
for (const n of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) fs.mkdirSync(path.join("node_modules", n), { recursive: true });
`,
    );
    writeFileSync(join(bin, "npm"), `#!/bin/sh\nexec node "$(dirname "$0")/npm.cjs" "$@"\n`);
    chmodSync(join(bin, "npm"), 0o755);
    writeFileSync(join(bin, "npm.cmd"), `@node "%~dp0\\npm.cjs" %*\r\n`);
    process.env.NPM_LOG = join(bin, "log.txt");
    process.env.PATH = `${bin}${delimiter}${path}`;
  });
  afterEach(async () => {
    process.env.PATH = path;
    await app?.close();
    app = undefined;
  });
  const installed = () => existsSync(process.env.NPM_LOG!);

  async function open() {
    const dir = communityRepo();
    const office = await officeOn(dir);
    app = office.app;
    await office.engine.createTicket(office.id, ticketForm);
    await office.engine.settle(office.id);
    return { dir, ...office };
  }

  it("waits with the exact commands before any AI starts, and installs nothing by itself", async () => {
    const { calls, ticket } = await open();
    expect(await ticket()).toMatchObject({ status: "needs-install", column: "you", install: BOTH, run: null });
    expect(calls).toEqual([]);
    expect(installed()).toBe(false);
  });

  it("installs in each folder on your press, then starts, with one run", async () => {
    const { dir, id, engine, calls, ticket, runs } = await open();
    await engine.installTicket(id, "T-1", { steps: BOTH });
    expect((await ticket()).installing).toBe(true);
    await expect(engine.installTicket(id, "T-1", { steps: BOTH })).rejects.toThrow(/already being installed/);
    await engine.settle(id);
    expect(missingPackages(dir)).toEqual([]);
    expect((await ticket()).status).toBe("needs-approval");
    expect(calls.length).toBeGreaterThan(0);
    expect(await runs()).toHaveLength(1);
  });

  it("runs only what you were shown", async () => {
    const { id, dir, engine, ticket } = await open();
    await expect(engine.installTicket(id, "T-1", {})).rejects.toThrow(/changed since you looked/);
    await expect(engine.installTicket(id, "T-1", { steps: [{ dir: "", command: "rm -rf /" }] })).rejects.toThrow(/changed since you looked/);
    // Installed meanwhile in a terminal, in one folder: what is left is another list.
    installCommunity(dir, [back]);
    await expect(engine.installTicket(id, "T-1", { steps: BOTH })).rejects.toThrow(/changed since you looked/);
    expect(installed()).toBe(false);
    expect((await ticket()).install).toEqual([BOTH[0], BOTH[2]]);
  });

  it("says why an install failed, and lets you press again", async () => {
    const { id, dir, engine, calls, ticket } = await open();
    writeFileSync(join(dir, front, "broken.txt"), "x");
    await engine.installTicket(id, "T-1", { steps: BOTH });
    await engine.settle(id);
    const t = await ticket();
    expect(t.status).toBe("needs-install");
    expect(t.history.at(-1)!.note).toMatch(/`npm ci` in Community-os-frontend failed[\s\S]*E404/);
    expect(t.install).toEqual([BOTH[2]]);
    expect(calls).toEqual([]);
    rmSync(join(dir, front, "broken.txt"));
    await engine.installTicket(id, "T-1", { steps: t.install });
    await engine.settle(id);
    expect((await ticket()).status).toBe("needs-approval");
  });

  it("goes on when you installed them yourself, or say to start without them", async () => {
    const one = await open();
    installCommunity(one.dir);
    await one.engine.installTicket(one.id, "T-1", { steps: BOTH });
    await one.engine.settle(one.id);
    expect((await one.ticket()).status).toBe("needs-approval");
    expect(installed()).toBe(false);
    await app!.close();

    const two = await open();
    await two.engine.installTicket(two.id, "T-1", { skip: true });
    await two.engine.settle(two.id);
    expect((await two.ticket()).status).toBe("needs-approval");
    expect(installed()).toBe(false);
  });

  it("isn't held when QA doesn't run the tests", async () => {
    const { id, engine, dir } = await open();
    await engine.closeTicket(id, "T-1");
    const { settings } = { settings: await engine.settings(id) };
    settings.recipe.qa.tests = false;
    await engine.saveSettings(id, settings.recipe);
    expect(existsSync(join(dir, RECIPE_FILE))).toBe(true);
    await engine.createTicket(id, ticketForm);
    await engine.settle(id);
    expect((await engine.tickets(id)).tickets[0]!.status).toBe("needs-approval");
  });

  it("has the commands and both buttons on the ticket, the same in the chat", () => {
    expect(APP_PAGE).toContain('data-act="install"');
    expect(APP_PAGE).toContain('data-act="skipinstall"');
    expect(startApp).toBeTypeOf("function");
  });
});
