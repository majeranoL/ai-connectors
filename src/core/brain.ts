import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { renderBatonMarkdown, renderFinding } from "./baton.js";
import type { BrainSettings } from "./recipe.js";
import type { ReviewReport, Role, WorkReport } from "./schemas.js";
import { STATE_DIR, type RunState } from "./store.js";

/**
 * The shared brain: an Obsidian vault (or any folder of Markdown notes).
 *
 *   <vault>/<folder>/
 *     Office.md                 dashboard of every run
 *     Memory/*.md               notes you write; every agent reads them before each step
 *     Memory/Lessons.md         lessons the agents (or you) saved for next time
 *     Decisions.md              decisions the agents made, across runs; agents read the latest
 *     Runs/<run>/Baton.md       the current baton for a run
 *     Runs/<run>/Plan.md        the plan, once there is one
 *     Runs/<run>/Steps/*.md     one note per step, linked from the baton
 *
 * Notes use YAML frontmatter and [[wikilinks]] so Obsidian's graph and search work on them.
 */
export class Brain {
  readonly vaultDir: string;
  readonly baseDir: string;
  readonly folder: string;

  constructor(repoDir: string, private readonly settings: BrainSettings) {
    this.vaultDir = resolveVault(repoDir, settings.vault);
    this.folder = settings.folder.replace(/^\/+|\/+$/g, "");
    this.baseDir = join(this.vaultDir, this.folder);
  }

  /** A vault-relative wikilink target, so links work wherever the note lives. */
  link(path: string, label?: string): string {
    const target = `${this.folder}/${path}`.replace(/\.md$/, "");
    return label ? `[[${target}|${label}]]` : `[[${target}]]`;
  }

  async ensure(): Promise<void> {
    await mkdir(join(this.baseDir, "Memory"), { recursive: true });
    await mkdir(join(this.baseDir, "Runs"), { recursive: true });
    const conventions = join(this.baseDir, "Memory", "Conventions.md");
    if (!existsSync(conventions)) {
      await writeFile(
        conventions,
        note(
          { tags: ["ai-office", "memory"] },
          "# Conventions\n\nEverything in this Memory folder is read by Claude and Codex before every step.\n" +
            "Write down how you like things done: code style, libraries to use or avoid, how to run tests.\n\n" +
            "- (add your first convention here)\n",
        ),
      );
    }
    const lessons = join(this.baseDir, "Memory", LESSONS_FILE);
    if (!existsSync(lessons)) {
      await writeFile(
        lessons,
        note(
          { tags: ["ai-office", "memory"] },
          "# Lessons\n\nThings Claude and Codex learned in this project and saved for next time. Edit or delete any line.\n\n",
        ),
      );
    }
    const decisions = join(this.baseDir, "Decisions.md");
    if (!existsSync(decisions)) {
      await writeFile(
        decisions,
        note({ tags: ["ai-office", "decisions"] }, "# Decisions\n\nDecisions the agents made, newest last.\n\n"),
      );
    }
  }

  /** Shared memory for prompts: your Memory notes, then the newest agent decisions. */
  async readMemory(): Promise<string> {
    const budget = this.settings.memoryBudget;
    if (budget <= 0) return "";
    const parts: string[] = [];
    const memDir = join(this.baseDir, "Memory");
    if (existsSync(memDir)) {
      const files = (await readdir(memDir)).filter((f) => f.endsWith(".md")).sort();
      for (const f of files) {
        const body = stripFrontmatter(await readFile(join(memDir, f), "utf8")).trim();
        if (body) parts.push(`### ${f.replace(/\.md$/, "")}\n${body}`);
      }
    }
    const decisionsPath = join(this.baseDir, "Decisions.md");
    if (existsSync(decisionsPath)) {
      const lines = (await readFile(decisionsPath, "utf8")).split("\n").filter((l) => l.startsWith("- "));
      if (lines.length) parts.push(`### Recent decisions\n${lines.slice(-30).join("\n")}`);
    }
    const text = parts.join("\n\n");
    return text.length > budget ? text.slice(0, budget) + "\n…(memory cut to fit)" : text;
  }

