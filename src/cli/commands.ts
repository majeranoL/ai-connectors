import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ClaudeAdapter } from "../adapters/claude.js";
import { CodexAdapter } from "../adapters/codex.js";
import type { AgentAdapter } from "../adapters/types.js";
import { renderFinding } from "../core/baton.js";
import { Brain } from "../core/brain.js";
import { gitRoot, hasCommits } from "../core/git.js";
import { defaultRecipe, loadRecipe, RECIPE_FILE, recipeToYaml, type Recipe } from "../core/recipe.js";
import { Runner } from "../core/runner.js";
import { agentLabel } from "../core/prompts.js";
import type { AgentName } from "../core/schemas.js";
import { RunStore, STATE_DIR, type RunEvent, type RunState } from "../core/store.js";
import { computeUsage, describeUsage, usageBar, usageForRun, usageSettings, UsageStore } from "../core/usage.js";

export type Print = (line: string) => void;

export function makeAdapters(recipe: Recipe): Record<AgentName, AgentAdapter> {
  return {
    claude: new ClaudeAdapter({ settings: recipe.agents.claude }),
    codex: new CodexAdapter({ settings: recipe.agents.codex }),
  };
}

const NAME: Record<AgentName, string> = { claude: "Claude", codex: "Codex" };

export function describeEvent(e: RunEvent): string | null {
  switch (e.type) {
    case "run.started":
      return `Run ${e.run}`;
    case "run.resumed":
      return `Resuming ${e.run}`;
    case "step.started": {
      const doing = e.role === "review" ? "reviewing" : e.role === "fix" ? "fixing" : "working on";
      const what = e.part ? `"${e.part}" (${e.phase})` : e.phase;
      return `> ${agentLabel(e.agent, e.worker)} is ${doing} ${what}${e.round ? ` (round ${e.round})` : ""}...`;
    }
    case "step.finished": {
      const used = e.subagents ? ` (used ${e.subagents} subagent${e.subagents === 1 ? "" : "s"})` : "";
      const lines = [`  ${agentLabel(e.agent, e.worker)}: ${e.summary}${used}`];
      for (const f of e.findings ?? []) lines.push(`    - ${renderFinding(f).replace(/\*\*/g, "")}`);
      return lines.join("\n");
    }
    case "handoff":
      return `  baton: ${NAME[e.from]} -> ${NAME[e.to]} (${e.note})`;
    case "swap":
      return e.early
        ? `! ${NAME[e.from]} is close to its limit, so ${NAME[e.to]} takes this step. (${e.reason})`
        : `! ${NAME[e.from]} hit a usage limit; ${NAME[e.to]} takes over. (${e.reason})`;
    case "usage.warning":
      return `! ${NAME[e.agent]} has used ${e.percent}% of ${e.label.startsWith("your ") ? e.label : `its ${e.label}`}.`;
    case "retry":
      return `! ${agentLabel(e.agent, e.worker)}'s answer didn't match the format; asking once more.`;
    case "split":
      return `  ${NAME[e.agent]} splits ${e.phase} into ${e.parts.length} parts: ${e.parts.map((p) => `${agentLabel(e.agent, p.worker)} takes "${p.title}"`).join(", ")}`;
    case "helper.dropped":
      return `! ${agentLabel(e.agent, e.worker)} stopped (${e.reason}); its share goes back to ${NAME[e.agent]}.`;
    case "parts.merged":
      return e.left.length
        ? `  parts joined: ${e.applied.length} applied cleanly; ${NAME[e.agent]} joins the rest by hand (${e.left.map((t) => `"${t}"`).join(", ")}).`
        : `  parts joined: all ${e.applied.length} applied cleanly.`;
    case "run.finished":
      return e.status === "done" ? "Done." : `Run ${e.status}: ${e.reason ?? ""}`;
  }
}

