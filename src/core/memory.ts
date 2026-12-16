// Helpers for the shared memory: the history of changes (with undo), search, and spotting notes
// that disagree. The Brain class does the file work; these are the pure parts, kept apart so
// they're easy to test.

/** One change to a file in the brain's Memory folder. */
export interface MemoryChange {
  id: number;
  at: string;
  /** Memory file name, like "Lessons.md". */
  file: string;
  /** Who made it: "you", "claude", "codex", a team member's name, or "an edit outside ai-connectors". */
  who: string;
  /** One line saying what changed, like 'Added a lesson: "Use pnpm"'. */
  what: string;
  /** The file before the change, or null if the change created it. */
  before: string | null;
  /** The file after the change, or null if the change removed it. */
  after: string | null;
  /** Set when this change undid another one. */
  undoOf?: number;
}

/** Who made changes we only noticed afterwards, like an edit in Obsidian. */
export const OUTSIDE = "an edit outside ai-connectors";

/** Lines of a note, without the trailing empty line a final newline leaves. */
function lines(text: string | null): string[] {
  if (text == null || text === "") return [];
  const out = text.split("\n");
  if (out[out.length - 1] === "") out.pop();
  return out;
}

/** Lines in `a` that aren't in `b`, counting repeats. */
function minus(a: string[], b: string[]): string[] {
  const left = new Map<string, number>();
  for (const l of b) left.set(l, (left.get(l) ?? 0) + 1);
  const out: string[] = [];
  for (const l of a) {
    const n = left.get(l) ?? 0;
    if (n > 0) left.set(l, n - 1);
    else out.push(l);
  }
  return out;
}

/**
 * What a file should hold to undo `change`, given what it holds now. When nothing has touched the
 * file since, that's simply the old text. Otherwise the change's own lines are taken back out (and
 * any it removed put back) while later edits stay. Returns null when there's nothing left to undo.
 */
export function undoText(change: MemoryChange, current: string | null): string | null | undefined {
  if (current === change.after) return change.before;
  if (current == null) return undefined;
  const before = lines(change.before);
  const after = lines(change.after);
  const added = minus(after, before);
  const removed = minus(before, after);
  const out = lines(current);
  let changed = false;
  for (const l of added) {
    const i = out.lastIndexOf(l);
    if (i >= 0 && l.trim()) {
      out.splice(i, 1);
      changed = true;
    }
  }
  for (const l of removed) {
    if (!l.trim() || out.includes(l)) continue;
    // Put it back after the line it used to follow, or at the end.
    const at = before.indexOf(l);
    const prev = at > 0 ? out.indexOf(before[at - 1]!) : -1;
    if (prev >= 0) out.splice(prev + 1, 0, l);
    else out.push(l);
    changed = true;
  }
  if (!changed) return undefined;
  return out.join("\n") + "\n";
}

/** A short description of a whole-file change, for the history. */
export function describeEdit(file: string, before: string | null, after: string | null): string {
  const name = file.replace(/\.md$/, "");
  if (before == null) return `Created ${name}`;
  if (after == null) return `Removed ${name}`;
  const added = minus(lines(after), lines(before)).filter((l) => l.trim());
  const removed = minus(lines(before), lines(after)).filter((l) => l.trim());
  const parts: string[] = [];
  if (added.length) parts.push(`added ${added.length} line${added.length === 1 ? "" : "s"}`);
  if (removed.length) parts.push(`removed ${removed.length} line${removed.length === 1 ? "" : "s"}`);
  return `Edited ${name}${parts.length ? ` (${parts.join(", ")})` : ""}`;
}

// ---------- search ----------

export type HitKind = "memory" | "decision" | "run" | "conversation";

export interface SearchHit {
  /** Path inside the brain folder, with forward slashes. */
  file: string;
  /** 1-based line number in the file. */
  line: number;
  text: string;
  kind: HitKind;
}

const KIND_WEIGHT: Record<HitKind, number> = { memory: 4, decision: 3, run: 1, conversation: 1 };

/** Words to look for: lower case, split on spaces, quotes kept together. */
export function queryWords(query: string): string[] {
  const out: string[] = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(query.toLowerCase()))) {
    const w = (m[1] ?? m[2] ?? "").trim();
    if (w) out.push(w);
  }
  return out;
}

