import { addOffice, removeOffice } from "../core/company.js";
import { checkPage, detectSuites, detectTestCommand, runSuites, suitesCommand, testNote } from "../core/qa.js";
import { deployInfo, deploySummary, runDeploy } from "../core/deploy.js";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { ClaudeAdapter } from "../adapters/claude.js";
import { CodexAdapter } from "../adapters/codex.js";
import type { Adapters, AgentAdapter } from "../adapters/types.js";
import { renderFinding } from "../core/baton.js";
import { syncAgentFiles } from "../core/agentfiles.js";
import { ownFolder } from "../core/apart.js";
import { Brain, CONVENTIONS_FILE, LESSONS_FILE } from "../core/brain.js";
import { describeDisagreement } from "../core/memory.js";
import { gitRoot, hasCommits } from "../core/git.js";
import { installSteps } from "../core/tools.js";
import { findSkills, skillDirs } from "../core/skills.js";
import { pushBranch, pushStatus } from "../core/gitops.js";
import { applyProviderOffice, presetFor, softwareTeam, softwareTeamLean } from "../core/presets.js";
import { PROVIDER_PRESETS } from "../core/providers.js";
import { pressPlan } from "../core/planpress.js";
import { describeEstimate, estimateRun, fitOrder, formatTokens, lean, LEAN, parseTokens, quickByDefault, tokensPerStep } from "../core/saving.js";
import { AGENT_LABEL, agentsUsed, looksSoloDefault, moveMember, soloNote } from "../core/solo.js";
import { parseOnly, setOnly } from "../core/useonly.js";
import { changeAllowed, checkChange, NeedsYes } from "../core/asks.js";
import { limitsNow, mayWork, onlyOne, planClash, saveAllowed, atWork, workRecipe, type Allowed } from "../core/limiter.js";
import { mainMember, oneAgentEach } from "../core/officeai.js";
import { agentSettings, checkModels, hasNoAgents, starterRecipe, onlyAgent, onlyLabelOf, usesOnly, defaultRecipe, loadRecipe, MAX_OFFICES, OFFICE_ID, parseRecipe, RECIPE_FILE, RecipeError, recipeToYaml, type Recipe, type Team, type TeamMember, type TeamRole } from "../core/recipe.js";
import { memberFromRole, nextRole, ROLE_TEMPLATES, roleTemplate } from "../core/roles.js";
import { checkOfficeReady, listOffices, ownBranchOffice, mainOffice, officeOfMember, requireOffice, startInOffice, recipeForOffice } from "../core/offices.js";
import { BACKUP_WORDS, needAgents, describeTeam, deskName, membersFor, phasesForTeam, teamDesks, teamFromAgents, teamNotes, withoutTeam } from "../core/team.js";
import { deskModel, isKnownModel, modelLabel } from "../core/models.js";
import { chatTurn } from "../core/chat.js";
import { usedPercent } from "../core/router.js";
import { ConversationStore } from "../core/conversation.js";
import { Runner } from "../core/runner.js";
import { agentLabel } from "../core/prompts.js";
import { canEdit, toolName } from "../core/agents.js";
import { makeAdapters as buildAdapters } from "../adapters/registry.js";
import { AGENTS, type AgentName } from "../core/schemas.js";
import { RunStore, STATE_DIR, type RunEvent, type RunState } from "../core/store.js";
import { computeUsage, describeUsage, usageBar, usageForRun, usageSettings, UsageStore } from "../core/usage.js";

export type Print = (line: string) => void;

/** One adapter for every agent in the recipe: Claude, Codex and any the person added. */
export function makeAdapters(recipe: Recipe): Adapters {
  return buildAdapters(recipe);
}

const NAME = AGENT_LABEL;

export function describeEvent(e: RunEvent): string | null {
  switch (e.type) {
    case "run.started":
      return `Run ${e.run}`;
    case "run.resumed":
      return `Resuming ${e.run}`;
    case "step.started": {
      const doing = e.role === "review" ? "reviewing" : e.role === "fix" ? "fixing" : "working on";
      const what = e.part ? `"${e.part}" (${e.phase})` : e.phase;
      const on = e.model ? ` [${e.model}]` : "";
      if (e.merge) return `> ${e.name ?? agentLabel(e.agent, e.worker)}${on} is merging the plans...`;
      return `> ${e.name ?? agentLabel(e.agent, e.worker)}${on} is ${doing} ${what}${e.round ? ` (round ${e.round})` : ""}...`;
    }
    case "step.finished": {
      const used = e.subagents ? ` (used ${e.subagents} subagent${e.subagents === 1 ? "" : "s"})` : "";
      const lines = [`  ${e.name ?? agentLabel(e.agent, e.worker)}${e.merge ? " (merged plan)" : ""}: ${e.summary}${used}`];
      for (const f of e.findings ?? []) lines.push(`    - ${renderFinding(f).replace(/\*\*/g, "")}`);
      return lines.join("\n");
    }
    case "handoff":
      return `  baton: ${NAME[e.from]} -> ${NAME[e.to]} (${e.note})`;
    case "swap":
      if (e.toName) return `! ${e.reason}.`;
      return e.early
        ? `! ${NAME[e.from]} is close to its limit, so ${NAME[e.to]} takes this step. (${e.reason})`
        : `! ${NAME[e.from]} hit a usage limit; ${NAME[e.to]} takes over. (${e.reason})`;
    case "budget":
      return `$ ${e.note}`;
    case "qa.started":
      return e.what === "tests" ? `> QA is running \`${e.command}\` on the run's branch...` : `> QA is starting the app with \`${e.command}\` to check its page...`;
    case "qa.finished":
      return `${e.passed === false ? "!" : " "} QA: ${e.note}`;
    case "usage.warning":
      return `! ${NAME[e.agent]} has used ${e.percent}% of ${e.label.startsWith("your ") ? e.label : `its ${e.label}`}.`;
    case "retry":
      return e.wait !== undefined
        ? `! ${e.name ?? agentLabel(e.agent, e.worker)} ran into a passing problem (${e.reason}); trying again in ${e.wait}s (try ${e.attempt} of ${e.of}).`
        : `! ${e.name ?? agentLabel(e.agent, e.worker)}'s answer didn't match the format; asking once more.`;
    case "split":
      return `  ${NAME[e.agent]} splits ${e.phase} into ${e.parts.length} parts: ${e.parts.map((p) => `${p.name ?? agentLabel(p.agent ?? e.agent, p.worker)} takes "${p.title}"`).join(", ")}`;
    case "helper.dropped":
      return e.name
        ? `! ${e.name} stopped (${e.reason}); the others carry on without it.`
        : `! ${agentLabel(e.agent, e.worker)} stopped (${e.reason}); its share goes back to ${NAME[e.agent]}.`;
    case "plans.merged":
      return e.failed
        ? `! ${e.name} couldn't merge the plans (${e.failed}), so its own plan stands.`
        : `  ${e.name} merged the plans by ${e.from.join(", ")} into one.`;
    case "plans.ready":
      return `  ${e.names.length} plans are ready: ${e.names.map((n, i) => `${i + 1}. ${n}`).join(", ")}.`;
    case "plan.picked":
      return `  You picked the plan by ${e.name}.`;
    case "parts.merged":
      return e.left.length
        ? `  parts joined: ${e.applied.length} applied cleanly; ${NAME[e.agent]} joins the rest by hand (${e.left.map((t) => `"${t}"`).join(", ")}).`
        : `  parts joined: all ${e.applied.length} applied cleanly.`;
    case "memory.saved": {
      const who = e.name ?? NAME[e.agent];
      const decisions = e.decisions ?? [];
      if (!decisions.length) return `  ${who} saved ${e.lessons.length === 1 ? "a lesson" : `${e.lessons.length} lessons`} to shared memory: ${e.lessons.map((l) => `"${l}"`).join("; ")}`;
      const bits = [
        e.lessons.length ? `${e.lessons.length === 1 ? "a lesson" : `${e.lessons.length} lessons`} (${e.lessons.map((l) => `"${l}"`).join("; ")})` : "",
        decisions.length ? `${decisions.length === 1 ? "a decision" : `${decisions.length} decisions`} (${decisions.map((d) => `"${d}"`).join("; ")})` : "",
      ].filter(Boolean);
      return `  ${who} saved ${bits.join(" and ")} to shared memory.`;
    }
    case "memory.synced":
      return `  Shared memory copied into ${e.files.join(" and ")}.`;
    case "run.finished":
      return e.status === "done" ? "Done." : `Run ${e.status}: ${e.reason ?? ""}`;
    case "pm.sized":
      return `  ${e.name} sized it ${e.size}${e.by === "you" ? " (your pick)" : ""}: ${e.why} Estimate ${formatTokens(e.estimate)} tokens, limit ${formatTokens(e.limit)}.`;
    case "pm.tokens":
    case "limit.used":
    case "live":
      return null;
    case "session.lost":
      return `! ${e.name}'s session couldn't be picked up again, so a new one goes on from the work so far.`;
    case "model.changed":
      return `  ${e.text}`;
    case "pm.asked":
      return `? ${e.text}`;
  }
}

