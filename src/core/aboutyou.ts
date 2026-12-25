// What the team learned about you: how you like work done, in every project. It is kept beside your keys, in your
// home folder, so it never lands in a project, a vault, AGENTS.md or git. An AI only offers a line; you keep it.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { keysFile } from "./keys.js";
import { riskyText } from "./safety.js";

/** rule: it came from a fix you asked for, on this ticket of the project at this path, and you pick where it holds. */
const FromFix = z.object({ ticket: z.string().nullable(), path: z.string() });
export type FromFix = z.infer<typeof FromFix>;
const Line = z.object({ text: z.string(), project: z.string().default(""), at: z.string().default(""), rule: FromFix.optional() });
export type AboutLine = z.infer<typeof Line>;
const About = z.object({ lines: z.array(Line).default([]), waiting: z.array(Line).default([]), refused: z.array(z.string()).default([]) });
type About = z.infer<typeof About>;

/** A lesson that starts with this is about the person, not the project. */
export const ABOUT_MARK = /^you:\s*/i;
/** One that starts with this is a rule from a fix the person asked for. */
export const RULE_MARK = /^rule:\s*/i;
/** Every line goes with every step, so together they stay near 250 tokens. */
export const MAX_LINE = 200;
const MAX_LINES = 20, MAX_CHARS = 900, MAX_WAITING = 10, MAX_REFUSED = 200;

export const aboutFile = (): string => join(dirname(keysFile()), "about-you.json");

const SAID_SECRET = /\b(?:password|passcode|pin)\s*(?:is|[:=])\s*\S|\b(?:api[-_ ]?key|token|secret)\s*[:=]\s*\S/i;
const holdsSecret = (text: string) => !!riskyText(text) || SAID_SECRET.test(text);
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
const LONG_NUMBER = /\d(?:[\s().-]*\d){6,}/;

/** Whether an AI's line may go into any memory: not one that holds a key, a password, an email address, a phone number or a long number. */
export function mayLearn(text: string): boolean {
  return !holdsSecret(text) && !EMAIL.test(text) && !LONG_NUMBER.test(text.replace(DATE, ""));
}

/** Stops a line you wrote or changed yourself when it holds a key or a password. */
export function refuseSecret(text: string): void {
  if (holdsSecret(text)) throw new Error("That looks like it holds a key or a password. Leave it out.");
}

const words = (t: string) => new Set(t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));
/** The same thing in nearly the same words. */
export function alike(a: string, b: string): boolean {
  const x = words(a), y = words(b), both = [...x].filter((w) => y.has(w)).length;
  return both > 0 && both / (x.size + y.size - both) >= 0.6;
}
const clean = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > MAX_LINE ? t.slice(0, MAX_LINE - 1) + "…" : t;
};

export class AboutYou {
  constructor(private readonly file = aboutFile()) {}

  all(): About {
    try {
      return About.parse(JSON.parse(readFileSync(this.file, "utf8")));
    } catch (err) {
      // Not there yet, or broken. A broken one is put aside, so the next save doesn't wipe what it held.
      if (existsSync(this.file) && (err as NodeJS.ErrnoException).code !== "ENOENT") renameSync(this.file, `${this.file}.broken`);
      return About.parse({});
    }
  }

  private save(a: About): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(a, null, 2) + "\n", { mode: 0o600 });
    renameSync(temp, this.file);
  }

  /** An AI's line about you: it waits for you, unless you already have it, refused it, or it holds something private. */
  offer(text: string, project: string, rule?: FromFix): void {
    const t = clean(text), a = this.all();
    if (!t || !mayLearn(t) || a.waiting.length >= MAX_WAITING) return;
    if ([...a.lines, ...a.waiting].some((l) => alike(l.text, t)) || a.refused.some((r) => alike(r, t))) return;
    a.waiting.push({ text: t, project, at: new Date().toISOString(), ...(rule ? { rule } : {}) });
    this.save(a);
  }

  /** A waiting rule was kept in its project, so it waits no more. */
  settled(text: string): void {
    const a = this.all();
    this.save({ ...a, waiting: a.waiting.filter((l) => l.text !== text) });
  }

  keep(text: string): void {
    const a = this.all(), line = a.waiting.find((l) => l.text === text);
    if (line) this.put(a, line);
  }

  /** A line you write yourself. */
  add(text: string): void {
    const t = clean(text), a = this.all();
    if (!t) throw new Error("Write the line first.");
    refuseSecret(t);
    if (!a.lines.some((l) => l.text === t)) this.put(a, { text: t, project: "", at: new Date().toISOString() });
  }

  private put(a: About, line: AboutLine): void {
    if (a.lines.length >= MAX_LINES) throw new Error(`You have ${MAX_LINES} lines, the most it keeps. Remove one first.`);
    if (a.lines.reduce((n, l) => n + l.text.length, line.text.length) > MAX_CHARS) throw new Error("This list is full: all of it goes with every step. Remove or shorten a line first.");
    this.save({ ...a, lines: [...a.lines, line], waiting: a.waiting.filter((l) => l.text !== line.text) });
  }

  refuse(text: string): void {
    const a = this.all();
    this.save({ ...a, waiting: a.waiting.filter((l) => l.text !== text), refused: [...a.refused, text].slice(-MAX_REFUSED) });
  }

  remove(text: string): void {
    const a = this.all();
    // An AI that sees the same habit again doesn't bring back what you took out.
    this.save({ ...a, lines: a.lines.filter((l) => l.text !== text), refused: [...a.refused, text].slice(-MAX_REFUSED) });
  }

  /** Changes the list line by line. What you take out isn't offered again, and what comes back may be. */
  edit(change: (lines: string[]) => string[]): void {
    const a = this.all(), texts = change(a.lines.map((l) => l.text)), was = new Map(a.lines.map((l) => [l.text, l]));
    if (texts.length > a.lines.length && (texts.length > MAX_LINES || texts.join("").length > MAX_CHARS)) throw new Error(`The list about you is full, at ${MAX_LINES} lines or ${MAX_CHARS} letters. Remove one first.`);
    const gone = a.lines.map((l) => l.text).filter((t) => !texts.includes(t));
    this.save({ ...a, lines: texts.map((text) => was.get(text) ?? { text, project: "", at: new Date().toISOString() }), refused: [...a.refused.filter((r) => !texts.includes(r)), ...gone].slice(-MAX_REFUSED) });
  }

  forPrompt(): string {
    const { lines } = this.all();
    return lines.length ? ["### About the person, in every project", ...lines.map((l) => `- ${l.text}`)].join("\n") : "";
  }
}
