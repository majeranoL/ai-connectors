// Your rules, kept short: every session reads them all, so one said twice costs tokens each time, and two that clash
// leave the AI guessing. The app compares their words for nothing. A look at their meaning asks an AI, on your press.
// Either way it only points: you settle each pair, and no AI writes a rule.
import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { AboutYou, alike, refuseSecret } from "./aboutyou.js";
import type { Brain } from "./brain.js";
import { CONVENTIONS_FILE, LESSONS_FILE, stripFrontmatter } from "./brain.js";
import { withoutAlso } from "./find.js";
import { inTurn, readShared, writeAtomic } from "./files.js";
import { disagreements, stripSource } from "./memory.js";
import { jsonSchemaFor } from "./schemas.js";
import { localDir, STATE_DIR } from "./store.js";

/** project: the project's rules. you: About you, for every project. settings: pm.rules in the project's settings file. lesson: what the team learned, which a session gets only when it fits the work. */
export const PLACES = ["project", "you", "settings", "lesson"] as const;
export type Place = (typeof PLACES)[number];

export interface RuleLine {
  where: Place;
  /** The line as it is kept. */
  raw: string;
  /** The same without its list mark and who said it when. */
  text: string;
}

export interface RulePair {
  key: string;
  kind: "same" | "clash";
  a: RuleLine;
  b: RuleLine;
  /** Why the AI named it. Left out when the app found it by its words. */
  why?: string;
}

const MAX_PAIRS = 10;
const NOT = /\b(?:not|never|no|don'?t|doesn'?t|avoid|without|stop|skip)\b/i;
const id = (texts: string[]) => createHash("sha256").update(JSON.stringify(texts)).digest("hex").slice(0, 16);
const keyOf = (a: RuleLine, b: RuleLine) => id([a.text, b.text].sort());

/** Rules that say nearly the same, and ones where one says to do what the other says not to. Two lessons are left alone: they don't go with every session. */
export function rulePairs(lines: readonly RuleLine[], fine: readonly string[] = []): RulePair[] {
  const out = new Map<string, RulePair>();
  const add = (kind: RulePair["kind"], a: RuleLine, b: RuleLine) => {
    if (a.where === "lesson" && b.where === "lesson") return;
    // A lesson never comes first: "Keep the first" keeps your rule.
    const [x, y] = a.where === "lesson" ? [b, a] : [a, b], key = keyOf(x, y);
    if (!fine.includes(key) && !out.has(key)) out.set(key, { key, kind, a: x, b: y });
  };
  for (const d of disagreements(lines.map((l, i) => ({ file: String(i), text: l.text })), 50)) {
    const [i, j] = [Number(d.yes.file), Number(d.no.file)].sort((x, y) => x - y);
    add("clash", lines[i!]!, lines[j!]!);
  }
  lines.forEach((a, i) => {
    for (const b of lines.slice(i + 1)) {
      if (!alike(a.text, b.text)) continue;
      const kind = NOT.test(a.text) === NOT.test(b.text) ? "same" : "clash";
      if (kind === "clash" || (a.where !== "lesson" && b.where !== "lesson")) add(kind, a, b);
    }
  });
  return [...out.values()].slice(0, MAX_PAIRS);
}

// ---- The look at their meaning ----------------------------------------------------------------

const Meaning = z.object({ pairs: z.array(z.object({ first: z.number().int(), second: z.number().int(), kind: z.enum(["same", "clash"]), why: z.string() })) });
export const MEANING_SCHEMA = jsonSchemaFor(Meaning);

export function meaningPrompt(lines: readonly RuleLine[]): string {
  return [
    "These are the rules a person gave the AI that writes their code. Find pairs that say the same thing in other words, and pairs that can't both be followed. The list is all you need: open no file.",
    "Name a pair only when you are sure. Two rules about the same topic are fine when both can be followed. For each pair give the two numbers, the kind (same or clash), and why in one short sentence of plain words. Suggest no new wording. An empty list is a good answer.",
    "",
    "<rules>",
    ...lines.map((l, i) => `${i + 1}. ${l.text}`),
    "</rules>",
  ].join("\n");
}

