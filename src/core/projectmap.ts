// A short map of a project, read from its code with no AI: the main folders, the files most others use, the database
// tables and the main tools. It goes with every step, so an AI needs less searching to find its way.
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join, posix } from "node:path";
import { git } from "./git.js";

const CODE = /\.(?:[cm]?[jt]sx?|py)$/i;
const LEFT_OUT = /(?:^|\/)(?:node_modules|dist|build|out|vendor|coverage|migrations|__tests__|tests?|__mocks__|\.[^/]+)\/|\.(?:test|spec|stories|min|d)\.[^/]+$|(?:^|\/)(?:test_[^/]*|[^/]*_test|conftest)\.py$/i;
const MAX_FILES = 5000, MAX_BYTES = 300_000;
/** Each line of the map in characters; together about 200 tokens. */
const LINE = 200;

/** Packages worth naming, and what people call them. */
const TOOLS: Record<string, string> = {
  react: "React", next: "Next.js", vue: "Vue", nuxt: "Nuxt", "@angular/core": "Angular", svelte: "Svelte", "react-native": "React Native", expo: "Expo", electron: "Electron",
  "@nestjs/core": "NestJS", express: "Express", fastify: "Fastify", hono: "Hono", prisma: "Prisma", "@prisma/client": "Prisma", typeorm: "TypeORM", "drizzle-orm": "Drizzle", mongoose: "Mongoose", sequelize: "Sequelize",
  pg: "PostgreSQL", mysql2: "MySQL", redis: "Redis", ioredis: "Redis", bullmq: "BullMQ", "@supabase/supabase-js": "Supabase", firebase: "Firebase", stripe: "Stripe", graphql: "GraphQL", "socket.io": "Socket.IO",
  "@tanstack/react-query": "TanStack Query", zustand: "Zustand", "@reduxjs/toolkit": "Redux Toolkit", tailwindcss: "Tailwind CSS", vite: "Vite", zod: "Zod", typescript: "TypeScript", vitest: "Vitest", jest: "Jest", "@playwright/test": "Playwright",
  django: "Django", flask: "Flask", fastapi: "FastAPI", frappe: "Frappe", sqlalchemy: "SQLAlchemy", celery: "Celery", pytest: "pytest", pandas: "pandas", psycopg2: "PostgreSQL", "psycopg2-binary": "PostgreSQL", psycopg: "PostgreSQL",
};

const made = new Map<string, { key: string; map: string }>();

/** The map as text, or nothing for a folder without git or without code it can read. Made again only when git lists other files or contents. */
export async function projectMap(dir: string): Promise<string> {
  // shortcut: only files git knows, as they were last added or committed; read the folder itself when projects without git need a map.
  const listed = await git(dir, ["ls-files", "-s", "-z"]).catch(() => "");
  if (!listed) return "";
  const key = createHash("sha1").update(listed).digest("hex");
  const before = made.get(dir);
  if (before?.key === key) return before.map;
  // Links are left out: one could point outside the project.
  const map = await draw(dir, [...new Set(listed.split("\0").filter((l) => l.startsWith("100")).map((l) => l.slice(l.indexOf("\t") + 1)).filter(Boolean))]);
  made.set(dir, { key, map });
  return map;
}

