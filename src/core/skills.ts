import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

/**
 * Skills: folders with a SKILL.md (a name, a description, then instructions), as Claude Code and Codex
 * use them. You pick which skills each agent or team member has; ai-connectors puts the picked skills'
 * instructions into that agent's prompt, so it works the same on either CLI.
 */
export interface Skill {
  name: string;
  description: string;
  /** Where it was found, as you'd say it: "your Claude Code skills", "this project's Codex skills". */
  from: string;
  path: string;
  /** Its SKILL.md's length in characters: about four to a token, loaded each time an agent that has it starts. */
  size?: number;
  /** The name Claude Code knows it by (plugin skills as plugin:skill), or null when Claude Code doesn't look where it is. */
  claudeName?: string | null;
}

const MAX_SKILLS = 200;
/** Characters of one skill's instructions put into a prompt, and of all of them together. */
export const SKILL_BUDGET = 6000;
export const SKILLS_BUDGET = 16000;

export function skillDirs(repoDir: string, home = homedir()): Array<{ dir: string; from: string; claude?: boolean }> {
  return [
    { dir: join(repoDir, ".claude", "skills"), from: "this project's Claude Code skills", claude: true },
    { dir: join(repoDir, ".codex", "skills"), from: "this project's Codex skills" },
    { dir: join(repoDir, ".agents", "skills"), from: "this project's shared skills" },
    { dir: join(home, ".claude", "skills"), from: "your Claude Code skills", claude: true },
    { dir: join(home, ".codex", "skills"), from: "your Codex skills" },
    { dir: join(home, ".agents", "skills"), from: "your shared skills" },
    // Skills you added to your Claude account, kept here by Claude: one folder for each account.
    ...list(join(home, ".claude", "skills", "synced")).map((a) => ({ dir: join(home, ".claude", "skills", "synced", a), from: "the skills synced from your Claude account" })),
  ];
}

/** What is in a folder, without hidden files. Empty when it isn't there. */
function list(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => !n.startsWith(".")).sort();
  } catch {
    return [];
  }
}

/**
 * Skills that come with Claude Code plugins you installed, like superpowers:
 * ~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/skills. The newest version of each plugin counts.
 * Plugins from your Claude account are in ~/.claude/plugins/synced/<account>/<id>/skills, with their name inside.
 */
export function pluginSkillDirs(home = homedir()): Array<{ dir: string; from: string; plugin: string | null }> {
  const cache = join(home, ".claude", "plugins", "cache");
  const synced = join(home, ".claude", "plugins", "synced");
  const out: Array<{ dir: string; from: string; plugin: string | null }> = [];
  for (const market of list(cache)) {
    for (const plugin of list(join(cache, market))) {
      const versions = list(join(cache, market, plugin)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      const newest = versions.find((v) => existsSync(join(cache, market, plugin, v, "skills")));
      if (newest) out.push({ dir: join(cache, market, plugin, newest, "skills"), from: `your Claude Code plugin ${plugin}`, plugin });
      if (out.length >= 40) return out;
    }
  }
  for (const account of list(synced)) {
    for (const id of list(join(synced, account))) {
      const dir = join(synced, account, id, "skills");
      if (!existsSync(dir)) continue;
      const plugin = pluginName(join(synced, account, id));
      out.push({ dir, from: plugin ? `your Claude Code plugin ${plugin}` : "a plugin synced from your Claude account", plugin });
      if (out.length >= 40) return out;
    }
  }
  return out;
}

/** The name a plugin gives itself, or null when it can't be read. */
function pluginName(dir: string): string | null {
  try {
    const { name } = JSON.parse(readFileSync(join(dir, ".claude-plugin", "plugin.json"), "utf8")) as { name?: unknown };
    return typeof name === "string" && name ? name : null;
  } catch {
    return null;
  }
}

/** The folders with a SKILL.md in a folder. A plugin may sort its skills into folders of their own, so those are looked into too. */
function skillFolders(dir: string, deeper: number): string[] {
  return list(dir).flatMap((n) => {
    const path = join(dir, n);
    return existsSync(join(path, "SKILL.md")) ? [path] : deeper ? skillFolders(path, deeper - 1) : [];
  });
}

/** Every skill on this computer that the project can use. A name found twice keeps the project's own. */
export function findSkills(repoDir: string, home = homedir()): Skill[] {
  const seen = new Map<string, Skill>();
  const dirs: Array<{ dir: string; from: string; claude?: boolean; plugin?: string | null }> = [...skillDirs(repoDir, home), ...pluginSkillDirs(home)];
  for (const { dir, from, claude, plugin } of dirs) {
    for (const folder of skillFolders(dir, plugin === undefined ? 0 : 2)) {
      if (seen.size >= MAX_SKILLS) break;
      const path = join(folder, "SKILL.md");
      try {
        if (!statSync(path).isFile()) continue;
      } catch {
        continue;
      }
      const text = readFileSync(path, "utf8");
      const meta = readMeta(text);
      const name = meta.name || basename(folder);
      const claudeName = plugin ? `${plugin}:${name}` : claude ? name : null;
      if (!seen.has(name)) seen.set(name, { name, description: meta.description, from, path, size: text.length, claudeName });
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function readMeta(text: string): { name: string; description: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const field = (k: string) => {
    const line = m?.[1]?.split(/\r?\n/).find((l) => l.startsWith(`${k}:`));
    return line ? line.slice(k.length + 1).trim().replace(/^["']|["']$/g, "") : "";
  };
  return { name: field("name"), description: field("description").slice(0, 300) };
}

/** The picked skills' instructions for a prompt, within the budget. Skills that aren't found are named as missing. */
export function skillsForPrompt(
  picked: string[],
  all: Skill[],
  caps: { each: number; total: number } = { each: SKILL_BUDGET, total: SKILLS_BUDGET },
): { skills: Array<{ name: string; description: string; body: string }>; missing: string[] } {
  const out: Array<{ name: string; description: string; body: string }> = [];
  const missing: string[] = [];
  let left = caps.total;
  for (const name of picked) {
    const skill = all.find((s) => s.name === name);
    if (!skill || !existsSync(skill.path)) {
      missing.push(name);
      continue;
    }
    let body = readFileSync(skill.path, "utf8").replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
    const cap = Math.min(caps.each, left);
    const whole = `When the work fits this skill, read all of ${skill.path} before you start.`;
    if (cap <= 200) body = `(Too long to include here. ${whole})`;
    else if (body.length > cap) body = `${body.slice(0, cap)}\n…(the rest is in the file. ${whole})`;
    left -= body.length;
    out.push({ name: skill.name, description: skill.description, body });
  }
  return { skills: out, missing };
}