export function describeRun(s: RunState): string {
  const phase = s.recipe.phases[s.phaseIndex];
  const lines = [
    `${s.id}`,
    `  task:    ${s.task}`,
    `  status:  ${s.status}${s.reason ? ` (${s.reason})` : ""}`,
    `  phase:   ${phase ? `${phase.name}, ${s.stage}${s.round ? `, round ${s.round}/${phase.maxRounds}` : ""}` : "all done"}`,
    `  steps:   ${s.step} (Claude ${s.cost.claude.steps}, Codex ${s.cost.codex.steps})`,
    `  cost:    Claude $${s.cost.claude.usd.toFixed(2)}, Codex ${s.cost.codex.tokens.toLocaleString("en-US")} tokens`,
  ];
  const desks = Object.entries(s.workerCost ?? {}).filter(([k]) => !k.endsWith("#1"));
  if (desks.length) {
    const share = Object.entries(s.workerCost ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, c]) => {
        const [agent, w] = k.split("#") as [AgentName, string];
        const spent = agent === "claude" ? `$${c.usd.toFixed(2)}` : `${c.tokens.toLocaleString("en-US")} tokens`;
        return `${agentLabel(agent, Number(w))} ${c.steps} step${c.steps === 1 ? "" : "s"}, ${spent}`;
      });
    lines.push(`  desks:   ${share.join("; ")}`);
  }
  for (const v of usageForRun(s)) {
    lines.push(`  usage:   ${v.percent !== null ? `${usageBar(v.percent)} ` : ""}${describeUsage(v)}`);
  }
  if (s.worktree) lines.push(`  branch:  ${s.worktree.branch} (${s.worktree.path})`);
  lines.push(`  next:    ${s.baton.next}`);
  for (const f of s.baton.openFindings) lines.push(`    - ${renderFinding(f).replace(/\*\*/g, "")}`);
  return lines.join("\n");
}

export async function repoDirFor(cwd: string): Promise<string> {
  return (await gitRoot(cwd)) ?? cwd;
}

const AGENTS_STARTER = `# Instructions for coding agents

Claude Code and Codex both read this file (Claude through CLAUDE.md, which imports it).
Keep project instructions here so the two never drift apart.

## How to run the tests

- (fill in)

## Conventions

- (fill in)
`;

export async function initCommand(cwd: string, opts: { vault?: string; force?: boolean }, print: Print): Promise<void> {
  const repoDir = await repoDirFor(cwd);
  const recipePath = join(repoDir, RECIPE_FILE);
  let recipe: Recipe;
  if (existsSync(recipePath) && !opts.force) {
    recipe = await loadRecipe(repoDir);
    print(`Kept the existing ${RECIPE_FILE}.`);
  } else {
    recipe = defaultRecipe();
    if (opts.vault) recipe.brain.vault = opts.vault;
    await writeFile(recipePath, recipeToYaml(recipe));
    print(`Wrote ${RECIPE_FILE}: Claude plans, Codex reviews the plan, Codex builds, Claude reviews the code.`);
  }

  const agentsPath = join(repoDir, "AGENTS.md");
  const claudePath = join(repoDir, "CLAUDE.md");
  if (!existsSync(agentsPath)) {
    if (existsSync(claudePath)) {
      print("CLAUDE.md exists but AGENTS.md doesn't. Move the shared instructions into AGENTS.md and put `@AGENTS.md` in CLAUDE.md so both agents read the same rules.");
    } else {
      await writeFile(agentsPath, AGENTS_STARTER);
      print("Wrote AGENTS.md as the one source of project instructions.");
    }
  }
  if (existsSync(agentsPath) && !existsSync(claudePath)) {
    await writeFile(claudePath, "@AGENTS.md\n");
    print("Wrote CLAUDE.md, which imports AGENTS.md.");
  } else if (existsSync(agentsPath) && existsSync(claudePath)) {
    const claude = await readFile(claudePath, "utf8");
    if (!claude.includes("@AGENTS.md")) print("Tip: add `@AGENTS.md` to CLAUDE.md so Claude reads the same rules as Codex.");
  }

  const brain = new Brain(repoDir, recipe.brain);
  await brain.ensure();
  print(`Shared brain: ${brain.baseDir}`);
  print(recipe.brain.vault ? "It's inside your Obsidian vault." : `Open ${brain.vaultDir} as a vault in Obsidian to browse it.`);
  print('Next: ai-connectors run "describe your task"');
}

export interface RunCommandOptions {
  recipe?: string;
  maxRounds?: number;
  swap?: boolean;
  adapters?: Record<AgentName, AgentAdapter>;
}

