import { appendFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { renderBatonMarkdown, renderFinding } from "./baton.js";
import {
  describeDisagreement,
  describeEdit,
  disagreements,
  OUTSIDE,
  queryWords,
  searchText,
  undoText,
  type Disagreement,
  type HitKind,
  type MemoryChange,
  type MemoryLine,
  type SearchHit,
} from "./memory.js";
import { ABOUT_MARK, AboutYou, mayLearn, RULE_MARK } from "./aboutyou.js";
import { inTurn } from "./files.js";
import { ticketOfRun } from "./tickets.js";
import { withoutAlso, wordScores } from "./find.js";
import { agentSettings, type BrainSettings, type Recipe } from "./recipe.js";
import { labelOf, toolName } from "./agents.js";
import { agentsUsed } from "./solo.js";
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
 *     Team.md                   who works here: each agent or member, its model, roles, skills and what it does
 *     Runs/<run>/Baton.md       the current baton for a run
 *     Runs/<run>/Plan.md        the plan, once there is one
 *     Runs/<run>/Steps/*.md     one note per step, linked from the baton
 *     .history/memory.jsonl     every change to Memory, so a bad lesson can be undone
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
      await writeNew(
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
      await writeNew(
        lessons,
        note(
          { tags: ["ai-office", "memory"] },
          "# Lessons\n\nThings Claude and Codex learned in this project and saved for next time. Edit or delete any line.\n\n",
        ),
      );
    }
    const decisions = join(this.baseDir, "Decisions.md");
    if (!existsSync(decisions)) {
      await writeNew(
        decisions,
        note({ tags: ["ai-office", "decisions"] }, "# Decisions\n\nDecisions the agents made, newest last.\n\n"),
      );
    }
  }

  /**
   * Shared memory for prompts: your Memory notes, then the newest agent decisions.
   * With focus (token saving), rules stay whole but other notes keep only the lines that share
   * words with the focus text, and fewer decisions come along. With notes: false, the Memory notes
   * are left out (the agent reads the same notes in AGENTS.md or CLAUDE.md), and only the decisions
   * and any notes that disagree come along.
   *
   * When it all doesn't fit the budget, the rules (Conventions) stay whole and the oldest lines of the
   * other notes go first, so the newest lessons are never the ones cut.
   */
  async readMemory(opts: { focus?: string; notes?: boolean; budget?: number } = {}): Promise<string> {
    const budget = opts.budget ?? this.settings.memoryBudget;
    if (budget <= 0) return "";
    const parts: Array<{ title: string; head: string[]; lines: string[]; keep: boolean }> = [];
    const memDir = join(this.baseDir, "Memory");
    const focus = opts.focus;
    if (opts.notes !== false && existsSync(memDir)) {
      const files = (await readdir(memDir)).filter((f) => f.endsWith(".md")).sort();
      for (const f of files) {
        let body = stripFrontmatter(await readFile(join(memDir, f), "utf8")).trim();
        if (focus && f !== CONVENTIONS_FILE) {
          const notes = body.split("\n").filter((l) => /^\s*[-*]\s+\S/.test(l)), scores = wordScores(notes, focus);
          body = notes.filter((_, i) => scores[i]! > 0).join("\n");
        }
        if (!body) continue;
        const all = body.split("\n").map(withoutAlso);
        // Bullet lines are the notes themselves; the rest (headings, a sentence on what the file is for) stays at the top.
        const firstBullet = all.findIndex((l) => /^\s*[-*]\s/.test(l));
        const head = firstBullet < 0 ? all : all.slice(0, firstBullet);
        const lines = firstBullet < 0 ? [] : all.slice(firstBullet);
        parts.push({ title: `### ${f.replace(/\.md$/, "")}`, head, lines, keep: f === CONVENTIONS_FILE });
      }
    }
    const decisionsPath = join(this.baseDir, "Decisions.md");
    if (existsSync(decisionsPath)) {
      const lines = (await readFile(decisionsPath, "utf8")).split("\n").filter((l) => l.startsWith("- "));
      const recent = lines.slice(focus ? -10 : -30);
      if (recent.length) parts.push({ title: "### Recent decisions", head: [], lines: recent, keep: false });
    }
    const clash = await this.disagreements();
    if (clash.length) {
      parts.push({
        title: "### Notes that may disagree",
        head: ["If one of these matters for your step, say so in your report instead of quietly picking one."],
        lines: clash.map((d) => `- ${describeDisagreement(d)}`),
        keep: true,
      });
    }
    const render = () =>
      parts
        .map((p) => [p.title, ...p.head, ...p.lines].join("\n").trimEnd())
        .filter((t) => t.split("\n").length > 1)
        .join("\n\n");
    let text = render();
    let dropped = 0;
    // Take the oldest line from the longest note that may lose lines, until it fits.
    // Room for the line that says some were left out.
    const room = text.length > budget ? budget - 80 : budget;
    while (text.length > room) {
      const longest = parts.filter((p) => !p.keep && p.lines.length > 1).sort((a, b) => b.lines.join("\n").length - a.lines.join("\n").length)[0];
      if (!longest) break;
      longest.lines.shift();
      dropped += 1;
      text = render();
    }
    if (dropped) text += `\n\n(${dropped} older line${dropped === 1 ? "" : "s"} left out to fit; they're still in the brain.)`;
    return text.length > budget ? text.slice(0, budget) + "\n…(memory cut to fit)" : text;
  }

  /** How much room the Memory notes take in a prompt, against the budget, for the Memory page. */
  async memorySize(): Promise<{ chars: number; budget: number }> {
    return { chars: (await this.readMemory({ budget: Number.MAX_SAFE_INTEGER })).length, budget: this.settings.memoryBudget };
  }

  /** Writes the step's note, its decisions and its lessons. Returns the lessons that were new. */
  async writeStep(
    state: RunState,
    role: Role,
    report: WorkReport | ReviewReport,
    who?: string,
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
    // A lesson goes to every later task, so one from an outsider's words stays out.
    if (state.outside || !this.settings.learn) return [];
    // A rule comes only from a fix you asked for, one at a time, and waits for you. After any other step, a line that calls itself one is a plain lesson.
    const said = (report.lessons ?? []).map((l) => l.trim()), rule = state.corrected ? said.find((l) => RULE_MARK.test(l)) : undefined;
    if (rule) new AboutYou().offer(rule.replace(RULE_MARK, ""), basename(state.repoDir), { ticket: ticketOfRun(state), path: state.repoDir });
    const rest = said.filter((l) => !state.corrected || !RULE_MARK.test(l)).map((l) => l.replace(RULE_MARK, ""));
    const [yours, lessons] = [true, false].map((you) => rest.filter((l) => ABOUT_MARK.test(l) === you)) as [string[], string[]];
    for (const l of yours) new AboutYou().offer(l.trim().replace(ABOUT_MARK, ""), basename(state.repoDir));
    return this.saveLines("lesson", lessons.filter(mayLearn), `${who ?? b.agent}, ${this.link(`Runs/${state.id}/Baton`, state.id)}`, who ?? b.agent);
  }

  /** Add one thing you did that belongs to no single run (like pushing to GitHub) to Decisions.md. */
  async logNote(text: string): Promise<void> {
    await this.ensure();
    const line = text.replace(/\s+/g, " ").trim();
    if (line) await appendFile(join(this.baseDir, "Decisions.md"), `- ${line} (you)\n`);
  }

  /** Add one decision you made about a run (approving its plan, keeping or throwing away its changes) to Decisions.md. */
  async logDecision(state: Pick<RunState, "id">, text: string): Promise<void> {
    await this.ensure();
    const line = text.replace(/\s+/g, " ").trim();
    if (!line) return;
    await appendFile(join(this.baseDir, "Decisions.md"), `- ${line} (you, ${this.link(`Runs/${state.id}/Baton`, state.id)})\n`);
  }

  /** Save a lesson (to Memory/Lessons.md) or a rule (to Memory/Conventions.md). Returns the lines that were new. */
  async remember(kind: "lesson" | "rule", text: string, from: string, at: Date = new Date()): Promise<string[]> {
    return this.saveLines(kind, [text], `${from}, ${at.toISOString().slice(0, 10)}`, from);
  }

  /** How many rules the project has. All of them go with every step. */
  async rules(): Promise<number> {
    return (await this.ruleLines()).length;
  }

  /** The project's rules, one line each, as the note has them. */
  async ruleLines(): Promise<string[]> {
    const text = await readFile(join(this.baseDir, "Memory", CONVENTIONS_FILE), "utf8").catch(() => "");
    return stripFrontmatter(text).replace(PLACEHOLDER, "").split("\n").filter((l) => /^\s*[-*]\s+\S/.test(l));
  }

  /** Changes to the Memory folder go one at a time, so offices that learn something together keep both lines. */
  private changing<T>(work: () => Promise<T>): Promise<T> {
    return inTurn(join(this.baseDir, "Memory"), work);
  }

  private saveLines(kind: "lesson" | "rule", texts: string[], source: string, who: string): Promise<string[]> {
    return this.changing(() => this.saveLinesNow(kind, texts, source, who));
  }

  private async saveLinesNow(kind: "lesson" | "rule", texts: string[], source: string, who: string): Promise<string[]> {
    const clean = [...new Set(texts.map(cleanLine).filter((t): t is string => !!t))].slice(0, MAX_LESSONS_PER_STEP);
    if (!clean.length) return [];
    await this.ensure();
    const name = kind === "rule" ? CONVENTIONS_FILE : LESSONS_FILE;
    const file = join(this.baseDir, "Memory", name);
    const existing = (await readFile(file, "utf8")).toLowerCase();
    const fresh = clean.filter((t) => !existing.includes(`- ${withoutAlso(t).toLowerCase()}`));
    let body = await readFile(file, "utf8");
    // A lesson learned again counts as new: when the memory outgrows a prompt, the oldest lines go first.
    const again = kind === "lesson" ? body.split("\n").filter((l) => clean.some((t) => l.toLowerCase().startsWith(`- ${withoutAlso(t).toLowerCase()} (`))) : [];
    if (again.length) body = [...body.trimEnd().split("\n").filter((l) => !again.includes(l)), ...again, ""].join("\n");
    if (!fresh.length) {
      if (again.length) await this.writeMemoryNow(name, body, who, `Learned again: "${clean[0]}"`);
      return [];
    }
    // Drop the starter placeholder once there's a real line.
    const kept = body.replace(PLACEHOLDER, "");
    const lines = fresh.map((t) => `- ${t} (${source})`).join("\n") + "\n";
    const what =
      fresh.length === 1 ? `Added a ${kind}: "${fresh[0]}"` : `Added ${fresh.length} ${kind}s: ${fresh.map((t) => `"${t}"`).join("; ")}`;
    await this.writeMemoryNow(name, (kept.endsWith("\n") ? kept : kept + "\n") + lines, who, what);
    return fresh;
  }

  // ---------- history and undo ----------

  private get historyFile(): string {
    return join(this.baseDir, ".history", "memory.jsonl");
  }

  /** Every recorded change to the Memory folder, oldest first. */
  async changes(): Promise<MemoryChange[]> {
    if (!existsSync(this.historyFile)) return [];
    const out: MemoryChange[] = [];
    for (const line of (await readFile(this.historyFile, "utf8")).split("\n")) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line) as MemoryChange);
      } catch {
        // A half-written line from a crash; skip it.
      }
    }
    return out;
  }

  /** The newest changes first, without the file contents. */
  async history(limit = 50): Promise<(Omit<MemoryChange, "before" | "after"> & { undone: boolean; canUndo: boolean })[]> {
    const all = await this.changes();
    const undone = new Set(all.filter((c) => c.undoOf != null).map((c) => c.undoOf));
    return all
      .slice()
      .reverse()
      .slice(0, limit)
      .map(({ before: _b, after: _a, ...c }) => ({ ...c, undone: undone.has(c.id), canUndo: !undone.has(c.id) }));
  }

  private async record(change: Omit<MemoryChange, "id" | "at">, at = new Date()): Promise<MemoryChange> {
    const all = await this.changes();
    const id = (all.length ? all[all.length - 1]!.id : 0) + 1;
    const full: MemoryChange = { id, at: at.toISOString(), ...change };
    await mkdir(join(this.baseDir, ".history"), { recursive: true });
    const kept = [...all, full].slice(-MAX_HISTORY);
    if (kept.length < all.length + 1) await writeFile(this.historyFile, kept.map((c) => JSON.stringify(c)).join("\n") + "\n");
    else await appendFile(this.historyFile, JSON.stringify(full) + "\n");
    return full;
  }

  /**
   * Writes (or, with null, removes) a file in the Memory folder and records who changed what.
   * If the file was edited elsewhere since our last record, like in Obsidian, that edit is
   * recorded first so it can be undone on its own.
   */
  writeMemoryFile(name: string, text: string | null, who: string, what?: string, undoOf?: number): Promise<MemoryChange | null> {
    return this.changing(() => this.writeMemoryNow(name, text, who, what, undoOf));
  }

  /**
   * Saves a note a person edited. `base` is the note as it read when they opened it: lines the agents added
   * since then are kept at the end, so a long edit can't wipe a lesson nobody has seen.
   */
  saveMemoryEdit(name: string, text: string, base: string | null): Promise<{ change: MemoryChange | null; text: string; added: number }> {
    return this.changing(async () => {
      const path = join(this.baseDir, "Memory", name);
      const current = existsSync(path) ? await readFile(path, "utf8") : null;
      let added: string[] = [];
      if (base != null && current != null && current !== base) {
        const known = new Set([...base.split(/\r?\n/), ...text.split(/\r?\n/)]);
        added = current.split(/\r?\n/).filter((l) => l.trim() && !known.has(l));
      }
      const out = text.replace(/\n*$/, "\n") + added.map((l) => l + "\n").join("");
      return { change: await this.writeMemoryNow(name, out, "you"), text: out, added: added.length };
    });
  }

  /** Changes one note line by line, in one go with whatever else writes to it. */
  editLines(name: string, change: (lines: string[]) => string[], who: string, what: string): Promise<MemoryChange | null> {
    return this.changing(async () => {
      const text = await readFile(join(this.baseDir, "Memory", name), "utf8").catch(() => "");
      return this.writeMemoryNow(name, change(text.split("\n")).join("\n"), who, what);
    });
  }

  private async writeMemoryNow(name: string, text: string | null, who: string, what?: string, undoOf?: number): Promise<MemoryChange | null> {
    const path = join(this.baseDir, "Memory", name);
    const current = existsSync(path) ? await readFile(path, "utf8") : null;
    if (current === text) return null;
    const last = [...(await this.changes())].reverse().find((c) => c.file === name);
    if (last && last.after !== current) {
      await this.record({ file: name, who: OUTSIDE, what: describeEdit(name, last.after, current), before: last.after, after: current });
    }
    await mkdir(join(this.baseDir, "Memory"), { recursive: true });
    if (text == null) await rm(path, { force: true });
    else await writeFile(path, text);
    return this.record({
      file: name,
      who,
      what: what ?? describeEdit(name, current, text),
      before: current,
      after: text,
      ...(undoOf != null ? { undoOf } : {}),
    });
  }

  /** Takes back one change, keeping any edits made since. The undo is itself a change you can undo. */
  undo(id: number, who = "you"): Promise<MemoryChange> {
    return this.changing(() => this.undoNow(id, who));
  }

  private async undoNow(id: number, who: string): Promise<MemoryChange> {
    const all = await this.changes();
    const change = all.find((c) => c.id === id);
    if (!change) throw new Error(`There's no memory change #${id}. Run "ai-connectors memory history" to see them.`);
    if (all.some((c) => c.undoOf === id)) throw new Error(`Change #${id} was already undone.`);
    const path = join(this.baseDir, "Memory", change.file);
    const current = existsSync(path) ? await readFile(path, "utf8") : null;
    const text = undoText(change, current);
    if (text === undefined) throw new Error(`Nothing to undo: later edits already took back change #${id}.`);
    if (text === current) throw new Error(`Nothing to undo: ${change.file} already reads as it did before change #${id}.`);
    const done = await this.writeMemoryNow(change.file, text, who, `Undid #${id}: ${change.what}`, id);
    if (!done) throw new Error(`Nothing to undo for change #${id}.`);
    return done;
  }

  // ---------- search and disagreements ----------

  /** Lines across the brain holding every word of the query: memory first, then decisions, runs and chats. */
  async search(query: string, limit = 30): Promise<{ hits: SearchHit[]; total: number }> {
    const words = queryWords(query);
    if (!words.length) return { hits: [], total: 0 };
    const found: (SearchHit & { score: number })[] = [];
    const scan = async (rel: string, kind: HitKind) => {
      const path = join(this.baseDir, ...rel.split("/"));
      if (!existsSync(path)) return;
      found.push(...searchText(rel, kind, await readFile(path, "utf8"), words));
    };
    for (const f of await mdFiles(join(this.baseDir, "Memory"))) await scan(`Memory/${f}`, "memory");
    await scan("Decisions.md", "decision");
    const runs = join(this.baseDir, "Runs");
    if (existsSync(runs)) {
      for (const run of (await readdir(runs, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
        await scan(`Runs/${run}/Plan.md`, "run");
        for (const f of await mdFiles(join(runs, run, "Steps"))) await scan(`Runs/${run}/Steps/${f}`, "run");
      }
    }
    for (const f of await mdFiles(join(this.baseDir, "Conversations"))) await scan(`Conversations/${f}`, "conversation");
    if (!found.length) {
      // No line has every word, so the notes that fit best, best first.
      const notes = await this.memoryLines(true), scores = wordScores(notes.map((n) => n.text), query);
      found.push(...notes.map((n, i) => ({ file: `Memory/${n.file}`, line: n.line, text: n.text.replace(/^[-*]\s+/, ""), kind: "memory" as const, score: scores[i]! })).filter((h) => h.score > 0));
    }
    found.sort((a, b) => b.score - a.score);
    return { hits: found.slice(0, limit).map(({ score: _s, ...h }) => h), total: found.length };
  }

  /** The list lines of every Memory note, with the other words saved for finding them when asked. */
  async memoryLines(also = false): Promise<(MemoryLine & { line: number })[]> {
    const out: (MemoryLine & { line: number })[] = [];
    for (const f of await mdFiles(join(this.baseDir, "Memory"))) {
      const all = await readFile(join(this.baseDir, "Memory", f), "utf8"), body = stripFrontmatter(all).split("\n"), skipped = all.split("\n").length - body.length;
      body.forEach((l, i) => {
        if (/^\s*[-*]\s+\S/.test(l) && !PLACEHOLDER.test(l + "\n")) out.push({ file: f, text: also ? l.trim() : withoutAlso(l.trim()), line: skipped + i + 1 });
      });
    }
    return out;
  }

  /** Memory lines where one says to use something and another says not to. */
  async disagreements(): Promise<Disagreement[]> {
    return disagreements(await this.memoryLines());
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
        .map((l) => withoutAlso(l).replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2"))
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

  /** Team.md: each agent or team member, its model and roles, the skills it was given and what it does, in your words. */
  async writeTeam(recipe: Recipe): Promise<void> {
    const cell = (v: string) => v.replace(/\|/g, "/").replace(/\r?\n/g, " ");
    const rows: string[] = [];
    if (recipe.team) {
      for (const m of recipe.team.members) {
        rows.push(`| ${cell(m.title ? `${m.name} (${m.title})` : m.name)} | ${toolName(m.cli)} | ${cell(m.model ?? "default")} | ${[...m.roles, ...(m.git ? ["handles git"] : [])].join(", ") || "none"} | ${cell(m.skills.join(", ") || "none")} | ${cell(m.about ?? "")} |`);
      }
    } else {
      for (const agent of agentsUsed(recipe)) {
        const a = agentSettings(recipe, agent);
        const does = recipe.phases.filter((p) => p.author === agent || p.reviewer === agent).map((p) => `${p.author === agent ? "does" : "reviews"} ${p.name}`);
        rows.push(`| ${labelOf(agent)} | ${toolName(agent)} | ${cell(a.model ?? "default")} | ${[...does, ...(a.git ? ["handles git"] : [])].join(", ") || "none"} | ${cell(a.skills.join(", ") || "none")} | ${cell(a.about ?? "")} |`);
      }
    }
    const body = [
      "# Team",
      "",
      recipe.team && !recipe.team.members.length
        ? "No AI agents yet, only this shared brain. Add each agent on the Team page with its own name, job, skills and the AI that runs it."
        : recipe.team
        ? "Who works on this project. Each member gets its skills and its \"what it does\" in its instructions before every step."
        : "Claude and Codex share the work. Each gets its skills and its \"what it does\" in its instructions before every step.",
      "Change these on the Team page (Claude and Codex have their own boxes there while the team is off). Whoever handles git writes the commit message when you keep changes; pushing to GitHub waits for your press every time.",
      "",
      "| Who | CLI | Model | Roles | Skills | What it does |",
      "| --- | --- | --- | --- | --- | --- |",
      ...rows,
      "",
    ].join("\n");
    await mkdir(this.baseDir, { recursive: true });
    await writeFile(join(this.baseDir, "Team.md"), note({ tags: ["ai-office", "team"] }, body));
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
      `Shared memory lives in ${this.link("Memory/Conventions", "Memory")}; agent decisions collect in ${this.link("Decisions")}; who does what is in ${this.link("Team")}.`,
      "",
      "| Run | Status | Phase | Last agent | Steps |",
      "| --- | --- | --- | --- | --- |",
      ...rows,
      "",
    ].join("\n");
    await writeFile(join(this.baseDir, "Office.md"), note({ tags: ["ai-office", "dashboard"] }, body));
  }
}

/** Write a starter file unless it's there: another office may have just made it, and added to it. */
async function writeNew(path: string, text: string): Promise<void> {
  await writeFile(path, text, { flag: "wx" }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EEXIST") throw err;
  });
}

export const LESSONS_FILE = "Lessons.md";

export const CONVENTIONS_FILE = "Conventions.md";
const MAX_LESSONS_PER_STEP = 5;
const MAX_HISTORY = 200;
const PLACEHOLDER = /^- \(add your first convention here\)\n?/m;

/** One line, no list marker, at most 300 characters. */
function cleanLine(text: string): string | null {
  const t = text.replace(/\s+/g, " ").trim().replace(/^[-*]\s+/, "").trim();
  if (!t) return null;
  return t.length > 300 ? t.slice(0, 299) + "…" : t;
}

async function mdFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return (await readdir(dir)).filter((f) => f.endsWith(".md")).sort();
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
