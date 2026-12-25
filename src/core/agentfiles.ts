import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import type { Brain } from "./brain.js";
import { inTurn } from "./files.js";
import { stripSource } from "./memory.js";

/**
 * Claude Code reads CLAUDE.md and Codex reads AGENTS.md at the start of every session,
 * including sessions you open yourself without ai-connectors. Keeping a copy of the shared
 * memory in those files is what lets both tools share one memory all the time, not just in runs.
 *
 * ai-connectors owns only the part between the markers below; everything else in the file is yours.
 */
export const START = "<!-- ai-connectors:memory start -->";
export const END = "<!-- ai-connectors:memory end -->";
const NOTES_BUDGET = 6000;

export interface SyncResult {
  /** Files that were created or changed. */
  changed: string[];
  /** Files that already had the current memory. */
  unchanged: string[];
}

/** Where the brain lives, as a path an agent working in the repo can follow. */
function brainPath(repoDir: string, brain: Brain): string {
  const rel = relative(repoDir, brain.baseDir);
  if (rel && !rel.startsWith("..") && !isAbsolute(rel)) return rel.split("\\").join("/");
  const home = homedir();
  const inHome = brain.baseDir.startsWith(home + sep) || brain.baseDir.startsWith(home + "/");
  return inHome ? "~" + brain.baseDir.slice(home.length).split("\\").join("/") : brain.baseDir;
}

export async function memoryBlock(repoDir: string, brain: Brain): Promise<string> {
  const where = brainPath(repoDir, brain);
  const notes = await brain.memoryNotes(NOTES_BUDGET);
  const lines = [
    START,
    "## Shared memory (kept up to date by ai-connectors)",
    "",
    `Claude Code and Codex share one memory for this project. It lives in \`${where}\` (an Obsidian folder), and this section is a copy of it.`,
    "Change the notes there, or with `ai-connectors memory`, not here: this section is rewritten when the memory changes.",
    "",
    "- Follow the notes below unless the task says otherwise.",
    `- Past decisions are in \`${where}/Decisions.md\`, and earlier tasks are in \`${where}/Runs\`.`,
    '- When you learn something the other agent should know next time (a project rule, a gotcha, a command that works), save it with `ai-connectors memory add "<one line>" --from claude` (or `--from codex`).',
    `  If that command isn't available, add a line to \`${where}/Memory/Lessons.md\` instead.`,
    "",
    notes.trim() ? notes : "_No notes yet._",
    END,
  ];
  return lines.join("\n");
}

/** Put the block in place of an old one, or at the end of the file. */
export function upsertBlock(text: string, block: string): string {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start >= 0 && end > start) return text.slice(0, start) + block + text.slice(end + END.length);
  const base = text.replace(/\s*$/, "");
  return base ? `${base}\n\n${block}\n` : `${block}\n`;
}

function importsAgents(claudeMd: string): boolean {
  return /^@(\.\/)?AGENTS\.md\s*$/m.test(claudeMd);
}

/**
 * Write the shared memory into AGENTS.md, and into CLAUDE.md too unless CLAUDE.md already
 * imports AGENTS.md (then Claude Code reads the copy through the import).
 */
export function syncAgentFiles(repoDir: string, brain: Brain): Promise<SyncResult> {
  // Every office's run does this when it ends, so one at a time: each copy then holds the newest memory.
  return inTurn(join(repoDir, "AGENTS.md"), () => syncNow(repoDir, brain));
}

async function syncNow(repoDir: string, brain: Brain): Promise<SyncResult> {
  const block = await memoryBlock(repoDir, brain);
  const result: SyncResult = { changed: [], unchanged: [] };
  const agentsPath = join(repoDir, "AGENTS.md");
  const claudePath = join(repoDir, "CLAUDE.md");

  const write = async (path: string, name: string, before: string) => {
    const after = upsertBlock(before, block);
    if (after === before) result.unchanged.push(name);
    else {
      await writeFile(path, after);
      result.changed.push(name);
    }
  };

  await write(agentsPath, "AGENTS.md", existsSync(agentsPath) ? await readFile(agentsPath, "utf8") : "");
  if (!existsSync(claudePath)) {
    await writeFile(claudePath, "@AGENTS.md\n");
    result.changed.push("CLAUDE.md");
  } else {
    const claude = await readFile(claudePath, "utf8");
    if (!importsAgents(claude)) await write(claudePath, "CLAUDE.md", claude);
  }
  return result;
}

/**
 * The memory for a prompt without the notes the session reads by itself from an older copy, so no rule goes out twice.
 * rules: the project's rules now. One that was taken out since is named, as the older copy still has it.
 */
export function withoutRead(memory: string, read: { rules: string[]; all: string[] }, rules: string[], file: string): string {
  if (!read.all.length) return memory;
  const has = new Set(read.all), old = read.rules.filter((r) => !rules.includes(r));
  const rest = memory.split(/\n\n(?=### )/).flatMap((part) => {
    const lines = part.split("\n"), left = lines.filter((l) => !/^\s*[-*]\s/.test(l) || !has.has(stripSource(l)));
    return left.length === lines.length ? [part] : left.some((l) => /^\s*[-*]\s/.test(l)) ? [left.join("\n")] : [];
  });
  return [
    `The team's memory notes are in ${file} in this folder, which you've already read. Follow them, and the newer ones below.${old.length ? " These rules in it no longer hold:" : ""}`,
    ...old.map((r) => `- ${r}`),
  ].join("\n") + (rest.length ? `\n\n${rest.join("\n\n")}` : "");
}

/** The memory block in a file, or null when it has none. */
function blockIn(text: string): string | null {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  return start >= 0 && end > start ? text.slice(start, end + END.length) : null;
}

/** The copy of the memory that a session in `cwd` reads by itself: Claude Code from CLAUDE.md, Codex from AGENTS.md. */
async function blockRead(cwd: string, reads: "claude" | "codex"): Promise<string | null> {
  if (reads === "claude") {
    const text = await readFile(join(cwd, "CLAUDE.md"), "utf8").catch(() => null);
    if (text === null) return null;
    if (!importsAgents(text)) return blockIn(text);
  }
  return blockIn(await readFile(join(cwd, "AGENTS.md"), "utf8").catch(() => ""));
}

/** The notes in that copy, one line each and as plain text, also when it is older than the memory. */
export async function linesRead(cwd: string, reads: "claude" | "codex"): Promise<{ rules: string[]; all: string[] }> {
  // A copy that was cut short ends in half a line.
  const notes = ((await blockRead(cwd, reads)) ?? "").replace(/[^\n]*\n…\(more in the brain\)/, "").split(/^### /m).slice(1);
  const lines = (part: string) => part.split("\n").slice(1).filter((l) => /^\s*[-*]\s+\S/.test(l)).map(stripSource);
  return { rules: notes.filter((n) => n.startsWith("Conventions")).flatMap(lines), all: notes.flatMap(lines) };
}

/**
 * True when the instructions file an agent reads by itself in `cwd` (CLAUDE.md for Claude Code,
 * AGENTS.md for Codex) already holds today's whole memory, so a prompt needn't carry the notes again.
 * A branch copy made before the memory last changed, or notes too long to copy whole, say false.
 */
export async function agentFilesCurrent(cwd: string, repoDir: string, brain: Brain, reads: "claude" | "codex"): Promise<boolean> {
  try {
    const notes = await brain.memoryNotes(NOTES_BUDGET);
    if (notes.endsWith("(more in the brain)")) return false;
    return (await blockRead(cwd, reads)) === (await memoryBlock(repoDir, brain));
  } catch {
    return false;
  }
}
