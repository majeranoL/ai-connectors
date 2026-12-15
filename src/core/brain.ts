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

  async writeStep(
    state: RunState,
    role: Role,
    report: WorkReport | ReviewReport,
  ): Promise<void> {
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