const Found = z.object({ key: z.string(), kind: z.enum(["same", "clash"]), a: z.string(), b: z.string(), why: z.string() });

/** The pairs an AI named, or null when its answer doesn't fit. */
export function readMeaning(lines: readonly RuleLine[], output: unknown): Array<z.infer<typeof Found>> | null {
  const got = Meaning.safeParse(output);
  if (!got.success) return null;
  return got.data.pairs.flatMap((p) => {
    const a = lines[p.first - 1], b = lines[p.second - 1];
    return a && b && a !== b ? [{ key: keyOf(a, b), kind: p.kind, a: a.text, b: b.text, why: p.why.replace(/\s+/g, " ").trim().slice(0, 200) }] : [];
  });
}

// ---- What is kept, and settling a pair --------------------------------------------------------

const Step = z.object({ where: z.enum(PLACES), at: z.number().int(), gone: z.string().nullable(), put: z.string().nullable() });
const Kept = z.object({
  /** Pairs you said are both right. */
  fine: z.array(z.string()).default([]),
  /** What the last press changed, so it can be taken back. */
  last: z.object({ steps: z.array(Step), saved: z.number() }).nullable().default(null),
  /** The last look at their meaning. of: the rules it saw. */
  look: z.object({ at: z.string(), of: z.string(), pairs: z.array(Found) }).nullable().default(null),
});
type Kept = z.infer<typeof Kept>;

const lineTokens = (text: string) => Math.ceil(text.length / 4);

export class RuleBook {
  /** settings: how pm.rules is read and saved. */
  constructor(
    private readonly repo: string,
    private readonly brain: Brain,
    private readonly settings: { read(): Promise<string>; save(text: string): Promise<void> },
  ) {}

  private get file(): string {
    return join(this.repo, STATE_DIR, "local", "rules.json");
  }

  private async kept(): Promise<Kept> {
    try {
      return Kept.parse(JSON.parse(await readShared(this.file)));
    } catch {
      return Kept.parse({}); // none yet, or not a file of ours
    }
  }

  private change(edit: (k: Kept) => void): Promise<void> {
    return inTurn(this.file, async () => {
      const k = await this.kept();
      edit(k);
      await mkdir(await localDir(this.repo), { recursive: true });
      await writeAtomic(this.file, JSON.stringify(k, null, 1) + "\n");
    });
  }

  /** Your rules, those of the project first, then the lessons. */
  async lines(): Promise<RuleLine[]> {
    const lessons = stripFrontmatter(await readFile(join(this.brain.baseDir, "Memory", LESSONS_FILE), "utf8").catch(() => "")).split("\n").filter((l) => /^\s*[-*]\s+\S/.test(l));
    const of = (where: Place, raws: string[]) => raws.map((raw) => ({ where, raw, text: stripSource(raw) }));
    return [
      ...of("project", await this.brain.ruleLines()),
      ...of("you", new AboutYou().all().lines.map((l) => l.text)),
      ...of("settings", (await this.settings.read()).split("\n").filter((l) => l.trim())),
      ...of("lesson", lessons),
    ].filter((l) => l.text);
  }

  async view() {
    const lines = await this.lines(), kept = await this.kept(), rules = lines.filter((l) => l.where !== "lesson");
    const pairs = rulePairs(lines, kept.fine);
    for (const f of kept.look?.pairs ?? []) {
      const a = rules.find((l) => l.text === f.a), b = rules.find((l) => l.text === f.b && l !== a);
      if (a && b && !kept.fine.includes(f.key) && !pairs.some((p) => p.key === f.key)) pairs.push({ key: f.key, kind: f.kind, a, b, why: f.why });
    }
    return {
      list: rules,
      lessons: lines.filter((l) => l.where === "lesson").map((l) => ({ ...l, text: stripSource(withoutAlso(l.raw)) })),
      n: rules.length,
      tokens: rules.reduce((n, l) => n + lineTokens(l.text), 0),
      pairs,
      undo: kept.last ? { saved: kept.last.saved, where: kept.last.steps[0]?.where } : null,
      look: kept.look && { at: kept.look.at, fresh: kept.look.of === id(rules.map((l) => l.text)) },
    };
  }