  /** Writes the step's note, its decisions and its lessons. Returns the lessons that were new. */
  async writeStep(
    state: RunState,
    role: Role,
    report: WorkReport | ReviewReport,
  ): Promise<string[]> {
    const b = state.baton;
    const stepsDir = join(this.baseDir, "Runs", state.id, "Steps");
    await mkdir(stepsDir, { recursive: true });
    const name = `${String(b.step).padStart(2, "0")} ${b.phase} ${role} (${b.agent}).md`;
    const body: string[] = [`# ${b.phase} ${role} by ${b.agent}`, "", `Part of ${this.link(`Runs/${state.id}/Baton`, state.task)}.`, ""];
    body.push("## Summary", report.summary, "");
    if ("findings" in report) {
      body.push("## Findings", report.findings.length ? report.findings.map((f) => `- ${renderFinding(f)}`).join("\n") : "_None._", "");
    } else {
      if (report.decisions.length) body.push("## Decisions", ...report.decisions.map((d) => `- ${d}`), "");
      if (report.filesChanged.length) body.push("## Files changed", ...report.filesChanged.map((f) => `- \`${f}\``), "");
      body.push("## Next", report.next, "");
    }
    await writeFile(
      join(stepsDir, name),
      note({ run: state.id, step: b.step, phase: b.phase, role, agent: b.agent, round: b.round, tags: ["ai-office", "step", b.agent] }, body.join("\n")),
    );

    if (!("findings" in report) && report.decisions.length) {
      const lines = report.decisions.map((d) => `- ${d} (${b.agent}, ${this.link(`Runs/${state.id}/Baton`, state.id)})`);
      await appendFile(join(this.baseDir, "Decisions.md"), lines.join("\n") + "\n");
    }
    return this.saveLines("lesson", report.lessons ?? [], `${b.agent}, ${this.link(`Runs/${state.id}/Baton`, state.id)}`);
  }

  /** Save a lesson (to Memory/Lessons.md) or a rule (to Memory/Conventions.md). Returns the lines that were new. */
  async remember(kind: "lesson" | "rule", text: string, from: string, at: Date = new Date()): Promise<string[]> {
    return this.saveLines(kind, [text], `${from}, ${at.toISOString().slice(0, 10)}`);
  }

  private async saveLines(kind: "lesson" | "rule", texts: string[], source: string): Promise<string[]> {
    const clean = [...new Set(texts.map(cleanLine).filter((t): t is string => !!t))].slice(0, MAX_LESSONS_PER_STEP);
    if (!clean.length) return [];
    await this.ensure();
    const file = join(this.baseDir, "Memory", kind === "rule" ? CONVENTIONS_FILE : LESSONS_FILE);
    const existing = (await readFile(file, "utf8")).toLowerCase();
    const fresh = clean.filter((t) => !existing.includes(`- ${t.toLowerCase()}`));
    if (!fresh.length) return [];
    const body = await readFile(file, "utf8");
    // Drop the starter placeholder once there's a real line.
    const kept = body.replace(PLACEHOLDER, "");
    const lines = fresh.map((t) => `- ${t} (${source})`).join("\n") + "\n";
    await writeFile(file, (kept.endsWith("\n") ? kept : kept + "\n") + lines);
    return fresh;
  }

