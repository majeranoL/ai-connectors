// The connected tools (MCP servers) set up for Claude Code on this computer, and which of them you ticked for best quality.
// Starting one runs its program, so a tick counts for exactly what you saw: a server whose settings change needs a new one.
// Ticks are kept on this computer. A server's settings can hold keys, so they go to Claude Code only, never to the page.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { z } from "zod";
import { writeAtomic } from "./files.js";
import { localDir, STATE_DIR } from "./store.js";

const Server = z.looseObject({ type: z.string().optional(), command: z.string().optional(), args: z.array(z.string()).optional(), url: z.string().optional() });
type Server = z.infer<typeof Server>;

export interface McpChoice {
  name: string;
  /** Where it's set up: for you everywhere, or in this project's own file. */
  from: "you" | "project";
  /** What it starts or reaches, without your keys. */
  runs: string;
  /** Changes with anything in its settings. */
  hash: string;
  on: boolean;
}

const tickFile = (repoDir: string) => join(repoDir, STATE_DIR, "local", "tools.json");
const Ticks = z.object({ mcp: z.record(z.string(), z.string()).default({}) });

async function json(path: string): Promise<unknown> {
  return readFile(path, "utf8").then(JSON.parse).catch(() => null);
}

const field = (v: unknown, k: string): unknown => (v && typeof v === "object" && Object.hasOwn(v, k) ? (v as Record<string, unknown>)[k] : undefined);

/** The same words for the same settings, whatever order the file has them in. */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, plain(x)]));
}
const hashOf = (name: string, s: Server) => createHash("sha256").update(JSON.stringify([name, plain(s)])).digest("hex");

/**
 * What it starts or reaches. Of your own, the program and the package or the site: anything else may be a key. One
 * from the project's file came with the project, maybe from someone else, so you see its whole command.
 */
function runsWhat(s: Server, from: "you" | "project"): string {
  if (from === "project") {
    const env = Object.entries((s as { env?: object }).env ?? {}).map(([k, v]) => `${k}=${v}`);
    return (s.url ?? [...env, s.command, ...(s.args ?? [])].join(" ")).slice(0, 2000);
  }
  if (s.url) {
    try {
      return new URL(s.url).host;
    } catch {
      return "a web address";
    }
  }
  const pack = s.args?.find((a) => !a.startsWith("-"));
  return [basename((s.command ?? "a program").replace(/\\/g, "/")), pack && /^[@\w][\w./@-]{0,60}$/.test(pack) ? pack : ""].filter(Boolean).join(" ");
}

async function servers(repoDir: string, home = homedir()): Promise<Map<string, { from: "you" | "project"; server: Server }>> {
  const own = await json(join(home, ".claude.json"));
  const projects = field(own, "projects");
  const here = field(projects, repoDir) ?? field(projects, repoDir.replace(/\\/g, "/"));
  const out = new Map<string, { from: "you" | "project"; server: Server }>();
  // The later ones win, the way Claude Code reads them: yours, the project's, then yours for this project.
  for (const [from, list] of [["you", field(own, "mcpServers")], ["project", field(await json(join(repoDir, ".mcp.json")), "mcpServers")], ["you", field(here, "mcpServers")]] as const) {
    if (!list || typeof list !== "object") continue;
    for (const [name, raw] of Object.entries(list)) {
      const s = Server.safeParse(raw);
      if (s.success && /^[A-Za-z0-9_-]{1,64}$/.test(name) && (s.data.command || s.data.url)) out.set(name, { from, server: s.data });
    }
  }
  return out;
}

async function ticks(repoDir: string): Promise<Record<string, string>> {
  const t = Ticks.safeParse(await json(tickFile(repoDir)));
  return t.success ? t.data.mcp : {};
}

/** Every connected tool there is to tick. */
export async function mcpChoices(repoDir: string, home?: string): Promise<McpChoice[]> {
  const on = await ticks(repoDir);
  return [...(await servers(repoDir, home))].map(([name, { from, server }]) => {
    const hash = hashOf(name, server);
    return { name, from, runs: runsWhat(server, from), hash, on: Object.hasOwn(on, name) && on[name] === hash };
  });
}

/** Tick one, as you saw it (its hash), or take its tick away. Answers false when it isn't what you saw any more. */
export async function tickMcp(repoDir: string, name: string, hash: string, on: boolean, home?: string): Promise<boolean> {
  const all = await mcpChoices(repoDir, home);
  const now = Object.fromEntries(all.filter((c) => c.on && c.name !== name).map((c) => [c.name, c.hash]));
  if (on) {
    if (!all.some((c) => c.name === name && c.hash === hash)) return false;
    now[name] = hash;
  }
  await localDir(repoDir);
  await writeAtomic(tickFile(repoDir), JSON.stringify({ mcp: now }, null, 2) + "\n");
  return true;
}

/** The ticked ones' settings, for Claude Code. */
export async function tickedMcp(repoDir: string, home?: string): Promise<Record<string, unknown>> {
  const on = await ticks(repoDir);
  return Object.fromEntries([...(await servers(repoDir, home))].filter(([name, { server }]) => Object.hasOwn(on, name) && on[name] === hashOf(name, server)).map(([name, { server }]) => [name, server]));
}
