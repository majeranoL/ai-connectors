import { labelOf } from "./agents.js";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Brain } from "./brain.js";
import { inTurn, readShared, writeAtomic } from "./files.js";
import type { MessageKind } from "./router.js";
import type { AgentName } from "./schemas.js";
import { STATE_DIR } from "./store.js";
import type { TokenUse } from "./tokens.js";

export interface Turn {
  at: string;
  from: "you" | "ai";
  text: string;
  /** For the assistant's turns: who did the work, what kind it was, and the run behind it. */
  agent?: AgentName;
  reviewer?: AgentName | null;
  /** With a team: the members who did the work and checked it. */
  name?: string | null;
  reviewerName?: string | null;
  /** memory: the message was saved to shared memory, with no run. */
  kind?: MessageKind | "memory";
  run?: string;
  /** Why the router picked that agent. */
  reason?: string;
  /** done, or why it didn't finish (paused, failed, stopped). */
  status?: string;
  /** The reply is a plan that waits for your yes. */
  waits?: "plan";
  /** The pictures you sent with it, like "T-12/1.png". They are gone once the ticket closes. */
  pictures?: string[];
  /** The ticket this message became, or was added to. */
  ticket?: string;
  /** The app's own answer to a short reply like "thanks". It shows above the ticket's card, where other lines give way to the card. */
  aside?: boolean;
  /** The CLI session that wrote it and what it had cost and used, so the next question can go on in it. */
  session?: { ids: Partial<Record<string, string>>; usd?: Record<string, number>; use?: Record<string, TokenUse> };
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  turns: Turn[];
}

const ID = /^[0-9]{8}-[0-9]{6}-[a-f0-9]{6}$/;
const MAX_TURN_CHARS = 2000;
const MAX_CONTEXT_CHARS = 12_000;

function stamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

function titleOf(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 60 ? t.slice(0, 57).trimEnd() + "..." : t || "New conversation";
}

/** One conversation file per chat, in .ai-connectors/chat, with a readable copy in the brain. */
export class ConversationStore {
  constructor(readonly repoDir: string) {}

  get dir(): string {
    return join(this.repoDir, STATE_DIR, "chat");
  }

  create(firstMessage: string, now = new Date()): Conversation {
    const id = `${stamp(now)}-${createHash("sha256").update(firstMessage + now.toISOString() + Math.random()).digest("hex").slice(0, 6)}`;
    return { id, title: titleOf(firstMessage), createdAt: now.toISOString(), updatedAt: now.toISOString(), turns: [] };
  }

  async load(id: string): Promise<Conversation> {
    if (!ID.test(id)) throw new Error(`"${id}" isn't a conversation id.`);
    const path = join(this.dir, `${id}.json`);
    if (!existsSync(path)) throw new Error(`No conversation called "${id}".`);
    return JSON.parse(await readShared(path)) as Conversation;
  }

  async save(c: Conversation): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeAtomic(join(this.dir, `${c.id}.json`), JSON.stringify(c, null, 2) + "\n");
  }

  /** Add turns to a conversation as it is on disk now: a ticket's turn can land while an answer is being written. */
  add(c: Conversation, turns: Turn[]): Promise<void> {
    return inTurn(join(this.dir, c.id), async () => {
      const now = await this.load(c.id).catch(() => c);
      now.turns.push(...turns);
      now.updatedAt = turns.at(-1)?.at ?? now.updatedAt;
      await this.save(now);
      Object.assign(c, now);
    });
  }

  /** All conversations, newest activity first. */
  async list(): Promise<Array<Pick<Conversation, "id" | "title" | "updatedAt"> & { turns: number }>> {
    if (!existsSync(this.dir)) return [];
    const out = [];
    for (const f of await readdir(this.dir)) {
      if (!f.endsWith(".json")) continue;
      try {
        const c = JSON.parse(await readFile(join(this.dir, f), "utf8")) as Conversation;
        out.push({ id: c.id, title: c.title, updatedAt: c.updatedAt, turns: c.turns.length });
      } catch {
        // half-written; skip
      }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async latest(): Promise<Conversation | null> {
    const first = (await this.list())[0];
    return first ? this.load(first.id) : null;
  }
}

/** The conversation so far, as the next agent sees it: the newest turns that fit, oldest first. */
export function renderContext(c: Conversation, maxTurns: number): string {
  const lines: string[] = [];
  let size = 0;
  const turns = maxTurns > 0 ? c.turns.slice(-maxTurns) : [];
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]!;
    let text = t.text.trim();
    if (text.length > MAX_TURN_CHARS) text = text.slice(0, MAX_TURN_CHARS) + " …(cut)";
    const who = t.from === "you" ? "Person" : `ai-connectors (written by ${labelOf(t.agent ?? "claude")})`;
    const line = `${who}: ${text}`;
    if (size + line.length > MAX_CONTEXT_CHARS) break;
    lines.unshift(line);
    size += line.length;
  }
  return lines.join("\n\n");
}

/** Keep a readable copy of each conversation in the brain, next to the memory and the runs. */
export async function writeConversationNote(brain: Brain, c: Conversation): Promise<void> {
  const dir = join(brain.baseDir, "Conversations");
  await mkdir(dir, { recursive: true });
  const body = [
    "---",
    "tags: [ai-office, conversation]",
    `created: ${c.createdAt}`,
    "---",
    `# ${c.title.replace(/\n/g, " ")}`,
    "",
    ...c.turns.flatMap((t) => {
      const who = t.from === "you" ? "**You**" : `**ai-connectors** _(${labelOf(t.agent ?? "claude")}${t.reviewer ? `, checked by ${labelOf(t.reviewer)}` : ""})_`;
      return [`${who} · ${t.at.slice(0, 16).replace("T", " ")}`, "", t.text.trim(), ""];
    }),
  ].join("\n");
  await writeFile(join(dir, `${c.id}.md`), body);
}