export function describeRun(s: RunState): string {
  const phase = s.recipe.phases[s.phaseIndex];
  const views = usageForRun(s);
  const billing = new Map(views.map((v) => [v.agent, v.billing]));
  const lines = [
    `${s.id}`,
    `  task:    ${s.task}`,
    `  status:  ${s.status}${s.reason ? ` (${s.reason})` : ""}`,
    `  phase:   ${phase ? `${phase.name}, ${s.stage}${s.round ? `, round ${s.round}/${phase.maxRounds}` : ""}` : "all done"}`,
    `  steps:   ${s.step} (${views.map((v) => `${v.name} ${v.steps}`).join(", ")})`,
  ];
  // Cost is only shown for members on a paid API key. On a Claude or ChatGPT plan, usage is a share of the plan.
  const paid = views.filter((v) => v.billing === "api");
  if (paid.length) lines.push(`  cost:    ${paid.map((v) => `${v.name} $${v.usd.toFixed(2)}`).join(", ")} (paid API key${paid.length === 1 ? "" : "s"})`);
  lines.push(`  models:  ${deskList(s.recipe).map((d) => `${d.label} ${modelLabel(d.agent, d.model)}`).join("; ")}`);
  const desks = Object.entries(s.workerCost ?? {}).filter(([k]) => !k.endsWith("#1"));
  if (desks.length || (s.recipe.team && Object.keys(s.workerCost ?? {}).length)) {
    const share = Object.entries(s.workerCost ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, c]) => {
        const [agent, w] = k.split("#") as [AgentName, string];
        const spent = billing.get(agent) === "api" ? `$${c.usd.toFixed(2)}` : `${c.tokens.toLocaleString("en-US")} tokens`;
        return `${deskName(s.recipe, agent, Number(w))} ${c.steps} step${c.steps === 1 ? "" : "s"}, ${spent}`;
      });
    lines.push(`  desks:   ${share.join("; ")}`);
  }
  for (const v of views) {
    lines.push(`  usage:   ${v.percent !== null ? `${usageBar(v.percent)} ` : ""}${describeUsage(v)}`);
  }
  if (s.worktree) lines.push(`  branch:  ${s.worktree.branch} (${s.worktree.path})`);
  if (s.status === "paused" && s.approval) {
    lines.push(`  plan:    waiting for you. Approve it with \`ai-connectors resume ${s.id}\`, or send it back with --change "what to change".`);
  }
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

export interface InitOptions {
  vault?: string;
  force?: boolean;
  /** Ask each CLI for its version, so a computer with only one of them gets a recipe for that one (with classic). */
  check?: Adapters;
  /** The older start: Claude and Codex share the work, with no team. Without it a project starts with no agents. */
  classic?: boolean;
}

/** Which AI is on this computer by itself, if only one is. Asks each CLI for its version; nothing is sent to it. */
export async function onlyInstalled(check: Adapters): Promise<AgentName | null> {
  const [claude, codex] = await Promise.all([check.claude.check(), check.codex.check()]);
  if (claude.ok && !codex.ok) return "claude";
  if (codex.ok && !claude.ok) return "codex";
  return null;
}