/** Lines of one note that hold every word, best first. Frontmatter is skipped but counted. */
export function searchText(file: string, kind: HitKind, text: string, words: string[]): (SearchHit & { score: number })[] {
  if (!words.length) return [];
  const all = text.split("\n");
  let start = 0;
  if (all[0] === "---") {
    const end = all.indexOf("---", 1);
    if (end > 0) start = end + 1;
  }
  const hits: (SearchHit & { score: number })[] = [];
  const phrase = words.join(" ");
  for (let i = start; i < all.length; i++) {
    const raw = all[i]!.trim();
    if (!raw) continue;
    const low = raw.toLowerCase();
    if (!words.every((w) => low.includes(w))) continue;
    const shown = raw.replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2");
    hits.push({
      file,
      line: i + 1,
      text: shown.length > 240 ? shown.slice(0, 239) + "…" : shown,
      kind,
      score: KIND_WEIGHT[kind] + (words.length > 1 && low.includes(phrase) ? 2 : 0) + (raw.startsWith("#") ? 1 : 0),
    });
  }
  return hits;
}

// ---------- notes that disagree ----------

export interface MemoryLine {
  file: string;
  text: string;
}

export interface Disagreement {
  /** The tool, library or habit both lines talk about. */
  about: string;
  /** The line that says to use or do it. */
  yes: MemoryLine;
  /** The line that says not to. */
  no: MemoryLine;
}

const STOP = new Set([
  "the", "a", "an", "it", "its", "this", "that", "these", "those", "them", "any", "some", "our", "your", "my",
  "to", "for", "in", "on", "with", "and", "or", "of", "more", "less", "be", "is", "are", "we", "you", "i", "all",
  "always", "only", "just", "also", "so", "as", "at", "by", "from", "when", "if", "then", "there", "here", "use",
]);
const TERM = /[a-z0-9@][a-z0-9@._/+#-]*/g;

/** The first real word of `rest`: the thing a "use" or "don't use" is about. */
function subject(rest: string): string | null {
  for (const m of rest.toLowerCase().matchAll(TERM)) {
    const w = m[0].replace(/[._/-]+$/, "");
    if (w.length < 2 || STOP.has(w)) continue;
    return w;
  }
  return null;
}

/** What a line says yes or no to, like "Use pnpm, not npm" → yes pnpm, no npm. */
export function stances(text: string): { yes: string[]; no: string[] } {
  const t = text.replace(/[`*"]/g, " ").replace(/\s+\([^()]*\)\s*$/, "").toLowerCase();
  const yes = new Set<string>();
  const no = new Set<string>();
  const take = (set: Set<string>, rest: string) => {
    const w = subject(rest.split(/[,;.(!?]| - | instead | rather /)[0] ?? "");
    if (w) set.add(w);
  };
  for (const m of t.matchAll(/\b(?:don'?t|do not|never|avoid|stop using|no longer use|shouldn'?t)\s+(?:use\s+|using\s+|run\s+|add\s+|call\s+)?(.*)/g)) take(no, m[1] ?? "");
  for (const m of t.matchAll(/,\s*not\s+(.*)/g)) take(no, m[1] ?? "");
  for (const m of t.matchAll(/\b(?:instead of|rather than)\s+(.*)/g)) take(no, m[1] ?? "");
  for (const m of t.matchAll(/\bprefer\s+\S+\s+(?:over|to)\s+(.*)/g)) take(no, m[1] ?? "");
  for (const m of t.matchAll(/(?<!(?:don'?t|do not|never|no longer|not|shouldn'?t|avoid)\s+)\b(?:use|prefer|switch to|always run|run)\s+(.*)/g)) take(yes, m[1] ?? "");
  for (const w of no) yes.delete(w);
  return { yes: [...yes], no: [...no] };
}

/** Pairs of memory lines where one says to use something and another says not to. */
export function disagreements(notes: MemoryLine[], max = 10): Disagreement[] {
  const read = notes.map((n) => ({ n, s: stances(n.text) }));
  const out: Disagreement[] = [];
  const seen = new Set<string>();
  for (const a of read) {
    for (const about of a.s.yes) {
      for (const b of read) {
        if (a === b || !b.s.no.includes(about)) continue;
        const key = `${about}\n${a.n.file}\n${a.n.text}\n${b.n.file}\n${b.n.text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ about, yes: a.n, no: b.n });
        if (out.length >= max) return out;
      }
    }
  }
  return out;
}

/** One readable line for a disagreement. */
export function describeDisagreement(d: Disagreement): string {
  const where = (l: MemoryLine) => l.file.replace(/\.md$/, "");
  return `About ${d.about}: "${stripSource(d.yes.text)}" (${where(d.yes)}) and "${stripSource(d.no.text)}" (${where(d.no)}).`;
}

/** A memory line without its list marker and the "(who, date)" the brain adds at the end. */
export function stripSource(text: string): string {
  return text
    .replace(/^\s*-\s+/, "")
    .replace(/\s*\((?:you|claude|codex|[^()]*?),\s*(?:\d{4}-\d{2}-\d{2}|\[\[[^\]]*\]\])\)\s*$/, "")
    .replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2")
    .trim();
}
