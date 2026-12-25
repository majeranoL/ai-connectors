// What the AI saw: the text the app sent at each step of a ticket, what the session opened by itself (names and sizes
// only), and where its tokens went. It is kept on this computer, out of git, with keys hidden. No AI reads it back.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, rmdir, stat } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import type { AgentAdapter, StepRequest } from "../adapters/types.js";
import { writeAtomic } from "./files.js";
import { hideKeys } from "./safety.js";
import { localDir, type RunState, STATE_DIR } from "./store.js";
import { ticketOfRun } from "./tickets.js";
import { modelWeight, type TokenUse } from "./tokens.js";

const KEEP_DAYS = 30;
const MAX_BYTES = 50 * 1024 * 1024;
/** Text of about four characters is one token. Only a guess, so every number made with it is shown with ≈. */
const tokens = (chars: number) => Math.ceil(chars / 4);

export interface Opened {
  /** A file's path in the project, or the command. */
  what: string;
  kind: "file" | "command" | "other";
  tokens: number;
  times: number;
}

/** One call to an AI, as it is saved. */
export interface Sent {
  at: string;
  name: string;
  agent: string;
  job: string;
  model: string | null;
  resumed: boolean;
  /** The ticket's own text, to find it in a prompt that doesn't mark it. */
  task: string;
  prompt: string;
  schema: string | null;
  /** What its subagents were told, as the CLI gets it. */
  helpers: string | null;
  opened: Opened[];
  use: TokenUse | null;
}

// ---------- the parts ----------

const TAGS: Record<string, string> = {
  ticket: "Your ticket",
  skills: "Skills",
  "your-skills": "Skills",
  rules: "Your rules for the work",
  baton: "Record of the work so far",
  conversation: "The chat so far",
  changes: "The changes to check",
  plan: "The plan",
  "other-offices": "What other offices do",
  memory: "Memory",
  "shared-memory": "Memory",
};
const NOTES: Array<[RegExp, string]> = [
  [/^About the person/, "About you"],
  [/^Conventions$/, "Project rules"],
  [/^Lessons$/, "Lessons"],
  [/^Recent decisions$/, "Recent decisions"],
  [/^Notes that may disagree$/, "Notes that may disagree"],
  [/^Map of the project/, "Map of the code"],
];
const OWN = "The app's own instructions";

export interface Part {
  name: string;
  text: string;
  tokens: number;
}

/** The text by what it is, biggest first. It goes by the marks the app writes, and leaves no line out. */
export function partsOf(s: Pick<Sent, "prompt" | "schema" | "helpers"> & { task?: string }): Part[] {
  const found = new Map<string, string[]>();
  const put = (name: string, text: string) => {
    if (text.trim()) found.set(name, [...(found.get(name) ?? []), text.replace(/^\n+|\s+$/g, "")]);
  };
  const memory = (body: string[]) => {
    let name = "Memory", from = 0;
    body.forEach((l, i) => {
      const head = /^### (.+)$/.exec(l)?.[1];
      if (!head) return;
      put(name, body.slice(from, i).join("\n"));
      [name, from] = [NOTES.find(([re]) => re.test(head))?.[1] ?? `Memory: ${head}`, i];
    });
    put(name, body.slice(from).join("\n"));
  };
  const task = s.task?.trim() ?? "";
  const rest = (text: string) => {
    const at = task.length > 10 && !found.has(TAGS.ticket!) ? text.indexOf(task) : -1;
    if (at < 0) return put(OWN, text);
    put(OWN, text.slice(0, at));
    put(TAGS.ticket!, task);
    put(OWN, text.slice(at + task.length));
  };
  const lines = s.prompt.split("\n");
  let own: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const tag = /^<([a-z-]+)(?: [^>]*)?>$/.exec(lines[i]!)?.[1];
    const end = tag && TAGS[tag] ? lines.indexOf(`</${tag}>`, i) : -1;
    if (end < 0) {
      own.push(lines[i]!);
      continue;
    }
    rest(own.join("\n"));
    own = [];
    if (TAGS[tag!] === "Memory") {
      memory(lines.slice(i + 1, end));
      own.push(lines[i]!, lines[end]!);
    } else put(TAGS[tag!]!, lines.slice(i, end + 1).join("\n"));
    i = end;
  }
  rest(own.join("\n"));
  if (s.schema) put("Answer format", s.schema);
  if (s.helpers) put("What its helpers are told", s.helpers);
  return [...found].map(([name, texts]) => ({ name, text: texts.join("\n\n"), tokens: tokens(texts.join("\n").length) })).sort((a, b) => b.tokens - a.tokens);
}