export async function runCommand(cwd: string, task: string, opts: RunCommandOptions, print: Print): Promise<RunState> {
  const repoDir = await repoDirFor(cwd);
  const recipe = await loadRecipe(repoDir, opts.recipe);
  if (opts.maxRounds) for (const p of recipe.phases) p.maxRounds = opts.maxRounds;
  if (opts.swap === false) recipe.swapOnLimit = false;
  if (!(await gitRoot(repoDir)) || !(await hasCommits(repoDir))) {
    print("Note: not a git repository with commits, so the build runs in this folder instead of its own worktree.");
  }
  const runner = new Runner({
    repoDir,
    adapters: opts.adapters ?? makeAdapters(recipe),
    onEvent: (e) => {
      const line = describeEvent(e);
      if (line) print(line);
    },
  });
  const state = await runner.start(task, recipe);
  print("");
  print(describeRun(state));
  print(`Baton: ${join(new RunStore(repoDir).dir(state.id), "baton.md")}`);
  return state;
}

export async function resumeCommand(
  cwd: string,
  id: string | undefined,
  opts: { extraRounds?: number; adapters?: Record<AgentName, AgentAdapter> },
  print: Print,
): Promise<RunState | null> {
  const repoDir = await repoDirFor(cwd);
  const store = new RunStore(repoDir);
  const runId = id ?? (await store.list()).find((r) => r.status !== "done")?.id;
  if (!runId) {
    print("Nothing to resume.");
    return null;
  }
  const saved = await store.load(runId);
  const runner = new Runner({
    repoDir,
    adapters: opts.adapters ?? makeAdapters(saved.recipe),
    onEvent: (e) => {
      const line = describeEvent(e);
      if (line) print(line);
    },
  });
  const state = await runner.resume(runId, { extraRounds: opts.extraRounds });
  print("");
  print(describeRun(state));
  return state;
}

export async function statusCommand(cwd: string, id: string | undefined, print: Print): Promise<void> {
  const store = new RunStore(await repoDirFor(cwd));
  if (id) {
    print(describeRun(await store.load(id)));
    return;
  }
  const runs = await store.list();
  if (!runs.length) {
    print('No runs yet. Start one with: ai-connectors run "your task"');
    return;
  }
  for (const r of runs.slice(0, 20)) print(`${r.status.padEnd(8)} ${r.id}  ${r.task}`);
}

/** Show how much of each agent's plan limits were used, as of the last time its CLI said. */
export async function usageCommand(cwd: string, print: Print): Promise<void> {
  const repoDir = await repoDirFor(cwd);
  const recipe = await loadRecipe(repoDir).catch(() => defaultRecipe());
  const readings = await new UsageStore(join(repoDir, STATE_DIR)).load();
  const settings = usageSettings(recipe);
  for (const agent of ["claude", "codex"] as const) {
    const reading = readings[agent];
    const view = computeUsage(agent, reading, undefined, undefined, settings);
    if (view.percent === null) {
      print(`${NAME[agent]}: no plan limits reported yet.${reading ? " The last reading has expired, so its windows have reset." : ""}`);
      continue;
    }
    print(`${usageBar(view.percent)} ${describeUsage(view)}`);
  }
  print("These numbers come from the last step each agent ran here; they update after every step.");
}

export async function doctorCommand(cwd: string, print: Print, adapters?: Record<AgentName, AgentAdapter>): Promise<boolean> {
  const repoDir = await repoDirFor(cwd);
  let ok = true;
  let recipe: Recipe;
  try {
    recipe = await loadRecipe(repoDir);
    print(`ok   recipe (${existsSync(join(repoDir, RECIPE_FILE)) ? RECIPE_FILE : "built-in default"})`);
  } catch (err) {
    print(`FAIL recipe: ${(err as Error).message}`);
    return false;
  }
  const checks = adapters ?? makeAdapters(recipe);
  for (const name of ["claude", "codex"] as const) {
    const c = await checks[name].check();
    if (c.ok) print(`ok   ${name} ${c.version ?? ""}`.trimEnd());
    else {
      ok = false;
      print(`FAIL ${name}: ${c.message ?? "not found"}. Install the official ${name === "claude" ? "Claude Code" : "Codex"} CLI and sign in.`);
    }
  }
  const root = await gitRoot(repoDir);
  if (root && (await hasCommits(root))) print("ok   git repository (builds get their own worktree)");
  else print("warn not a git repository with commits; builds will edit this folder directly");
  const brain = new Brain(repoDir, recipe.brain);
  print(`ok   brain at ${brain.baseDir}${existsSync(brain.baseDir) ? "" : " (created on first run)"}`);
  return ok;
}