async function draw(dir: string, all: string[]): Promise<string> {
  const code = all.filter((f) => CODE.test(f) && !LEFT_OUT.test(f)).slice(0, MAX_FILES);
  if (!code.length) return "";
  const read = async (f: string) => {
    const path = join(dir, f), info = await stat(path).catch(() => null);
    return info?.isFile() && info.size <= MAX_BYTES ? readFile(path, "utf8").catch(() => "") : "";
  };
  const known = new Set(code), folders = new Map<string, number>(), used = new Map<string, number>(), tables = new Set<string>(), tools = new Set<string>();
  const count = (m: Map<string, number>, k: string) => void m.set(k, (m.get(k) ?? 0) + 1);
  for (const f of code) {
    count(folders, posix.dirname(f));
    const text = await read(f), python = f.endsWith(".py");
    const uses = new Set(python ? pythonUses(f, text, known) : scriptUses(f, text, known));
    uses.delete(f);
    for (const u of uses) count(used, u);
    if (python) for (const m of text.matchAll(/^class\s+(\w+)\s*\([^)]*\bmodels\.Model\b/gm)) tables.add(m[1]!);
    else for (const m of text.matchAll(/@Entity\(\s*(?:\{[^}]*?name:\s*)?["'`](\w+)["'`]/g)) tables.add(m[1]!);
  }
  if (code.some((f) => f.endsWith(".py"))) tools.add("Python");
  for (const f of all) {
    if (/(?:^|\/)(?:node_modules|vendor|__tests__|tests?|fixtures)\//.test(f)) continue;
    // In Frappe a table is a DocType, a folder with a JSON file of the same name.
    const doctype = /\/doctype\/(\w+)\/\1\.json$/.exec(f)?.[1];
    if (doctype) tables.add(doctype);
    else if (/\.prisma$/i.test(f)) for (const m of (await read(f)).matchAll(/^model\s+(\w+)\s*\{/gm)) tables.add(m[1]!);
    else if (/\.sql$/i.test(f)) for (const m of (await read(f)).matchAll(/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:["`[]?\w+["`\]]?\.)?["`[]?(\w+)/gi)) tables.add(m[1]!);
    else if (/(?:^|\/)package\.json$/.test(f) && !LEFT_OUT.test(f)) {
      try {
        const p = JSON.parse(await read(f)) as { dependencies?: object; devDependencies?: object };
        for (const d of Object.keys({ ...p.dependencies, ...p.devDependencies })) if (Object.hasOwn(TOOLS, d)) tools.add(TOOLS[d]!);
      } catch {
        // Not a readable package.json: it names no tools.
      }
    } else if (/(?:^|\/)(?:requirements[^/]*\.txt|pyproject\.toml)$/.test(f)) {
      for (const m of (await read(f)).toLowerCase().matchAll(/^[\s"']*([a-z][\w-]*)/gm)) if (Object.hasOwn(TOOLS, m[1]!)) tools.add(TOOLS[m[1]!]!);
    }
  }
  const most = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10).map(([k, n]) => `${k} (${n})`);
  const names = (s: Set<string>) => [...s].sort((a, b) => a.localeCompare(b, "en"));
  return [line("Folders", most(folders)), line("Most used files", most(used)), line("Database tables", names(tables)), line("Main tools", names(tools))].filter(Boolean).join("\n");
}

/** As many of them as fit on the line. */
function line(title: string, items: string[]): string {
  if (!items.length) return "";
  let text = `${title}: ${items[0]}`, n = 1;
  while (n < items.length && text.length + items[n]!.length + 2 <= LINE) text += `, ${items[n++]}`;
  return n < items.length && title === "Database tables" ? `${text}, and ${items.length - n} more` : text;
}

function* scriptUses(file: string, text: string, known: ReadonlySet<string>): Generator<string> {
  for (const m of text.matchAll(/(?:\bfrom|\bimport|\brequire\(|\bimport\()\s*["']((?:\.{1,2}|@|~)(?:\/[^"']*)?)["']/g)) {
    const to = m[1]!, src = /^(?:.*\/)?src\//.exec(file)?.[0] ?? "";
    const base = (to.startsWith(".") ? posix.join(posix.dirname(file), to) : posix.join(src, to.slice(2))).replace(/\.[cm]?jsx?$/, "").replace(/\/$/, "");
    const hit = [base, ...["ts", "tsx", "js", "jsx", "mts", "mjs", "cjs"].flatMap((e) => [`${base}.${e}`, `${base}/index.${e}`])].find((p) => known.has(p));
    if (hit) yield hit;
  }
}

function* pythonUses(file: string, text: string, known: ReadonlySet<string>): Generator<string> {
  for (const m of text.matchAll(/^\s*(?:from\s+(\.*)([\w.]*)\s+import|import\s+([\w.]+))/gm)) {
    const path = (m[2] || m[3] || "").replaceAll(".", "/"), dots = m[1]?.length ?? 0;
    const from = dots ? posix.join(posix.dirname(file), ...Array<string>(dots - 1).fill("..")) : "";
    const hit = [from, ...(dots ? [] : ["src"])].map((d) => posix.join(d, path)).flatMap((p) => [`${p}.py`, `${p}/__init__.py`]).find((p) => known.has(p));
    if (hit) yield hit;
  }
}