  /** The rules an AI looks at, and nothing else. */
  async forLook(): Promise<RuleLine[]> {
    return (await this.lines()).filter((l) => l.where !== "lesson");
  }

  saveLook(lines: readonly RuleLine[], pairs: Array<z.infer<typeof Found>>): Promise<void> {
    return this.change((k) => (k.look = { at: new Date().toISOString(), of: id(lines.map((l) => l.text)), pairs }));
  }

  /** Your press on a pair. write: your own line goes in the first one's place. */
  async settle(key: string, how: "first" | "second" | "write" | "both", text = ""): Promise<void> {
    const pair = (await this.view()).pairs.find((p) => p.key === key);
    if (!pair) throw new Error("Those rules changed since. Look again.");
    if (how === "both") return this.change((k) => (k.fine = [...k.fine.filter((x) => x !== key), key].slice(-500)));
    const line = text.replace(/\s+/g, " ").trim();
    if (how === "write") {
      if (!line) throw new Error("Write the line first.");
      if (line.length > 200) throw new Error("Keep it to 200 letters: every session reads it.");
      refuseSecret(line);
    }
    const { a, b } = pair, steps: Array<z.infer<typeof Step>> = [];
    // The line that comes in goes first: when it can't be saved, nothing is lost.
    if (how === "write") steps.push(await this.swap(a.where, a.raw, line));
    const cost = (l: RuleLine) => (l.where === "lesson" ? 0 : lineTokens(l.text));
    const saved = how === "first" ? cost(b) : how === "second" ? cost(a) : cost(a) + cost(b) - lineTokens(line);
    // Saved after each one, so Undo also works when the second can't be changed.
    if (steps.length) await this.change((k) => (k.last = { steps: [...steps], saved: 0 }));
    if (how !== "write" || b.text !== line) {
      const out = how === "second" ? a : b;
      steps.push(await this.swap(out.where, out.raw, null));
    }
    await this.change((k) => (k.last = { steps, saved }));
  }

  /** Takes one rule out. */
  async remove(where: Place, raw: string): Promise<void> {
    const step = await this.swap(where, raw, null);
    await this.change((k) => (k.last = { steps: [step], saved: where === "lesson" ? 0 : lineTokens(stripSource(raw)) }));
  }

  /** Takes back the last press, and leaves what changed since. */
  async undo(): Promise<void> {
    const { last } = await this.kept();
    if (!last) throw new Error("There is nothing to undo.");
    for (const s of [...last.steps].reverse()) {
      await this.edit(s.where, (lines) => {
        const at = s.put === null ? -1 : lines.indexOf(s.put);
        const rest = at < 0 ? lines : [...lines.slice(0, at), ...lines.slice(at + 1)];
        if (s.gone === null || rest.includes(s.gone)) return rest;
        const to = Math.min(at < 0 ? s.at : at, rest.length);
        return [...rest.slice(0, to), s.gone, ...rest.slice(to)];
      }, "Took back a change of the rules");
    }
    await this.change((k) => (k.last = null));
  }

  private async swap(where: Place, raw: string, next: string | null): Promise<z.infer<typeof Step>> {
    let at = -1;
    const put = next === null ? null : where === "project" || where === "lesson" ? `- ${next} (you, ${new Date().toISOString().slice(0, 10)})` : next;
    await this.edit(where, (lines) => {
      at = lines.indexOf(raw);
      if (at < 0) throw new Error("That line changed since. Look again.");
      return [...lines.slice(0, at), ...(put === null ? [] : [put]), ...lines.slice(at + 1)];
    }, next === null ? `Removed "${stripSource(raw)}"` : `Changed "${stripSource(raw)}" to "${next}"`);
    return { where, at, gone: raw, put };
  }

  private async edit(where: Place, change: (lines: string[]) => string[], what: string): Promise<void> {
    if (where === "you") new AboutYou().edit(change);
    else if (where === "settings") await this.settings.save(change((await this.settings.read()).split("\n")).join("\n"));
    else await this.brain.editLines(where === "project" ? CONVENTIONS_FILE : LESSONS_FILE, change, "you", what);
  }
}