  /** The Memory notes alone (no decisions), for the copy kept in AGENTS.md. */
  async memoryNotes(budget: number): Promise<string> {
    const memDir = join(this.baseDir, "Memory");
    if (!existsSync(memDir)) return "";
    const parts: string[] = [];
    for (const f of (await readdir(memDir)).filter((f) => f.endsWith(".md")).sort()) {
      const body = stripFrontmatter(await readFile(join(memDir, f), "utf8"))
        .replace(PLACEHOLDER, "")
        .split("\n")
        .filter((l) => l.startsWith("- "))
        .map((l) => l.replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2"))
        .join("\n");
      if (body.trim()) parts.push(`### ${f.replace(/\.md$/, "")}\n${body}`);
    }
    const text = parts.join("\n\n");
    return text.length > budget ? text.slice(0, budget) + "\n…(more in the brain)" : text;
  }

  async writeRun(state: RunState): Promise<void> {
    const runDir = join(this.baseDir, "Runs", state.id);
    await mkdir(runDir, { recursive: true });
    const b = state.baton;
    const stepsDir = join(runDir, "Steps");
    const stepNotes = existsSync(stepsDir) ? (await readdir(stepsDir)).filter((f) => f.endsWith(".md")).sort() : [];
    const links = stepNotes.map((f) => `- ${this.link(`Runs/${state.id}/Steps/${f}`, f.replace(/\.md$/, ""))}`);
    const body =
      renderBatonMarkdown(b) +
      (b.plan ? `\nFull plan: ${this.link(`Runs/${state.id}/Plan`, "Plan")}\n` : "") +
      `\n## Step notes\n${links.length ? links.join("\n") : "_None yet._"}\n`;
    await writeFile(
      join(runDir, "Baton.md"),
      note(
        {
          run: state.id,
          task: state.task,
          status: state.status,
          phase: b.phase,
          agent: b.agent,
          step: b.step,
          updated: state.updatedAt,
          tags: ["ai-office", "baton", `status/${state.status}`],
        },
        body,
      ),
    );
    if (b.plan) {
      await writeFile(join(runDir, "Plan.md"), note({ run: state.id, tags: ["ai-office", "plan"] }, `# Plan: ${state.task}\n\n${b.plan}\n`));
    }
  }

  async writeOffice(runs: RunState[]): Promise<void> {
    const rows = runs.map((r) => {
      const cost = r.cost.claude.usd ? ` · $${r.cost.claude.usd.toFixed(2)} Claude` : "";
      return `| ${this.link(`Runs/${r.id}/Baton`, r.task.replace(/\|/g, "/"))} | ${r.status} | ${r.baton.phase} | ${r.baton.agent} | ${r.step}${cost} |`;
    });
    const body = [
      "# AI Office",
      "",
      "Every run Claude and Codex worked on. Open a baton to see what was decided and what is still open.",
      `Shared memory lives in ${this.link("Memory/Conventions", "Memory")}; agent decisions collect in ${this.link("Decisions")}.`,
      "",
      "| Run | Status | Phase | Last agent | Steps |",
      "| --- | --- | --- | --- | --- |",
      ...rows,
      "",
    ].join("\n");
    await writeFile(join(this.baseDir, "Office.md"), note({ tags: ["ai-office", "dashboard"] }, body));
  }
}

export const LESSONS_FILE = "Lessons.md";
export const CONVENTIONS_FILE = "Conventions.md";
const MAX_LESSONS_PER_STEP = 5;
const PLACEHOLDER = /^- \(add your first convention here\)\n?/m;

/** One line, no list marker, at most 300 characters. */
function cleanLine(text: string): string | null {
  const t = text.replace(/\s+/g, " ").trim().replace(/^[-*]\s+/, "").trim();
  if (!t) return null;
  return t.length > 300 ? t.slice(0, 299) + "…" : t;
}

export function resolveVault(repoDir: string, vault: string | null): string {
  if (!vault) return join(repoDir, STATE_DIR, "brain");
  const expanded = vault.startsWith("~") ? join(homedir(), vault.slice(1)) : vault;
  return isAbsolute(expanded) ? expanded : resolve(repoDir, expanded);
}

function note(frontmatter: Record<string, unknown>, body: string): string {
  return `---\n${stringifyYaml(frontmatter)}---\n\n${body}`;
}

export function stripFrontmatter(text: string): string {
  if (!text.startsWith("---")) return text;
  const end = text.indexOf("\n---", 3);
  if (end < 0) return text;
  const after = text.indexOf("\n", end + 4);
  return after < 0 ? "" : text.slice(after + 1);
}