/** Why a session went on, in the words it was told. */
export function whyAgain(prompt: string): string {
  if (/\n\nYour (last|previous) answer (didn't match|could not be read)/.test(prompt)) return "Its last answer had the wrong form, so it was asked again";
  const said = /^From the person: (.+)$/m.exec(prompt)?.[1];
  const [first = "", ...after] = prompt.split("\n").filter((l) => l.trim());
  // A test run opens with what npm prints, so a line that names a failure says more.
  const second = after.find((l) => /\b(fail(ed)?|error)\b/i.test(l)) ?? after.find((l) => !l.startsWith(">")) ?? "";
  const why = said ? `You said: ${said}` : /:$/.test(first) ? `${first} ${second.trim().replace(/^- /, "")}` : first;
  return why.length > 200 ? `${why.slice(0, 199)}…` : why;
}

// ---------- what the session opened ----------

const sizeOfContent = (c: unknown): number =>
  typeof c === "string" ? c.length : Array.isArray(c) ? c.reduce((n: number, x: { text?: unknown } | null) => n + (typeof x?.text === "string" ? x.text.length : 0), 0) : 0;

/** Reads one session's output as it comes, for the names and sizes of what it opened. The content is not kept. */
export class SentWatch {
  readonly opened: Opened[] = [];
  private readonly calls = new Map<string, Pick<Opened, "what" | "kind">>();

  constructor(private readonly cwd: string) {}

  private add(o: Pick<Opened, "what" | "kind">, chars: number): void {
    const n = tokens(chars), same = this.opened.find((x) => x.what === o.what && x.kind === o.kind);
    if (same) Object.assign(same, { tokens: same.tokens + n, times: same.times + 1 });
    else this.opened.push({ ...o, tokens: n, times: 1 });
  }

  private command(text: unknown): Pick<Opened, "what" | "kind"> {
    const one = hideKeys(String(text ?? "")).replace(/\s+/g, " ").trim();
    return { what: one.length > 100 ? `${one.slice(0, 99)}…` : one, kind: "command" };
  }

  private callOf(name: string, input: Record<string, unknown>): Pick<Opened, "what" | "kind"> | null {
    if (name === "Read") {
      const path = String(input.file_path ?? ""), rel = isAbsolute(path) ? relative(this.cwd, path) : path;
      return { what: (rel.startsWith("..") ? path : rel).replace(/\\/g, "/"), kind: "file" };
    }
    if (name === "Bash") return this.command(input.command);
    if (name === "Grep" || name === "Glob") return { what: `Searched for ${hideKeys(String(input.pattern ?? "")).slice(0, 80)}`, kind: "other" };
    // What it writes counts as written, and the app's own answer tool opens nothing.
    if (/^(Edit|MultiEdit|Write|NotebookEdit|StructuredOutput)$/.test(name)) return null;
    return { what: name === "Agent" || name === "Task" ? "A helper's report" : name === "Skill" ? "A skill" : name, kind: "other" };
  }

  feed(line: string): void {
    let m: { type?: string; message?: { content?: unknown }; item?: { type?: string; command?: unknown; aggregated_output?: unknown } } | null;
    try {
      m = JSON.parse(line) as typeof m;
    } catch {
      return;
    }
    if (m?.type === "item.completed" && m.item?.type === "command_execution") return this.add(this.command(m.item.command), sizeOfContent(m.item.aggregated_output));
    if (!Array.isArray(m?.message?.content)) return;
    for (const c of m.message.content as Array<{ type?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown } | null>) {
      if (c?.type === "tool_use" && c.id) {
        const o = this.callOf(String(c.name), c.input ?? {});
        if (o) this.calls.set(c.id, o);
      }
      const o = c?.type === "tool_result" && c.tool_use_id ? this.calls.get(c.tool_use_id) : undefined;
      if (o) this.add(o, sizeOfContent(c!.content));
    }
  }
}

// ---------- where the tokens went ----------

export interface CostPart {
  key: "sent" | "start" | "opened" | "again" | "wrote";
  weighted: number;
}

/**
 * A step's tokens by price, split over what they went to. What was read again and written is counted by the CLI. The
 * rest is split by size: the app's text, what it opened, and what the session starts with by itself.
 */
export function costParts(o: { use: TokenUse | null; model: string | null; resumed: boolean; sent: number; opened: number }): CostPart[] {
  const u = o.use;
  if (!u?.weighted) return [];
  const m = modelWeight(o.model), fresh = u.fresh + u.saved5m + u.saved1h;
  const again = m * 0.05 * u.read, wrote = m * 5 * u.output;
  // Subagents may run on other models, so the shares are fitted to the real total.
  const first = m * (u.fresh + 1.25 * u.saved5m + 2 * u.saved1h), each = fresh ? first / fresh : 0;
  let left = fresh;
  const take = (n: number) => {
    const got = Math.min(left, Math.max(0, n));
    left -= got;
    return got * each;
  };
  const sent = take(o.sent), opened = take(o.opened), start = take(u.start - o.sent);
  // What is left was written by the session itself and saved for its next turn.
  const all: CostPart[] = [{ key: "sent", weighted: sent }, { key: "start", weighted: start }, { key: "opened", weighted: opened }, { key: "again", weighted: again }, { key: "wrote", weighted: wrote + left * each }];
  const total = all.reduce((n, p) => n + p.weighted, 0);
  return total ? all.map((p) => ({ ...p, weighted: (p.weighted * u.weighted) / total })).filter((p) => p.weighted > 0) : [];
}

// ---------- the files ----------

const TICKET = /^T-\d{1,9}$/;
const root = (repoDir: string) => join(repoDir, STATE_DIR, "local", "sent");
let count = 0;

export type SentBy = Pick<Sent, "name" | "agent" | "job" | "model" | "resumed" | "task">;

/** Watches one call for a ticket and saves it when it ends. Saving never stops the work. */
export function watchSent(repoDir: string, ticket: string, by: SentBy, req: Pick<StepRequest, "prompt" | "schema" | "agents" | "cwd">) {
  const watch = new SentWatch(req.cwd), at = new Date();
  return {
    feed: (line: string) => watch.feed(line),
    async save(use: TokenUse | undefined, ran?: string | null): Promise<void> {
      try {
        if (!TICKET.test(ticket)) return;
        const rec: Sent = {
          at: at.toISOString(), ...by, model: ran ?? by.model, task: hideKeys(by.task), prompt: hideKeys(req.prompt), schema: JSON.stringify(req.schema),
          helpers: req.agents && Object.keys(req.agents).length ? hideKeys(JSON.stringify(req.agents, null, 1)) : null, opened: watch.opened, use: use ?? null,
        };
        const dir = join(await localDir(repoDir), "sent", ticket);
        await mkdir(dir, { recursive: true });
        await writeAtomic(join(dir, `${at.getTime()}-${String(++count).padStart(5, "0")}.json`), JSON.stringify(rec));
      } catch {
        // Only a record: a full disk or a locked file must not cost the ticket.
      }
    },
  };
}

/** An AI outside a run, like the one that writes a commit message, with its calls for a ticket saved too. */
export function savingSent(adapter: AgentAdapter, repoDir: string, state: Pick<RunState, "task" | "recipe">, by: Pick<Sent, "name" | "job">): AgentAdapter {
  const ticket = ticketOfRun(state);
  if (!ticket || !state.recipe.brain.keepSent) return adapter;
  const run: AgentAdapter["run"] = async (req) => {
    const sent = watchSent(repoDir, ticket, { ...by, agent: adapter.name, model: req.model ?? null, resumed: false, task: state.task }, req);
    const out = await adapter.run({ ...req, onLine: (line) => (sent.feed(line), req.onLine?.(line)) });
    await sent.save(out.use, out.ran);
    return out;
  };
  return Object.create(adapter, { run: { value: run } }) as AgentAdapter;
}

const saved = async (dir: string) => (existsSync(dir) ? (await readdir(dir)).filter((f) => /^\d+-\d+\.json$/.test(f)).sort() : []);

/** Every call saved for a ticket, oldest first. */
export async function sentFor(repoDir: string, ticket: string): Promise<Sent[]> {
  if (!TICKET.test(ticket)) return [];
  const dir = join(root(repoDir), ticket), out: Sent[] = [];
  for (const f of await saved(dir)) {
    try {
      out.push(JSON.parse(await readFile(join(dir, f), "utf8")) as Sent);
    } catch {
      // Half written or gone; skip it.
    }
  }
  return out;
}

/** Deletes a ticket's saved text, or the whole project's. */
export async function dropSent(repoDir: string, ticket?: string): Promise<void> {
  if (ticket !== undefined && !TICKET.test(ticket)) return;
  await rm(ticket ? join(root(repoDir), ticket) : root(repoDir), { recursive: true, force: true });
}

/** Deletes what is older than 30 days, then the oldest until the rest fits. */
export async function sweepSent(repoDir: string, max = MAX_BYTES, now = Date.now()): Promise<void> {
  const at = root(repoDir);
  if (!existsSync(at)) return;
  const files: Array<{ path: string; mtimeMs: number; size: number }> = [];
  for (const t of await readdir(at)) for (const f of await saved(join(at, t))) {
    const path = join(at, t, f), s = await stat(path).catch(() => null);
    if (s) files.push({ path, mtimeMs: s.mtimeMs, size: s.size });
  }
  let room = max;
  for (const f of files.sort((a, b) => b.mtimeMs - a.mtimeMs)) {
    room -= f.size;
    if (room < 0 || now - f.mtimeMs > KEEP_DAYS * 86_400_000) await rm(f.path, { force: true }).catch(() => undefined);
  }
  // A folder that still holds something stays.
  for (const t of await readdir(at)) await rmdir(join(at, t)).catch(() => undefined);
}

/** A saved call as the page shows it. */
export function sentView(s: Sent) {
  const parts = partsOf(s), sent = parts.reduce((n, p) => n + p.tokens, 0), opened = s.opened.map((o) => ({ what: String(o.what), kind: o.kind, tokens: Number(o.tokens) || 0, times: Number(o.times) || 1 })).sort((a, b) => b.tokens - a.tokens);
  return {
    at: s.at, name: s.name, job: s.job, model: s.model, resumed: s.resumed, why: s.resumed ? whyAgain(s.prompt) : null, text: s.prompt, parts, sent, opened,
    weighted: s.use?.weighted ?? null, turns: s.use?.turns ?? 0, start: s.use?.start ?? 0,
    cost: costParts({ use: s.use, model: s.model, resumed: s.resumed, sent, opened: opened.reduce((n, x) => n + x.tokens, 0) }),
  };
}
