import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { initCommand } from "../src/cli/commands.js";
import { projectMap } from "../src/core/projectmap.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const add = (dir: string, files: Record<string, string>) => {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "pipe" });
};
const project = (files: Record<string, string>) => {
  const dir = tempGitRepo();
  add(dir, files);
  return dir;
};

describe("the project map", () => {
  it("names the folders, the files most others use, the tables and the main tools of a TypeScript project", async () => {
    const map = await projectMap(project({
      "package.json": JSON.stringify({ dependencies: { "left-pad": "1" }, devDependencies: { typescript: "5" } }),
      "api/package.json": JSON.stringify({ dependencies: { "@nestjs/core": "11", "@prisma/client": "6" } }),
      "api/src/db.ts": "export const db = 1;",
      "api/src/dues/dues.service.ts": 'import { db } from "../db.js";',
      "api/src/dues/dues.controller.ts": 'import { DuesService } from "./dues.service";\nimport { db } from "@/db";',
      "api/src/units/index.ts": 'const { db } = require("../db");',
      "api/src/units/units.test.ts": 'import "../db"; import "../dues/dues.service"; import ".";',
      "api/prisma/schema.prisma": "model Resident {\n id Int @id\n}\nmodel Due {\n id Int @id\n}\n",
      "api/dist/db.js": "x",
    }));
    expect(map).toContain("Folders: api/src/dues (2), api/src (1), api/src/units (1)");
    expect(map).toContain("Most used files: api/src/db.ts (3), api/src/dues/dues.service.ts (1)");
    expect(map).toContain("Database tables: Due, Resident");
    expect(map).toContain("Main tools: NestJS, Prisma, TypeScript");
    expect(map).not.toMatch(/left-pad|dist|test/);
  });

  it("reads Python, with Django models and SQL files", async () => {
    const map = await projectMap(project({
      "requirements.txt": "Django==5.1\nrequests\n",
      "shop/models.py": "class Order(models.Model):\n    pass\nclass Helper:\n    pass\n",
      "shop/views.py": "from .models import Order\nfrom shop.util import money\n",
      "shop/admin.py": "from shop.models import Order\n",
      "shop/util/__init__.py": "",
      "shop/hr/doctype/leave_type/leave_type.json": "{}",
      "tests/fixtures/x.sql": "create table nope (id int);",
      "db/001.sql": "CREATE TABLE IF NOT EXISTS public.\"audit_log\" (id int);\ncreate table stock (id int);",
    }));
    expect(map).toContain("Most used files: shop/models.py (2), shop/util/__init__.py (1)");
    expect(map).toContain("Database tables: audit_log, leave_type, Order, stock");
    expect(map).toContain("Main tools: Django, Python");
  });

  it("stays near 200 tokens however big the project, and is empty without code or git", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 60; i++) files[`packages/a-rather-long-folder-name-${i}/src/some-module-number-${i}.ts`] = i ? `import "../../a-rather-long-folder-name-${i - 1}/src/some-module-number-${i - 1}";` : "";
    expect((await projectMap(project(files))).length).toBeLessThan(900);
    expect(await projectMap(project({ "notes.md": "# Hi" }))).toBe("");
    expect(await projectMap(tempDir())).toBe("");
  });

  it.skipIf(process.platform === "win32")("doesn't follow a link out of the project", async () => {
    const outside = tempDir();
    writeFileSync(join(outside, "secret.sql"), "create table outside_table (id int);");
    const dir = tempGitRepo();
    symlinkSync(join(outside, "secret.sql"), join(dir, "db.sql"));
    add(dir, { "a.ts": "" });
    expect(await projectMap(dir)).not.toContain("outside_table");
  });

  it("is made again when the code changes, and copes with a file that is gone", async () => {
    const dir = project({ "src/a.ts": "", "src/b.ts": 'import "./a";' });
    expect(await projectMap(dir)).toContain("src/a.ts (1)");
    add(dir, { "src/c.ts": 'import "./a";' });
    expect(await projectMap(dir)).toContain("src/a.ts (2)");
    rmSync(join(dir, "src", "b.ts"));
    execFileSync("git", ["add", "src/a.ts"], { cwd: dir });
    expect(await projectMap(dir)).toContain("src/a.ts");
  });
});

describe("who gets the map", () => {
  it("is every AI that works on the project, and you see the same text on the Memory page", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, { classic: true }, () => {});
    add(dir, { "src/a.ts": "", "src/b.ts": 'import "./a";' });
    const claude = new FakeAgent("claude").then(ok(review())), codex = new FakeAgent("codex").then(ok(work({})));
    app = await startApp({ configDir: tempDir(), key: "k", adapters: () => ({ claude, codex }) });
    const { id } = await app.engine.addProject(dir);
    await app.engine.start(id, { task: "Fix the typo", quick: true, by: "codex" });
    await app.engine.settle(id);
    expect([claude.calls.length, codex.calls.length]).toEqual([1, 1]);
    expect([...claude.calls, ...codex.calls].filter((c) => !c.prompt.includes("Most used files: src/a.ts (1)"))).toEqual([]);
    expect((await app.engine.memory(id)).map).toContain("Most used files: src/a.ts (1)");
  });
});