export async function initCommand(cwd: string, opts: InitOptions, print: Print): Promise<void> {
  const repoDir = await repoDirFor(cwd);
  const recipePath = join(repoDir, RECIPE_FILE);
  let recipe: Recipe;
  if (existsSync(recipePath) && !opts.force) {
    recipe = await loadRecipe(repoDir);
    print(`Kept the existing ${RECIPE_FILE}.`);
  } else if (!opts.classic) {
    // A new project starts with only the shared brain; you add each agent with its own name and job.
    recipe = starterRecipe();
    if (opts.vault) recipe.brain = { ...recipe.brain, vault: opts.vault, folder: ownFolder(basename(repoDir)) };
    await writeFile(recipePath, recipeToYaml(recipe));
    print(`Wrote ${RECIPE_FILE} with five offices and no AI agents yet, only the shared brain.`);
    print("Add your first agent on the Team page of the app, or here. See the jobs it can take with: ai-connectors team jobs");
    print('For example: ai-connectors team add "Pixel" --as frontend --cli claude');
  } else {
    recipe = defaultRecipe();
    if (opts.vault) recipe.brain = { ...recipe.brain, vault: opts.vault, folder: ownFolder(basename(repoDir)) };
    const only = opts.check ? await onlyInstalled(opts.check) : null;
    if (only) recipe = setOnly(recipe, only).recipe;
    await writeFile(recipePath, recipeToYaml(recipe));
    if (only) {
      print(`Wrote ${RECIPE_FILE} for ${AGENT_LABEL[only]} only, since ${only === "claude" ? "Codex" : "Claude Code"} isn't on this computer: ${AGENT_LABEL[only]} plans, builds and reviews, each review in a fresh session.`);
      print(`If you install ${only === "claude" ? "Codex" : "Claude Code"} later, run ai-connectors agents only both to use the two together.`);
    } else {
      print(`Wrote ${RECIPE_FILE}: Claude plans, Codex reviews the plan, Codex builds, Claude reviews the code.`);
    }
  }

  const agentsPath = join(repoDir, "AGENTS.md");
  const claudePath = join(repoDir, "CLAUDE.md");
  if (!existsSync(agentsPath)) {
    if (existsSync(claudePath)) {
      print("Tip: move the shared instructions from CLAUDE.md into AGENTS.md and put `@AGENTS.md` in CLAUDE.md, so both agents read the same rules.");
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
  if (recipe.brain.agentFiles) {
    const { changed } = await syncAgentFiles(repoDir, brain);
    if (changed.length) print(`Copied the shared memory into ${changed.join(" and ")}, so Claude Code and Codex see it in every session.`);
  }
  print(`Shared brain: ${brain.baseDir}`);
  print(recipe.brain.vault ? "It's inside your Obsidian vault." : `Open ${brain.vaultDir} as a vault in Obsidian to browse it.`);
  print(hasNoAgents(recipe) ? "Next: add an agent, then ai-connectors run \"describe your task\"" : 'Next: ai-connectors run "describe your task"');
}

/** Every desk the recipe sets up: each side's lead, then its helpers, or each team member. */
export function deskList(recipe: Recipe): Array<{ agent: AgentName; worker: number; label: string; model: string | null }> {
  const out: Array<{ agent: AgentName; worker: number; label: string; model: string | null }> = [];
  if (recipe.team) return teamDesks(recipe.team).map((d) => ({ agent: d.agent, worker: d.worker, label: d.name, model: d.model }));
  for (const agent of agentsUsed(recipe)) {
    const a = agentSettings(recipe, agent);
    for (let w = 1; w <= 1 + a.helpers; w++) out.push({ agent, worker: w, label: agentLabel(agent, w), model: deskModel(a, w) });
  }
  return out;
}

/** Command-line choices that override the recipe for one run. */
export interface AgentFlags {
  claudeModel?: string;
  codexModel?: string;
  claudeHelpers?: number;
  codexHelpers?: number;
  claudeHelperModel?: string;
  codexHelperModel?: string;
}

const AGENT_FLAG_KEYS = ["claudeModel", "codexModel", "claudeHelpers", "codexHelpers", "claudeHelperModel", "codexHelperModel"] as const;

/** Just the model and helper flags out of a run's options, so the signal, budget and the rest don't count as flags. */
export function agentFlagsOf(opts: AgentFlags): AgentFlags {
  const flags: AgentFlags = {};
  for (const key of AGENT_FLAG_KEYS) if (opts[key] !== undefined) (flags as Record<string, unknown>)[key] = opts[key];
  return flags;
}

export function applyAgentFlags(recipe: Recipe, opts: AgentFlags): void {
  const flags = agentFlagsOf(opts);
  if (recipe.team && Object.values(flags).some((v) => v !== undefined)) {
    throw new RecipeError("This project has a team, so models and helpers come from it. Change them with `ai-connectors team`, or turn the team off with `ai-connectors team off`.");
  }
  for (const agent of ["claude", "codex"] as const) {
    const a = recipe.agents[agent];
    const model = flags[`${agent}Model`];
    const helpers = flags[`${agent}Helpers`];
    const helperModel = flags[`${agent}HelperModel`];
    if (model !== undefined) a.model = model === "default" && agent === "codex" ? null : model;
    if (helpers !== undefined) {
      if (helpers > 2) throw new RecipeError(`--${agent}-helpers: at most 2 helpers per side`);
      a.helpers = helpers;
    }
    if (helperModel !== undefined) a.helperModels = [helperModel, helperModel];
  }
  checkModels(recipe, "the command line");
}

/** For quick asks: one build by one agent, with at most one review by the other. */
export interface QuickOptions {
  quick?: boolean;
  /** Who does the work. Defaults to the recipe's builder. */
  by?: string;
  /** false skips the other agent's review. */
  review?: boolean;
  /** Work in this checkout instead of a separate branch. */
  here?: boolean;
}

export function applyQuick(recipe: Recipe, opts: QuickOptions, task?: string): void {
  // Nobody to do the work yet: say how to add an agent before anything else can go wrong.
  needAgents(recipe);
  if (!opts.quick) {
    if (opts.by || opts.here || opts.review === false) throw new RecipeError("--by, --here and --no-review only work with --quick (or ai-connectors ask).");
    return;
  }
  // With token saving the coder whose job fits the task does it; otherwise the first coder.
  const coders = recipe.team ? membersFor(recipe.saving?.on && task ? fitOrder(recipe.team, "code", task) : recipe.team, "code") : [];
  const firstCoder = coders[0]?.agent;
  const used = agentsUsed(recipe);
  const asked = (opts.by ?? firstCoder ?? recipe.phases.find((p) => p.kind === "build")?.author ?? used[used.length - 1] ?? "claude").toLowerCase();
  // Claude, Codex, or any agent the recipe adds (like ds-pro from the DeepSeek office).
  const ids = Object.keys(recipe.agents);
  const by: AgentName | undefined = ids.find((id) => id.toLowerCase() === asked);
  if (!by) throw new RecipeError(`--by: "${opts.by ?? asked}" isn't an agent; use one of ${ids.join(", ")}.`);
  if (!canEdit(by)) throw new RecipeError(`--by ${by}: ${toolName(by)} can't edit files, so it can't do a quick ask. Pick an agent that runs through Claude Code or Codex.`);
  if (recipe.only && !usesOnly(recipe, by)) {
    throw new RecipeError(`--by ${by}: this project uses only ${onlyLabelOf(recipe)}. Leave --by out, or use both again with ai-connectors agents only both.`);
  }
  const build = recipe.phases.find((p) => p.kind === "build");
  // Who checks it: a team member who reviews (another one if there is), else the only agent,
  // else the other built-in AI when the project uses both, else the same AI in a fresh session.
  const other: AgentName | null = by === "claude" ? "codex" : by === "codex" ? "claude" : null;
  const reviewers = recipe.team ? membersFor(recipe.team, "review") : [];
  const teamChecker = (reviewers.find((d) => d.agent !== by) ?? reviewers[0])?.agent;
  const checker: AgentName = teamChecker ?? (recipe.only ? onlyAgent(recipe) ?? by : other && used.includes(other) ? other : by);
  if (recipe.team) {
    // A quick ask is one agent and at most one check: the team member with that role lends its model.
    const picks: Array<[AgentName, TeamRole]> = [[by, "code"]];
    if (opts.review !== false) picks.push([checker, "review"]);
    Object.assign(recipe, withoutTeam(recipe, picks));
  }
  recipe.phases = [
    {
      name: "quick",
      kind: "build",
      author: by,
      reviewer: opts.review === false ? null : checker,
      maxRounds: 1,
      worktree: opts.here ? false : build?.worktree ?? true,
    },
  ];
}

export interface RunCommandOptions extends AgentFlags, QuickOptions {
  recipe?: string;
  /** Token saving for this run, whatever the recipe says. */
  lean?: boolean;
  /** Stop the run before it passes this many tokens. */
  budget?: number;
  /** With token saving: run the whole plan, build and review even for a small task. */
  full?: boolean;
  maxRounds?: number;
  swap?: boolean;
  /** Send the task to this office; only its members take part. Leave out for the main office. */
  office?: string;
  adapters?: Adapters;
  /** Ctrl+C: the run pauses where it is. */
  signal?: AbortSignal;
}

/** The recipe work starts with: only who may work on this plan, and a clear stop when the office rests or a run is going. */
async function forWork(repoDir: string, file: string | undefined, office: string | undefined): Promise<Recipe> {
  const saved = await loadRecipe(repoDir, file);
  const work = await workRecipe(repoDir, saved);
  await mayWork(repoDir, saved, work, office);
  return work.recipe;
}

export async function runCommand(cwd: string, task: string, opts: RunCommandOptions, print: Print): Promise<RunState> {
  const repoDir = await repoDirFor(cwd);
  let recipe = await forWork(repoDir, opts.recipe, opts.office);
  // Check the office first, then plan with only its members, so a quick ask picks from them.
  if (opts.office) requireOffice(recipe, opts.office);
  needAgents(recipe);
  if (opts.office || recipe.offices.length) {
    recipe = recipeForOffice(recipe, opts.office);
    checkOfficeReady(recipe);
  }
  if (opts.maxRounds) for (const p of recipe.phases) p.maxRounds = opts.maxRounds;
  if (opts.swap === false) recipe.swapOnLimit = false;
  if (opts.lean) recipe.saving.on = true;
  if (opts.budget) recipe.saving.runTokens = opts.budget;
  if (opts.full && opts.quick) throw new RecipeError("--full and --quick ask for opposite things; pick one.");
  if (!opts.quick && !opts.full && quickByDefault(task, recipe)) {
    opts = { ...opts, quick: true };
    print("Token saving: this looks like a small task, so one member does it and one checks it. Add --full for the whole plan, build and review.");
  }
  applyQuick(recipe, opts, task);
  applyAgentFlags(recipe, opts);
  for (const d of deskList(recipe)) {
    if (d.model && !isKnownModel(d.agent, d.model)) {
      print(`Note: ${d.label}'s model "${d.model}" isn't one ai-connectors knows; ${toolName(d.agent)} will say if it can't use it.`);
    }
  }
  if (!ownBranchOffice(recipe, opts.office) && (!(await gitRoot(repoDir)) || !(await hasCommits(repoDir)))) {
    print("Note: not a git repository with commits, so the build runs in this folder instead of its own worktree.");
  }
  const runner = new Runner({
    repoDir,
    adapters: opts.adapters ?? makeAdapters(recipe),
    ...(opts.signal ? { signal: opts.signal } : {}),
    onEvent: (e) => {
      const line = describeEvent(e);
      if (line) print(line);
    },
  });
  const state = opts.office || recipe.offices.length ? await startInOffice(runner, repoDir, task, recipe, opts.office) : await runner.start(task, recipe);
  print("");
  print(describeRun(state));
  print(`Baton: ${join(new RunStore(repoDir).dir(state.id), "baton.md")}`);
  return state;
}

export interface ChatCommandOptions {
  /** Start a new conversation instead of continuing the latest one. */
  new?: boolean;
  /** Continue this conversation. */
  conversation?: string;
  recipe?: string;
  /** Send the message to this office. Leave out for the main office. */
  office?: string;
  adapters?: Adapters;
  /** Ctrl+C: the work pauses, and "go on" picks it up. */
  signal?: AbortSignal;
}

const AGENT_NAME = AGENT_LABEL;
const PROGRESS = new Set(["step.started", "swap", "handoff", "retry", "usage.warning", "budget", "helper.dropped", "plans.merged", "plans.ready", "split", "parts.merged", "qa.started", "qa.finished"]);

/** Send one message to the one-AI chat and print the reply. Returns the conversation id. */
export async function chatCommand(cwd: string, message: string, opts: ChatCommandOptions, print: Print): Promise<{ conversation: string; ok: boolean }> {
  const repoDir = await repoDirFor(cwd);
  const recipe = await forWork(repoDir, opts.recipe, opts.office);
  const store = new ConversationStore(repoDir);
  const conversation = opts.conversation ?? (opts.new ? null : (await store.list())[0]?.id ?? null);
  const res = await chatTurn(message, {
    repoDir,
    recipe,
    adapters: opts.adapters ?? makeAdapters(recipe),
    conversation,
    ...(opts.office ? { office: opts.office } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
    onRoute: ({ route: r }) => {
      const checker = r.reviewerName ?? (r.reviewer ? AGENT_NAME[r.reviewer] : null);
      const check = checker ? `, ${checker} checks it` : "";
      print(`  > ${r.name ?? AGENT_NAME[r.agent]}${check} (${r.reason})`);
    },
    onEvent: (e) => {
      if (!PROGRESS.has(e.type)) return;
      const line = describeEvent(e);
      if (line) print(`  ${line}`);
    },
  });
  print("");
  for (const line of res.reply.text.split("\n")) print(line);
  print("");
  return { conversation: res.conversation.id, ok: (res.state?.status ?? "done") === "done" };
}

export async function resumeCommand(
  cwd: string,
  id: string | undefined,
  opts: { extraRounds?: number; pick?: number; change?: string; budget?: number | null; adapters?: Adapters; signal?: AbortSignal },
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
  const now = await loadRecipe(repoDir).catch(() => saved.recipe);
  await onlyOne(repoDir, now, await workRecipe(repoDir, now), saved.office);
  const runner = new Runner({
    repoDir,
    adapters: opts.adapters ?? makeAdapters(saved.recipe),
    ...(opts.signal ? { signal: opts.signal } : {}),
    onEvent: (e) => {
      const line = describeEvent(e);
      if (line) print(line);
    },
  });
  const state = await runner.resume(runId, {
    extraRounds: opts.extraRounds,
    pick: opts.pick,
    ...(opts.change ? { feedback: opts.change } : {}),
    ...(opts.budget !== undefined ? { budget: opts.budget } : {}),
  });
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
  for (const agent of agentsUsed(recipe)) {
    const reading = readings[agent];
    const view = computeUsage(agent, reading, undefined, recipe.agents[agent], settings, new Date(), recipe.providers);
    if (view.billing !== "plan") {
      print(`${NAME[agent]}: ${view.billing === "api" ? "runs on a paid API key, so it has no plan limit; ai-connectors status shows what a run cost" : "runs on this computer, so there's nothing to pay"}.`);
      continue;
    }
    if (view.percent === null) {
      print(`${NAME[agent]}: no plan limits reported yet.${reading ? " The last reading has expired, so its windows have reset." : ""}`);
      continue;
    }
    print(`${usageBar(view.percent)} ${describeUsage(view)}`);
  }
  print("These numbers come from the last step each agent ran here; they update after every step.");
}

export interface DoctorOptions {
  /** Also send each agent two tiny prompts, to prove a real step and a resumed step work. */
  live?: boolean;
  /** Which computer's install steps to show. Defaults to this one. */
  platform?: NodeJS.Platform;
}

export async function doctorCommand(
  cwd: string,
  print: Print,
  adapters?: Adapters,
  opts: DoctorOptions = {},
): Promise<boolean> {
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
  if (recipe.team) {
    print("ok   team:");
    for (const line of describeTeam(recipe.team)) print(`       ${line}`);
    for (const note of teamNotes(recipe)) print(`note ${note}`);
  } else {
    print(`ok   desks: ${deskList(recipe).map((d) => `${d.label} on ${modelLabel(d.agent, d.model)}`).join("; ")}`);
  }
  for (const d of deskList(recipe)) {
    if (d.model && !isKnownModel(d.agent, d.model)) {
      print(`note ${d.label}'s model "${d.model}" isn't one ai-connectors knows; ${toolName(d.agent)} will say on the first step if it can't use it.`);
    }
  }
  const checks = adapters ?? makeAdapters(recipe);
  const missing = new Set<AgentName>();
  const used = agentsUsed(recipe);
  for (const name of ["claude", "codex"] as const) {
    const c = await checks[name].check();
    if (c.ok) print(`ok   ${name} ${c.version ?? ""}`.trimEnd());
    else if (!used.includes(name)) {
      missing.add(name);
      print(`skip ${name}: not installed, and this project doesn't use it${recipe.only ? ` (it uses only ${onlyLabelOf(recipe)})` : ""}.`);
    } else {
      ok = false;
      missing.add(name);
      const steps = installSteps(name, opts.platform);
      const notFound = /ENOENT|not found|not recognized/i.test(c.message ?? "not found");
      print(`FAIL ${name}: ${notFound ? `${steps.label} isn't installed, or isn't on PATH yet` : c.message}.`);
      print(`       install it with: ${steps.install[0]}`);
      print(`       then: ${steps.after}`);
      print(`       full steps: ${steps.link}`);
    }
  }
  // Agents the person added: Claude Code on a provider checks the CLI and the key; a provider's API lists its models.
  for (const name of Object.keys(checks).filter((id) => !AGENTS.includes(id))) {
    const c = await checks[name]!.check();
    const label = `${name} (${toolName(name)})`;
    if (c.ok) print(`ok   ${label} ${c.version ?? ""}`.trimEnd());
    else if (!used.includes(name)) print(`skip ${label}: ${c.message ?? "not ready"}, and no step uses it.`);
    else {
      ok = false;
      print(`FAIL ${label}: ${c.message ?? "not ready"}`);
    }
  }
  for (const name of AGENTS) {
    const other: AgentName = name === "claude" ? "codex" : "claude";
    if (!recipe.only && missing.has(other) && used.includes(other) && !missing.has(name)) {
      print(`tip  only have ${AGENT_LABEL[name]}? Run \`ai-connectors agents only ${name}\` and every step and review uses ${AGENT_LABEL[name]}.`);
    }
  }
  const root = await gitRoot(repoDir);
  if (root && (await hasCommits(root))) print("ok   git repository (builds get their own worktree)");
  else print("warn not a git repository with commits; builds will edit this folder directly");
  const brain = new Brain(repoDir, recipe.brain);
  print(`ok   brain at ${brain.baseDir}${existsSync(brain.baseDir) ? "" : " (created on first run)"}`);
  if (opts.live) {
    print("Trying each agent for real. This uses a little of each plan.");
    for (const name of AGENTS) {
      if (missing.has(name)) {
        if (used.includes(name)) print(`skip ${name} live: install it first (see above).`);
        continue;
      }
      const check = checks[name];
      if (check && !(await liveCheck(name, check, print))) ok = false;
    }
  } else {
    print("tip  run `ai-connectors doctor --live` to try a real step with each agent.");
  }
  return ok;
}

const LIVE_SCHEMA = {
  type: "object",
  properties: { word: { type: "string" } },
  required: ["word"],
  additionalProperties: false,
};

/**
 * One tiny read-only step, then the same session resumed, in an empty folder so the agent
 * reads nothing of yours. Proves that the CLI starts, gets the prompt, returns structured
 * output, and can pick a session up again, which every run relies on.
 */
async function liveCheck(name: AgentName, adapter: AgentAdapter, print: Print): Promise<boolean> {
  const label = AGENT_NAME[name];
  const dir = await mkdtemp(join(tmpdir(), "ai-connectors-live-"));
  try {
    const ask = (prompt: string, sessionId?: string) =>
      adapter.run({ prompt, cwd: dir, access: "read", schema: LIVE_SCHEMA, sessionId });
    const first = await ask('This is a connection check from ai-connectors. Don\'t read or change any files. Answer with the word "ready".');
    if (first.kind !== "ok") {
      print(`FAIL ${name} live: ${first.kind === "limit" ? "it's at its usage limit" : first.message}`);
      return false;
    }
    const word = (first.output as { word?: unknown } | null)?.word;
    if (typeof word !== "string") {
      print(`FAIL ${name} live: ${label} answered, but not in the shape ai-connectors asked for.`);
      return false;
    }
    if (!first.sessionId) {
      print(`FAIL ${name} live: ${label} answered but didn't report a session, so a run couldn't pick its work up again.`);
      return false;
    }
    const second = await ask('Still the connection check. Answer with the word "again".', first.sessionId);
    if (second.kind !== "ok") {
      print(`FAIL ${name} live: the first step worked, but resuming the session failed: ${second.kind === "limit" ? "usage limit" : second.message}`);
      return false;
    }
    const cost = first.costUsd !== undefined || second.costUsd !== undefined ? `$${((first.costUsd ?? 0) + (second.costUsd ?? 0)).toFixed(3)}` : null;
    const reading = second.limits ?? first.limits;
    const used = usedPercent(reading, new Date());
    const pct = used === null ? null : Math.round(used);
    const extra = [cost, pct === null ? "no usage reading" : `${pct}% of a limit used`].filter(Boolean);
    print(`ok   ${name} live: answered and picked its session up again (${extra.join(", ")})`);
    return true;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}


const SIDE: Record<string, "claude" | "codex"> = { claude: "claude", codex: "codex" };

/** Reads "claude", "Claude 2", "codex#3" or "codex-2" as a desk. */
export function parseDesk(text: string): { agent: "claude" | "codex"; worker: number } | null {
  const m = /^\s*(claude|codex)\s*[#-]?\s*([123])?\s*$/i.exec(text);
  if (!m) return null;
  return { agent: SIDE[m[1]!.toLowerCase()]!, worker: m[2] ? Number(m[2]) : 1 };
}

async function editRecipe(repoDir: string, change: (r: Recipe) => string): Promise<string> {
  const recipe = await loadRecipe(repoDir);
  const said = change(recipe);
  checkModels(recipe, "that change");
  await writeFile(join(repoDir, RECIPE_FILE), recipeToYaml(recipe));
  return said;
}

/** `ai-connectors agents`: list the desks, add or remove a helper, or set a desk's model. */
export async function agentsCommand(
  cwd: string,
  action: string | undefined,
  args: string[],
  opts: { model?: string },
  print: Print,
): Promise<void> {
  const repoDir = await repoDirFor(cwd);
  const list = (r: Recipe) => {
    const desks = deskList(r);
    const width = Math.max(9, ...desks.map((d) => d.label.length));
    for (const d of desks) print(`  ${d.label.padEnd(width)} ${modelLabel(d.agent, d.model)}${r.team ? `  (${toolName(d.agent)})` : d.worker > 1 ? "  (helper)" : ""}`);
  };
  if (!action || action === "list") {
    const r = await loadRecipe(repoDir);
    list(r);
    if (r.team) print("These are your team's members. Change them with `ai-connectors team`.");
    return;
  }
  if (action === "only") {
    const current = await loadRecipe(repoDir);
    const known = [...Object.keys(current.agents), ...Object.values(current.agents).flatMap((a) => (a.provider ? [a.provider] : []))];
    const pick = parseOnly(args.join(" "), known);
    if (pick === undefined) throw new RecipeError("Say which AI to use: ai-connectors agents only claude (or codex, an agent or provider set up in ai-connectors.yaml, or both).");
    const { recipe, moved } = setOnly(current, pick);
    await writeFile(join(repoDir, RECIPE_FILE), recipeToYaml(recipe));
    if (!pick) {
      print("This project uses both Claude and Codex again, as its steps and team say.");
      return;
    }
    print(soloNote(pick));
    if (moved.length) {
      print(`Moved ${moved.length === 1 ? "one team member" : `${moved.length} team members`} to ${AGENT_LABEL[onlyAgent({ ...recipe, only: pick }) ?? pick]}:`);
      for (const line of moved) print(`  ${line}`);
    }
    return;
  }
  if ((await loadRecipe(repoDir)).team) {
    throw new RecipeError("This project has a team, so add, remove or change members with `ai-connectors team` instead.");
  }
  const side = SIDE[(args[0] ?? "").toLowerCase()];
  if (action === "add") {
    if (!side) throw new RecipeError("Say which side gets the new agent: ai-connectors agents add claude --model haiku");
    print(
      await editRecipe(repoDir, (r) => {
        const a = r.agents[side];
        if (a.helpers >= 2) throw new RecipeError(`${agentLabel(side)} already has 2 helpers, the most a side can have.`);
        a.helpers += 1;
        const models = [...a.helperModels];
        while (models.length < a.helpers) models.push(null);
        models[a.helpers - 1] = opts.model ?? null;
        a.helperModels = models;
        const label = agentLabel(side, a.helpers + 1);
        return `Added ${label} (${modelLabel(side, deskModel(a, a.helpers + 1))}). It reviews alongside ${agentLabel(side)} and builds parts of plans that split. It uses the same account, so usage rises faster.`;
      }),
    );
    return;
  }
  if (action === "remove") {
    if (!side) throw new RecipeError("Say which side loses a helper: ai-connectors agents remove codex");
    print(
      await editRecipe(repoDir, (r) => {
        const a = r.agents[side];
        if (a.helpers === 0) throw new RecipeError(`${agentLabel(side)} has no helpers to remove.`);
        const label = agentLabel(side, a.helpers + 1);
        a.helpers -= 1;
        a.helperModels = a.helperModels.slice(0, a.helpers);
        return `Removed ${label}.`;
      }),
    );
    return;
  }
  if (action === "model") {
    const desk = parseDesk(args[0] ?? "");
    const model = args[1];
    if (!desk || !model) throw new RecipeError('Say the desk and the model: ai-connectors agents model "claude 2" haiku (or default)');
    print(
      await editRecipe(repoDir, (r) => {
        const a = r.agents[desk.agent];
        const value = model === "default" ? null : model;
        if (desk.worker === 1) a.model = value;
        else {
          if (desk.worker - 1 > a.helpers) throw new RecipeError(`There is no ${agentLabel(desk.agent, desk.worker)} yet. Add it with: ai-connectors agents add ${desk.agent} --model ${model}`);
          const models = [...a.helperModels];
          while (models.length < desk.worker - 1) models.push(null);
          models[desk.worker - 2] = value;
          a.helperModels = models;
        }
        return `${agentLabel(desk.agent, desk.worker)} now uses ${modelLabel(desk.agent, deskModel(a, desk.worker))}.`;
      }),
    );
    return;
  }
  if (action === "git") {
    const pick = (args[0] ?? "").toLowerCase();
    if (pick !== "none" && !side) throw new RecipeError("Say who handles git: ai-connectors agents git claude (or codex, or none)");
    print(
      await editRecipe(repoDir, (r) => {
        for (const a of ["claude", "codex"] as const) r.agents[a].git = a === side;
        return side
          ? `${agentLabel(side)} now writes the commit message when you keep changes. Pushing to GitHub still waits for you: ai-connectors push.`
          : "Nobody handles git now: kept changes get a plain commit message from the task.";
      }),
    );
    return;
  }
  throw new RecipeError(`Unknown agents action "${action}". Use list, add, remove, model, git or only.`);
}

const ROLE_NAMES: Record<string, TeamRole> = { plan: "plan", planning: "plan", code: "code", coding: "code", build: "code", review: "review", reviewing: "review", answer: "answer", answers: "answer", questions: "answer" };

function parseRoles(text: string | undefined): TeamRole[] {
  const words = (text ?? "").split(/[\s,+]+/).filter(Boolean);
  const roles = words.map((w) => {
    const r = ROLE_NAMES[w.toLowerCase()];
    if (!r) throw new RecipeError(`"${w}" isn't a role. Use plan, code, review or answer, separated by commas.`);
    return r;
  });
  if (!roles.length) throw new RecipeError("Give at least one role: plan, code, review or answer.");
  return [...new Set(roles)];
}

/** claude, codex, or an agent the project adds under agents (like ds-pro). */
function parseAgentId(r: Recipe, text: string): AgentName {
  const side = SIDE[text.toLowerCase()];
  if (side) return side;
  const id = Object.keys(r.agents).find((a) => a.toLowerCase() === text.toLowerCase());
  if (!id) throw new RecipeError(`Say which AI runs it: ${Object.keys(r.agents).join(", ")} (not "${text}").`);
  return id;
}

function parseCli(text: string | undefined): AgentName {
  const cli = SIDE[(text ?? "").toLowerCase()];
  if (!cli) throw new RecipeError(`Say which CLI runs it: claude or codex${text ? ` (not "${text}")` : ""}.`);
  return cli;
}

/** "Opus planner:claude:opus:plan,review"; the model can be "default". */
function parseMember(spec: string): TeamMember {
  const bits = spec.split(":");
  if (bits.length !== 4 || !bits[0]!.trim()) {
    throw new RecipeError(`"${spec}" should read name:cli:model:roles, like "Opus planner:claude:opus:plan,review".`);
  }
  const [name, cli, model, roles] = bits as [string, string, string, string];
  return { name: name.trim(), cli: parseCli(cli.trim()), model: model.trim() === "default" || !model.trim() ? null : model.trim(), roles: parseRoles(roles), title: null, focus: [], skills: [], about: null };
}

function findMember(team: Team, name: string | undefined): TeamMember {
  const m = team.members.find((x) => x.name.toLowerCase() === (name ?? "").trim().toLowerCase());
  if (!m) throw new RecipeError(`There's no member called "${name ?? ""}". Members: ${team.members.map((x) => x.name).join(", ")}.`);
  return m;
}

/** How the terminal puts a question before a change: yes answers it already, and without a way to ask, the answer is no. */
export interface AskOptions {
  yes?: boolean | undefined;
  ask?: ((q: string) => Promise<string>) | undefined;
  print?: Print;
}

type Change = { recipe: Recipe; allowed: Allowed };

/** The change as it may be saved, after a yes to every question it raises. */
async function agreed(change: (allow: string[]) => Change, how: AskOptions): Promise<Change> {
  const allow: string[] = [];
  for (;;) {
    try {
      return change(allow);
    } catch (err) {
      if (!(err instanceof NeedsYes)) throw err;
      const { ask } = err;
      for (const line of [ask.title, ask.text, ...ask.points.map((p) => `  - ${p}`)]) how.print?.(line);
      const yes = how.yes || /^\s*y(es)?\s*$/i.test((await how.ask?.(`${ask.yes}? Type yes, or press Enter to stop: `)) ?? "");
      if (!yes) throw new RecipeError(how.ask ? "Nothing was changed." : `Nothing was changed. ${ask.title} Add --yes to go ahead.`);
      allow.push(ask.id);
    }
  }
}

/** Write the recipe only if the team still makes a whole, valid recipe. */
async function editTeam(repoDir: string, change: (r: Recipe) => string, how: AskOptions = {}): Promise<string> {
  const before = await loadRecipe(repoDir);
  const after = structuredClone(before);
  const said = change(after);
  const now = await limitsNow(repoDir);
  const { recipe, allowed } = await agreed((allow) => checkChange(before, after, allow, now), how);
  let checked: Recipe;
  try {
    checked = parseRecipe(recipeToYaml(recipe));
  } catch (err) {
    throw new RecipeError(`That would leave the team unable to run: ${(err as Error).message.replace(/^.*?:\s*/s, "").replace(/^- (phases\.\d+|team[.\w]*): /gm, "")}`);
  }
  checkModels(checked, "that change");
  await saveAllowed(repoDir, allowed);
  await writeFile(join(repoDir, RECIPE_FILE), recipeToYaml(checked));
  return said;
}

/** `ai-connectors limits`: who works on your plan, and what you allowed on top. */
export async function limitsCommand(cwd: string, action: string | undefined, what: string | undefined, opts: { yes?: boolean }, print: Print, ask?: AskOptions["ask"]): Promise<void> {
  const repoDir = await repoDirFor(cwd);
  const recipe = await loadRecipe(repoDir);
  const now = await limitsNow(repoDir);
  const change = action === "allow" ? allowOf(recipe, what) : action === "plan" ? `plan:${what ?? ""}` : action;
  if (change && change !== "show") {
    const next = await agreed((allow) => changeAllowed(recipe, change, allow, now), { yes: opts.yes, ask, print });
    await saveAllowed(repoDir, next.allowed);
    if (recipeToYaml(next.recipe) !== recipeToYaml(recipe)) await writeFile(join(repoDir, RECIPE_FILE), recipeToYaml(next.recipe));
    now.allowed = next.allowed;
  }
  const work = atWork(recipe, now);
  const clash = planClash(recipe, now);
  if (clash) print(`Claude Code says your plan is ${clash.claude}, and Settings says ${clash.settings}. Which is right? ai-connectors limits plan pro, or max.`);
  const offices = new Set(work.offices);
  for (const o of listOffices(recipe)) {
    if (offices.has(o.id)) {
      print(`${o.name} rests. Let it work: ai-connectors limits allow ${o.id}`);
      continue;
    }
    const here = (recipe.team?.members ?? []).filter((m) => officeOfMember(recipe, m) === o.id).map((m) => m.name);
    const rests = work.resting.filter((r) => r.office === o.id).map((r) => r.name);
    if (here.length) print(`${o.name}: ${here.filter((n) => !rests.includes(n)).join(", ")} ${here.length - rests.length === 1 ? "works" : "work"}.${rests.length ? ` Resting: ${rests.join(", ")}.` : ""}`);
  }
  if (work.resting.some((r) => !offices.has(r.office))) print('Let one work: ai-connectors limits allow "<name>"');
  if (work.turns.length > 1) print("Offices take turns. Let them work at the same time: ai-connectors limits together");
  if (now.allowed.workers.length || now.allowed.offices.length || now.allowed.together) print("Back to one agent: ai-connectors limits one");
}

/** `ai-connectors best`: best quality on normal and big tickets, on or off. */
export async function bestCommand(cwd: string, to: string | undefined, opts: { yes?: boolean }, print: Print, ask?: AskOptions["ask"]): Promise<void> {
  const repoDir = await repoDirFor(cwd);
  if (to !== undefined && to !== "on" && to !== "off") throw new RecipeError(`Say on or off, not "${to}".`);
  if (to) await editTeam(repoDir, (r) => ((r.pm.best = to === "on"), ""), { yes: opts.yes, ask, print });
  print(`Best quality is ${(await loadRecipe(repoDir)).pm.best ? "on for normal and big tickets" : "off"}.`);
}

/** A worker or an office by its name, as the limiter calls them. */
function allowOf(recipe: Recipe, name: string | undefined): string {
  const key = (name ?? "").trim().toLowerCase();
  const m = recipe.team?.members.find((x) => x.name.toLowerCase() === key);
  if (m) return `worker:${m.name}`;
  const o = listOffices(recipe).find((x) => x.id === key || x.name.toLowerCase() === key);
  if (!o) throw new RecipeError(`There's no worker or office called "${name ?? ""}".`);
  return `office:${o.id}`;
}

/** Stop with the list of offices when there is no office with this id. */
export async function needOffice(cwd: string, id: string): Promise<void> {
  requireOffice(await loadRecipe(await repoDirFor(cwd)), id);
}

/** `ai-connectors offices`: the departments of the company, each with its own members. */
export async function officesCommand(
  cwd: string,
  action: string | undefined,
  args: string[],
  opts: { name?: string; purpose?: string; flow?: string; yes?: boolean },
  print: Print,
  ask?: AskOptions["ask"],
): Promise<void> {
  const how: AskOptions = { yes: opts.yes, ask, print };
  const repoDir = await repoDirFor(cwd);
  const show = (r: Recipe) => {
    const width = Math.max(...listOffices(r).map((o) => o.id.length));
    for (const o of listOffices(r)) {
      const names = (r.team?.members ?? []).filter((m) => officeOfMember(r, m) === o.id).map((m) => m.name);
      print(`${o.id.padEnd(width)}  ${o.name}  ${o.flow}  ${names.length ? names.join(", ") : "nobody yet"}`);
    }
  };
  switch (action ?? "list") {
    case "list":
    case "show":
      return show(await loadRecipe(repoDir));
    case "add": {
      const id = (args[0] ?? "").trim();
      if (!id) throw new RecipeError('Give the office an id and a name: ai-connectors offices add social --name "Social media"');
      if (!OFFICE_ID.test(id)) throw new RecipeError("Office ids use lowercase letters, numbers and dashes, like social.");
      const before = await loadRecipe(repoDir);
      if (listOffices(before).some((o) => o.id === id)) throw new RecipeError(`There is already an office called ${id}.`);
      if (listOffices(before).length >= MAX_OFFICES) throw new RecipeError(`You can have up to ${MAX_OFFICES} offices.`);
      const name = opts.name?.trim();
      if (!name) throw new RecipeError("Give the office a name with --name, like --name \"Social media\".");
      const flow = opts.flow ?? "simple";
      if (flow !== "simple" && flow !== "development") throw new RecipeError(`--flow is simple or development, not "${flow}".`);
      const said = await editTeam(repoDir, (r) => {
        addOffice(r, { id, name, flow, purpose: opts.purpose });
        return `Added the ${name} office (${flow === "simple" ? "simple flow" : "development flow"}). Put members in it with: ai-connectors team add "<name>" --as <job> --office ${id}`;
      }, how);
      print(said);
      return show(await loadRecipe(repoDir));
    }
    case "remove": {
      const id = (args[0] ?? "").trim();
      const said = await editTeam(repoDir, (r) => {
        const { office, moved } = removeOffice(r, id);
        const home = mainOffice(r).name;
        return `Removed the ${office.name} office. ${moved.length ? `Moved to ${home}: ${moved.join(", ")}.` : "Nobody was in it."}`;
      });
      return print(said);
    }
    default:
      throw new RecipeError(`Unknown action "${action}". Use list, add or remove.`);
  }
}

/** `ai-connectors team`: who plans, codes, reviews and answers, and on which CLI and model. */
export async function teamCommand(
  cwd: string,
  action: string | undefined,
  args: string[],
  opts: { cli?: string; model?: string; roles?: string; skills?: string; about?: string; title?: string; as?: string; office?: string; yes?: boolean },
  print: Print,
  ask?: AskOptions["ask"],
): Promise<void> {
  const how: AskOptions = { yes: opts.yes, ask, print };
  const repoDir = await repoDirFor(cwd);
  const show = (r: Recipe) => {
    if (hasNoAgents(r)) {
      print("No AI agents yet, only the shared brain.");
      print(`Add your first one with a job: ai-connectors team add "${nextRole([]).names[0]}" --as ${nextRole([]).id} --cli claude`);
      print("See every job it can take, with its skills and what it does: ai-connectors team jobs");
      return;
    }
    if (!r.team) {
      print("No team yet: Claude and Codex share the work the classic way.");
      print('Set one up in one go:  ai-connectors team set "Opus coder:claude:opus:code" "Opus planner:claude:opus:plan,review" "Astra:codex:astra:plan,review"');
      print("Or start from today's agents:  ai-connectors team from-agents");
      return;
    }
    for (const line of describeTeam(r.team)) print(`  ${line}`);
    for (const m of r.team.members) {
      if (m.skills.length) print(`  ${m.name} skills: ${m.skills.join(", ")}`);
      if (m.about) print(`  ${m.name} does: ${m.about}`);
      if (m.git) print(`  ${m.name} handles git (writes commit messages)`);
    }
    print(`Plans: ${r.team.mergePlans === "auto" ? "merged by the lead planner" : "you pick one"}. At most ${r.team.maxAtOnce} at once on one step.`);
    for (const note of teamNotes(r)) print(`note ${note}`);
  };
  const needTeam = (r: Recipe): Team => {
    if (!r.team) throw new RecipeError("There's no team yet. Make one with `ai-connectors team set ...` or `ai-connectors team from-agents`.");
    return r.team;
  };
  const done = async (change: (r: Recipe) => string) => {
    print(await editTeam(repoDir, change, how));
    show(await loadRecipe(repoDir));
  };

  switch (action ?? "list") {
    case "list":
    case "show":
      show(await loadRecipe(repoDir));
      return;
    case "set":
      if (!args.length) throw new RecipeError('Give each member as name:cli:model:roles, like "Opus planner:claude:opus:plan,review".');
      return done((r) => {
        const members = args.map(parseMember);
        r.team = { members, leadPlanner: r.team?.leadPlanner && members.some((m) => m.name === r.team!.leadPlanner) ? r.team.leadPlanner : null, mergePlans: r.team?.mergePlans ?? "auto", maxAtOnce: r.team?.maxAtOnce ?? 4, backups: keepBackups(r.team?.backups, members) };
        r.phases = phasesForTeam(r.phases);
        return `Saved a team of ${members.length}.`;
      });
    case "from-agents":
      return done((r) => {
        r.team = teamFromAgents(r);
        r.phases = phasesForTeam(r.phases);
        return "Made a team from your current agents. Runs work the same until you change it.";
      });
    case "jobs":
    case "suggest": {
      const r = await loadRecipe(repoDir);
      const next = nextRole(r.team?.members ?? []);
      print("Jobs you can give a new agent (ai-connectors team add \"<name>\" --as <job>):");
      for (const t of ROLE_TEMPLATES) {
        print(`  ${t.id.padEnd(10)} ${t.title}${t.id === next.id ? "  (suggested next)" : ""}: ${t.summary}`);
      }
      print(`Each job fills in the roles, what it does and the skills that suit it; change any of it afterwards with team about, team skills or team roles.`);
      return;
    }
    case "add":
      return done((r) => {
        const team = needTeam(r);
        const name = args.join(" ").trim();
        if (opts.as !== undefined) {
          const job = roleTemplate(opts.as);
          if (!job) throw new RecipeError(`There's no job called "${opts.as}". Pick one of: ${ROLE_TEMPLATES.map((t) => t.id).join(", ")} (see ai-connectors team jobs).`);
          const cli = opts.cli ? parseAgentId(r, opts.cli) : (mainMember(r, opts.office ?? mainOffice(r).id)?.cli ?? onlyAgent(r) ?? "claude");
          const m = memberFromRole(job, { name, cli, model: !opts.model || opts.model === "default" ? null : opts.model }, findSkills(repoDir), team.members.map((x) => x.name));
          if (opts.roles) m.roles = parseRoles(opts.roles);
          if (opts.title) m.title = opts.title.trim().slice(0, 40) || m.title;
          if (opts.about) m.about = opts.about.trim() || m.about;
          if (opts.skills) m.skills = opts.skills.split(",").map((s: string) => s.trim()).filter(Boolean);
          if (opts.office) m.office = requireOffice(r, opts.office).id;
          team.members.push(m);
          if (team.members.length === 1) r.phases = phasesForTeam(r.phases);
          return `Added ${m.name}, the ${m.title}, on ${toolName(m.cli)}${m.skills.length ? ` with ${m.skills.join(", ")}` : ""}.`;
        }
        if (!name) throw new RecipeError('Name the new member: ai-connectors team add "Opus planner" --cli claude --model opus --roles plan,review');
        team.members.push({
          ...(opts.office ? { office: requireOffice(r, opts.office).id } : {}),
          name,
          title: opts.title?.trim().slice(0, 40) || null,
          focus: [],
          cli: parseCli(opts.cli),
          model: !opts.model || opts.model === "default" ? null : opts.model,
          roles: parseRoles(opts.roles),
          skills: opts.skills ? opts.skills.split(",").map((s: string) => s.trim()).filter(Boolean) : [],
          about: opts.about?.trim() || null,
        });
        return `Added ${name}.`;
      });
    case "remove":
      return done((r) => {
        const team = needTeam(r);
        const m = findMember(team, args.join(" "));
        team.members = team.members.filter((x) => x !== m);
        if (team.leadPlanner === m.name) team.leadPlanner = null;
        team.backups = keepBackups(team.backups, team.members);
        return `Removed ${m.name}.`;
      });
    case "ai":
      return done((r) => {
        const m = findMember(needTeam(r), args.slice(0, -1).join(" "));
        const next = moveMember(m, parseAgentId(r, args.at(-1) ?? ""));
        Object.assign(m, next);
        return `${m.name} now runs on ${toolName(m.cli)}.`;
      });
    case "one-agent":
      return done((r) => {
        const { recipe, lines } = oneAgentEach(r);
        Object.assign(r, recipe);
        return lines.length ? ["Each office runs on one main agent now:", ...lines.map((l) => `  ${l}`)].join("\n") : "Each office runs on one main agent already.";
      });
    case "model":
      return done((r) => {
        const m = findMember(needTeam(r), args.slice(0, -1).join(" "));
        const model = args.at(-1);
        if (!model) throw new RecipeError('Say the member and the model: ai-connectors team model "Opus planner" sonnet');
        m.model = model === "default" ? null : model;
        return `${m.name} now uses ${modelLabel(m.cli, m.model)}.`;
      });
    case "roles":
      return done((r) => {
        const m = findMember(needTeam(r), args.slice(0, -1).join(" "));
        m.roles = parseRoles(args.at(-1));
        return `${m.name} now does: ${m.roles.join(", ")}.`;
      });
    case "skills":
      return done((r) => {
        const m = findMember(needTeam(r), args.slice(0, -1).join(" "));
        const list = args.at(-1);
        if (!list) throw new RecipeError('Say the member and the skills: ai-connectors team skills "Opus planner" review-checklist,db-migrations');
        m.skills = list === "none" ? [] : [...new Set(list.split(",").map((x) => x.trim()).filter(Boolean))];
        const known = new Set(findSkills(repoDir).map((k) => k.name));
        const unknown = m.skills.filter((k) => !known.has(k));
        return `${m.name} now has ${m.skills.length ? `these skills: ${m.skills.join(", ")}` : "no skills"}.` +
          (unknown.length ? ` Not found on this computer yet: ${unknown.join(", ")}. See \`ai-connectors skills\`.` : "");
      });
    case "title":
      return done((r) => {
        const m = findMember(needTeam(r), args.slice(0, -1).join(" "));
        const text = args.at(-1)?.trim();
        if (!text) throw new RecipeError('Say the member and its job title: ai-connectors team title "Frontend" "Frontend developer" (or none)');
        m.title = text === "none" ? null : text.slice(0, 40);
        return m.title ? `${m.name} is now the ${m.title}. Work that fits that job goes to ${m.name} first.` : `Cleared ${m.name}'s job title.`;
      });
    case "preset": {
      const which = (args[0] ?? "").toLowerCase();
      if (!which) {
        throw new RecipeError(
          `Say which preset: software, software-lean, or a provider for the whole office (${Object.keys(PROVIDER_PRESETS).join(", ")}). For example: ai-connectors team preset deepseek`,
        );
      }
      if (which !== "software" && which !== "software-lean") {
        return done((r) => [...applyProviderOffice(r, which, findSkills(repoDir)).lines, "Check it with: ai-connectors doctor"].join("\n"));
      }
      const leanTeam = which === "software-lean";
      return done((r) => {
        const preset = presetFor(leanTeam ? softwareTeamLean(findSkills(repoDir)) : softwareTeam(findSkills(repoDir)), onlyAgent(r));
        // The low-usage team is what pressing Pro in the app sets up, so there is one cheap setup and not two.
        const pro = leanTeam ? pressPlan({ ...r, team: null }, "pro", findSkills(repoDir)) : null;
        if (pro) Object.assign(r, pro.recipe);
        else r.team = preset.team;
        r.phases = phasesForTeam(r.phases);
        const lines = r.team!.members.map((m) => {
          const s = preset.suggestions[m.name] ?? [];
          const on = s.filter((x) => x.ticked).map((x) => x.name);
          const missing = s.filter((x) => !x.installed).map((x) => x.name);
          return `  ${m.name} (${m.title}): ${on.length ? on.join(", ") : "no skills found on this computer"}${missing.length ? `; not on this computer: ${missing.join(", ")}` : ""}`;
        });
        const head = pro
          ? ["Saved one agent for software, with everything pressing Pro in the app sets:", ...pro.changes.map((c) => `  ${c}`)]
          : [`Saved the software team: a project manager, frontend and backend developers, a UI/UX designer, QA and DevOps${r.only ? `, all on ${onlyLabelOf(r)}` : ""}.`];
        return [...head, "Skills each one uses (change them with: ai-connectors team skills <member> <names>):", ...lines].join("\n");
      });
    }
    case "about":
      return done((r) => {
        const m = findMember(needTeam(r), args.slice(0, -1).join(" "));
        const text = args.at(-1)?.trim();
        if (!text) throw new RecipeError('Say the member and what it does: ai-connectors team about "Opus planner" "Plans the database work. Leaves payments alone."');
        m.about = text === "none" ? null : text.slice(0, 600);
        return m.about ? `${m.name}: ${m.about}` : `Cleared what ${m.name} does.`;
      });
    case "git":
      return done((r) => {
        const team = needTeam(r);
        const who = args.join(" ").trim();
        if (!who) throw new RecipeError('Say who handles git: ai-connectors team git "Opus planner" (or none)');
        const m = who.toLowerCase() === "none" ? null : findMember(team, who);
        for (const x of team.members) x.git = x === m;
        return m
          ? `${m.name} now writes the commit message when you keep changes. Pushing to GitHub still waits for you: ai-connectors push.`
          : "Nobody handles git now: kept changes get a plain commit message from the task.";
      });
    case "lead":
      return done((r) => {
        const team = needTeam(r);
        const m = findMember(team, args.join(" "));
        team.leadPlanner = m.name;
        return `${m.name} now leads planning and merges the plans.`;
      });
    case "merge":
      return done((r) => {
        const team = needTeam(r);
        const how = (args[0] ?? "").toLowerCase();
        if (how !== "auto" && how !== "pick") throw new RecipeError("Use `team merge auto` (the lead planner merges) or `team merge pick` (you choose one).");
        team.mergePlans = how;
        return how === "auto" ? "The lead planner will merge the plans." : "Runs will wait for you to pick a plan.";
      });
    case "backup":
      return done((r) => {
        const team = needTeam(r);
        const role = ROLE_NAMES[(args[0] ?? "").toLowerCase()];
        const who = args.slice(1).join(" ").trim();
        if (!role || !who) throw new RecipeError('Say the role and who backs it up: ai-connectors team backup plan "Astra", or team backup plan none.');
        if (who.toLowerCase() === "none") {
          delete team.backups[role];
          return `No backup for ${BACKUP_WORDS[role]} now; if everyone with that role runs low, anyone with usage left stands in.`;
        }
        const m = findMember(team, who);
        team.backups[role] = m.name;
        return `${m.name} takes over ${BACKUP_WORDS[role]} when everyone who does it runs low.`;
      });
    case "max":
      return done((r) => {
        const team = needTeam(r);
        const n = Number(args[0]);
        if (!Number.isInteger(n) || n < 1 || n > 12) throw new RecipeError("Give a number from 1 to 12.");
        team.maxAtOnce = n;
        return `At most ${n} members will work on one step at once.`;
      });
    case "off":
      print(
        await editTeam(repoDir, (r) => {
          if (!r.team) return "There was no team.";
          Object.assign(r, withoutTeam(r, []));
          r.phases = defaultPhasesFor(r.phases);
          return "Turned the team off. Claude and Codex share the work the classic way again.";
        }),
      );
      return;
    default:
      throw new RecipeError(`Unknown team action "${action}". Use list, set, add, remove, ai, one-agent, model, roles, lead, merge, max, backup, from-agents or off.`);
  }
}

/** Backups that still name a member. */
function keepBackups(backups: Team["backups"] | undefined, members: Team["members"]): Team["backups"] {
  const names = new Set(members.map((m) => m.name.toLowerCase()));
  return Object.fromEntries(Object.entries(backups ?? {}).filter(([, n]) => n && names.has(n.toLowerCase()))) as Team["backups"];
}

/** Phases without a team need an author on each; fill in the classic one where it's missing. */
function defaultPhasesFor(phases: Recipe["phases"]): Recipe["phases"] {
  return phases.map((p) => {
    const author = p.author ?? (p.kind === "build" ? "codex" : "claude");
    const reviewer = p.review === false ? null : p.reviewer ?? (author === "claude" ? "codex" : "claude");
    const { review: _drop, ...rest } = p;
    return { ...rest, author, reviewer };
  });
}

const FROM: Record<string, string> = { claude: "claude", codex: "codex", you: "you", me: "you" };

/** Show the shared memory, save a lesson or rule to it, or copy it into AGENTS.md and CLAUDE.md. */
export async function memoryCommand(
  cwd: string,
  action: string | undefined,
  args: string[],
  opts: { from?: string; rule?: boolean },
  print: Print,
): Promise<void> {
  const repoDir = await repoDirFor(cwd);
  const recipe = await loadRecipe(repoDir);
  const brain = new Brain(repoDir, recipe.brain);
  await brain.ensure();
  const sync = async () => {
    if (!recipe.brain.agentFiles) return;
    const { changed } = await syncAgentFiles(repoDir, brain);
    print(changed.length ? `Copied the shared memory into ${changed.join(" and ")}.` : "AGENTS.md already has the current memory.");
  };

  switch (action ?? "show") {
    case "show": {
      print(`Shared memory: ${join(brain.baseDir, "Memory")}`);
      const notes = await brain.memoryNotes(Number.MAX_SAFE_INTEGER);
      print(notes.trim() ? `\n${notes}` : "\nNo notes yet. Add one with: ai-connectors memory add \"<one line>\"");
      const clash = await brain.disagreements();
      if (clash.length) {
        print("\nThese notes may disagree:");
        for (const d of clash) print(`  ! ${describeDisagreement(d)}`);
      }
      return;
    }
    case "search": {
      const query = args.join(" ").trim();
      if (!query) throw new RecipeError('Say what to look for, e.g. ai-connectors memory search "auth tests"');
      const { hits, total } = await brain.search(query, 30);
      if (!hits.length) {
        print(`Nothing in the shared memory, decisions, runs or conversations mentions "${query}".`);
        return;
      }
      print(`${total} ${total === 1 ? "line mentions" : "lines mention"} "${query}"${total > hits.length ? `, the best ${hits.length} shown` : ""}:`);
      for (const h of hits) print(`  ${h.file}:${h.line}  ${h.text}`);
      return;
    }
    case "history": {
      const list = await brain.history(Number(args[0]) > 0 ? Number(args[0]) : 20);
      if (!list.length) {
        print("No changes recorded yet. Every lesson, rule and edit is recorded from now on, so you can undo it.");
        return;
      }
      for (const c of list) {
        const when = c.at.slice(0, 16).replace("T", " ");
        print(`  #${c.id}  ${when}  ${c.who}: ${c.what}${c.undone ? "  (undone)" : ""}`);
      }
      print('\nUndo one with: ai-connectors memory undo <number>');
      return;
    }
    case "undo": {
      const id = Number(String(args[0] ?? "").replace(/^#/, ""));
      if (!Number.isInteger(id) || id < 1) throw new RecipeError('Say which change to undo, e.g. ai-connectors memory undo 12. "ai-connectors memory history" lists them.');
      let done;
      try {
        done = await brain.undo(id, FROM[(opts.from ?? "you").toLowerCase()] ?? "you");
      } catch (err) {
        throw new RecipeError((err as Error).message);
      }
      print(`${done.what}.`);
      await sync();
      return;
    }
    case "add": {
      const text = args.join(" ").trim();
      if (!text) throw new RecipeError('Say what to remember, e.g. ai-connectors memory add "Run npm test before you push"');
      const from = FROM[(opts.from ?? "you").toLowerCase()];
      if (!from) throw new RecipeError(`--from: "${opts.from}" should be claude, codex or you.`);
      const kind = opts.rule ? "rule" : "lesson";
      const saved = await brain.remember(kind, text, from);
      print(saved.length ? `Saved to Memory/${kind === "rule" ? CONVENTIONS_FILE : LESSONS_FILE}.` : "That's already in shared memory.");
      if (saved.length) {
        for (const d of (await brain.disagreements()).filter((d) => d.yes.text.includes(saved[0]!) || d.no.text.includes(saved[0]!))) {
          print(`! It may disagree with another note. ${describeDisagreement(d)}`);
        }
        await sync();
      }
      return;
    }
    case "sync":
      if (!recipe.brain.agentFiles) {
        print("brain.agentFiles is off in ai-connectors.yaml, so AGENTS.md and CLAUDE.md are left alone.");
        return;
      }
      await sync();
      return;
    default:
      throw new RecipeError(`Unknown memory action "${action}". Use show, add, search, history, undo or sync.`);
  }
}

/** `ai-connectors skills`: the skills this project's agents and members can be given. */
export async function skillsCommand(cwd: string, print: Print, home?: string): Promise<void> {
  const repoDir = await repoDirFor(cwd);
  const found = findSkills(repoDir, home);
  if (!found.length) {
    print("No skills found yet. A skill is a folder with a SKILL.md file in:");
    for (const { dir } of skillDirs(repoDir, home)) print(`  ${dir}`);
    return;
  }
  for (const s of found) print(`${s.name}  (${s.from})${s.description ? `: ${s.description}` : ""}`);
  print("");
  print('Give one to a team member:  ai-connectors team add "Opus planner" --cli claude --roles plan --skills ' + (found[0]?.name ?? "name"));
  print("Or tick them on the Team page in the app (Claude and Codex have their own boxes there while the team is off).");
}

/**
 * `ai-connectors push`: push your branch to GitHub (or whichever remote it tracks). It shows what
 * would go where and asks first, unless you pass --yes. It never forces.
 */
export async function pushCommand(cwd: string, opts: { yes?: boolean }, print: Print, ask: (q: string) => Promise<string>): Promise<boolean> {
  const repoDir = await repoDirFor(cwd);
  const st = await pushStatus(repoDir);
  if (st.remote) print(`Remote: ${st.remote.name} (${st.remote.url})`);
  if (st.blocked) {
    print(st.blocked);
    return false;
  }
  print(`${st.ahead} commit${st.ahead === 1 ? "" : "s"} on ${st.branch} that ${st.upstream} doesn't have yet:`);
  for (const c of st.commits) print(`  ${c.sha.slice(0, 7)} ${c.subject}`);
  if (st.ahead > st.commits.length) print(`  and ${st.ahead - st.commits.length} more`);
  if (!opts.yes) {
    const answer = (await ask(`Push ${st.ahead === 1 ? "it" : "them"} to ${st.upstream}? [y/N] `)).trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") {
      print("Not pushed.");
      return false;
    }
  }
  const res = await pushBranch(repoDir, { remote: st.remote!.name, branch: st.branch!, head: st.head! });
  print(`Pushed ${res.pushed} commit${res.pushed === 1 ? "" : "s"} to ${res.to}.`);
  const recipe = await loadRecipe(repoDir).catch(() => null);
  if (recipe) await new Brain(repoDir, recipe.brain).logNote(`Pushed ${res.pushed} commit${res.pushed === 1 ? "" : "s"} to ${res.to}`).catch(() => undefined);
  return true;
}

/** `ai-connectors qa`: what QA checks by itself after each build, and the deploy command. */
export async function qaCommand(cwd: string, action: string | undefined, args: string[], print: Print): Promise<boolean> {
  const repoDir = await repoDirFor(cwd);
  const show = async () => {
    const r = await loadRecipe(repoDir);
    const found = r.test ? null : detectTestCommand(repoDir);
    const testLine = r.test ? `\`${r.test}\`` : found ? `\`${found}\` (found in the project)` : "none found; set one with ai-connectors qa test \"npm test\"";
    print(`QA runs the tests after each build: ${r.qa.tests ? "on" : "off"}. Test command: ${testLine}. Gives up after ${r.qa.timeoutMinutes} minutes.`);
    print(r.qa.start && r.qa.url ? `App check: starts \`${r.qa.start}\` and checks ${r.qa.url} answers.` : "App check: off. Turn it on with ai-connectors qa app \"npm run dev\" http://localhost:3000");
    print(r.deploy.command ? `Deploy: \`${r.deploy.command}\`, only when you run ai-connectors deploy and say yes.` : "Deploy: no command yet. Set one with ai-connectors qa deploy \"<your deploy command>\"");
    return true;
  };
  const edit = async (change: (r: Recipe) => string) => {
    print(await editTeam(repoDir, change));
    return show();
  };
  const text = args.join(" ").trim();
  const none = /^(none|off|-)$/i.test(text);
  switch ((action ?? "show").toLowerCase()) {
    case "show":
    case "list":
      return show();
    case "on":
    case "off": {
      const on = action!.toLowerCase() === "on";
      return edit((r) => {
        r.qa.tests = on;
        return on ? "QA runs the tests after every build now." : "QA no longer runs the tests by itself; reviewers still read the code.";
      });
    }
    case "test":
      if (!text) throw new RecipeError('Give the test command, like ai-connectors qa test "npm test", or none to find it by itself.');
      return edit((r) => {
        r.test = none ? null : text;
        return none ? "QA finds the test command by itself again." : `QA runs \`${text}\` after every build.`;
      });
    case "app": {
      if (none) {
        return edit((r) => {
          r.qa.start = null;
          r.qa.url = null;
          return "QA no longer starts the app.";
        });
      }
      const url = args[args.length - 1] ?? "";
      const start = args.slice(0, -1).join(" ").trim();
      if (!start || !/^https?:\/\//i.test(url)) throw new RecipeError('Give the start command and the address, like ai-connectors qa app "npm run dev" http://localhost:3000');
      return edit((r) => {
        r.qa.start = start;
        r.qa.url = url;
        return `After the tests pass, QA starts \`${start}\` on the run's branch and checks ${url} answers.`;
      });
    }
    case "deploy":
      if (!text) throw new RecipeError('Give the deploy command, like ai-connectors qa deploy "npm run deploy", or none.');
      return edit((r) => {
        r.deploy.command = none ? null : text;
        return none ? "This project has no deploy command now." : `Deploy runs \`${text}\` in this folder, only when you ask for it and say yes.`;
      });
    case "run": {
      // Run the checks now on this folder as it is. No agent is asked, so no tokens are used.
      const r = await loadRecipe(repoDir);
      const suites = r.test ? [{ dir: "", command: r.test }] : detectSuites(repoDir);
      const command = suitesCommand(suites);
      let ok = true;
      if (command) {
        print(`Running \`${command}\`...`);
        const res = await runSuites(suites, repoDir, r.qa.timeoutMinutes * 60_000);
        if (res.output) print(res.output.split("\n").slice(-30).join("\n"));
        print(testNote(res, r.qa.timeoutMinutes));
        ok = res.passed;
      } else print("No test command was set or found.");
      if (ok && r.qa.start && r.qa.url) {
        print(`Starting \`${r.qa.start}\` and checking ${r.qa.url}...`);
        const page = await checkPage({ start: r.qa.start, url: r.qa.url, cwd: repoDir });
        print(page.note);
        ok = page.ok;
      }
      return ok;
    }
    default:
      throw new RecipeError(`I don't know "qa ${action}". Use show, on, off, test, app, deploy or run.`);
  }
}

/** `ai-connectors deploy`: shows what would run where, then asks. Never runs on its own. */
export async function deployCommand(cwd: string, opts: { yes?: boolean }, print: Print, ask: (q: string) => Promise<string>): Promise<boolean> {
  const repoDir = await repoDirFor(cwd);
  const recipe = await loadRecipe(repoDir);
  const info = await deployInfo(repoDir, recipe);
  if (!info.command) {
    print('This project has no deploy command yet. Set one with ai-connectors qa deploy "<your deploy command>".');
    return false;
  }
  print(`Deploy runs \`${info.command}\` in ${info.dir}, on ${info.branch ?? "a detached commit"} at ${info.head ? info.head.slice(0, 7) : "no commit"}.`);
  if (info.uncommitted) print(`! ${info.uncommitted} file${info.uncommitted === 1 ? "" : "s"} in this folder aren't committed; they go out too.`);
  if (info.notKept.length) print(`! Not in this deploy, because you haven't kept them yet: ${info.notKept.map((t) => `"${t}"`).join(", ")}.`);
  if (!opts.yes) {
    const answer = (await ask("Run it? [y/N] ")).trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") {
      print("Nothing was deployed.");
      return false;
    }
  }
  const res = await runDeploy(repoDir, recipe, { command: info.command, head: info.head });
  if (res.output) print(res.output.split("\n").slice(-40).join("\n"));
  const summary = deploySummary(res);
  print(summary);
  await new Brain(repoDir, recipe.brain).logNote(summary).catch(() => undefined);
  return res.ok;
}

/** `ai-connectors saving`: token saving for small plans, and a token budget per run. */
export async function savingCommand(cwd: string, action: string | undefined, args: string[], print: Print): Promise<void> {
  const repoDir = await repoDirFor(cwd);
  const show = async () => {
    const r = await loadRecipe(repoDir);
    const perStep = tokensPerStep(await new RunStore(repoDir).list(), r);
    print(`Token saving: ${r.saving.on ? "on" : "off"}. Budget per run: ${r.saving.runTokens ? `${formatTokens(r.saving.runTokens)} tokens` : "none"}.`);
    if (r.saving.on) {
      print(
        `  One member works on each step, picked by job; no helpers or subagents; memory cut to ${LEAN.memory.toLocaleString("en-US")} characters of notes that fit the task;` +
          ` the newest chat messages only; shorter skills and baton; small tasks run as quick asks (add --full to run the whole plan).`,
      );
    }
    const full = estimateRun(lean(r), perStep);
    print(`  A full run: ${describeEstimate(full, null).replace(/^This run will likely use /, "")}`);
    if (hasNoAgents(r)) return;
    const quick = structuredClone(r);
    applyQuick(quick, { quick: true });
    print(`  A quick ask: ${describeEstimate(estimateRun(lean(quick), perStep), null).replace(/^This run will likely use /, "")}`);
  };
  const edit = async (change: (r: Recipe) => string) => {
    print(await editTeam(repoDir, change));
    await show();
  };
  switch ((action ?? "show").toLowerCase()) {
    case "show":
    case "list":
      return show();
    case "on":
      return edit((r) => {
        r.saving.on = true;
        return "Token saving is on.";
      });
    case "off":
      return edit((r) => {
        r.saving.on = false;
        return "Token saving is off.";
      });
    case "budget": {
      const n = parseTokens(args.join(" "));
      if (n === undefined) throw new RecipeError("Give a number of tokens, like 300k or 1.5m, or none: ai-connectors saving budget 300k");
      return edit((r) => {
        r.saving.runTokens = n;
        return n ? `Each run now stops before it passes ${formatTokens(n)} tokens.` : "Runs have no token budget now.";
      });
    }
    default:
      throw new RecipeError(`"${action}" isn't a saving action; use on, off, budget or show.`);
  }
}
