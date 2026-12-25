import { lstatSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, join as join_, relative } from "node:path";
import type { Adapters, AgentAdapter, StepOutcome, StepRequest } from "../adapters/types.js";
import { capabilitiesOf, looksTransient } from "../adapters/types.js";
import { applyReview, applyWork, blockingFindings, emptyBaton, forPerson, renderFinding, settled, type StepInfo } from "./baton.js";
import { agentFilesCurrent, linesRead, syncAgentFiles, withoutRead } from "./agentfiles.js";
import { stripSource } from "./memory.js";
import { Brain } from "./brain.js";
import { brakeHit, brakeText, goOnBrake, limitUsed, newBrake, readBrake, restBrake, startBrake, ticketBrake } from "./brake.js";
import { toolName } from "./agents.js";
import { inTurn } from "./files.js";
import {
  applyPatch,
  changedFiles,
  createPartWorktree,
  createWorktree,
  diffSince,
  gitRoot,
  hasCommits,
  removePartWorktree,
  snapshot,
} from "./git.js";
import { linkDependencies, unlinkDependencies } from "./packages.js";
import { brokenForBuilder, brokenPoints, type BrowserTest, newTokens, notTested, type QaTools, RETEST_TOKENS, TEST_ANSWER, TEST_TOKENS, testPrompt, type TestSession, testWords } from "./browsertest.js";
import { browserTicks, failedPoints, missedAsks, renumbered, setupFiles, settledTicks, ticksFor, worstTicks } from "./ticks.js";
import { attachedTo, canSee, picturesNote } from "./attached.js";
import { lookPrompt, pageProblems, pagesForBuilder, pagesForQa, touchesPages, type PageCheck } from "./pages.js";
import { checkPage, detectSuites, prepareCopy, qaFinding, runSuites, suitesCommand, testNote, type CommandResult, type QaResult, type TestSuite } from "./qa.js";
import { agentLabel, buildPrompt, COPY_NOTE, followUpPrompt, RULE_ASK, withWriteUp, WRITE_UP, type OtherWork, type Profile, type PromptContext } from "./prompts.js";
import { findOffice, needsGit, ownBranchOffice } from "./offices.js";
import { findSkills, skillsForPrompt, type Skill } from "./skills.js";
import { agentSettings, SavingSettings, type Phase, type Recipe, type TeamRole } from "./recipe.js";
import { assignParts } from "./presets.js";
import { describeEstimate, estimateRun, fitOrder, formatTokens, honestEstimate, lean, LEAN, overBudget, spentSoFar, startEstimate, ticketFloor, tokensPerStep } from "./saving.js";
import {
  crewOf,
  limitFor,
  memberOf,
  newPmState,
  needsQa,
  onCodex,
  outsideQa,
  outsideWorkers,
  PM_REPORT_SCHEMA,
  pmEdits,
  pmModel,
  pmProblem,
  pmSettings,
  PmReport,
  pmTools,
  qaMissingPrompt,
  interruptedNote,
  type PmStart,
  sensitiveTopics,
  SessionWatch,
  SIZE_LABEL,
  SIZING_SCHEMA,
  SizingReport,
  sizingPrompt,
  subagentsFor,
  withNote,
  workPrompt,
  type Crew as PmCrew,
  type PmAskKind,
  type PmState,
  type Size,
  type MemberProfile,
  type QaCheck,
  type SubagentDef,
} from "./pm.js";
import type { Turn } from "./conversation.js";
import { readyForWork } from "./officeai.js";
import { bestPhase, bestPlanLines, BUILD_IT, moreTools, moreToolsLines, planningModel, strongQa, type MoreTools } from "./best.js";
import { AboutYou } from "./aboutyou.js";
import { projectMap } from "./projectmap.js";
import { tickedMcp } from "./mcp.js";
import { goOnPrompt, ONE_CHAT_REPORT_SCHEMA, ONE_REPORT_SCHEMA, OneChatReport, ONE_TOOLS, OneReport, onePrompt, partOwner, SKETCH_DIR, SKETCH_LINES, topicsInFiles, worksAsOne } from "./onesession.js";
import { AGENT_LABEL, agentsUsed, fallbackOrder, solo } from "./solo.js";
import { BACKUP_WORDS, readyToRun, deskModelFor, deskName, findDesk, isReviewed, membersFor, pickMember, ROLE_WORDS, roleFor, teamDesks, type TeamDesk } from "./team.js";
import {
  AGENTS,
  ChatWorkReport,
  jsonSchemaFor,
  ReviewReport,
  WorkReport,
  WriteUp,
  type AgentName,
  type Finding,
  type Part,
  type Role,
} from "./schemas.js";
import {
  makeRunId,
  RunStore,
  sessionKey,
  STATE_DIR,
  workerKey,
  type JoinInfo,
  type NewRunEvent, type RunEvent, type RunState, type RunStatus, type StepUse } from "./store.js";
import { type SentBy, watchSent } from "./sent.js";
import { MAX_CRITERIA, MAX_INFO_ROUNDS, MAX_TITLE, ticketOfRun, TicketStore, writtenUp } from "./tickets.js";
import { CHEAP, LEFT_WORDS, mayTry, sensitiveWords, sensitiveWork, TOPIC_LINE, usualModel, watched, type Left } from "./trial.js";
import { LiveWatch, type LiveNote } from "./live.js";
import { countOf, sinceLast, totalOf, type TokenUse } from "./tokens.js";
import { computeUsage, freeAgainAt, newestLimits, timeText, usageSettings, UsageStore, type LimitReading, type UsageView } from "./usage.js";

/** What the model that takes a ticket over from Haiku hears first. */
const HANDED_NOTE = "A faster model had this ticket first. If it changed files, they are on this branch: look at them before you start, keep what is right and fix the rest.";

export interface RunnerOptions {
  repoDir: string;
  adapters: Adapters;
  onEvent?: (event: RunEvent) => void;
  now?: () => Date;
  /** Stop the run: the agents' programs end and the run pauses where it was, ready to resume. */
  signal?: AbortSignal;
  /** Where to look for the person's own skills (~/.claude/skills and the like). Defaults to the home folder. */
  home?: string;
  /** What the project's other offices are doing right now, for this run's prompts. The app passes it in. */
  others?: (run: string) => Promise<OtherWork[]>;
  /** Opens the pages a ticket changed and takes pictures. The app passes it in; the command line has no window for it. */
  pages?: (state: RunState, asked: string[], stopped: () => boolean) => Promise<PageCheck>;
  /** Keeps the made-up data a builder wrote for its pages. Answers whether there was any. */
  previewData?: (state: RunState, text: string) => Promise<boolean>;
  /** Pictures a ticket's sketches and keeps them. Answers with the folder they are in, or null when that didn't work. */
  sketches?: (state: RunState, pages: string[]) => Promise<string | null>;
  /** Runs a ticket's app and lends QA the tools to use it. The app passes it in, for the same reason. */
  browse?: Browse;
  /** The percentage of the 5-hour limit where a ticket stops while you're away, or null when you aren't. */
  awayStopAt?: () => number | null;
  /** How long to wait before each new try after a passing problem (a dropped connection, a busy server). For tests. */
  retryWaitsMs?: number[];
}

/** What a browser test works with while the ticket's app is up. */
export interface Browsing {
  session: TestSession;
  tools: QaTools;
  mode: BrowserTest["mode"];
  title: string;
  signedIn: boolean;
  loginFailed: string | null;
}

/**
 * Start a ticket's app, let work use it, and stop it again. Answers with what was recorded, or a note on why nothing
 * was tested. Throws when something borrowed is still in the ticket's copy.
 */
export type Browse = (state: RunState, o: { by: string; canLook: boolean; limit: number; only?: number[] | undefined; stopped: () => boolean }, work: (b: Browsing) => Promise<void>) => Promise<BrowserTest>;

/** Waits before the second and third try of a step that hit a passing problem. */
const RETRY_WAITS_MS = [5_000, 20_000];
/** The longest a provider's Retry-After may hold a step. */
const MAX_RETRY_WAIT_MS = 60_000;

/** Why a run paused when you stopped it. Chat replies say it as "I had to stop: you stopped it." */
export const STOPPED_REASON = "you stopped it";

/** The reason a signal carries when you stopped the work to tell it something: it goes on right after with your words. */
export const TOLD = "you told it something";

export interface ResumeOptions {
  /** Extra review rounds for a run that stopped at its round cap. */
  extraRounds?: number;
  /** For a run waiting on you to choose a plan: the plan's number, from 1. Leave out to have the lead planner merge them. */
  pick?: number;
  /** For a run waiting on you to approve its plan: go on and build it. A plain resume approves too. */
  approve?: boolean;
  /** For a run waiting on you to approve its plan: what to change. The planner redoes the plan with it. */
  feedback?: string;
  /** A new token budget for the whole run; null takes the budget off. Left out after a budget stop, the run gets its first budget again. */
  budget?: number | null;
  /** PM mode: the size you picked for the ticket, in place of the PM's. */
  size?: Size;
  /** The sketch you picked, from 1. With none, it builds without one. */
  sketch?: number;
  /** What you added to the task since: next for a finished run whose changes you haven't kept yet, or along with what is left. */
  more?: string;
  /** `more` is what you stopped the work for, so whoever changes files hears it before anything is checked. */
  told?: boolean;
  /** Pictures that came with your answer, by their whole paths. */
  pictures?: string[];
}

/** The steps of a PM ticket, as the baton and the office name them. */
const PM_PLAN: Phase = { name: "plan", kind: "plan", reviewer: null, maxRounds: 1, worktree: false };
/** What the builder's look at its own pages may use, on top of the ticket's limit. */
const LOOK_TOKENS = { cost: 80_000, tokens: 400_000 };
const PM_BUILD: Phase = { name: "build", kind: "build", reviewer: null, maxRounds: 1, worktree: true };

/** Why a run paused with a plan to approve. */
export const PLAN_READY_REASON = "the plan is ready. Approve it to start changing files, or say what to change";

const WORK_SCHEMA = jsonSchemaFor(WorkReport);
const CHAT_WORK_SCHEMA = jsonSchemaFor(ChatWorkReport);
const REVIEW_SCHEMA = jsonSchemaFor(ReviewReport);
const ChatSizingReport = SizingReport.extend(WriteUp.shape);
const CHAT_SIZING_SCHEMA = jsonSchemaFor(ChatSizingReport);
/** The most diff text a text-only reviewer gets in its prompt. */
const MAX_CONTEXT_DIFF = 60_000;

/** What each reviewer looks at hardest when a side reviews with helpers: lead, helper 2, helper 3. */
const BUILD_FOCUS = ["correctness: does it do what the plan says", "tests and edge cases", "safety, security and error handling"];
const PLAN_FOCUS = ["whether the plan solves the task", "missing steps and wrong assumptions about this repo", "risk: what could break, and the order of steps"];

/** Where one agent works for one step. The lead keeps its CLI session between steps; the others start fresh. */
interface Desk {
  worker: number;
  cwd: string;
  /** Tokens left before the ticket's limit: its session ends when it passes them. Codex can't be watched, so there it only counts after. */
  room?: number;
  extra: Partial<PromptContext>;
  lead?: boolean;
  name?: string;
  /** Runs this in place of the member's own model. */
  model?: string;
}

/** Who works on a step: an agent at a desk, with its team name when there is a team. */
interface Seat {
  agent: AgentName;
  worker: number;
  name?: string;
}

/** The members picked for a team step, lead first, and the swap that picked them if their role ran out. */
type Named = Seat & { name: string };

interface Crew {
  desks: TeamDesk[];
  swap?: { from: AgentName; to: AgentName; reason: string; early?: boolean; fromName?: string; toName?: string };
}

type Attempt =
  | { kind: "ok"; report: WorkReport | ReviewReport; subagents?: number }
  | { kind: "limit" | "error" | "format"; message: string; transient?: boolean };

/** Why a run paused after a passing problem outlasted its tries. Picking the run back up tries the step again. */
export function couldNotReach(who: string, message: string): string {
  return `${who} kept running into a passing problem (${firstLine(message).replace(/\.$/, "")}), even after waiting and trying again. Your work so far is saved, so pick the task back up when the connection or the service is back`;
}

/** Why a run failed: who stopped, at what, and what the program said. */
export function unfinished(who: string, phase: string, role: string, message: string): string {
  return `${who} couldn't finish ${role === "review" ? "the review" : `the ${phase} step`}: ${message}`;
}

/** The numbers of what was broken, to test only that again. */
const pointsToRetest = (t: BrowserTest): number[] => t.points.flatMap((p, i) => (p.went === "broken" ? [i] : []));

/** What a session that the usage brake stopped, or never let start, says. */
const HELD = "Stopped at the usage brake.";

/** Claude Code or Codex can't go on with the session it was asked for, so the step starts over in a new one. */
const lostSession = (o: StepOutcome): boolean => o.kind === "error" && /no conversation found|no rollout found|already has an active writer/i.test(o.message);

/** "a.ts, b.ts and c.ts", or the first few and how many more. */
function listed(files: readonly string[]): string {
  if (files.length > 4) return `${files.slice(0, 3).join(", ")} and ${files.length - 3} more files`;
  return files.length > 1 ? `${files.slice(0, -1).join(", ")} and ${files.at(-1)}` : (files[0] ?? "");
}

function firstLine(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return line.length > 200 ? line.slice(0, 199) + "…" : line;
}

function findingKey(f: Finding): string {
  return `${f.file ?? ""}|${f.note.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
}

/** Runs a recipe: each phase's author works, its reviewer checks, and the baton carries everything between them. */
/**
 * An answer that came back twice in a shape the app can't read, in plain words. What exactly was wrong
 * stays in the run's "retry" event, where a bug report can find it.
 */
export function unreadable(name: string): string {
  return `${name}'s answer came back twice in a form the app couldn't read. A small model often does this; a stronger model for ${name} on the Team page usually fixes it.`;
}

export class Runner {
  private readonly store: RunStore;
  private readonly usageStore: UsageStore;
  private readonly now: () => Date;

  constructor(private readonly opts: RunnerOptions) {
    this.store = new RunStore(opts.repoDir);
    this.usageStore = new UsageStore(join(opts.repoDir, STATE_DIR));
    this.now = opts.now ?? (() => new Date());
  }

  /** This project's average tokens per step in earlier runs, for the estimate and the budget. */
  private perStep: number | null = null;

  private async loadPerStep(recipe: Recipe): Promise<void> {
    try {
      this.perStep = tokensPerStep(await this.store.list(), recipe);
    } catch {
      this.perStep = null;
    }
  }

  async start(
    task: string,
    given: Recipe,
    extra: { conversation?: string | null; office?: string; workDir?: string | null; pm?: PmStart | null; /** What says the ticket is done, point by point. */ points?: string[]; /** Pictures that came with a question, by their whole paths. */ pictures?: string[]; /** A ticket's run, which the usage brake covers. */ ticket?: boolean; session?: Turn["session"]; routed?: boolean; writeUp?: { planFirst: boolean }; /** The work it builds on, when that isn't kept yet. */ stack?: { ticket: string; commit: string }; /** Someone outside wrote the task. */ outside?: boolean } = {},
  ): Promise<RunState> {
    readyToRun(given);
    const recipe = readyForWork(solo(lean(given)));
    // An office that may not touch the checkout gets a branch for every build step, or doesn't start.
    const ownBranch = ownBranchOffice(recipe, extra.office);
    if (ownBranch && recipe.phases.some((p) => p.kind === "build")) {
      if (!(await this.canBranch())) throw new Error(needsGit(ownBranch));
      recipe.phases = recipe.phases.map((p) => (p.kind === "build" ? { ...p, worktree: true } : p));
    }
    const at = this.now();
    const id = await this.store.claim(makeRunId(task, at));
    await this.store.init(id);
    const brain = new Brain(this.opts.repoDir, recipe.brain);
    await brain.ensure();
    const state: RunState = {
      id,
      task,
      repoDir: this.opts.repoDir,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
      status: "running",
      reason: null,
      pid: process.pid,
      recipe,
      phaseIndex: 0,
      stage: "author",
      round: 0,
      step: 0,
      sessions: { ...extra.session?.ids },
      ...(extra.session?.usd ? { sessionUsd: { ...extra.session.usd } } : {}),
      ...(extra.session?.use ? { sessionUse: { ...extra.session.use } } : {}),
      ...(extra.routed ? { routed: true } : {}),
      exhausted: [],
      cost: { claude: { usd: 0, tokens: 0, steps: 0 }, codex: { usd: 0, tokens: 0, steps: 0 } },
      // Plan limits belong to the account, so start from what earlier runs last saw.
      limits: await this.usageStore.load(),
      usageWarned: {},
      worktree: null,
      baton: emptyBaton(id, task, at.toISOString()),
      conversation: extra.conversation ?? null,
      ...(extra.writeUp ? { writeUp: { title: "", doneWhen: [], asked: 0, planFirst: extra.writeUp.planFirst } } : {}),
      ...(extra.points?.length ? { points: extra.points } : {}),
      ...(extra.pictures?.length ? { pictures: extra.pictures } : {}),
      ...(extra.office ? { office: extra.office, workDir: extra.workDir ?? null } : {}),
      budgetStep: recipe.saving?.runTokens ?? null,
      ...(extra.stack ? { stack: extra.stack } : {}),
      ...(extra.outside ? { outside: true } : {}),
    };
    // From its first step: the plan has to see the work it builds on too.
    if (extra.stack) await this.setUpWorktree(state);
    if (extra.ticket) startBrake((state.brake = newBrake(ticketBrake(recipe))), state.limits?.claude, at);
    // PM mode is for a development office's tickets, with a team that fits it.
    if (extra.pm && !extra.workDir && recipe.pm?.on) {
      const problem = pmProblem(recipe);
      if (problem) throw new Error(`This ticket can't run in project manager mode: ${problem}. Fix the team, or turn project manager mode off in Settings.`);
      state.pm = newPmState(extra.pm.size, extra.writeUp?.planFirst || extra.outside);
      // Only a session that builds alone draws them: it knows the design it goes on with.
      if (extra.pm.sketch && this.opts.sketches && !extra.outside && worksAsOne(recipe, crewOf(recipe)!)) state.pm.sketch = { stage: "draw", titles: [], pick: null };
      if (extra.pm.model) state.pm.model = extra.pm.model;
      else if (extra.pm.haiku && !extra.outside && !state.pm.planFirst && !state.pm.sketch && (!extra.pm.size || extra.pm.size === "small") && mayTry(recipe, task)) state.pm.haiku = { ...extra.pm.haiku };
    }
    await this.emit(state, { type: "run.started", task });
    if (recipe.saving?.on || recipe.saving?.runTokens) {
      await this.loadPerStep(recipe);
      const limit = recipe.saving.runTokens ?? null;
      await this.emit(state, { type: "budget", note: describeEstimate(estimateRun(recipe, this.perStep, !!state.pm && !!recipe.saving.oneSession), limit), tokens: 0, limit });
    }
    await this.persist(state);
    return this.advance(state);
  }

  async resume(id: string, options: ResumeOptions = {}): Promise<RunState> {
    const state = await this.store.load(id);
    // An outsider's ticket goes on from its plan only with your yes, or your words on it. A plain pick-up is neither.
    if (state.outside && (state.approval || state.pm?.ask?.kind === "plan") && !options.approve && !options.feedback?.trim()) return state;
    this.hold = new AbortController();
    // At the usage brake, a note that comes with your yes is something you add to the ticket. In PM mode the PM hears it.
    const more = options.more?.trim() || (state.brake?.ask && !state.pm ? options.feedback?.trim() : undefined);
    // A fix, or a change to a plan. Not your answer to a question, or what QA found.
    const replan = !options.approve && !!options.feedback?.trim() && ((!!state.approval && !state.approval.questions) || state.pm?.ask?.kind === "plan");
    if (((more && !this.fixesBroken(state, more)) || replan) && !state.outside && state.recipe.brain.learn) state.corrected = true;
    if (options.pictures?.length) state.pictures = [...(state.pictures ?? []), ...options.pictures];
    // Your words can change what "done" means, so the list may be written again. Without them it stays as it is.
    if (state.writeUp && ((more && !this.fixesBroken(state, more)) || options.feedback?.trim())) state.writeUp.open = true;
    if (state.status === "done") {
      if (!more || !state.worktree) return state;
      this.addMore(state, more);
    } else if (more) {
      const added = `Added to this ticket since: ${more}`;
      state.task = `${state.task}\n\n${added}`;
      if (options.told && !state.pm) this.toBuilder(state);
      if (state.pm) options = { ...options, feedback: options.told && state.pm.cut ? interruptedNote(added) : added };
      // A fix step works from its findings, so there it is one of them.
      else if (state.status === "stopped" || state.stage === "fix") state.baton.openFindings.push({ severity: "blocking", file: null, note: added });
    }
    // A run left as "running" was interrupted; it picks up at the step it was on.
    if (state.status === "stopped") {
      const phase = state.recipe.phases[state.phaseIndex];
      const extra = options.extraRounds ?? 1;
      if (phase) {
        phase.maxRounds = Math.max(phase.maxRounds, state.round) + extra;
        state.stage = "fix";
      }
    }
    if (options.budget !== undefined || state.overBudget) {
      state.recipe.saving ??= SavingSettings.parse({});
      const spent = spentSoFar(state).tokens;
      const limit = options.budget !== undefined ? options.budget : spent + (state.budgetStep ?? state.recipe.saving.runTokens ?? 0);
      state.recipe.saving.runTokens = limit || null;
      state.overBudget = false;
      const note = limit ? `The budget for this run is now ${formatTokens(limit)} tokens; it has used ${formatTokens(spent)}.` : "This run has no token budget now.";
      await this.emit(state, { type: "budget", note, tokens: spent, limit: limit || null });
    }
    if (state.recipe.saving?.runTokens) await this.loadPerStep(state.recipe);
    if (state.brake?.ask) goOnBrake(state.brake);
    else if (state.brake) restBrake(state.brake);
    // Limits may have reset since the run paused; try both agents again.
    state.exhausted = [];
    state.resumeAt = null;
    state.limits = newestLimits(state.limits, await this.usageStore.load());
    if (state.brake) startBrake(state.brake, state.limits.claude, this.now());
    state.status = "running";
    state.reason = null;
    state.pid = process.pid;
    await this.emit(state, { type: "run.resumed" });
    if (state.pm) {
      this.settlePm(state, options);
      await this.persist(state);
      return this.advance(state);
    }
    if (state.approval) await this.settleApproval(state, options.feedback);
    if (state.plans?.length) {
      if (options.pick !== undefined && !(options.pick >= 1 && options.pick <= state.plans.length)) {
        throw new Error(`There are ${state.plans.length} plans; pick a number from 1 to ${state.plans.length}.`);
      }
      const settled = await this.settlePlans(state, options.pick);
      await this.persist(state);
      if (!settled) return state;
    }
    await this.persist(state);
    return this.advance(state);
  }

  /** You told it something while it was checked, or as it went on to the next step: the one who made that work hears it first. */
  private toBuilder(state: RunState): void {
    if (state.recipe.phases[state.phaseIndex]) {
      if (state.stage === "review") state.stage = "fix";
      return;
    }
    state.phaseIndex = Math.max(0, state.recipe.phases.map((p) => p.kind).lastIndexOf("build"));
    state.stage = "fix";
  }

  /** Whether what you added is Fix these: the points QA found broken, and nothing of your own. */
  private fixesBroken(state: RunState, more: string): boolean {
    const tested = state.qa?.browser;
    return !!tested && brokenPoints(tested).length > 0 && more === brokenForBuilder(tested);
  }

  /** Open a finished run again for what you added to it. The work so far stays on its branch, and so do the sessions. */
  private addMore(state: RunState, more: string): void {
    const added = `Added to this ticket, with the work so far already on this branch: ${more}`;
    state.task = `${state.task}\n\n${added}`;
    // Fix these: what QA found broken is all that is new, so only that is tested again.
    const fixing = this.fixesBroken(state, more) ? state.qa!.browser! : null;
    if (state.pm) state.pm.retest = fixing ? pointsToRetest(fixing) : undefined;
    state.qa = fixing ? { tests: null, page: null, browser: fixing } : null;
    if (state.brake) goOnBrake(state.brake);
    if (state.recipe.saving?.runTokens) state.recipe.saving.runTokens = spentSoFar(state).tokens + (state.budgetStep ?? state.recipe.saving.runTokens);
    const pm = state.pm;
    if (pm) {
      const settings = pmSettings(state.recipe);
      Object.assign(pm, { stage: "work", tries: 0, qaNudged: false, asksNudged: false, looks: 0, looking: false, pageFails: 0, testFails: 0, qaRounds: 0, browserFails: 0, handoffFails: 0, note: added, nextPrompt: null });
      pm.limit = Math.max(pm.limit ?? 0, pm.tokens) + limitFor(pm.size ?? "normal", settings, null);
      if (pm.planFirst) Object.assign(pm, { stage: "size", sizing: null, planOk: false, announced: false });
      return;
    }
    // Every plan waits for you: plan the addition first. Otherwise build it right away.
    const plans = state.writeUp?.planFirst ? state.recipe.phases.findIndex((p) => p.kind === "plan") : -1;
    state.phaseIndex = plans >= 0 ? plans : state.recipe.phases.map((p) => p.kind).lastIndexOf("build");
    state.stage = "author";
    state.round = 0;
    state.qaTries = 0;
  }

  /** What the first session wrote the chat message up as. It goes in the task, so every later step works from it. */
  private takeWriteUp(state: RunState, w: WriteUp): void {
    if (!state.writeUp) return;
    const title = firstLine(w.title);
    const doneWhen = w.doneWhen.map((d) => d.trim()).filter(Boolean).slice(0, MAX_CRITERIA);
    // Once written, only your words open the list again: in a fix round it could drop the very point it failed.
    const takes = doneWhen.length > 0 && (!!state.writeUp.open || !state.writeUp.doneWhen.length);
    state.writeUp = { ...state.writeUp, title: (title || state.writeUp.title).slice(0, MAX_TITLE), ...(takes ? { doneWhen, open: false } : {}) };
    // The ticks were for the list before this one.
    if (takes) state.ticks = null;
    state.task = writtenUp(state.task, state.writeUp);
  }

  /** What says the ticket is done, as it stands now. */
  private pointsOf(state: RunState): string[] {
    return state.writeUp?.doneWhen ?? state.points ?? [];
  }

  /** A line on the person's pictures that this session hasn't had yet, for whoever does the work. QA goes by the list. */
  private async pictureNote(state: RunState, key: string, resumes: string | undefined, agent: AgentName, model: string | null | undefined): Promise<{ add: (prompt: string) => string; given: () => void }> {
    const owner = ticketOfRun(state);
    const files = owner ? await attachedTo(this.opts.repoDir, owner) : (state.pictures ?? []);
    const had = resumes ? (state.shownPictures?.[key] ?? []) : [];
    const note = picturesNote(files.filter((f) => !had.includes(f)), canSee(state.recipe, agent, model));
    return { add: (prompt) => (note ? `${prompt}\n\n${note}` : prompt), given: () => void (files.length && (state.shownPictures = { ...state.shownPictures, [key]: files })) };
  }

  // ---- PM mode ---------------------------------------------------------------------------------

  /** Your answer to a PM ticket that waited: go ahead, a note for the PM, or another size. */
  private settlePm(state: RunState, o: ResumeOptions): void {
    const pm = state.pm!;
    const settings = pmSettings(state.recipe);
    const note = o.feedback?.trim() || null;
    const ask = pm.ask;
    pm.ask = null;
    const cut = pm.cut;
    delete pm.cut;
    if (o.told) {
      // Work under way for the PM stopped too. The PM decides what to hand out again.
      for (const h of pm.handoffs ?? []) (pm.handoffDone ??= []).push(`- ${h.to} was stopped before finishing: ${h.job}`);
      pm.handoffs = [];
    }
    // The session has the ticket and the rules already, so it isn't told them again.
    if (cut && (pm.stage === "size" || pm.stage === "work")) pm.nextPrompt ??= goOnPrompt({ planOk: pm.stage === "work" && pm.planOk, size: null, note: null, ...(pm.planFirst ? { planFirst: true } : {}) });
    if (note && (pm.stage === "check" || pm.stage === "qa" || pm.stage === "browser")) {
      // The tests and QA don't take notes, so the PM hears yours first.
      pm.nextPrompt ??= "The change is built but not checked yet. Do what the person says below, then answer.";
      pm.stage = "work";
    }
    state.approval = null;
    if (o.size) {
      pm.forced = o.size;
      if (pm.sizing && pm.stage === "size") {
        pm.size = o.size;
        pm.sizeBy = "you";
        pm.limit = limitFor(o.size, settings, pm.sizing.estimateTokens);
        pm.announced = false;
      }
    }
    const replan = (why: string) => {
      // One session has the ticket already, so it only hears what's new.
      pm.note = why;
      state.task = `${state.task}\n\n${why}`;
      pm.sizing = null;
      pm.stage = "size";
      pm.announced = false;
    };
    if (!ask) {
      // Questions the PM asked, or a plain pick-up after Stop or a crash.
      if (pm.stage === "size" && pm.sizing?.questions.length) {
        if (note) replan(note);
        else pm.questionsDone = true;
      } else if (note) pm.note = [pm.note, note].filter(Boolean).join("\n");
      return;
    }
    if (ask.kind === "sketch" && pm.sketch) {
      const n = o.sketch && pm.sketch.titles[o.sketch - 1] ? o.sketch : null;
      pm.sketch = { ...pm.sketch, stage: "done", pick: n };
      pm.nextPrompt = `${n ? `The person picked sketch ${n}, ${pm.sketch.titles[n - 1]}. Build the page to look like it, with the project's own parts and styles.` : "The person picked none of the sketches. Build the page without one."} From here on, go on with the ticket by its rules and change the project's files.`;
      pm.note = note;
      return;
    }
    if (ask.kind === "plan") {
      // A note on its own changes the plan; with your go-ahead, it goes to the PM as it builds.
      if (note && !o.approve) replan(`Changes you asked for to the plan: ${note}`);
      else {
        pm.planOk = true;
        pm.note = note;
      }
      return;
    }
    if (ask.kind === "limit") {
      // Go ahead gives it as much again as it started with.
      const step = pm.size ? limitFor(pm.size, settings, pm.sizing?.estimateTokens ?? null) : settings.limits.normal;
      pm.limit = Math.max(pm.limit ?? 0, pm.tokens) + step;
    } else if (ask.kind === "bigger") {
      pm.size = "big";
      pm.sizeBy = "you";
      pm.planOk = true;
      pm.limit = Math.max(pm.tokens + settings.limits.normal, limitFor("big", settings, pm.sizing?.estimateTokens ?? null));
      pm.note = "The person agreed the ticket is bigger: carry on as a big ticket.";
    } else {
      pm.tries = 0;
      pm.qaNudged = false;
      pm.testFails = 0;
      pm.pageFails = 0;
      pm.browserFails = 0;
      pm.qaRounds = 0;
      pm.handoffFails = 0;
      pm.note = "The person asked you to try again.";
      // After QA on another AI found problems, the team fixes them; after QA couldn't check, QA tries again.
      if (pm.stage === "check" || (pm.stage === "qa" && pm.nextPrompt)) pm.stage = "work";
    }
    if (note) pm.note = note;
  }

  private async advancePm(state: RunState, pm: PmState): Promise<RunState> {
    const brain = new Brain(this.opts.repoDir, state.recipe.brain);
    const crew = crewOf(state.recipe);
    const one = !!crew && worksAsOne(state.recipe, crew);
    // An estimate to see while it works, from numbers alone.
    if (crew && !pm.tokens) pm.start ??= startEstimate(await this.store.list().catch(() => []), state.recipe, this.floorOf(state));
    while (state.status === "running") {
      if (this.stopped) {
        await this.finish(state, "paused", STOPPED_REASON);
        break;
      }
      if (!crew) {
        await this.finish(state, "failed", `This ticket can't run in project manager mode: ${pmProblem(state.recipe) ?? "the team changed"}.`);
        break;
      }
      if (one && (pm.stage === "size" || pm.stage === "work")) {
        if (!(await this.pmOne(state, pm, crew, brain)) && !this.tookOver()) break;
      } else if (pm.stage === "size") {
        if (!pm.sizing && !(await this.pmSize(state, pm, crew, brain))) break;
        if (!(await this.pmKeys(state, pm, crew)) || !(await this.pmDecide(state, pm, crew))) break;
      } else if (pm.stage === "work") {
        if (!(await this.pmWork(state, pm, crew, brain))) break;
      } else if (pm.stage === "check") {
        const checked = await this.pmCheck(state, pm);
        if (checked === "stop" && !this.tookOver()) break;
        const seen = checked === "done" ? await this.pmPages(state, pm, crew) : "again";
        if (seen === "stop" && !this.tookOver()) break;
        if (checked === "done" && seen === "done") {
          pm.stage = this.pmOutsideQa(state, pm, crew) ? "qa" : "browser";
        }
      } else if (pm.stage === "qa") {
        const checked = await this.pmQaStep(state, pm, crew, brain);
        if (checked === "stop" && !this.tookOver()) break;
        if (checked === "done") pm.stage = "browser";
      } else {
        const tested = await this.pmBrowser(state, pm, crew);
        if (tested === "stop" && !this.tookOver()) break;
        if (tested === "done") await this.finish(state, "done", null);
      }
      await this.persist(state);
    }
    await this.persist(state);
    return state;
  }

  /** A stronger model just took the ticket over, so the work goes on in place of stopping to ask you. */
  private handed = false;
  private tookOver(): boolean {
    const was = this.handed;
    this.handed = false;
    return was;
  }

  /** Haiku builds this ticket now. */
  private onHaiku(pm: PmState): boolean {
    return !!pm.haiku && !pm.haiku.left && !pm.model;
  }

  /** The ticket goes from Haiku to the usual model, in a new session that reads it from the start and looks at what is there. */
  private async handOver(state: RunState, pm: PmState, crew: PmCrew, why: Left, wrong?: string): Promise<void> {
    const settings = pmSettings(state.recipe);
    pm.haiku!.left = why;
    delete state.sessions[sessionKey(crew.pm.agent, crew.pm.worker)];
    delete pm.cut;
    Object.assign(pm, { stage: "size", sizing: null, announced: false, planOk: false, questionsDone: false, asksNudged: false, looking: false, looks: 0, tries: 0, testFails: 0, pageFails: 0, qaRounds: 0, browserFails: 0, nextPrompt: null, limit: Math.max(limitFor("normal", settings, null), pm.tokens + limitFor("small", settings, null)) });
    // It is known to be more than a small ticket, so at best quality it gets its plan at once.
    if (why === "size" && settings.best) pm.deep = true;
    if (wrong) pm.note = [`What was wrong with the first try: ${wrong}`, pm.note].filter(Boolean).join("\n");
    await this.emit(state, { type: "model.changed", text: `${pm.model ? pm.model.replace(/^./, (c) => c.toUpperCase()) : usualModel(crew, settings)} takes over from Haiku: ${LEFT_WORDS[why]}.` });
    await this.persist(state);
  }

  /** The PM stops and asks you. The ticket waits with the question; going ahead picks it up. tool: something broke that has nothing to do with how good the work is. */
  private async pmAsk(state: RunState, pm: PmState, kind: PmAskKind, text: string, tool = false): Promise<void> {
    if (this.onHaiku(pm) && (kind === "stuck" || kind === "limit" || kind === "bigger") && !tool) {
      this.handed = true;
      return this.handOver(state, pm, crewOf(state.recipe)!, kind === "bigger" ? "size" : "stuck", pm.haiku!.built ? text.replace(/ Go ahead .*$/, "") : undefined);
    }
    pm.ask = { kind, text };
    if (kind === "plan" && pm.sizing) state.approval = { plan: pm.sizing.plan, summary: pm.sizing.summary, planPhase: 0 };
    await this.emit(state, { type: "pm.asked", kind, text });
    await this.finish(state, "paused", text);
  }

  /**
   * One call to the PM's Claude Code session, watched live: the running token total, each subagent it calls
   * and when that one reports back. The app stops the session at the token limit, and when the PM runs more
   * devs at once than allowed or keeps calling a worker that fails.
   */
  private async pmCall(
    state: RunState,
    pm: PmState,
    crew: PmCrew,
    req: { prompt: string; access: "read" | "write"; schema: Record<string, unknown>; tools: string[]; agents: Record<string, SubagentDef>; cap: number | null; parts?: boolean; more?: MoreTools | null },
  ): Promise<{ outcome: StepOutcome; over: "limit" | "devs" | "fails" | null; watch: SessionWatch }> {
    const settings = pmSettings(state.recipe);
    const agent = crew.pm.agent;
    const adapter = this.opts.adapters[agent];
    if (!adapter) return { outcome: { kind: "error", message: `No agent called "${agent}" is set up.` }, over: null, watch: new SessionWatch() };
    if (this.heldBack(state)) return { outcome: { kind: "error", message: HELD }, over: null, watch: new SessionWatch() };
    const controller = new AbortController();
    const onStop = () => controller.abort();
    this.opts.signal?.addEventListener("abort", onStop, { once: true });
    this.hold.signal.addEventListener("abort", onStop, { once: true });
    if (this.stopped) controller.abort();
    const base = pm.tokens;
    let over: "limit" | "devs" | "fails" | null = null;
    let chain: Promise<unknown> = Promise.resolve();
    const later = (fn: () => Promise<unknown>) => {
      chain = chain.then(fn).catch(() => undefined);
    };
    let shown = base;
    let subTokens = 0;
    // The limit may count tokens by price; what each member used is always in tokens.
    let subRaw = 0;
    const steps = new Map<string, number>();
    const fails = new Map<string, number>();
    const stopFor = (why: "limit" | "devs" | "fails") => {
      if (over) return;
      over = why;
      controller.abort();
    };
    // One session doing the whole team's work: whose part it's on, going by the files it changes.
    let part: { desk: TeamDesk; step: number; files: string[]; from: number; rawFrom: number } | null = null;
    const endPart = (at: number, rawAt: number) => {
      if (!part) return;
      const { desk, step, files, from, rawFrom } = part;
      part = null;
      const tokens = at - from;
      subTokens += tokens;
      subRaw += rawAt - rawFrom;
      pm.workers[desk.name] = (pm.workers[desk.name] ?? 0) + tokens;
      const bucket = this.workerBucket(state, desk.agent, desk.worker);
      bucket.steps += 1;
      bucket.tokens += rawAt - rawFrom;
      const call = [...pm.calls].reverse().find((c) => c.name === desk.name && c.ok === null);
      if (call) Object.assign(call, { ok: true, tokens });
      later(() => this.emit(state, { type: "step.finished", step, phase: "build", role: "author", agent: desk.agent, round: 0, summary: `Changed ${listed(files)}.`, files, worker: desk.worker, name: desk.name, lead: true }));
    };
    const onPart = (file: string) => {
      const desk = partOwner(crew, file, part?.desk ?? null);
      if (!desk) return;
      if (part?.desk.name === desk.name) {
        if (!part.files.includes(file)) part.files.push(file);
        return;
      }
      // The message that opens a part counts for it; one that opens two counts for the first.
      const opened = part && part.from >= lastTotal;
      const from = opened ? watch.total : lastTotal;
      const rawFrom = opened ? watch.raw : lastRaw;
      endPart(from, rawFrom);
      const step = (state.step += 1);
      part = { desk, step, files: [file], from, rawFrom };
      const name = file.split("/").pop()!;
      pm.calls.push({ name: desk.name, job: "dev", task: `changes ${name}`, ok: null, tokens: 0 });
      later(() => this.emit(state, { type: "step.started", step, phase: "build", role: "author", agent: desk.agent, round: 0, worker: desk.worker, name: desk.name, lead: true, part: name }));
    };
    // The total before the message at hand.
    let lastTotal = 0;
    let lastRaw = 0;
    let newRaw = 0;
    let newTotal = 0;
    const watch: SessionWatch = new SessionWatch((e) => {
      if (e.kind === "edited" && req.parts) {
        const root = this.workDir(state);
        for (const f of e.files) onPart((isAbsolute(f) ? relative(root, f) : f).replace(/\\/g, "/"));
        return;
      }
      if (e.kind === "edited") {
        // The PM's own change: QA has to check it again after this.
        if (pm.calls[pm.calls.length - 1]?.job !== "pm") pm.calls.push({ name: crew.pm.name, job: "pm", task: "its own change", ok: true, tokens: 0 });
        return;
      }
      if (e.kind === "tokens") {
        lastTotal = newTotal;
        lastRaw = newRaw;
        newRaw = watch.raw;
        newTotal = e.total;
        pm.tokens = base + e.total;
        if (req.cap !== null && pm.tokens > req.cap) stopFor("limit");
        if (pm.tokens - shown >= 50_000) {
          shown = pm.tokens;
          const tokens = pm.tokens;
          later(() => this.emit(state, { type: "pm.tokens", tokens, limit: pm.limit }));
        }
        return;
      }
      const m = memberOf(crew, e.subagent);
      if (e.kind === "assigned") {
        // Codex holds to its own cap, and doesn't always say when one is done.
        if (!onCodex(crew) && m?.job === "dev" && watch.running().filter((id) => id.startsWith("dev-")).length > settings.maxDevs) stopFor("devs");
        pm.calls.push({ name: m?.desk.name ?? e.subagent, job: m?.job ?? "other", task: e.job, ok: null, tokens: 0 });
        if (!m) return;
        const step = (state.step += 1);
        steps.set(e.callId, step);
        later(() =>
          this.emit(state, {
            type: "step.started",
            step,
            phase: "build",
            role: m.job === "qa" ? "review" : "author",
            agent: m.desk.agent,
            round: 0,
            worker: m.desk.worker,
            name: m.desk.name,
            lead: true,
            ...(m.job !== "qa" && e.job ? { part: e.job } : {}),
          }),
        );
        return;
      }
      // reported
      const call = [...pm.calls].reverse().find((c) => c.ok === null && c.name === (m?.desk.name ?? e.subagent));
      if (call) {
        call.ok = e.ok;
        call.tokens = e.tokens;
      }
      subTokens += e.tokens;
      subRaw += e.raw;
      if (m) pm.workers[m.desk.name] = (pm.workers[m.desk.name] ?? 0) + e.tokens;
      if (!e.ok) {
        const n = (fails.get(e.subagent) ?? 0) + 1;
        fails.set(e.subagent, n);
        if (n > settings.retries) stopFor("fails");
      }
      const step = steps.get(e.callId);
      if (!m || step === undefined) return;
      for (const bucket of [this.workerBucket(state, m.desk.agent, m.desk.worker)]) {
        bucket.steps += 1;
        bucket.tokens += e.raw;
      }
      later(() =>
        this.emit(state, {
          type: "step.finished",
          step,
          phase: "build",
          role: m.job === "qa" ? "review" : "author",
          agent: m.desk.agent,
          round: 0,
          summary: e.text || (e.ok ? `${m.desk.name} reported back.` : `${m.desk.name} couldn't finish.`),
          worker: m.desk.worker,
          name: m.desk.name,
          lead: true,
        }),
      );
    }, settings.countBy, Object.keys(req.agents));
    const key = sessionKey(agent, crew.pm.worker);
    const resumes = state.sessions[key];
    const model = this.bossModel(state, crew);
    const pictures = await this.pictureNote(state, key, resumes, agent, model);
    const live = this.liveOn(state, agent, crew.pm.name, true, (id) => memberOf(crew, id)?.desk.name ?? null);
    const prompt = pictures.add(req.prompt), job = req.parts ? "the whole ticket" : pm.stage === "size" ? "sizing" : "build";
    const sent = this.sentOn(state, { name: crew.pm.name, agent, job, model: model ?? null, resumed: !!resumes }, { prompt, schema: req.schema, agents: req.agents, cwd: this.workDir(state) });
    let outcome: StepOutcome, began = false;
    try {
      outcome = await adapter.run({
        prompt,
        cwd: this.workDir(state),
        access: req.access,
        schema: req.schema,
        sessionId: resumes,
        allowedCommands: req.access === "write" ? this.testCommands(state) : [],
        model,
        agents: req.agents,
        tools: [...req.tools, ...(req.more?.tools ?? [])],
        ...(req.more ? { allow: req.more.allow, mcp: req.more.mcp } : {}),
        ...(state.outside ? { web: false } : req.more ? { web: req.more.web } : {}),
        light: settings.lightStart,
        short: req.parts === true,
        onLine: (line) => {
          began ||= /"type":\s*"(?:assistant|item\.)/.test(line);
          watch.feed(line);
          live.feed(line);
          sent?.feed(line);
        },
        ...this.brakeWatch(state),
        signal: controller.signal,
      });
    } finally {
      live.end();
      this.opts.signal?.removeEventListener("abort", onStop);
      this.hold.signal.removeEventListener("abort", onStop);
    }
    endPart(watch.total, watch.raw);
    if (onCodex(crew)) for (const c of pm.calls) c.ok ??= outcome.kind === "ok";
    await chain;
    if (outcome.kind === "ok") pictures.given();
    if (outcome.sessionId) state.sessions[key] = outcome.sessionId;
    if (this.told && outcome.kind !== "ok" && outcome.sessionId && (began || resumes)) pm.cut = true;
    this.ownUse(state, outcome, resumes);
    // The result has the real count of what the session wrote; a session that was stopped has only what was watched.
    const use = outcome.use ?? (watch.total ? watch.use() : undefined);
    const said = outcome.kind === "ok" ? (outcome.tokens ?? 0) : 0;
    const used = use ? countOf(use, settings.countBy) : said;
    if (used !== watch.total) {
      pm.tokens = base + used;
      if (req.cap !== null && pm.tokens > req.cap && !over) over = "limit";
    }
    const mine = Math.max(0, used - subTokens);
    const cost = this.costOf(state, agent);
    cost.steps += 1;
    cost.tokens += use ? totalOf(use) : said;
    const usd = this.usdOf(state, outcome, resumes);
    cost.usd += usd;
    const own = this.workerBucket(state, agent, crew.pm.worker);
    own.steps += 1;
    own.tokens += Math.max(0, (use ? totalOf(use) : said) - subRaw);
    pm.workers[crew.pm.name] = (pm.workers[crew.pm.name] ?? 0) + mine;
    this.recordUse(state, { name: crew.pm.name, agent, job, model: model ?? null, resumed: !!resumes, use, usd, limits: outcome.limits, ran: outcome.ran ?? watch.model });
    await sent?.save(use, outcome.ran ?? watch.model);
    await this.recordLimits(state, agent, outcome.limits);
    await this.emit(state, { type: "pm.tokens", tokens: pm.tokens, limit: pm.limit });
    return { outcome, over, watch };
  }

  /**
   * What to do when the PM's session didn't answer: the person stopped it, a plan limit, or a failure. A failure
   * is tried again as the settings say, then the PM asks you. Returns "again" to try once more.
   */
  private async pmTrouble(state: RunState, pm: PmState, crew: PmCrew, outcome: StepOutcome): Promise<"again" | "stop"> {
    if (this.stopped) {
      await this.finish(state, "paused", STOPPED_REASON);
      return "stop";
    }
    if (this.held) {
      await this.pauseAtBrake(state);
      return "stop";
    }
    if (outcome.kind === "limit") {
      if (!state.exhausted.includes(crew.pm.agent)) state.exhausted.push(crew.pm.agent);
      await this.pauseForLimits(state);
      return "stop";
    }
    const message = outcome.kind === "error" ? outcome.message : "it gave no answer";
    if (pm.tries < pmSettings(state.recipe).retries) {
      pm.tries += 1;
      await this.emit(state, { type: "retry", agent: crew.pm.agent, reason: firstLine(message), name: crew.pm.name, worker: crew.pm.worker });
      if (outcome.kind === "error" && (outcome.transient || looksTransient(message))) {
        const wait = (this.opts.retryWaitsMs ?? RETRY_WAITS_MS)[0] ?? 0;
        if (!(await this.waitFor(Math.min(outcome.retryAfterMs ?? wait, MAX_RETRY_WAIT_MS)))) {
          await this.finish(state, "paused", STOPPED_REASON);
          return "stop";
        }
      }
      return "again";
    }
    await this.pmAsk(state, pm, "stuck", `${crew.pm.name}'s session failed ${pm.tries + 1} times (${firstLine(message).replace(/\.$/, "")}). Go ahead to try again, or close the ticket.`, true);
    return "stop";
  }

  /** Its session is gone: a new one hears the ticket again, with whatever it was to do next, and goes on from the work so far. */
  private async newSession(state: RunState, pm: PmState, crew: PmCrew, outcome: StepOutcome): Promise<boolean> {
    const key = sessionKey(crew.pm.agent, crew.pm.worker);
    if (!state.sessions[key] || !lostSession(outcome)) return false;
    delete state.sessions[key];
    const done = pm.commit ? `Done on this ticket's branch so far:\n${pm.commit}` : state.worktree ? "Some work may be on this ticket's branch already. Look at what changed there first." : null;
    pm.note = [done, pm.nextPrompt, pm.note].filter(Boolean).join("\n\n") || null;
    pm.nextPrompt = null;
    await this.emit(state, { type: "session.lost", name: crew.pm.name });
    return true;
  }

  /** The PM reads the ticket and the code it needs, picks a size, plans, and lists what it has to ask. */
  private async pmSize(state: RunState, pm: PmState, crew: PmCrew, brain: Brain): Promise<boolean> {
    const settings = pmSettings(state.recipe);
    const stepNo = state.step + 1;
    await this.emit(state, { type: "step.started", step: stepNo, phase: "plan", role: "author", agent: crew.pm.agent, round: 0, worker: crew.pm.worker, name: crew.pm.name, lead: true, ...this.pmModelOf(state, crew) });
    const memory = await this.pmMemory(state, crew, brain);
    const cap = pm.limit ?? (pm.forced ? limitFor(pm.forced, settings, null) : settings.limits.normal);
    const more = await this.more(state);
    let formatIssue: string | null = null;
    for (;;) {
      const prompt = pm.nextPrompt ? withNote(pm.nextPrompt, pm.note) :
        sizingPrompt({ task: state.task, crew, settings, memory, forced: pm.forced, feedback: null, skills: this.profileFor(state, crew.pm.agent, crew.pm.name)?.skills ?? [] }) +
        (state.writeUp ? `\n\n${WRITE_UP}` : "") +
        (more ? `\n\n${bestPlanLines(more, null, false)}` : "") +
        (formatIssue ? `\n\nYour last answer didn't match the format asked (${formatIssue}). Answer again in that format.` : "");
      const { outcome, over } = await this.pmCall(state, pm, crew, { prompt, access: "read", schema: state.writeUp ? CHAT_SIZING_SCHEMA : SIZING_SCHEMA, tools: pmTools(null, false), agents: {}, cap, more });
      if (over === "limit") {
        pm.limit = cap;
        await this.pmAsk(state, pm, "limit", `${crew.pm.name} used the ${formatTokens(cap)}-token limit while still sizing the ticket. Go ahead to give it ${formatTokens(settings.limits.normal)} more, or close the ticket.`);
        return false;
      }
      if (outcome.kind !== "ok") {
        if (await this.newSession(state, pm, crew, outcome)) {
          pm.note = null; // the ticket it hears again has your words in it
          continue;
        }
        if ((await this.pmTrouble(state, pm, crew, outcome)) === "again") continue;
        return false;
      }
      if (pm.nextPrompt) pm.nextPrompt = pm.note = null;
      const parsed = (state.writeUp ? ChatSizingReport : SizingReport).safeParse(outcome.output);
      if (!parsed.success) {
        const issue = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "answer"}: ${i.message}`).join("; ");
        if (!formatIssue) {
          formatIssue = issue;
          await this.emit(state, { type: "retry", agent: crew.pm.agent, reason: issue, name: crew.pm.name, worker: crew.pm.worker });
          continue;
        }
        await this.pmAsk(state, pm, "stuck", `${unreadable(crew.pm.name)} Go ahead to try again, or close the ticket.`);
        return false;
      }
      pm.tries = 0;
      pm.sizing = { ...parsed.data, estimateTokens: await this.corrected(state, pm, parsed.data.estimateTokens) };
      if (state.writeUp) this.takeWriteUp(state, parsed.data as typeof parsed.data & WriteUp);
      pm.announced = false;
      if (bestPhase(settings, pm) === "look" && parsed.data.size !== "small") {
        // More than a small ticket: the strong model plans it, in the same session.
        pm.deep = true;
        pm.sizing = null;
        await this.persist(state);
        return this.pmSize(state, pm, crew, brain);
      }
      const size = pm.forced ?? parsed.data.size;
      const { corrected } = state;
      await this.record(state, PM_PLAN, "author", 0, stepNo, { agent: crew.pm.agent, worker: crew.pm.worker, name: crew.pm.name }, {
        summary: `${SIZE_LABEL[size]} ticket. ${parsed.data.summary}`,
        plan: parsed.data.plan,
        parts: null,
        decisions: [],
        filesChanged: [],
        tests: { command: null, passed: null },
        openQuestions: parsed.data.questions,
        next: parsed.data.questions.length ? "Answer the PM's questions." : "Build it.",
        lessons: [],
      }, undefined, brain);
      // Its answer has no room for a rule, so the step that builds is asked again.
      if (corrected) state.corrected = true;
      return true;
    }
  }

  /** One session sizes, plans and builds the ticket, doing each member's part itself; every later call goes on in it. */
  private async pmOne(state: RunState, pm: PmState, crew: PmCrew, brain: Brain): Promise<boolean> {
    const settings = pmSettings(state.recipe);
    const boss = { agent: crew.pm.agent, worker: crew.pm.worker, name: crew.pm.name };
    await this.yourPick(state, pm, crew);
    // What you added since may be about something it never works on.
    if (this.onHaiku(pm) && sensitiveWords(`${state.task}\n${pm.note ?? ""}`, settings)) await this.handOver(state, pm, crew, "topic");
    // It asked you something, or showed you a big ticket's plan, and you answered.
    let phase = bestPhase(settings, pm);
    if (pm.stage === "size" && pm.sizing && phase !== "plan" && !(await this.pmDecide(state, pm, crew))) return false;
    phase = bestPhase(settings, pm);
    const more = await this.more(state);
    pm.stage = "work";
    if (!state.worktree) await this.setUpWorktree(state);
    await this.persist(state);
    const test = this.testCommand(state);
    const started = !!state.sessions[sessionKey(boss.agent, boss.worker)];
    const cap = pm.limit ?? limitFor(pm.forced ?? "normal", settings, null);
    // Before your yes, an outsider's ticket gets no way to change anything.
    const sketching = pm.sketch?.stage === "draw";
    const reads = (!!state.outside && !pm.planOk) || (phase === "plan" && !sketching);
    // A session that was lost no longer knows the sketch you picked.
    const picked = pm.sketch?.pick && pm.sketch.file ? `\n\nThe person picked this sketch. Open it once, and build the page to look like it: ${join(pm.sketch.file, `${pm.sketch.pick}.html`)}` : "";
    const stepNo = (state.step += 1);
    await this.emit(state, { type: "step.started", step: stepNo, phase: "build", role: "author", agent: boss.agent, round: 0, worker: boss.worker, name: boss.name, lead: true, ...this.pmModelOf(state, crew) });
    const base = started
      ? phase === "plan"
        ? bestPlanLines(more!, pm.note, true)
        : (pm.nextPrompt ? withNote(pm.nextPrompt, pm.note) : goOnPrompt({ planOk: pm.planOk, size: pm.sizing ? pm.forced : null, note: pm.note, ...(pm.planFirst ? { planFirst: true } : {}) }))
      : onePrompt({
          task: state.task, crew, settings: this.onHaiku(pm) ? watched(settings) : settings, forced: pm.forced, limit: cap, testCommand: test,
          note: pm.haiku?.left ? [HANDED_NOTE, pm.note].filter(Boolean).join("\n") : pm.note,
          about: (name) => state.recipe.team?.members.find((m) => m.name === name)?.about ?? null,
          skills: this.teamSkills(state),
          memory: await this.pmMemory(state, crew, brain),
          appRunsTests: !!state.recipe.qa?.tests,
          ...(pm.planFirst && !pm.planOk ? { planFirst: true } : {}),
          ...(state.writeUp ? { writeUp: true } : {}),
          ...(phase === "look" || this.onHaiku(pm) ? { look: true } : {}),
          ...(this.onHaiku(pm) ? { never: TOPIC_LINE } : {}),
        }) + (phase === "plan" ? `\n\n${bestPlanLines(more!, null, true)}` : more ? `\n\n${moreToolsLines(more).join("\n")}` : "");
    let formatIssue: string | null = null;
    for (;;) {
      const whole = `${base}${state.corrected ? `\n\n${RULE_ASK}` : ""}${started ? "" : picked}${sketching ? `\n\n${SKETCH_LINES}` : ""}`;
      const prompt = formatIssue ? `${whole}\n\nYour last answer didn't match the format asked (${formatIssue}). Answer again in that format.` : whole;
      const { outcome, over } = await this.pmCall(state, pm, crew, { prompt, access: reads ? "read" : "write", schema: state.writeUp ? ONE_CHAT_REPORT_SCHEMA : ONE_REPORT_SCHEMA, tools: reads ? pmTools(null, false) : ONE_TOOLS, agents: {}, cap, parts: true, more });
      if (outcome.kind === "ok" || over) {
        pm.note = null;
        pm.nextPrompt = null;
      }
      if (over && this.lookOver(pm)) return true;
      if (over) {
        pm.limit = cap;
        await this.pmAsk(state, pm, "limit", `It reached its ${formatTokens(cap)}-token limit after using ${formatTokens(pm.tokens)}. The work so far is kept in the ticket's copy. Go ahead to give it ${formatTokens(limitFor(pm.size ?? "normal", settings, null))} more, or close the ticket.`);
        return false;
      }
      if (outcome.kind !== "ok") {
        if (await this.newSession(state, pm, crew, outcome)) return true;
        if ((await this.pmTrouble(state, pm, crew, outcome)) === "again") continue;
        return false;
      }
      const parsed = (state.writeUp ? OneChatReport : OneReport).safeParse(outcome.output);
      if (!parsed.success) {
        const issue = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "answer"}: ${i.message}`).join("; ");
        if (!formatIssue) {
          formatIssue = issue;
          await this.emit(state, { type: "retry", agent: boss.agent, reason: issue, name: boss.name, worker: boss.worker });
          continue;
        }
        await this.pmAsk(state, pm, "stuck", `${unreadable(boss.name)} Go ahead to try again, or close the ticket.`);
        return false;
      }
      pm.tries = 0;
      const r = parsed.data;
      const { corrected } = state;
      // Planning changes nothing, so a plan is all that can be done.
      if (phase === "plan" && r.outcome === "done") r.outcome = "big";
      if (state.writeUp) this.takeWriteUp(state, r as typeof r & WriteUp);
      if (sketching) return await this.showSketches(state, pm, boss.name, r.questions);
      const waits = r.outcome === "ask" || r.outcome === "big";
      if (!waits && r.commit.trim()) pm.commit = r.commit.trim();
      if (!waits && r.pages.length) pm.pages = r.pages;
      const looked = await this.afterLook(state, pm, r.preview);
      const ticked = state.ticks;
      await this.record(state, waits ? PM_PLAN : PM_BUILD, "author", 0, Math.max(stepNo, state.step), boss, {
        summary: r.summary, plan: r.plan || null, parts: null, decisions: r.decisions, filesChanged: r.filesChanged,
        tests: { command: null, passed: null }, openQuestions: r.outcome === "ask" ? r.questions : [], next: waits ? "Decide how to go on." : "Keep it or throw it away.", lessons: r.lessons,
      }, undefined, brain);
      if (await this.yourPick(state, pm, crew)) return true;
      if (this.onHaiku(pm)) {
        const files = [...state.baton.filesChanged, ...(state.worktree ? await changedFiles(state.worktree.path, state.worktree.base).catch(() => [] as string[]) : [])];
        const why: Left | null = sensitiveWork(r.touches, files, settings) ? "topic" : r.outcome === "big" || (r.size !== "small" && pm.forced !== "small") ? "size" : null;
        if (why) {
          if (corrected) state.corrected = true;
          await this.handOver(state, pm, crew, why);
          return true;
        }
        if (r.outcome === "done") pm.haiku!.built = true;
      }
      // What it touches adds up over the calls, and counts by its files too: QA's check doesn't rest on its own word.
      const touches = [...new Set([...(pm.sizing?.touches ?? []), ...r.touches, ...topicsInFiles(state.baton.filesChanged, settings.alwaysQa)])];
      // Shown its plan first because you want every plan: the size is what it says.
      const shown = (!!pm.planFirst && !pm.planOk) || phase === "plan";
      const size: Size = r.outcome === "big" && !shown ? "big" : r.size;
      pm.sizing = { size, why: r.why, questions: r.outcome === "ask" ? r.questions : [], plan: r.plan, files: r.filesChanged, findings: [], estimateTokens: waits ? await this.corrected(state, pm, r.estimateTokens) : (pm.sizing?.estimateTokens ?? pm.start ?? 0), touches, needs: [], summary: r.summary, feature: r.feature };
      if (phase === "look" && (r.outcome === "big" || r.size !== "small")) {
        pm.deep = true;
        // A stronger look at it comes next, in the same session.
        if (r.outcome === "big") return true;
      }
      // Big again after your go-ahead: asking the session once more would only go round.
      if (r.outcome === "stuck" || (r.outcome === "big" && pm.planOk)) {
        await this.pmAsk(state, pm, "stuck", `${boss.name} is stuck: ${r.summary} Go ahead to try again, add a note, or close the ticket.`);
        return false;
      }
      if (r.outcome === "big" && !shown && pm.forced && pm.forced !== "big") {
        await this.pmAsk(state, pm, "bigger", `${boss.name} found it's bigger than a ${pm.forced} ticket: ${r.summary} Go ahead to carry on as a big ticket, or close it.`);
        return false;
      }
      if (waits) {
        pm.stage = "size";
        pm.questionsDone = false;
        pm.announced = false;
        const goes = await this.pmDecide(state, pm, crew);
        if (goes && phase === "plan") pm.nextPrompt = BUILD_IT;
        return goes;
      }
      const fails = r.outcome === "done" ? forPerson(state, r.forPerson) : null;
      if (fails) {
        await this.pmAsk(state, pm, "stuck", `${boss.name} says it isn't right yet: ${fails.replace(/\.$/, "")}. Go ahead for another try, or close the ticket.`);
        return false;
      }
      // It says itself that a line of the ticket isn't done: it goes on once, and then you decide.
      const missed = r.outcome === "done" ? missedAsks(r.asks) : [];
      if (missed.length) {
        if (!pm.asksNudged) {
          pm.asksNudged = true;
          pm.nextPrompt = `You answered done, but by your own check the ticket isn't:\n${missed.map((f) => `- ${f.note}`).join("\n")}\n\nDo what is missing, then answer.`;
          return true;
        }
        await this.pmAsk(state, pm, "stuck", `${boss.name} left something out: ${missed.slice(0, 3).map((f) => f.note).join(" ")} Go ahead for another try, or close the ticket.`);
        return false;
      }
      // Its own word, until QA gives theirs. On a small ticket nobody else checks.
      state.ticks = looked && !r.ticks.length ? ticked : ticksFor(state, this.pointsOf(state), settledTicks(renumbered(r.ticks, (r as Partial<WriteUp>).doneWhen ?? [], this.pointsOf(state))), "builder", boss.name);
      // Done: a size it turned out to have asks nothing any more.
      pm.planOk = true;
      pm.questionsDone = true;
      await this.pmDecide(state, pm, crew);
      // It only learned the size on the way, so a fix round keeps the limit it worked with.
      if (pm.tokens > (pm.limit ?? 0)) pm.limit = cap;
      pm.stage = "check";
      return true;
    }
  }

  /** The model you picked on the ticket, also while it works. It wins over Haiku's turn. Answers whether that ended it. */
  private async yourPick(state: RunState, pm: PmState, crew: PmCrew): Promise<boolean> {
    const id = ticketOfRun(state), own = id ? (await new TicketStore(this.opts.repoDir).get(id).catch(() => null))?.model : undefined;
    if (!own || own === pm.model) return false;
    const was = this.onHaiku(pm) && own !== CHEAP;
    pm.model = own;
    if (was) await this.handOver(state, pm, crew, "you");
    return was;
  }

  /** Take the sketches out of the ticket's copy, picture them, and ask you which one to build. Without any, it just builds. */
  private async showSketches(state: RunState, pm: PmState, name: string, titles: string[]): Promise<boolean> {
    const from = join(this.workDir(state), SKETCH_DIR);
    const pages = [1, 2, 3].flatMap((n) => {
      try {
        const at = lstatSync(join(from, `${n}.html`));
        return at.isFile() && at.size < 300_000 ? [readFileSync(join(from, `${n}.html`), "utf8")] : [];
      } catch {
        return [];
      }
    });
    await rm(from, { recursive: true, force: true });
    const file = pages.length ? await this.opts.sketches!(state, pages).catch(() => null) : null;
    pm.sketch = { stage: "done", titles: pages.map((_, i) => firstLine(titles[i] ?? "").slice(0, 60) || `Sketch ${i + 1}`), pick: null, ...(file ? { file } : {}) };
    if (!file) {
      pm.nextPrompt = "The sketches couldn't be shown, so build the page without them. Go on with the ticket by its rules and change the project's files.";
      return true;
    }
    pm.sketch.stage = "pick";
    await this.pmAsk(state, pm, "sketch", `${name} made ${pages.length === 1 ? "a sketch" : `${pages.length} sketches`}. Pick one to build, or go ahead without one.`);
    return false;
  }

  /** Every skill ticked for a member, once each, cut to what token saving allows. */
  private teamSkills(state: RunState): Array<{ name: string; description: string; body: string }> {
    const picked = [...new Set((state.recipe.team?.members ?? []).flatMap((m) => m.skills ?? []))];
    if (!picked.length) return [];
    try {
      this.skillCache ??= findSkills(this.opts.repoDir, this.opts.home);
    } catch {
      this.skillCache = [];
    }
    return skillsForPrompt(picked, this.skillCache, { each: LEAN.skillEach, total: LEAN.skillsTotal }).skills;
  }

  /** The PM's guess, corrected by what this project's finished tickets really used. */
  private async corrected(state: RunState, pm: PmState, guess: number): Promise<number> {
    pm.guess = guess;
    return honestEstimate(guess, await this.store.list().catch(() => []), state.recipe, this.floorOf(state));
  }

  /** The least this ticket likely comes to, by the models its builder and QA run on. */
  private floorOf(state: RunState): number {
    const crew = crewOf(state.recipe)!;
    const settings = pmSettings(state.recipe);
    return ticketFloor(state.recipe, [this.bossModel(state, crew), ...(crew.qa && settings.qa ? [crew.qa.desk.model ?? settings.qaModel ?? settings.workerModel] : [])]);
  }

  /** Asks you for a worker's missing key once the size says who works, before anyone builds. */
  private async pmKeys(state: RunState, pm: PmState, crew: PmCrew): Promise<boolean> {
    const settings = pmSettings(state.recipe);
    const s = pm.sizing!;
    const size = pm.forced ?? s.size;
    const desks = [...outsideWorkers(crew, size, s, settings), ...(crew.qa && outsideQa(crew) && needsQa(size, s, settings) ? [crew.qa] : [])].map((m) => m.desk);
    for (const d of desks) {
      const problem = this.opts.adapters[d.agent]?.keyProblem?.();
      if (!problem) continue;
      await this.pmAsk(state, pm, "stuck", `${d.name} can't start yet: ${problem} Go ahead once it's there, or close the ticket.`);
      return false;
    }
    return true;
  }

  /** After sizing: ask the PM's questions, wait for your go-ahead on a big ticket, or start the work. */
  private async pmDecide(state: RunState, pm: PmState, crew: PmCrew): Promise<boolean> {
    const settings = pmSettings(state.recipe);
    const s = pm.sizing!;
    pm.size = pm.forced ?? s.size;
    pm.sizeBy = pm.forced ? "you" : "pm";
    pm.limit = Math.max(limitFor(pm.size, settings, s.estimateTokens), pm.limit ?? 0);
    if (!pm.announced) {
      pm.announced = true;
      await this.emit(state, { type: "pm.sized", size: pm.size, by: pm.sizeBy ?? "pm", why: s.why, estimate: s.estimateTokens, limit: pm.limit, name: crew.pm.name });
    }
    if (s.questions.length && !pm.questionsDone) {
      state.approval = { plan: s.plan, summary: s.summary, planPhase: 0 };
      await this.finish(state, "paused", `${crew.pm.name} has ${s.questions.length === 1 ? "a question" : `${s.questions.length} questions`} before the team starts`);
      return false;
    }
    // At best quality you see what a new feature will be before anyone builds it.
    const spec = s.feature && bestPhase(settings, pm) === "plan";
    if ((pm.size === "big" || pm.planFirst || spec) && !pm.planOk) {
      await this.pmAsk(
        state,
        pm,
        "plan",
        `${pm.size === "big" ? "It's a big ticket, so it" : "The plan is ready. It"} waits for your go-ahead. ${crew.pm.name} estimates ${formatTokens(s.estimateTokens)} tokens${pm.size === "big" ? `, with up to ${settings.maxDevs} devs at once` : ""}; the limit would be ${formatTokens(pm.limit)}. Go ahead to build it, pick a smaller size, or say what to change in the plan.`,
      );
      return false;
    }
    if (bestPhase(settings, pm) === "plan") pm.planOk = true;
    pm.stage = "work";
    return true;
  }

  /** The PM and its crew build and check the ticket on its branch. */
  private async pmWork(state: RunState, pm: PmState, crew: PmCrew, brain: Brain): Promise<boolean> {
    const settings = pmSettings(state.recipe);
    const s = pm.sizing!;
    const size = pm.size ?? s.size;
    if (!state.worktree) await this.setUpWorktree(state);
    const test = this.testCommand(state);
    const profile = (name: string): MemberProfile => {
      const m = state.recipe.team?.members.find((x) => x.name === name);
      const picked = m?.skills ?? [];
      if (picked.length && !this.skillCache) {
        try {
          this.skillCache = findSkills(this.opts.repoDir, this.opts.home);
        } catch {
          this.skillCache = [];
        }
      }
      const found = picked.map((n) => (this.skillCache ?? []).find((k) => k.name === n));
      return {
        about: m?.about ?? null,
        // Codex has no way to load a skill for a subagent ahead, so the subagent hears its name and opens it itself.
        preload: onCodex(crew) ? [] : found.flatMap((k) => (k?.claudeName ? [k.claudeName] : [])),
        other: onCodex(crew) ? picked : picked.filter((_, i) => !found[i]?.claudeName),
      };
    };
    const check: QaCheck = { diffOnly: settings.qaDiffOnly, appRunsTests: settings.qaDiffOnly && !!state.recipe.qa?.tests && !!test, base: state.worktree?.base ?? null };
    const outside = outsideWorkers(crew, size, s, settings);
    // Jobs the PM handed to members on other AIs run first; the PM hears their reports next.
    if ((pm.handoffs?.length || pm.handoffDone?.length) && !(await this.pmHandoffs(state, pm, crew, brain))) return false;
    const more = await this.more(state);
    const agents = subagentsFor(crew, size, s, settings, profile, test, check, more);
    const qaId = crew.qa && agents[crew.qa.id] ? crew.qa.id : null;
    const outsideQaFor = this.pmOutsideQa(state, pm, crew) ? { name: crew.qa!.desk.name, tool: toolName(crew.qa!.desk.agent) } : null;
    const qaRequired = needsQa(size, s, settings) && !!qaId;
    const stepNo = state.step + 1;
    await this.emit(state, { type: "step.started", step: stepNo, phase: "build", role: "author", agent: crew.pm.agent, round: 0, worker: crew.pm.worker, name: crew.pm.name, lead: true, ...this.pmModelOf(state, crew) });
    let formatIssue: string | null = null;
    for (;;) {
      const base = pm.nextPrompt ? withNote(pm.nextPrompt, pm.note) : workPrompt({ task: state.task, crew, size, sizing: s, settings, agents, limit: pm.limit ?? limitFor(size, settings, s.estimateTokens), qaRequired, testCommand: test, note: pm.note, check, outsideQa: outsideQaFor, outside });
      const whole = `${base}${state.corrected ? `\n\n${RULE_ASK}` : ""}`;
      const prompt = formatIssue ? `${whole}\n\nYour last answer didn't match the format asked (${formatIssue}). Answer again in that format.` : whole;
      const callsBefore = pm.calls.length;
      const { outcome, over } = await this.pmCall(state, pm, crew, { prompt, access: "write", schema: PM_REPORT_SCHEMA, tools: pmTools(size, Object.keys(agents).length > 0, pmEdits(size, settings, crew)), agents, cap: pm.limit, more });
      // Your note and any nudge were heard once the PM's session ran; a session that never started hears them again.
      if (outcome.kind === "ok" || over) {
        pm.note = null;
        pm.nextPrompt = null;
      }
      if (over === "limit" && this.lookOver(pm)) return true;
      if (over === "limit") {
        const step = limitFor(size, settings, s.estimateTokens);
        await this.pmAsk(state, pm, "limit", `It reached its ${formatTokens(pm.limit ?? 0)}-token limit after using ${formatTokens(pm.tokens)}. The work so far is kept in the ticket's copy. Go ahead to give it ${formatTokens(step)} more, or close the ticket.`);
        return false;
      }
      if (over === "devs") {
        await this.pmAsk(state, pm, "stuck", `${crew.pm.name} started more than ${settings.maxDevs} devs at once, so I stopped it. Go ahead to let it carry on with at most ${settings.maxDevs}, or close the ticket.`);
        return false;
      }
      if (over === "fails") {
        const failed = pm.calls.slice(callsBefore).filter((c) => c.ok === false).map((c) => c.name);
        await this.pmAsk(state, pm, "stuck", `${[...new Set(failed)].join(" and ") || "A worker"} kept failing, so ${crew.pm.name} stopped after ${settings.retries === 1 ? "one more try" : `${settings.retries} more tries`}. Go ahead to try again, or close the ticket.`);
        return false;
      }
      if (outcome.kind !== "ok") {
        if (await this.newSession(state, pm, crew, outcome)) return true;
        if ((await this.pmTrouble(state, pm, crew, outcome)) === "again") continue;
        return false;
      }
      const parsed = PmReport.safeParse(outcome.output);
      if (!parsed.success) {
        const issue = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "answer"}: ${i.message}`).join("; ");
        if (!formatIssue) {
          formatIssue = issue;
          await this.emit(state, { type: "retry", agent: crew.pm.agent, reason: issue, name: crew.pm.name, worker: crew.pm.worker });
          continue;
        }
        await this.pmAsk(state, pm, "stuck", `${unreadable(crew.pm.name)} Go ahead to try again, or close the ticket.`);
        return false;
      }
      pm.tries = 0;
      const r = parsed.data;
      await this.record(state, PM_BUILD, "author", 0, Math.max(stepNo, state.step + 1), { agent: crew.pm.agent, worker: crew.pm.worker, name: crew.pm.name }, {
        summary: r.summary,
        plan: null,
        parts: null,
        decisions: r.decisions,
        filesChanged: r.filesChanged,
        tests: { command: test, passed: r.qa.passed },
        openQuestions: r.question ? [r.question] : [],
        next: r.outcome === "done" ? "Keep it or throw it away." : (r.question ?? "Decide how to go on."),
        lessons: r.lessons,
      }, undefined, brain);
      if (r.outcome === "bigger") {
        await this.pmAsk(state, pm, "bigger", `${crew.pm.name} found it's bigger than a ${size} ticket: ${r.question ?? r.summary} Go ahead to carry on as a big ticket, or close it.`);
        return false;
      }
      if (r.outcome === "handoff") {
        const byName = (n: string) => outside.find((m) => m.desk.name.toLowerCase() === n.trim().toLowerCase());
        const bad = r.handoffs.filter((h) => !byName(h.to)).map((h) => h.to);
        if (!r.handoffs.length || bad.length) {
          const issue = !r.handoffs.length
            ? "outcome handoff with no handoffs"
            : `handoffs name ${bad.join(", ")}, who ${bad.length === 1 ? "isn't" : "aren't"} on another AI on this ticket; hand off only to ${outside.map((m) => m.desk.name).join(", ") || "nobody here"}`;
          if (!formatIssue) {
            formatIssue = issue;
            continue;
          }
          await this.pmAsk(state, pm, "stuck", `${crew.pm.name} handed work to someone it can't (${issue}). Go ahead to try again, or close the ticket.`);
          return false;
        }
        pm.handoffs = r.handoffs.map((h) => ({ to: byName(h.to)!.desk.name, job: h.job, files: h.files }));
        pm.handoffFails = 0;
        return true;
      }
      if (r.outcome === "stuck") {
        await this.pmAsk(state, pm, "stuck", `${crew.pm.name} is stuck: ${r.question ?? r.summary} Go ahead to try again, add a note, or close the ticket.`);
        return false;
      }
      if (qaRequired) {
        // QA has to have checked it after the last change it made, and passed it.
        const lastBuild = pm.calls.map((c) => c.job !== "qa" && c.job !== "other").lastIndexOf(true);
        const qaAfter = pm.calls.slice(lastBuild + 1).filter((c) => c.job === "qa" && c.ok);
        if (!qaAfter.length) {
          if (!pm.qaNudged) {
            pm.qaNudged = true;
            pm.nextPrompt = qaMissingPrompt(qaId!);
            return true;
          }
          await this.pmAsk(state, pm, "stuck", `${crew.pm.name} finished twice without ${crew.qa!.desk.name}'s QA check, which this ticket needs. Go ahead to try again, or close the ticket.`);
          return false;
        }
        if (r.qa.passed === false) {
          await this.pmAsk(state, pm, "stuck", `QA still finds problems after the fixes: ${r.qa.findings.slice(0, 3).join("; ") || r.summary}. Go ahead for another try, or close the ticket.`);
          return false;
        }
      }
      if (r.pages.length) pm.pages = r.pages;
      await this.afterLook(state, pm, r.preview);
      const fails = forPerson(state, r.forPerson);
      if (fails) {
        await this.pmAsk(state, pm, "stuck", `${crew.pm.name} says it isn't right yet: ${fails.replace(/\.$/, "")}. Go ahead for another try, or close the ticket.`);
        return false;
      }
      const ticks = settledTicks(r.ticks);
      state.ticks = ticksFor(state, this.pointsOf(state), ticks, r.qa.called ? "pm" : "builder", crew.pm.name);
      const unmet = r.qa.called ? failedPoints(this.pointsOf(state), ticks) : [];
      if (unmet.length) {
        await this.pmAsk(state, pm, "stuck", `QA still finds a point that isn't met: ${unmet.slice(0, 3).map((f) => f.note.replace(/^Not met: /, "")).join("; ")} Go ahead for another try, or close the ticket.`);
        return false;
      }
      pm.stage = "check";
      return true;
    }
  }

  /**
   * The jobs the PM handed to members on other AIs, one after another on the ticket's branch, each in a step of its
   * own the way the full team's way runs a part of a split build. Their reports go to the PM's session next.
   */
  private async pmHandoffs(state: RunState, pm: PmState, crew: PmCrew, brain: Brain): Promise<boolean> {
    const settings = pmSettings(state.recipe);
    const members = [...crew.devs, ...crew.extras];
    pm.handoffDone ??= [];
    while (pm.handoffs?.length) {
      if (this.stopped) {
        await this.finish(state, "paused", STOPPED_REASON);
        return false;
      }
      const h = pm.handoffs[0]!;
      const m = members.find((x) => x.desk.name === h.to);
      if (!m) {
        pm.handoffs.shift();
        pm.handoffDone.push(`- ${h.to} isn't on the team any more, so nobody did: ${h.job}`);
        continue;
      }
      const d = m.desk;
      const tool = toolName(d.agent);
      const title = firstLine(h.job).slice(0, 80);
      const desk: Desk = { worker: d.worker, cwd: this.workDir(state), extra: { part: { part: { title, brief: withNote(h.job, pm.note), files: h.files, owner: d.name }, index: 0, others: [] }, pm: crew.pm.name }, lead: true, name: d.name, ...(pm.limit === null ? {} : { room: pm.limit - pm.tokens }) };
      // Read for each job, so it has what the one before it learned.
      const shared = { memory: await this.readMemory(state, brain), batonPath: join(this.store.dir(state.id), "baton.md") };
      const stepNo = state.step + 1;
      await this.handoff(state, d.agent, PM_BUILD.name, `on to ${d.name}`);
      await this.emit(state, { type: "step.started", step: stepNo, phase: PM_BUILD.name, role: "author", agent: d.agent, round: 0, worker: d.worker, name: d.name, lead: true, part: title, ...this.modelOf(state, d.agent, d.worker) });
      const before = this.countSoFar(state, d.agent);
      const result = await this.attempt(state, PM_BUILD, "author", 0, d.agent, desk, shared);
      const used = this.countSoFar(state, d.agent) - before;
      pm.tokens += used;
      pm.workers[d.name] = (pm.workers[d.name] ?? 0) + used;
      pm.calls.push({ name: d.name, job: m.job, task: title, ok: result.kind === "ok", tokens: used });
      await this.emit(state, { type: "pm.tokens", tokens: pm.tokens, limit: pm.limit });
      if (this.stopped) {
        await this.finish(state, "paused", STOPPED_REASON);
        return false;
      }
      if (this.held && result.kind !== "ok") {
        await this.pauseAtBrake(state);
        return false;
      }
      if (result.kind === "limit") {
        if (!state.exhausted.includes(d.agent)) state.exhausted.push(d.agent);
        await this.pauseForLimits(state);
        return false;
      }
      const full = pm.limit !== null && pm.tokens > pm.limit;
      if (result.kind !== "ok" && !full) {
        pm.handoffFails = (pm.handoffFails ?? 0) + 1;
        if (pm.handoffFails <= settings.retries) {
          await this.emit(state, { type: "retry", agent: d.agent, reason: firstLine(result.message), name: d.name, worker: d.worker });
          continue;
        }
        await this.pmAsk(state, pm, "stuck", `${d.name} couldn't do the job ${crew.pm.name} gave them on ${tool} (${firstLine(result.message).replace(/\.$/, "")}). Go ahead to have ${d.name} try again, or close the ticket.`);
        return false;
      }
      pm.handoffFails = 0;
      if (result.kind === "ok") await this.handedIn(state, pm, d, stepNo, result.report as WorkReport, brain);
      await this.persist(state);
      // A job cut off at the limit stays first in line, and goes on in its own session.
      if (full) {
        const step = limitFor(pm.size ?? pm.sizing!.size, settings, pm.sizing?.estimateTokens ?? null);
        await this.pmAsk(state, pm, "limit", `It reached its ${formatTokens(pm.limit!)}-token limit after using ${formatTokens(pm.tokens)}. The work so far is kept in the ticket's copy. Go ahead to give it ${formatTokens(step)} more, or close the ticket.`);
        return false;
      }
    }
    if (pm.handoffDone.length) {
      pm.nextPrompt = `Your workers on other AIs reported back:\n${pm.handoffDone.join("\n")}\n\nGo on with the ticket as the rules say: check their work, hand off more if needed, then finish.`;
      pm.handoffDone = [];
    }
    return true;
  }

  /** A handed-out job is done: keep its report, and put it in the words the PM hears next. */
  private async handedIn(state: RunState, pm: PmState, d: TeamDesk, stepNo: number, report: WorkReport, brain: Brain): Promise<void> {
    const work = (await this.record(state, PM_BUILD, "author", 0, stepNo, { agent: d.agent, worker: d.worker, name: d.name }, report, undefined, brain)) as WorkReport;
    pm.handoffs!.shift();
    const sentences = (all: string[]) => all.map((t) => `${t.trim().replace(/\.$/, "")}.`).join(" ");
    const extra = [
      work.filesChanged.length ? `Files: ${work.filesChanged.slice(0, 20).join(", ")}.` : "No files changed.",
      work.tests.command ? `Tests (\`${work.tests.command}\`): ${work.tests.passed === true ? "passed" : work.tests.passed === false ? "failed" : "not run"}.` : "",
      work.decisions.length ? `Decisions: ${sentences(work.decisions)}` : "",
      work.lessons.length ? `Lessons: ${sentences(work.lessons)}` : "",
      work.openQuestions.length ? `Questions: ${work.openQuestions.join(" ")}` : "",
      // What the worker says still has to happen, so the PM doesn't finish without it.
      work.next?.trim() ? `Next: ${work.next.trim()}` : "",
    ].filter(Boolean);
    pm.handoffDone!.push(`- ${d.name} (on ${toolName(d.agent)}): ${work.summary} ${extra.join(" ")}`.trim());
  }

  /** The PM's model for its step.started event, when it has one. */
  private pmModelOf(state: RunState, crew: PmCrew): { model?: string } {
    const m = this.bossModel(state, crew);
    return m ? { model: m } : {};
  }

  /** The PM's model now. At best quality the strong one plans, and goes on leading when others build. */
  private bossModel(state: RunState, crew: PmCrew): string | undefined {
    const settings = pmSettings(state.recipe);
    const phase = bestPhase(settings, state.pm!);
    const strong = phase === "plan" || (phase === "build" && !worksAsOne(state.recipe, crew));
    if (this.onHaiku(state.pm!)) return CHEAP;
    return (strong ? planningModel(crew.pm.agent, settings) : null) ?? state.pm!.model ?? pmModel(crew, settings);
  }

  /** What best quality adds to this ticket's sessions, once it's known to be more than a small one. Nothing from outside for a stranger's ticket. */
  private async more(state: RunState): Promise<MoreTools | null> {
    const phase = bestPhase(pmSettings(state.recipe), state.pm!);
    if (phase !== "plan" && phase !== "build") return null;
    return moreTools(crewOf(state.recipe)!.pm.agent, state.outside ? {} : await tickedMcp(this.opts.repoDir, this.opts.home), !state.outside);
  }

  /** True when this ticket needs QA's check and QA is on another AI than the PM, so it checks in its own step. */
  private pmOutsideQa(state: RunState, pm: PmState, crew: PmCrew): boolean {
    const s = pm.sizing;
    return !!crew.qa && (outsideQa(crew) || worksAsOne(state.recipe, crew)) && !!s && (needsQa(pm.size ?? s.size, s, pmSettings(state.recipe)) || (this.onHaiku(pm) && pm.haiku!.check));
  }

  /**
   * QA on another AI checks the finished change in a step of its own, after the app's tests, the way a reviewer
   * does in the full team's way: from the diff, with the test results. Problems go back to the PM's session for
   * the fix rounds the settings allow, then to you.
   */
  private async pmQaStep(state: RunState, pm: PmState, crew: PmCrew, brain: Brain): Promise<"done" | "again" | "stop"> {
    if (this.stopped) {
      await this.finish(state, "paused", STOPPED_REASON);
      return "stop";
    }
    const qa = crew.qa!.desk;
    const settings = pmSettings(state.recipe);
    const tool = toolName(qa.agent);
    const one = worksAsOne(state.recipe, crew);
    // A look at the change alone needs no strong model, except on the topics that always get a check.
    const best = !!settings.best && pm.size !== "small";
    const own = best ? strongQa(qa.model ?? settings.qaModel, qa.agent, settings) : one ? qa.model ?? settings.qaModel : null;
    // Haiku's first tickets are checked by the model that would have built them.
    const model = this.onHaiku(pm) && pm.haiku!.check ? pmModel(crew, settings) ?? settings.workerModel : !one ? own : sensitiveTopics(pm.sizing!, settings).length && (!own || /haiku/i.test(own)) ? settings.workerModel : (own ?? settings.workerModel);
    const desk: Desk = { worker: qa.worker, cwd: this.workDir(state), extra: { pages: pagesForQa(state.qa?.pages, capabilitiesOf(this.opts.adapters[qa.agent]).readRepo && canSee(state.recipe, qa.agent, model ?? qa.model)) }, lead: true, name: qa.name, ...(model ? { model } : {}) };
    const shared = { memory: await this.readMemory(state, brain), batonPath: join(this.store.dir(state.id), "baton.md") };
    const stepNo = state.step + 1;
    await this.handoff(state, qa.agent, PM_BUILD.name, `on to ${qa.name}`);
    await this.emit(state, { type: "step.started", step: stepNo, phase: PM_BUILD.name, role: "review", agent: qa.agent, round: 0, worker: qa.worker, name: qa.name, lead: true, ...(model ? { model } : this.modelOf(state, qa.agent, qa.worker)) });
    const before = this.countSoFar(state, qa.agent);
    const result = await this.attempt(state, PM_BUILD, "review", 0, qa.agent, desk, shared);
    const used = this.countSoFar(state, qa.agent) - before;
    pm.tokens += used;
    pm.workers[qa.name] = (pm.workers[qa.name] ?? 0) + used;
    pm.calls.push({ name: qa.name, job: "qa", task: `checks the change on ${tool}`, ok: result.kind === "ok", tokens: used });
    await this.emit(state, { type: "pm.tokens", tokens: pm.tokens, limit: pm.limit });
    if (this.stopped) {
      await this.finish(state, "paused", STOPPED_REASON);
      return "stop";
    }
    if (this.held && result.kind !== "ok") {
      await this.pauseAtBrake(state);
      return "stop";
    }
    if (result.kind === "limit") {
      if (!state.exhausted.includes(qa.agent)) state.exhausted.push(qa.agent);
      await this.pauseForLimits(state);
      return "stop";
    }
    if (result.kind !== "ok") {
      pm.nextPrompt = null;
      await this.pmAsk(state, pm, "stuck", `${qa.name} couldn't check the change on ${tool} (${firstLine(result.message).replace(/\.$/, "")}). Go ahead to have ${qa.name} try again, or close the ticket.`, true);
      return "stop";
    }
    const report = (await this.record(state, PM_BUILD, "review", 0, stepNo, { agent: qa.agent, worker: qa.worker, name: qa.name }, result.report, undefined, brain)) as ReviewReport;
    const blocking = blockingFindings(report.findings);
    if (!blocking.length) {
      pm.nextPrompt = null;
      return "done";
    }
    pm.qaRounds = (pm.qaRounds ?? 0) + 1;
    const who = one || pmEdits(pm.size, settings, crew) ? "Fix them yourself" : "Have the dev fix them";
    pm.nextPrompt = `${qa.name} checked the change on ${tool} and found problems:\n${blocking.map((f) => `- ${renderFinding(f)}`).join("\n")}\n\n${who}, then answer. The app has ${qa.name} check again after.`;
    pm.qaNudged = false;
    if (pm.qaRounds <= settings.fixRounds) {
      pm.stage = "work";
      return "again";
    }
    await this.pmAsk(state, pm, "stuck", `${qa.name} still finds problems after the fixes: ${blocking.slice(0, 3).map((f) => f.note).join("; ")}. Go ahead for another try, or close the ticket.`);
    return "stop";
  }

  /**
   * Your packages are linked into the branch only while the tests run. An agent never works beside the links: an
   * npm ci in the branch would follow them and empty your project's own node_modules.
   */
  private async runTests(state: RunState, suites: TestSuite[], timeoutMinutes: number): Promise<CommandResult> {
    const branch = state.worktree?.path;
    if (branch) await linkDependencies(branch, this.opts.repoDir).catch(() => false);
    // Stop lets them end. When you told it something they run again anyway, so they end now.
    const end = new AbortController(), onStop = () => void (this.told && end.abort());
    onStop();
    this.opts.signal?.addEventListener("abort", onStop, { once: true });
    try {
      const wrong = branch ? await prepareCopy(branch, end.signal).catch(() => null) : null;
      const res = await runSuites(suites, this.workDir(state), timeoutMinutes * 60_000, end.signal);
      return wrong && !res.passed ? { ...res, output: `${res.output}\n\n${wrong}` } : res;
    } finally {
      this.opts.signal?.removeEventListener("abort", onStop);
      if (branch) await unlinkDependencies(branch);
    }
  }

  /** The app runs the project's tests on the branch (no tokens). A failure goes back to the PM's team, then to you. */
  private async pmCheck(state: RunState, pm: PmState): Promise<"done" | "again" | "stop"> {
    const qa = state.recipe.qa;
    const suites = qa?.tests ? this.testSuites(state) : [];
    const command = suitesCommand(suites);
    if (!qa || !command || this.stopped) return this.stopped ? (await this.finish(state, "paused", STOPPED_REASON), "stop") : "done";
    const tree = state.worktree && (await snapshot(state.worktree.path).catch(() => null));
    // It only looked at its page and changed nothing.
    const looked = pm.looked;
    pm.looked = false;
    if (looked && tree && pm.checkedTree === tree && state.qa?.tests?.passed) return "done";
    await this.emit(state, { type: "qa.started", what: "tests", command });
    const res = await this.runTests(state, suites, qa.timeoutMinutes);
    if (res.passed && tree) pm.checkedTree = tree;
    if (this.told) return await this.finish(state, "paused", STOPPED_REASON), "stop";
    state.qa = { tests: { ...res, at: this.now().toISOString() }, page: null, ...(state.qa?.browser ? { browser: state.qa.browser } : {}) };
    const note = testNote(res, qa.timeoutMinutes);
    await this.emit(state, { type: "qa.finished", what: "tests", command, passed: res.missing ? null : res.passed, note, ms: res.ms });
    state.baton.tests = { command, passed: res.missing ? null : res.passed };
    if (res.passed || res.missing) return "done";
    pm.testFails += 1;
    const settings = pmSettings(state.recipe);
    if (pm.testFails <= settings.fixRounds) {
      const tail = res.output.split("\n").slice(-40).join("\n");
      const crew = crewOf(state.recipe);
      const one = !!crew && worksAsOne(state.recipe, crew);
      const who = one || !crew || pmEdits(pm.size, settings, crew) ? "Fix the code yourself" : "Have the dev fix the code";
      pm.nextPrompt = `The app ran \`${command}\` on the branch and it failed:\n${tail}\n\n${who} (not the tests)${one ? "" : ", call QA again"}, then answer. ${COPY_NOTE}`;
      pm.qaNudged = false;
      pm.stage = "work";
      return "again";
    }
    await this.pmAsk(state, pm, "stuck", `${note} The team's fix didn't make it pass. Go ahead for another try, or close the ticket.`);
    return "stop";
  }

  /** Whether the ticket's changes touch files that a page is made of. */
  private async changesPages(state: RunState): Promise<boolean> {
    if (!state.worktree) return false;
    const copy = state.worktree.path;
    const read = (f: string) => {
      try {
        const at = lstatSync(join(copy, f));
        // Never through a link an AI made, and nothing huge.
        return at.isFile() && at.size < 1_000_000 ? readFileSync(join(copy, f), "utf8") : "";
      } catch {
        return "";
      }
    };
    return touchesPages(await changedFiles(copy, state.worktree.base).catch(() => []), read);
  }

  /**
   * QA uses the ticket's app in a browser, once everything else passed: on normal and big tickets that change a page.
   * What it finds broken goes back to the builder for the fix rounds the settings allow; then it comes to you.
   */
  private async pmBrowser(state: RunState, pm: PmState, crew: PmCrew): Promise<"done" | "again" | "stop"> {
    if (this.stopped) {
      await this.finish(state, "paused", STOPPED_REASON);
      return "stop";
    }
    const again = pm.retest;
    if (!this.opts.browse || !crew.qa || (!again && (!state.recipe.qa.browser || (pm.size ?? pm.sizing?.size) === "small" || !(await this.changesPages(state))))) return "done";
    const settings = pmSettings(state.recipe);
    const { why, used } = await this.testInBrowser(state, crew.qa.desk, again);
    // A cap of its own: it doesn't take from what the ticket may use to build.
    pm.tokens += used;
    if (pm.limit !== null) pm.limit += used;
    pm.workers[crew.qa.desk.name] = (pm.workers[crew.qa.desk.name] ?? 0) + used;
    await this.emit(state, { type: "pm.tokens", tokens: pm.tokens, limit: pm.limit });
    if (why === "stopped") await this.finish(state, "paused", STOPPED_REASON);
    else if (why === "held") await this.pauseAtBrake(state);
    else if (why === "limit") {
      if (!state.exhausted.includes(crew.qa.desk.agent)) state.exhausted.push(crew.qa.desk.agent);
      await this.pauseForLimits(state);
    } else if (why !== "ok") await this.pmAsk(state, pm, "stuck", `${firstLine(why)} No AI works in the ticket's copy until that is done. Go ahead then, or close the ticket.`, true);
    if (why !== "ok") return "stop";
    pm.retest = undefined;
    const test = state.qa!.browser!;
    const broken = brokenPoints(test);
    if (!broken.length) return "done";
    pm.browserFails = (pm.browserFails ?? 0) + 1;
    if (pm.browserFails > settings.fixRounds) return "done";
    const one = worksAsOne(state.recipe, crew);
    pm.nextPrompt = `${brokenForBuilder(test)}\n\n${one || pmEdits(pm.size, settings, crew) ? "Fix them yourself" : "Have the dev fix them"}, then answer. The app has ${crew.qa.desk.name} test them again after.`;
    pm.qaNudged = false;
    pm.retest = pointsToRetest(test);
    pm.stage = "work";
    return "again";
  }

  /**
   * One browser test: the app is started, and QA gets a session with the page tools and nothing else: no files and no
   * commands, since your .env files are in the ticket's copy meanwhile. Ends itself at its token limit; what was
   * recorded by then counts. why: ok, or what kept it from ending: stopped, held, limit, or a problem to tell you.
   */
  private async testInBrowser(state: RunState, qa: Pick<TeamDesk, "agent" | "worker" | "name">, only?: number[]): Promise<{ why: string; used: number }> {
    const adapter = this.opts.adapters[qa.agent];
    const at = () => this.now().toISOString();
    const keep = (t: BrowserTest) => (state.qa = { ...(state.qa ?? { tests: null, page: null }), browser: t });
    if (!adapter || (adapter.type ?? "claude") !== "claude") {
      keep(notTested(`Not tested in a browser: ${qa.name} runs on ${toolName(qa.agent)}, and this needs a QA on Claude Code.`, at()));
      return { why: "ok", used: 0 };
    }
    // Haiku reads pages well enough and costs the least. A provider's own models are the member's choice.
    const plan = capabilitiesOf(adapter).billing === "plan";
    const model = plan ? "haiku" : deskModelFor(state.recipe, qa.agent, qa.worker);
    const limit = only ? RETEST_TOKENS : TEST_TOKENS;
    const before = only ? (state.qa?.browser?.tokens ?? 0) : 0;
    // Copied: a retest writes on the points of the last one.
    const last = (state.qa?.browser?.points ?? []).map((p) => ({ ...p }));
    const spent = newTokens();
    let why = "ok", outcome: StepOutcome | null = null, note: string | null = null;
    await this.emit(state, { type: "qa.started", what: "page", command: "browser" });
    const step = (state.step += 1);
    await this.emit(state, { type: "step.started", step, phase: PM_BUILD.name, role: "review", agent: qa.agent, round: 0, worker: qa.worker, name: qa.name, lead: true, part: "tests it in the browser", ...(model ? { model } : {}) });
    const cwd = await mkdtemp(join(tmpdir(), "ai-connectors-qa-"));
    let test: BrowserTest;
    try {
      test = await this.opts.browse!(state, { by: qa.name, canLook: plan && canSee(state.recipe, qa.agent, model), limit, only, stopped: () => this.stopped || this.held }, async (b) => {
        if (this.stopped || this.heldBack(state)) return;
        const full = new AbortController();
        const live = this.liveOn(state, qa.agent, qa.name, false);
        const prompt = testPrompt({ name: qa.name, title: b.title, points: b.session.points, only, mode: b.mode, built: state.baton.history.filter((h) => h.role !== "review").at(-1)?.summary ?? state.baton.summary, pages: state.pm?.pages ?? [], signedIn: b.signedIn, loginFailed: b.loginFailed });
        const sent = this.sentOn(state, { name: qa.name, agent: qa.agent, job: "browser test", model: model ?? null, resumed: false }, { prompt, schema: TEST_ANSWER, cwd });
        outcome = await adapter.run({
          prompt,
          cwd,
          access: "read",
          schema: TEST_ANSWER,
          page: b.tools,
          model,
          short: true,
          ...this.brakeWatch(state),
          onLine: (line) => (live.feed(line), sent?.feed(line), void (b.session.used(spent.feed(line)) && full.abort())),
          signal: AbortSignal.any([full.signal, this.hold.signal, ...(this.opts.signal ? [this.opts.signal] : [])]),
        }).finally(live.end);
        await sent?.save(outcome.use, outcome.ran);
        if (outcome.kind !== "ok" && !full.signal.aborted && !this.stopped && !this.held) note = `${qa.name}'s session ended early: ${firstLine(outcome.message)}`;
      });
    } catch (err) {
      await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
      return { why: (err as Error).message, used: 0 };
    }
    await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
    const done = outcome as StepOutcome | null;
    const used = spent.total;
    const total = done?.use ? totalOf(done.use) : used;
    if (done) {
      const usd = this.usdOf(state, done, undefined);
      for (const bucket of [this.costOf(state, qa.agent), this.workerBucket(state, qa.agent, qa.worker)]) {
        bucket.steps += 1;
        bucket.usd += usd;
        bucket.tokens += total;
      }
      this.recordUse(state, { name: qa.name, agent: qa.agent, job: "browser test", model: model ?? null, resumed: false, use: done.use, usd, limits: done.limits });
      await this.recordLimits(state, qa.agent, done.limits);
    }
    if (this.stopped) why = "stopped";
    else if (this.held) why = "held";
    else if (done?.kind === "limit") why = "limit";
    keep({ ...test, tokens: before + used, note: test.note ?? note, at: at() });
    state.ticks = browserTicks(state.ticks ?? [], this.pointsOf(state), test.points, last, qa.name);
    const words = test.points.length ? `${qa.name} tested it in the browser: ${testWords(test)}.` : (test.note ?? "Not tested in a browser.");
    await this.emit(state, { type: "step.finished", step, phase: PM_BUILD.name, role: "review", agent: qa.agent, round: 0, summary: words, worker: qa.worker, name: qa.name, lead: true });
    await this.emit(state, { type: "qa.finished", what: "page", command: "browser", passed: !test.points.length ? null : !brokenPoints(test).length, note: words });
    return { why, used };
  }

  /** Test it: QA tests a finished ticket in the browser because you asked. Nothing is fixed until you say so. */
  async testNow(id: string): Promise<RunState> {
    const state = await this.store.load(id);
    if (state.status !== "done" || !state.worktree || state.changes || !this.opts.browse) return state;
    this.hold = new AbortController();
    const desk = crewOf(state.recipe)?.qa?.desk ?? (state.recipe.team ? teamDesks(state.recipe.team).find((d) => d.roles.includes("review")) : undefined) ?? { agent: "claude" as AgentName, worker: 1, name: "QA" };
    // You asked for this one, so what the ticket used before doesn't hold it.
    if (state.brake) goOnBrake(state.brake);
    await this.emit(state, { type: "run.resumed" });
    const { why, used } = await this.testInBrowser(state, desk);
    if (state.pm) {
      state.pm.tokens += used;
      if (state.pm.limit !== null) state.pm.limit += used;
      state.pm.workers[desk.name] = (state.pm.workers[desk.name] ?? 0) + used;
    }
    const said = why === "stopped" ? "You stopped it." : why === "held" ? "It stopped at the usage brake." : why === "limit" ? "A usage limit stopped it." : why === "ok" ? null : firstLine(why);
    if (said) state.qa = { ...(state.qa ?? { tests: null, page: null }), browser: { ...(state.qa?.browser ?? notTested("", this.now().toISOString())), note: said } };
    await this.persist(state);
    return state;
  }

  /** Run the project's tests again on finished work that was brought up to date. No tokens, and nothing is fixed: you see how they went. */
  async retest(id: string): Promise<RunState> {
    const state = await this.store.load(id);
    const qa = state.recipe.qa;
    const suites = qa?.tests && state.worktree ? this.testSuites(state) : [];
    if (!qa || !suites.length) return state;
    const res = await this.runTests(state, suites, qa.timeoutMinutes);
    state.qa = { ...(state.qa ?? { page: null }), tests: { ...res, at: this.now().toISOString() } };
    await this.persist(state);
    return state;
  }

  /**
   * The app opens the pages the ticket changed and takes pictures (no tokens). A page that scrolls sideways on a phone or
   * doesn't open goes back to the builder, for the fix rounds the settings allow; after that it goes on, and you see it.
   */
  private async pmPages(state: RunState, pm: PmState, crew: PmCrew): Promise<"done" | "again" | "stop"> {
    const qa = state.recipe.qa;
    if (!this.opts.pages || !qa.pictures || this.stopped || !(await this.changesPages(state))) return "done";
    const tree = await snapshot(state.worktree!.path).catch(() => null);
    if (tree && pm.picturedTree === tree && !pm.newData && state.qa?.pages) return "done";
    await this.emit(state, { type: "qa.started", what: "page", command: "pictures" });
    let check: PageCheck;
    try {
      check = await this.opts.pages(state, pm.pages ?? [], () => this.stopped);
    } catch (err) {
      await this.pmAsk(state, pm, "stuck", `${firstLine((err as Error).message)} No AI works in the ticket's copy until that is done. Go ahead then, or close the ticket.`, true);
      return "stop";
    }
    if (this.stopped) {
      await this.finish(state, "paused", STOPPED_REASON);
      return "stop";
    }
    state.qa = { ...(state.qa ?? { tests: null, page: null }), pages: check };
    if (tree) pm.picturedTree = tree;
    pm.newData = false;
    const settings = pmSettings(state.recipe);
    const one = worksAsOne(state.recipe, crew);
    const sees = canSee(state.recipe, crew.pm.agent, this.bossModel(state, crew));
    // It looks at its own pages once, and once more when the first look only got it past a login.
    const looks = pm.looks ?? 0;
    const nothingNew = check.pages.every((p) => p.same) && !check.missing?.length;
    if (check.preview && check.pages.length && sees && !nothingNew && (looks === 0 || (looks === 1 && pm.blind))) {
      const problems = pageProblems(check);
      await this.emit(state, { type: "qa.finished", what: "page", command: "pictures", passed: problems.length ? false : null, note: `${crew.pm.name} looks at the ${check.pages.length === 1 ? "page" : "pages"} before anyone else does.` });
      pm.looks = looks + 1;
      pm.blind = !check.pages.some((p) => p.pictures.length);
      if (problems.length) pm.pageFails = (pm.pageFails ?? 0) + 1;
      pm.nextPrompt = `${lookPrompt(check)}${one || pmEdits(pm.size, settings, crew) ? "" : " A dev makes the fix, and QA checks again after."}`;
      pm.limit = Math.max(pm.limit ?? 0, pm.tokens + LOOK_TOKENS[settings.countBy]);
      Object.assign(pm, { looking: true, qaNudged: false, stage: "work" });
      return "again";
    }
    forPerson(state, check.pages.filter((p) => p.login).map((p) => `Look at ${p.page} yourself: ${p.why ? `the test account couldn't get in (${p.why})` : "it needs a login"}, so the app took no picture of it.`));
    const wrong = pageProblems(check);
    const note = wrong.length ? `${wrong.join(". ")}.` : check.note ?? (check.preview && check.pages.length && nothingNew ? "The pages look the same as before." : "The changed pages open, and none scrolls sideways on a phone.");
    await this.emit(state, { type: "qa.finished", what: "page", command: "pictures", passed: wrong.length ? false : check.note ? null : true, note });
    if (!wrong.length) return "done";
    pm.pageFails = (pm.pageFails ?? 0) + 1;
    if (pm.pageFails > settings.fixRounds) return "done";
    const who = one || pmEdits(pm.size, settings, crew) ? "Fix the page yourself" : "Have the dev fix the page";
    pm.nextPrompt = `${pagesForBuilder(check, sees)}\n\n${who}${one ? "" : ", call QA again"}, then answer.`;
    pm.qaNudged = false;
    pm.stage = "work";
    return "again";
  }

  /** The look at its own pages reached the look's limit: the ticket goes on without it. */
  private lookOver(pm: PmState): boolean {
    if (!pm.looking) return false;
    Object.assign(pm, { looking: false, looks: 2, stage: "check" });
    return true;
  }

  /** After a look at its pages: keep the data it made up. Answers whether this was one. */
  private async afterLook(state: RunState, pm: PmState, data: string): Promise<boolean> {
    if (!pm.looking) return false;
    Object.assign(pm, { looking: false, looked: true });
    if (data.trim()) pm.newData = (await this.opts.previewData?.(state, data).catch(() => false)) ?? false;
    return true;
  }

  /** For a run in a simple office's own folder: the office's name and purpose, and that folder. */
  private officeOf(state: RunState): { name: string; purpose: string; folder: string; web: boolean } | null {
    if (!state.workDir || !state.office) return null;
    const office = findOffice(state.recipe, state.office);
    return office ? { name: office.name, purpose: office.purpose, folder: state.workDir, web: !!office.web } : null;
  }

  /** Where this run's agents work: its branch copy, its office folder, or the project itself. */
  private workDir(state: RunState): string {
    return state.worktree?.path ?? state.workDir ?? this.opts.repoDir;
  }

  private async advance(state: RunState): Promise<RunState> {
    if (state.pm) return this.advancePm(state, state.pm);
    const brain = new Brain(this.opts.repoDir, state.recipe.brain);
    while (state.status === "running") {
      if (this.stopped) {
        await this.finish(state, "paused", STOPPED_REASON);
        break;
      }
      const phase = state.recipe.phases[state.phaseIndex];
      if (!phase) {
        await this.finish(state, "done", null);
        break;
      }
      const over = overBudget(state, this.perStep);
      if (over) {
        state.overBudget = true;
        await this.emit(state, { type: "budget", note: `Stopped before the next step: ${over}`, tokens: spentSoFar(state).tokens, limit: state.recipe.saving?.runTokens ?? null });
        await this.finish(state, "paused", over);
        break;
      }

      if (state.stage === "author" || state.stage === "fix") {
        if (state.stage === "author" && phase.kind === "build" && phase.worktree && !state.worktree) {
          await this.setUpWorktree(state);
        }
        // Checked again before every build step, so a run saved earlier or a repository that went away can't slip through.
        const ownBranch = phase.kind === "build" && !state.worktree ? ownBranchOffice(state.recipe, state.office) : null;
        if (ownBranch) {
          await this.setUpWorktree(state);
          if (!state.worktree) {
            await this.finish(state, "paused", needsGit(ownBranch));
            break;
          }
        }
        let extra: Partial<PromptContext> = {};
        if (state.stage === "author" && phase.kind === "build") {
          if (!state.join && state.parts) {
            const join = await this.splitBuild(state, phase, brain);
            state.parts = null;
            if (join) state.join = join;
            await this.persist(state);
          }
          if (state.join) extra = { join: state.join };
        }
        const report = await this.step(state, phase, state.stage, state.round, brain, extra);
        if (!report) break;
        // A chat message it can't start on: it asks you before anything else is spent on it.
        const ask = state.writeUp && state.stage === "author" && state.writeUp.asked < MAX_INFO_ROUNDS ? ((report as { ask?: string[] }).ask ?? []) : [];
        if (ask.length) {
          state.writeUp!.asked += 1;
          state.approval = { plan: (report as WorkReport).plan ?? report.summary, summary: report.summary, planPhase: state.phaseIndex, questions: true };
          await this.finish(state, "paused", ask.length === 1 ? "it has a question before the work starts" : `it has ${ask.length} questions before the work starts`);
          break;
        }
        state.join = null;
        if (phase.kind === "build") {
          const gate = await this.qaGate(state, phase);
          if (gate === "stop") break;
          if (gate === "fix") {
            await this.persist(state);
            continue;
          }
        }
        await this.afterWork(state, phase);
      } else {
        const round = state.round + 1;
        const review = await this.step(state, phase, "review", round, brain);
        if (!review) break;
        state.round = round;
        const blocking = blockingFindings((review as ReviewReport).findings);
        if (blocking.length === 0) {
          await this.nextPhase(state);
        } else if (round >= phase.maxRounds) {
          await this.finish(
            state,
            "stopped",
            `${blocking.length} blocking finding${blocking.length === 1 ? "" : "s"} still open in ${phase.name} after ${round} review round${round === 1 ? "" : "s"}. ` +
              `Read the baton, then run \`ai-connectors resume ${state.id}\` for one more round.`,
          );
        } else {
          state.stage = "fix";
          await this.handoff(state, this.holder(state, phase, "fix"), phase.name, `${blocking.length} blocking finding${blocking.length === 1 ? "" : "s"} to fix`);
        }
      }
      await this.persist(state);
    }
    await this.persist(state);
    return state;
  }

  /** After the work of a phase: on to its review, or to the next phase. */
  private async afterWork(state: RunState, phase: Phase): Promise<void> {
    if (isReviewed(state.recipe, phase)) {
      state.stage = "review";
      await this.handoff(state, this.holder(state, phase, "review"), phase.name, `${phase.name} is ready for review`);
    } else {
      await this.nextPhase(state);
    }
  }

  private async nextPhase(state: RunState): Promise<void> {
    const done = state.recipe.phases[state.phaseIndex];
    state.phaseIndex += 1;
    state.stage = "author";
    state.round = 0;
    state.qaTries = 0;
    const next = state.recipe.phases[state.phaseIndex];
    const plan = state.baton.plan || state.baton.summary;
    if (state.recipe.approvePlan && done?.kind === "plan" && next?.kind === "build" && (plan || state.outside)) {
      state.approval = { plan, summary: state.baton.summary, planPhase: state.phaseIndex - 1 };
      await this.finish(state, "paused", PLAN_READY_REASON);
      return;
    }
    if (next) await this.handoff(state, this.holder(state, next, "author"), next.name, `on to ${next.name}`);
  }

  /** This run's tests: the command you set, else the ones QA found in the project and its folders. */
  private testSuites(state: RunState): TestSuite[] {
    // A simple office's work isn't code, so it has no tests.
    if (this.officeOf(state)) return [];
    if (state.recipe.test) return [{ dir: "", command: state.recipe.test }];
    // What ran before stays, also when the work took its test script away. Folders that got tests since come along.
    const ran = state.qa?.tests;
    const before = ran?.suites?.map(({ dir, command }) => ({ dir, command })) ?? (ran?.command ? [{ dir: "", command: ran.command }] : []);
    if (before.some((s) => !s.dir)) return before;
    const found = detectSuites(this.workDir(state));
    return before.length ? [...before, ...found.filter((s) => s.dir && !before.some((b) => b.dir === s.dir))] : found;
  }

  /** The same as one command line, for prompts. */
  private testCommand(state: RunState): string | null {
    return suitesCommand(this.testSuites(state));
  }

  /** The commands an agent may run without asking: each folder's own, since it goes there first. */
  private testCommands(state: RunState): string[] {
    return [...new Set(this.testSuites(state).map((s) => s.command))];
  }

  /**
   * QA's own checks after a build or fix, before any review: run the tests on the run's branch and,
   * if you set one up, start the app and check its page answers. No tokens are spent here. A failure
   * goes straight back to the builder as a blocking finding, so no review is spent on broken code.
   */
  private async qaGate(state: RunState, phase: Phase): Promise<"pass" | "fix" | "stop"> {
    const qa = state.recipe.qa;
    if (!qa || this.stopped) return "pass";
    const cwd = this.workDir(state);
    const at = () => this.now().toISOString();
    const result: QaResult = { tests: null, page: null };
    let failed: Finding | null = null;

    if (qa.tests) {
      const suites = this.testSuites(state);
      const command = suitesCommand(suites);
      if (!command) {
        result.noTests = true;
        if (!state.qa?.noTests) {
          await this.emit(state, {
            type: "qa.finished",
            what: "tests",
            command: "",
            passed: null,
            note: "No test command was set or found, so QA only reviewed the code. Set one in Settings to have QA run your tests.",
          });
        }
      } else {
        await this.emit(state, { type: "qa.started", what: "tests", command });
        const res = await this.runTests(state, suites, qa.timeoutMinutes);
        if (this.told) {
          state.stage = "fix";
          await this.finish(state, "paused", STOPPED_REASON);
          return "stop";
        }
        result.tests = { ...res, at: at() };
        const note = testNote(res, qa.timeoutMinutes) + (res.missing && !res.suites ? " Check the test command in Settings." : "");
        await this.emit(state, { type: "qa.finished", what: "tests", command, passed: res.missing ? null : res.passed, note, ms: res.ms });
        state.baton.tests = { command, passed: res.missing ? null : res.passed };
        if (!res.passed && !res.missing) failed = qaFinding("tests", note, res.output);
      }
    }

    if (!failed && qa.start && qa.url && !this.stopped) {
      await this.emit(state, { type: "qa.started", what: "page", command: qa.start });
      const page = await checkPage({ start: qa.start, url: qa.url, cwd });
      result.page = { url: qa.url, ok: page.ok, status: page.status, note: page.note, at: at() };
      await this.emit(state, { type: "qa.finished", what: "page", command: qa.start, passed: page.ok, note: page.note });
      if (!page.ok) failed = qaFinding("page", page.note, page.output);
    }

    state.qa = result;
    if (!failed) return "pass";
    const tries = (state.qaTries ?? 0) + 1;
    state.qaTries = tries;
    state.baton = { ...state.baton, openFindings: [failed], next: "Make QA's checks pass: fix the code, not the tests." };
    state.stage = "fix";
    if (tries >= phase.maxRounds) {
      await this.finish(
        state,
        "stopped",
        `QA's checks still fail after ${tries} ${tries === 1 ? "try" : "tries"} in ${phase.name}. ` +
          `Read what failed in the office, then run \`ai-connectors resume ${state.id}\` for one more try, or throw the changes away.`,
      );
      return "stop";
    }
    await this.handoff(state, this.holder(state, phase, "fix"), phase.name, "QA's checks failed");
    return "fix";
  }

  /** Which agent is expected to take the baton for this stage of a phase. */
  private holder(state: RunState, phase: Phase, stage: Role): AgentName {
    if (!state.recipe.team) return (stage === "review" ? phase.reviewer : phase.author) ?? "claude";
    return this.crew(state, roleFor(phase.kind, stage), false)?.desks[0]?.agent ?? state.baton.agent;
  }

  /** You answered a plan: approve it (go on to the build), or send it back to the planner with what to change. */
  private async settleApproval(state: RunState, feedback: string | undefined): Promise<void> {
    const approval = state.approval!;
    state.approval = null;
    const brain = new Brain(this.opts.repoDir, state.recipe.brain);
    const text = feedback?.trim();
    if (approval.questions) {
      state.phaseIndex = approval.planPhase;
      state.stage = "author";
      state.task = `${state.task}\n\n${text || "No answer is coming, so go on with the simplest reading."}`;
    } else if (text) {
      state.phaseIndex = approval.planPhase;
      state.stage = "author";
      state.round = 0;
      state.task = `${state.task}\n\nChanges you asked for to the plan: ${text}`;
      await brain.logDecision(state, `Plan sent back with changes: ${text}`).catch(() => undefined);
    } else {
      await brain.logDecision(state, `Plan approved: ${firstLine(approval.summary || approval.plan)}`).catch(() => undefined);
    }
  }

  private async canBranch(): Promise<boolean> {
    const root = await gitRoot(this.opts.repoDir);
    return !!root && (await hasCommits(root));
  }

  private async setUpWorktree(state: RunState): Promise<void> {
    if (!(await this.canBranch())) return;
    state.worktree = await createWorktree(this.opts.repoDir, state.id, state.stack?.commit);
  }

  /** Usage for one agent right now: plan limits if the CLI reported them, else the recipe budget. */
  usageOf(state: RunState, agent: AgentName): UsageView {
    return computeUsage(
      agent,
      state.limits?.[agent],
      state.cost[agent],
      state.recipe.agents[agent],
      usageSettings(state.recipe),
      this.now(),
      state.recipe.providers,
    );
  }

  /** True when the agent is past the recipe's swapAt percentage. */
  private nearLimit(state: RunState, agent: AgentName): UsageView | null {
    const swapAt = usageSettings(state.recipe).swapAt;
    if (swapAt === null) return null;
    const view = this.usageOf(state, agent);
    return view.percent !== null && view.percent >= swapAt ? view : null;
  }

  /** Who an agent works with on a step, when either is an agent the person added; Claude and Codex keep their usual wording. */
  private partnerOf(phase: Phase, isReview: boolean, agent: AgentName): AgentName | null {
    const other = (isReview ? phase.author : phase.reviewer) as AgentName | null | undefined;
    if (!other || other === agent) return null;
    return AGENTS.includes(agent) && AGENTS.includes(other) ? null : other;
  }

    /** True when this agent may take build and fix steps: Claude Code (on any provider) and Codex, not a provider's plain API. */
  private canEditFiles(agent: AgentName): boolean {
    return capabilitiesOf(this.opts.adapters[agent]).editFiles;
  }

  /**
   * Pick who does a step, honouring usage limits and the swap setting. Work moves to the first agent in
   * the fallback order (usage.fallback, or every other agent the recipe uses) that can do the step and
   * has room; with only Claude and Codex, that's the other one, as before.
   */
  private pickAgent(state: RunState, assigned: AgentName, needsEdit = false): { agent: AgentName; reason?: string; early?: boolean } | null {
    const others = state.recipe.swapOnLimit
      ? fallbackOrder(state.recipe, assigned).filter((a) => !state.exhausted.includes(a) && (!needsEdit || this.canEditFiles(a)))
      : [];
    if (state.exhausted.includes(assigned)) {
      const next = others.find((a) => !this.nearLimit(state, a)) ?? others[0];
      return next ? { agent: next, reason: `${assigned} is out of usage` } : null;
    }
    // Swap before the limit hits, if another agent has room to spare.
    const near = others.length ? this.nearLimit(state, assigned) : null;
    const roomy = near ? others.find((a) => !this.nearLimit(state, a)) : undefined;
    if (near && roomy) {
      return {
        agent: roomy,
        early: true,
        reason: `${assigned} is at ${near.percent}% of ${near.basis === "plan" ? `its ${near.label}` : near.label}`,
      };
    }
    return { agent: assigned };
  }

  /** What an agent used in this run, as the ticket's limit counts it. */
  private countSoFar(state: RunState, agent: AgentName): number {
    const by = pmSettings(state.recipe).countBy;
    const uses = (state.use ?? []).filter((u) => u.agent === agent);
    // An AI that doesn't say what kind its tokens are counts them all as one.
    const unsaid = this.costOf(state, agent).tokens - uses.reduce((n, u) => n + totalOf(u.use), 0);
    return Math.max(0, unsaid) + uses.reduce((n, u) => n + countOf(u.use, by), 0);
  }

  /** What this call cost. A session that goes on reports its earlier calls again, so those come off. */
  private usdOf(state: RunState, outcome: StepOutcome, resumes: string | undefined): number {
    if (outcome.kind !== "ok" || outcome.costUsd === undefined) return 0;
    if (!outcome.costOfSession || !outcome.sessionId) return outcome.costUsd;
    const before = resumes === outcome.sessionId ? (state.sessionUsd?.[resumes] ?? 0) : 0;
    state.sessionUsd = { ...state.sessionUsd, [outcome.sessionId]: outcome.costUsd };
    // shortcut: a Claude Code older than 2.1.277 reports only the call, so this counts its dearer calls low.
    return outcome.costUsd >= before ? outcome.costUsd - before : outcome.costUsd;
  }

  /** Leaves in the outcome only what this call used, when the CLI may have given its session's whole count. */
  private ownUse(state: RunState, outcome: StepOutcome, resumes: string | undefined): void {
    if (outcome.kind !== "ok" || !outcome.useOfSession || !outcome.use || !outcome.sessionId) return;
    const { use, total } = sinceLast(outcome.use, resumes === outcome.sessionId ? state.sessionUse?.[resumes] : undefined);
    state.sessionUse = { ...state.sessionUse, [outcome.sessionId]: total };
    outcome.use = use;
    outcome.tokens = totalOf(use);
  }

  /** Saves the text of one call for a ticket, for "What the AI saw". null when it's off, or for a question in the chat. */
  private sentOn(state: RunState, by: Omit<SentBy, "task">, req: Parameters<typeof watchSent>[3]): ReturnType<typeof watchSent> | null {
    const ticket = state.recipe.brain.keepSent ? ticketOfRun(state) : null;
    return ticket ? watchSent(this.opts.repoDir, ticket, { ...by, task: state.task }, req) : null;
  }

  /** Keep what a call used, for the run's token report. */
  private recordUse(state: RunState, { ran, ...o }: Omit<StepUse, "at" | "step" | "use" | "limits" | "ran"> & { use: TokenUse | undefined; limits: LimitReading | undefined; ran?: string | undefined }): void {
    if (!o.use) return;
    const before = state.limits?.[o.agent]?.windows ?? [];
    const limits: StepUse["limits"] = {};
    for (const w of o.limits?.windows ?? []) {
      const last = before.find((b) => b.name === w.name && b.resetsAt === w.resetsAt)?.usedPercent;
      limits[w.name] = { from: w.from ?? last ?? w.usedPercent, to: w.usedPercent };
    }
    (state.use ??= []).push({ ...o, ...(ran ? { ran } : {}), use: o.use, limits, at: this.now().toISOString(), step: state.step + 1 });
  }

  private async recordLimits(state: RunState, agent: AgentName, reading: LimitReading | undefined): Promise<void> {
    if (!reading) return;
    state.limits = { ...state.limits, [agent]: reading };
    await this.usageStore.record(agent, reading);
  }

  /** Warn once when an agent passes warnAt, and once more when it passes swapAt. */
  private async checkUsage(state: RunState, agent: AgentName): Promise<void> {
    const view = this.usageOf(state, agent);
    state.usageWarned ??= {};
    const rank = { unknown: 0, ok: 0, warn: 1, high: 2 } as const;
    const before = state.usageWarned[agent] ?? "ok";
    if (rank[view.level] < rank[before]) {
      state.usageWarned[agent] = view.level === "unknown" ? "ok" : view.level; // a window reset; warn again next time
      return;
    }
    if ((view.level === "warn" || view.level === "high") && rank[view.level] > rank[before] && view.percent !== null) {
      state.usageWarned[agent] = view.level;
      await this.emit(state, { type: "usage.warning", agent, percent: view.percent, label: view.label, level: view.level });
    }
  }

  /** Helpers that can work next to this agent's lead right now: none once it is near or at its limit. */
  private helperCount(state: RunState, agent: AgentName): number {
    const n = agentSettings(state.recipe, agent).helpers ?? 0;
    if (n < 1 || state.exhausted.includes(agent) || this.nearLimit(state, agent)) return 0;
    return n;
  }

  /** With a team: the coders who would share the next build, with their job titles, so the plan can name an owner for each part. */
  private splitCoders(state: RunState): Array<{ name: string; title: string | null; focus: string[] }> | null {
    const team = state.recipe.team;
    if (!team) return null;
    const desks = this.crew(state, "code", true)?.desks ?? [];
    return desks.map((d) => {
      const name = this.label(state, d);
      const m = team.members.find((x) => x.name === name);
      return { name, title: m?.title ?? null, focus: m?.focus ?? [] };
    });
  }

  /** How many agents the next build phase can be split across, for the plan's parts. */
  private splitInto(state: RunState): number | null {
    const build = state.recipe.phases.slice(state.phaseIndex + 1).find((p) => p.kind === "build");
    if (!build || !build.worktree) return null;
    if (state.recipe.team) {
      const n = this.crew(state, "code", true)?.desks.length ?? 0;
      return n > 1 ? n : null;
    }
    const n = agentSettings(state.recipe, build.author ?? "codex").helpers ?? 0;
    return n > 0 ? n + 1 : null;
  }

  /**
   * The team members for a role right now, lead first. With parallel, everyone with the role who has
   * usage to spare joins, up to the team's cap. When nobody with the role can work, anyone in the
   * team with usage left takes over, if swapping is on.
   */
  private crew(state: RunState, role: TeamRole, parallel: boolean): Crew | null {
    const own = state.recipe.team;
    if (!own) return null;
    // With token saving one member works on each step, so it should be the one whose job it is.
    const team = state.recipe.saving?.on && !state.routed ? fitOrder(own, role, this.workText(state)) : own;
    const all = membersFor(team, role);
    const out = (a: AgentName) => state.exhausted.includes(a);
    const near = (a: AgentName) => !!(state.recipe.swapOnLimit && this.nearLimit(state, a));
    const pick = pickMember(team, role, { out, near, swap: state.recipe.swapOnLimit });
    if (!pick) return null;
    // The fitted order gives other desk numbers, and a desk's number finds its model and session.
    const lead = teamDesks(own).find((d) => d.name === pick.desk.name)!;
    const first = all[0];
    let swap: Crew["swap"];
    if (first && lead.name !== first.name && (pick.via !== "role" || lead.agent !== first.agent)) {
      const why = out(first.agent) ? "is out of usage" : `is at ${this.nearLimit(state, first.agent)?.percent ?? "?"}% of its limit`;
      const how = pick.via === "backup" ? `, so ${lead.name}, the backup for ${BACKUP_WORDS[role]}, takes over` : pick.via === "standin" ? `, so ${lead.name} stands in` : "";
      swap = {
        from: first.agent,
        to: lead.agent,
        fromName: first.name,
        toName: lead.name,
        reason: `${first.name} ${why}${how}`,
        ...(out(first.agent) ? {} : { early: true }),
      };
    } else if (!first && pick.via !== "role") {
      swap = { from: lead.agent, to: lead.agent, toName: lead.name, reason: `nobody ${ROLE_WORDS[role]}, so ${lead.name} stands in` };
    }
    if (!parallel || pick.via !== "role") return { desks: [lead], ...(swap ? { swap } : {}) };
    const others = all.filter((d) => d.name !== lead.name && !out(d.agent) && !near(d.agent)).slice(0, Math.max(0, team.maxAtOnce - 1));
    return { desks: [lead, ...others], ...(swap ? { swap } : {}) };
  }

  /** What the run is about right now, for matching jobs and memory: the task, the plan and the files touched. */
  private workText(state: RunState): string {
    return [state.task, state.baton.plan ?? "", ...state.baton.filesChanged].join("\n");
  }

  /** Shared memory for a step: with token saving, only the notes that bear on the work. */
  private readMemory(state: RunState, brain: Brain): Promise<string> {
    return this.withYou(state, brain.readMemory(state.recipe.saving?.on ? { focus: this.workText(state) } : {}));
  }

  /** What you kept about yourself goes first, and a task someone else wrote doesn't get it. The map of the code goes last. */
  private async withYou(state: RunState, memory: Promise<string>): Promise<string> {
    if (!state.recipe.brain.memoryBudget) return memory;
    // An office that doesn't write code works in a folder of its own.
    const map = state.workDir ? "" : await projectMap(this.opts.repoDir).catch(() => "");
    return [state.outside ? "" : new AboutYou().forPrompt(), await memory, map && `### Map of the project, read from its code\n${map}`].filter(Boolean).join("\n\n");
  }

  /**
   * The memory for one desk's prompt. Claude Code and Codex read CLAUDE.md and AGENTS.md by themselves,
   * so when the copy there is today's whole memory, the prompt carries only the decisions and a pointer:
   * the notes aren't sent twice.
   */
  private memoryFor(state: RunState, adapter: AgentAdapter, cwd: string, shared: { memory: string; memo?: Map<string, Promise<string>> }): Promise<string> {
    const type = adapter.type ?? "claude";
    if (!state.recipe.brain.agentFiles || !capabilitiesOf(adapter).readRepo || type === "custom-api") return Promise.resolve(shared.memory);
    const reads = type === "codex" ? "codex" : "claude";
    // One look per folder and tool for the whole step. Desks that share it wait on the same answer, so they
    // still reach their agents in the order they started.
    shared.memo ??= new Map();
    const key = `${reads}\u0000${cwd}`;
    let found = shared.memo.get(key);
    if (!found) {
      found = (async () => {
        const brain = new Brain(this.opts.repoDir, state.recipe.brain);
        if (!(await agentFilesCurrent(cwd, this.opts.repoDir, brain, reads))) return withoutRead(shared.memory, await linesRead(cwd, reads), (await brain.ruleLines()).map(stripSource), reads === "codex" ? "AGENTS.md" : "CLAUDE.md");
        const rest = await this.withYou(state, brain.readMemory({ ...(state.recipe.saving?.on ? { focus: this.workText(state) } : {}), notes: false }));
        const where = reads === "codex" ? "AGENTS.md" : "CLAUDE.md";
        return [`The team's memory notes (rules and lessons) are in ${where} in this folder, which you've already read. Follow them.`, rest].filter(Boolean).join("\n\n");
      })().catch(() => shared.memory);
      shared.memo.set(key, found);
    }
    return found;
  }

  /** The memory for the session that leads a ticket. It reads CLAUDE.md by itself like any other. */
  private async pmMemory(state: RunState, crew: PmCrew, brain: Brain): Promise<string> {
    const memory = await this.readMemory(state, brain), adapter = this.opts.adapters[crew.pm.agent];
    return adapter ? this.memoryFor(state, adapter, this.workDir(state), { memory }) : memory;
  }

  private skillCache: Skill[] | null = null;

  /** What the person said this member or agent does, and the text of the skills they picked for it. */
  private profileFor(state: RunState, agent: AgentName, name: string | undefined): Profile | null {
    const member = name ? state.recipe.team?.members.find((m) => m.name === name) : undefined;
    const own = member ?? agentSettings(state.recipe, agent);
    const picked = own.skills ?? [];
    const about = own.about ?? null;
    const title = member?.title ?? null;
    if (!about && !picked.length && !title) return null;
    if (picked.length && !this.skillCache) {
      try {
        this.skillCache = findSkills(this.opts.repoDir, this.opts.home);
      } catch {
        this.skillCache = [];
      }
    }
    const { skills, missing } = picked.length ? skillsForPrompt(picked, this.skillCache ?? [], state.recipe.saving?.on ? { each: LEAN.skillEach, total: LEAN.skillsTotal } : undefined) : { skills: [], missing: [] };
    return { title, about, skills, missing };
  }

  /** One agent at one desk does one step: call the CLI, keep its session, count usage, retry once on a bad answer. */
  private async attempt(
    state: RunState,
    phase: Phase,
    role: Role,
    round: number,
    agent: AgentName,
    desk: Desk,
    shared: { memory: string; batonPath: string; memo?: Map<string, Promise<string>> },
  ): Promise<Attempt> {
    const isReview = role === "review";
    const access = isReview || phase.kind !== "build" ? "read" : "write";
    const lead = desk.lead ?? desk.worker === 1;
    // A review by the same agent that wrote the work starts its own session, so it checks with fresh eyes.
    const key = isReview && this.wroteThis(state, phase, agent, desk.worker) ? `${sessionKey(agent, desk.worker)}:review` : sessionKey(agent, desk.worker);
    let schemaError: string | undefined;
    let schemaRetried = false;
    let transientTries = 0;
    // The test command, set or found: the prompt names it, and Claude may run it in a build.
    const testCmd = this.testCommand(state);
    const adapter = this.opts.adapters[agent];
    const at = this.officeOf(state);
    // Checking someone's work goes by the work itself, and a plain API has no search.
    const office = at && { ...at, web: at.web && !isReview && adapter?.type !== "custom-api" };
    if (!adapter) return { kind: "error", message: `No agent called "${agent}" is set up. Add it under agents in ai-connectors.yaml.` };
    const can = capabilitiesOf(adapter);
    // An agent that can't open files itself (a provider's plain API) gets the changes to review in its prompt.
    const context = !can.readRepo ? await this.contextFor(state, desk.cwd, isReview) : "";
    // A chat message's first session writes it up too.
    const writes = !!state.writeUp && role === "author" && lead && phase.kind !== "answer";
    for (;;) {
      if (this.stopped) return { kind: "error", message: STOPPED_REASON };
      if (this.heldBack(state)) return { kind: "error", message: HELD };
      // A step that may change files hears what the other offices are changing right now.
      const others = this.opts.others && !isReview && phase.kind !== "answer" ? await this.opts.others(state.id).catch(() => [] as OtherWork[]) : [];
      const resumes = lead ? state.sessions[key] : undefined;
      const prompt = resumes && state.routed && phase.kind === "answer" ? followUpPrompt(state.task, schemaError, state.recipe.chat.replies) : buildPrompt({
        task: state.task,
        conversation: state.conversation ?? null,
        phase,
        role,
        round,
        agent,
        partner: this.partnerOf(phase, isReview, agent),
        baton: state.baton,
        batonPath: shared.batonPath,
        memory: await this.memoryFor(state, adapter, desk.cwd, shared),
        testCommand: testCmd,
        ...(state.recipe.saving?.oneSession && state.recipe.qa?.tests ? { appRunsTests: true } : {}),
        checked: state.qa?.tests ? { command: state.qa.tests.command, passed: state.qa.tests.passed, missing: state.qa.tests.missing } : null,
        reviewBase: state.worktree?.base ?? null,
        schemaError,
        worker: desk.worker,
        subagents: agentSettings(state.recipe, agent).subagents === true,
        splitInto: phase.kind === "plan" && !isReview ? this.splitInto(state) : null,
        ...(phase.kind === "plan" && !isReview && state.recipe.team ? { splitCoders: this.splitCoders(state) } : {}),
        profile: this.profileFor(state, agent, desk.name),
        ...(isReview && phase.kind === "build" ? { points: this.pointsOf(state).length, ...(state.worktree ? { setup: setupFiles(state.baton.filesChanged) } : {}) } : {}),
        ...(desk.name ? { name: desk.name } : {}),
        ...(state.recipe.saving?.on ? { lean: true } : {}),
        replies: state.recipe.chat.replies,
        ...(office ? { office } : {}),
        ...(others.length ? { others } : {}),
        ...desk.extra,
      });
      const model = desk.model ?? deskModelFor(state.recipe, agent, desk.worker);
      const pictures = isReview ? null : await this.pictureNote(state, key, resumes, agent, model);
      const worded = pictures ? pictures.add(prompt) : prompt;
      const ruled = state.corrected && lead && !isReview ? `${worded}\n\n${RULE_ASK}` : worded;
      const asked = writes ? withWriteUp(ruled) : ruled;
      const full = new AbortController();
      const watch = desk.room === undefined ? null : new SessionWatch(undefined, pmSettings(state.recipe).countBy);
      const live = this.liveOn(state, agent, desk.name ?? agentLabel(agent, desk.worker), !isReview && lead);
      const by = { name: desk.name ?? agentLabel(agent, desk.worker), agent, job: `${phase.name} ${role}`, model: model ?? null, resumed: !!resumes };
      const call = { prompt: context ? `${asked}\n\n${context}` : asked, cwd: desk.cwd, schema: isReview ? REVIEW_SCHEMA : writes ? CHAT_WORK_SCHEMA : WORK_SCHEMA };
      const sent = this.sentOn(state, by, call);
      const outcome = await adapter.run({
        ...call,
        access,
        // Helpers start fresh each step: the baton tells them what they need.
        sessionId: resumes,
        allowedCommands: can.runCommands ? this.testCommands(state) : [],
        model,
        light: state.recipe.saving?.lightStart === true,
        ...(office?.web ? { web: true } : {}),
        short: state.recipe.saving?.oneSession === true && phase.kind !== "answer",
        ...this.brakeWatch(state),
        onLine: (line) => {
          live.feed(line);
          sent?.feed(line);
          watch?.feed(line);
          if (watch && watch.total > desk.room!) full.abort();
        },
        signal: AbortSignal.any([full.signal, this.hold.signal, ...(this.opts.signal ? [this.opts.signal] : [])]),
      }).finally(live.end);
      if (lead && outcome.sessionId) state.sessions[key] = outcome.sessionId;
      if (lead && outcome.kind === "ok") pictures?.given();
      const usd = this.usdOf(state, outcome, resumes);
      this.ownUse(state, outcome, resumes);
      this.recordUse(state, { ...by, use: outcome.use, usd, limits: outcome.limits, ran: outcome.ran });
      await sent?.save(outcome.use, outcome.ran);
      if (this.stopped && outcome.kind !== "ok") return { kind: "error", message: STOPPED_REASON };
      if (resumes && lostSession(outcome)) {
        delete state.sessions[key];
        await this.emit(state, { type: "session.lost", name: desk.name ?? agentLabel(agent, desk.worker) });
        continue;
      }
      await this.recordLimits(state, agent, outcome.limits);
      if ((this.held || full.signal.aborted) && outcome.kind !== "ok") {
        const tokens = outcome.use ? totalOf(outcome.use) : 0;
        for (const bucket of [this.costOf(state, agent), this.workerBucket(state, agent, desk.worker)]) bucket.tokens += tokens;
        return { kind: "error", message: this.held ? HELD : "Stopped at the ticket's token limit." };
      }
      if (outcome.kind === "error" && (outcome.transient || looksTransient(outcome.message))) {
        // A dropped connection or a busy server usually passes: wait a little and ask again before giving up.
        const waits = this.opts.retryWaitsMs ?? RETRY_WAITS_MS;
        if (transientTries < waits.length) {
          const wait = Math.min(outcome.retryAfterMs ?? waits[transientTries]!, MAX_RETRY_WAIT_MS);
          transientTries += 1;
          await this.emit(state, {
            type: "retry",
            agent,
            reason: firstLine(outcome.message),
            wait: Math.round(wait / 1000),
            attempt: transientTries + 1,
            of: waits.length + 1,
            ...(desk.worker > 1 ? { worker: desk.worker } : {}),
            ...(desk.name ? { name: desk.name } : {}),
          });
          if (!(await this.waitFor(wait))) return { kind: "error", message: STOPPED_REASON };
          continue;
        }
        return { kind: "error", message: outcome.message, transient: true };
      }
      if (outcome.kind === "limit" || outcome.kind === "error") return { kind: outcome.kind, message: outcome.message };

      for (const bucket of [this.costOf(state, agent), this.workerBucket(state, agent, desk.worker)]) {
        bucket.steps += 1;
        bucket.usd += usd;
        bucket.tokens += outcome.tokens ?? 0;
      }
      await this.checkUsage(state, agent);

      const parsed = isReview ? ReviewReport.safeParse(outcome.output) : writes ? ChatWorkReport.safeParse(outcome.output) : WorkReport.safeParse(outcome.output);
      if (!parsed.success) {
        const issue = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "answer"}: ${i.message}`).join("; ");
        if (!schemaRetried) {
          schemaRetried = true;
          schemaError = issue;
          await this.emit(state, { type: "retry", agent, reason: issue, ...(desk.worker > 1 ? { worker: desk.worker } : {}), ...(desk.name ? { name: desk.name } : {}) });
          continue;
        }
        return { kind: "format", message: unreadable(desk.name ?? agentLabel(agent, desk.worker)) };
      }
      if (isReview) {
        const r = parsed.data as ReviewReport;
        r.findings = settled(r.findings);
        r.ticks = phase.kind === "build" ? settledTicks(r.ticks) : [];
        const points = this.pointsOf(state);
        r.findings.push(...failedPoints(points, r.ticks), ...(phase.kind === "build" && points.length ? missedAsks(r.asks) : []));
      }
      if (writes) {
        const r = parsed.data as ChatWorkReport;
        this.takeWriteUp(state, r);
        r.ask = r.ask.map((q) => q.trim()).filter(Boolean);
        if (r.ask.length) r.openQuestions = r.ask;
      }
      return { kind: "ok", report: parsed.data, ...(outcome.subagents ? { subagents: outcome.subagents } : {}) };
    }
  }

  /**
   * What an agent that can't open files needs in its prompt: for a review of a build, the changes since
   * the run's base commit, cut to a size the prompt can carry.
   */
  private async contextFor(state: RunState, cwd: string, isReview: boolean): Promise<string> {
    const lines = ["<repo-access>You can't open files or run commands in this step. Work from the baton, the memory and the changes shown here, and say in your summary what you couldn't check.</repo-access>"];
    const base = state.worktree?.base;
    if (isReview && base) {
      const diff = await diffSince(cwd, base).catch(() => "");
      if (diff.trim()) {
        const cut = diff.length > MAX_CONTEXT_DIFF ? `${diff.slice(0, MAX_CONTEXT_DIFF)}\n[... the rest of the diff was cut to fit]` : diff;
        lines.push(`<changes base="${base}">`, cut, "</changes>");
      } else {
        lines.push("<changes>No file changes on this branch yet.</changes>");
      }
    }
    return lines.join("\n");
  }

  /** True when this desk also does the step's work, so its review needs a session of its own. */
  private wroteThis(state: RunState, phase: Phase, agent: AgentName, worker: number): boolean {
    if (!state.recipe.team) return phase.author === agent;
    const desk = findDesk(state.recipe, agent, worker);
    return !!desk && desk.roles.includes(roleFor(phase.kind, "author"));
  }

  /** The desk's model for its step.started event, when one is set. */
  private modelOf(state: RunState, agent: AgentName, worker: number): { model?: string } {
    const m = deskModelFor(state.recipe, agent, worker);
    return m ? { model: m } : {};
  }

  /** What a seat is called in events and prompts. */
  private label(state: RunState, seat: Seat): string {
    return seat.name ?? deskName(state.recipe, seat.agent, seat.worker);
  }

  /** The run's cost for one agent, started at nothing the first time an added agent works. */
  private costOf(state: RunState, agent: AgentName): { usd: number; tokens: number; steps: number } {
    return (state.cost[agent] ??= { usd: 0, tokens: 0, steps: 0 });
  }

  private workerBucket(state: RunState, agent: AgentName, worker: number): { usd: number; tokens: number; steps: number } {
    state.workerCost ??= {};
    return (state.workerCost[workerKey(agent, worker)] ??= { usd: 0, tokens: 0, steps: 0 });
  }

  private async step(
    state: RunState,
    phase: Phase,
    role: Role,
    round: number,
    brain: Brain,
    extra: Partial<PromptContext> = {},
  ): Promise<WorkReport | ReviewReport | null> {
    if (state.recipe.team) return this.teamStep(state, phase, role, round, brain, extra);
    const assigned = (role === "review" ? phase.reviewer : phase.author) as AgentName;
    const pick = this.pickAgent(state, assigned, role !== "review" && phase.kind === "build");
    if (!pick) {
      await this.pauseForLimits(state);
      return null;
    }
    let agent = pick.agent;
    if (agent !== assigned) {
      await this.emit(state, {
        type: "swap",
        from: assigned,
        to: agent,
        reason: pick.reason ?? `${assigned} is out of usage`,
        ...(pick.early ? { early: true } : {}),
      });
    }

    const isReview = role === "review";
    const cwd = this.workDir(state);
    const shared = { memory: await this.readMemory(state, brain), batonPath: join(this.store.dir(state.id), "baton.md") };
    const stepNo = state.step + 1;

    // A review with helpers: every reviewer on this side looks at the same work at once, each with its own focus.
    const helpers = isReview && agent === assigned ? this.helperCount(state, agent) : 0;
    const focus = phase.kind === "plan" ? PLAN_FOCUS : BUILD_FOCUS;
    await this.emit(state, { type: "step.started", step: stepNo, phase: phase.name, role, agent, round, ...this.modelOf(state, agent, 1) });
    const helperRuns: Array<Promise<{ seat: Seat; result: Attempt }>> = [];
    for (let w = 2; w <= helpers + 1; w++) {
      await this.emit(state, { type: "step.started", step: stepNo, phase: phase.name, role, agent, round, worker: w, ...this.modelOf(state, agent, w) });
      helperRuns.push(
        this.attempt(state, phase, role, round, agent, { worker: w, cwd, extra: { focus: focus[w - 1] } }, shared).then((result) => ({ seat: { agent, worker: w }, result })),
      );
    }
    const settleHelpers = () => Promise.all(helperRuns);

    let result: Attempt;
    for (;;) {
      result = await this.attempt(state, phase, role, round, agent, { worker: 1, cwd, extra: { ...extra, ...(helpers ? { focus: focus[0] } : {}) } }, shared);
      if (result.kind === "limit") {
        if (!state.exhausted.includes(agent)) state.exhausted.push(agent);
        const next = this.pickAgent(state, agent);
        if (!next) {
          await settleHelpers();
          await this.pauseForLimits(state);
          return null;
        }
        await this.emit(state, { type: "swap", from: agent, to: next.agent, reason: result.message });
        agent = next.agent;
        continue;
      }
      break;
    }
    const helperResults = await settleHelpers();
    if (result.kind === "error" && result.transient) {
      await this.finish(state, "paused", couldNotReach(this.label(state, { agent, worker: 1 }), result.message));
      return null;
    }
    if (result.kind === "error") {
      await this.finish(state, "failed", unfinished(this.label(state, { agent, worker: 1 }), phase.name, role, result.message));
      return null;
    }
    if (result.kind !== "ok") {
      await this.finish(state, "failed", result.message);
      return null;
    }

    let report = result.report;
    if (isReview && helperResults.length) report = await this.mergeReviews(state, phase, round, stepNo, report as ReviewReport, helperResults);
    return this.record(state, phase, role, round, stepNo, { agent, worker: 1 }, report, result.subagents, brain);
  }

  /**
   * A step with a team: everyone with the step's role who has usage to spare. Reviewers review at
   * the same time, each with a focus. Planners each write a plan at the same time, then the lead
   * planner merges them, or the run waits for you to pick one. Coders and answerers work one at a
   * time here; a plan that splits shares the build among the coders.
   */
  private async teamStep(
    state: RunState,
    phase: Phase,
    role: Role,
    round: number,
    brain: Brain,
    extra: Partial<PromptContext>,
  ): Promise<WorkReport | ReviewReport | null> {
    const want = roleFor(phase.kind, role);
    const isReview = role === "review";
    const planning = role === "author" && phase.kind === "plan";
    const crew = this.crew(state, want, isReview || planning);
    if (!crew) {
      await this.pauseForLimits(state);
      return null;
    }
    if (crew.swap) await this.emit(state, { type: "swap", ...crew.swap });

    const cwd = this.workDir(state);
    const shared = { memory: await this.readMemory(state, brain), batonPath: join(this.store.dir(state.id), "baton.md") };
    const stepNo = state.step + 1;
    const focus = phase.kind === "plan" ? PLAN_FOCUS : BUILD_FOCUS;
    let [lead, ...others] = crew.desks as [TeamDesk, ...TeamDesk[]];
    const names = crew.desks.map((d) => d.name);
    const together = (d: TeamDesk) => names.filter((n) => n !== d.name);
    const started = (d: TeamDesk, isLead: boolean) =>
      this.emit(state, { type: "step.started", step: stepNo, phase: phase.name, role, agent: d.agent, round, worker: d.worker, name: d.name, lead: isLead, ...this.modelOf(state, d.agent, d.worker) });

    await started(lead, true);
    const runs: Array<Promise<{ seat: Seat; result: Attempt }>> = [];
    for (const [i, d] of others.entries()) {
      await started(d, false);
      const own: Partial<PromptContext> = { name: d.name, together: together(d), ...(isReview ? { focus: focus[(i + 1) % focus.length] } : {}) };
      runs.push(this.attempt(state, phase, role, round, d.agent, { worker: d.worker, cwd, lead: false, name: d.name, extra: own }, shared).then((result) => ({ seat: d, result })));
    }

    let result: Attempt;
    for (;;) {
      const own: Partial<PromptContext> = { ...extra, name: lead.name, together: together(lead), ...(isReview && others.length ? { focus: focus[0] } : {}) };
      result = await this.attempt(state, phase, role, round, lead.agent, { worker: lead.worker, cwd, lead: true, name: lead.name, extra: own }, shared);
      if (result.kind !== "limit") break;
      if (!state.exhausted.includes(lead.agent)) state.exhausted.push(lead.agent);
      const next = this.crew(state, want, false);
      if (!next) {
        await Promise.all(runs);
        await this.pauseForLimits(state);
        return null;
      }
      const to = next.desks[0]!;
      await this.emit(state, {
        type: "swap",
        from: lead.agent,
        to: to.agent,
        fromName: lead.name,
        toName: to.name,
        reason: next.swap?.toName === to.name ? next.swap.reason : `${lead.name} hit a usage limit, so ${to.name} takes over`,
      });
      lead = to;
      await started(lead, true);
    }
    const otherResults = await Promise.all(runs);
    if (result.kind === "error" && result.transient) {
      await this.finish(state, "paused", couldNotReach(lead.name, result.message));
      return null;
    }
    if (result.kind === "error") {
      await this.finish(state, "failed", unfinished(lead.name, phase.name, role, result.message));
      return null;
    }
    if (result.kind !== "ok") {
      await this.finish(state, "failed", result.message);
      return null;
    }

    let report = result.report;
    let merged = false;
    if (isReview && otherResults.length) report = await this.mergeReviews(state, phase, round, stepNo, report as ReviewReport, otherResults);
    if (planning && otherResults.length) {
      const plans: Array<{ seat: Named; report: WorkReport }> = [{ seat: lead, report: report as WorkReport }];
      for (const { seat, result: r } of otherResults) {
        if (r.kind !== "ok") {
          if (r.kind === "limit" && !state.exhausted.includes(seat.agent)) state.exhausted.push(seat.agent);
          await this.emit(state, { type: "helper.dropped", agent: seat.agent, worker: seat.worker, reason: r.message, name: this.label(state, seat) });
          continue;
        }
        const work = r.report as WorkReport;
        await this.store.saveStep(state.id, stepNo, phase.name, role, seat.agent, work, `-desk-${seat.worker}`);
        await this.emit(state, {
          type: "step.finished",
          step: stepNo,
          phase: phase.name,
          role,
          agent: seat.agent,
          round,
          summary: work.summary,
          files: work.filesChanged.slice(0, 50),
          worker: seat.worker,
          name: this.label(state, seat),
          lead: false,
          ...(r.subagents ? { subagents: r.subagents } : {}),
        });
        if (work.plan) plans.push({ seat: { ...seat, name: this.label(state, seat) }, report: work });
      }
      if (plans.length > 1) {
        const own = report as WorkReport;
        await this.store.saveStep(state.id, stepNo, phase.name, role, lead.agent, own, `-desk-${lead.worker}`);
        await this.emit(state, { type: "step.finished", step: stepNo, phase: phase.name, role, agent: lead.agent, round, summary: own.summary, files: own.filesChanged.slice(0, 50), worker: lead.worker, name: lead.name, lead: true });
        if (state.recipe.team!.mergePlans === "pick") {
          state.plans = plans.map((p) => ({ agent: p.seat.agent, worker: p.seat.worker, name: p.seat.name, report: p.report }));
          await this.emit(state, { type: "plans.ready", names: plans.map((p) => p.seat.name) });
          const list = plans.map((p, i) => `${i + 1} by ${p.seat.name}`).join(", ");
          await this.finish(
            state,
            "paused",
            `${plans.length} plans are ready to pick from: ${list}. Pick one with \`ai-connectors resume ${state.id} --pick <number>\`, ` +
              `or leave out --pick to have ${lead.name} merge them.`,
          );
          return null;
        }
        const m = await this.mergePlans(state, phase, lead, plans, cwd, shared, stepNo);
        report = m.report;
        merged = m.merged;
      }
    }
    return this.record(state, phase, role, round, stepNo, lead, report, result.subagents, brain, merged);
  }

  /** The lead planner turns everyone's plans into one. If that fails, its own plan stands. */
  private async mergePlans(
    state: RunState,
    phase: Phase,
    lead: Named,
    plans: Array<{ seat: Named; report: WorkReport }>,
    cwd: string,
    shared: { memory: string; batonPath: string },
    stepNo: number,
  ): Promise<{ report: WorkReport; merged: boolean }> {
    await this.emit(state, { type: "step.started", step: stepNo, phase: phase.name, role: "author", agent: lead.agent, round: 0, worker: lead.worker, name: lead.name, lead: true, merge: true, ...this.modelOf(state, lead.agent, lead.worker) });
    const from = plans.map((p) => p.seat.name);
    const mergePlans = plans.map((p) => ({ who: p.seat.name, summary: p.report.summary, plan: p.report.plan ?? "" }));
    const r = await this.attempt(state, phase, "author", 0, lead.agent, { worker: lead.worker, cwd, lead: true, name: lead.name, extra: { name: lead.name, mergePlans } }, shared);
    if (r.kind === "ok") {
      await this.emit(state, { type: "plans.merged", agent: lead.agent, name: lead.name, from });
      return { report: r.report as WorkReport, merged: true };
    }
    if (r.kind === "limit" && !state.exhausted.includes(lead.agent)) state.exhausted.push(lead.agent);
    await this.emit(state, { type: "plans.merged", agent: lead.agent, name: lead.name, from, failed: r.message });
    const own = plans.find((p) => p.seat.agent === lead.agent && p.seat.worker === lead.worker) ?? plans[0]!;
    return { report: own.report, merged: false };
  }

  /** A run that waited for you to choose a plan: use the one you picked, or have the lead planner merge them. */
  private async settlePlans(state: RunState, pick: number | undefined): Promise<boolean> {
    const plans = state.plans ?? [];
    const phase = state.recipe.phases[state.phaseIndex]!;
    const brain = new Brain(this.opts.repoDir, state.recipe.brain);
    const stepNo = state.step + 1;
    let seat: Named;
    let report: WorkReport;
    let merged = false;
    if (pick !== undefined) {
      const chosen = plans[pick - 1]!;
      seat = chosen;
      report = chosen.report;
      await this.emit(state, { type: "plan.picked", name: chosen.name });
    } else {
      const crew = this.crew(state, "plan", false);
      if (!crew) {
        await this.pauseForLimits(state);
        return false;
      }
      seat = crew.desks[0]!;
      const cwd = this.workDir(state);
      const shared = { memory: await this.readMemory(state, brain), batonPath: join(this.store.dir(state.id), "baton.md") };
      const m = await this.mergePlans(state, phase, seat, plans.map((p) => ({ seat: p, report: p.report })), cwd, shared, stepNo);
      report = m.report;
      merged = m.merged;
    }
    state.plans = null;
    await this.record(state, phase, "author", 0, stepNo, seat, report, undefined, brain, merged);
    await this.afterWork(state, phase);
    return true;
  }

  /** Put every reviewer's findings together, once each, and say who else reviewed. */
  private async mergeReviews(
    state: RunState,
    phase: Phase,
    round: number,
    stepNo: number,
    report: ReviewReport,
    results: Array<{ seat: Seat; result: Attempt }>,
  ): Promise<ReviewReport> {
    const merged = [...report.findings];
    const seen = new Set(merged.map(findingKey));
    const joined: string[] = [];
    const lessons = [...(report.lessons ?? [])];
    const ticks = [report.ticks];
    const team = !!state.recipe.team;
    for (const { seat, result: r } of results) {
      const name = this.label(state, seat);
      if (r.kind !== "ok") {
        if (r.kind === "limit" && !state.exhausted.includes(seat.agent)) state.exhausted.push(seat.agent);
        await this.emit(state, { type: "helper.dropped", agent: seat.agent, worker: seat.worker, reason: r.message, ...(team ? { name } : {}) });
        continue;
      }
      const hr = r.report as ReviewReport;
      await this.store.saveStep(state.id, stepNo, phase.name, "review", seat.agent, hr, team ? `-desk-${seat.worker}` : `-helper-${seat.worker}`);
      await this.emit(state, {
        type: "step.finished",
        step: stepNo,
        phase: phase.name,
        role: "review",
        agent: seat.agent,
        round,
        summary: hr.summary,
        findings: hr.findings,
        worker: seat.worker,
        ...(team ? { name, lead: false } : {}),
        ...(r.subagents ? { subagents: r.subagents } : {}),
      });
      joined.push(name);
      lessons.push(...(hr.lessons ?? []));
      ticks.push(hr.ticks);
      for (const f of hr.findings) {
        const key = findingKey(f);
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(f);
        }
      }
    }
    if (!joined.length) return report;
    return { ...report, summary: `${report.summary} (Also reviewed by ${joined.join(" and ")}.)`, findings: merged, ticks: worstTicks(ticks), lessons: [...new Set(lessons)] };
  }

  /** Write a finished step into the baton, the run's files and the shared brain, and tell everyone. */
  private async record(
    state: RunState,
    phase: Phase,
    role: Role,
    round: number,
    stepNo: number,
    seat: Seat,
    reportIn: WorkReport | ReviewReport,
    subagents: number | undefined,
    brain: Brain,
    merge = false,
  ): Promise<WorkReport | ReviewReport> {
    let report = reportIn;
    const isReview = role === "review";
    const agent = seat.agent;
    state.step = stepNo;
    const info: StepInfo = {
      run: state.id,
      goal: state.task,
      step: state.step,
      phase: phase.name,
      role,
      round,
      agent,
      at: this.now().toISOString(),
    };
    if (isReview) {
      state.baton = applyReview(state.baton, info, report as ReviewReport);
      if (phase.kind === "build") {
        const r = report as ReviewReport;
        state.ticks = ticksFor(state, this.pointsOf(state), r.ticks, "qa", this.label(state, seat));
        forPerson(state, r.findings.filter((f) => f.severity === "person").map((f) => f.note));
      }
    } else {
      let work = report as WorkReport;
      // The change moved on, so what was checked before no longer says anything.
      if (phase.kind === "build") state.ticks = null;
      if (phase.kind === "build" && state.worktree) {
        // Trust git over the agent's own list of changed files.
        const actual = await changedFiles(state.worktree.path, state.worktree.base).catch(() => [] as string[]);
        work = { ...work, filesChanged: [...new Set([...work.filesChanged, ...actual])] };
      }
      if (phase.kind === "plan") state.parts = work.parts && work.parts.length > 1 ? work.parts : null;
      report = work;
      state.baton = applyWork(state.baton, info, work);
    }
    await this.store.saveStep(state.id, state.step, phase.name, role, agent, report);
    const learned = await brain.writeStep(state, role, report, state.recipe.team ? this.label(state, seat) : undefined);
    if (!isReview) delete state.corrected;
    const team = state.recipe.team ? { worker: seat.worker, name: this.label(state, seat), lead: true } : {};
    await this.emit(state, {
      type: "step.finished",
      step: state.step,
      phase: phase.name,
      role,
      agent,
      round,
      summary: report.summary,
      ...(isReview ? { findings: (report as ReviewReport).findings } : { files: (report as WorkReport).filesChanged.slice(0, 50) }),
      ...(subagents ? { subagents } : {}),
      ...team,
      ...(merge ? { merge: true } : {}),
    });
    const decided = isReview ? [] : (report as WorkReport).decisions;
    if (learned.length || decided.length) {
      await this.emit(state, {
        type: "memory.saved",
        agent,
        lessons: learned,
        ...(decided.length ? { decisions: decided } : {}),
        ...(seat.worker > 1 ? { worker: seat.worker } : {}),
        ...(state.recipe.team ? { name: this.label(state, seat) } : {}),
      });
    }
    return report;
  }

  /**
   * A build split across agents: each builds one part of the plan at the same time, all but the
   * lead in their own worktrees. Their changes come back as patches; whatever won't apply cleanly
   * is left for the lead's joining step. Returns null when the build isn't split.
   * Without a team the agents are one side's lead and helpers; with a team, the coders.
   */
  private async splitBuild(state: RunState, phase: Phase, brain: Brain): Promise<JoinInfo | null> {
    const parts = state.parts ?? [];
    const worktree = state.worktree;
    if (!worktree || parts.length < 2) return null;
    const team = !!state.recipe.team;
    let seats: Seat[];
    if (team) {
      const crew = this.crew(state, "code", true);
      if (!crew || crew.swap || crew.desks.length < 2) return null;
      seats = crew.desks;
    } else {
      const lead = phase.author ?? "codex";
      const helpers = this.helperCount(state, lead);
      if (helpers < 1) return null;
      const pick = this.pickAgent(state, lead);
      if (!pick || pick.agent !== lead) return null;
      seats = Array.from({ length: helpers + 1 }, (_, i) => ({ agent: lead, worker: i + 1 }));
    }
    const named = (s: Seat) => (team ? { name: this.label(state, s) } : {});

    // Each part goes to the coder the plan named, else the one whose job fits it, else whoever is free.
    const members = state.recipe.team?.members ?? [];
    const coders = seats.map((s) => {
      const m = team ? members.find((x) => x.name === this.label(state, s)) : undefined;
      return { name: team ? this.label(state, s) : null, title: m?.title ?? null, focus: m?.focus ?? [] };
    });
    const owners = assignParts(parts, coders);
    const shares: Array<{ n: number; seat: Seat; part: Part }> = [];
    seats.forEach((seat, c) => {
      const mine = parts.filter((_, p) => owners[p] === c);
      if (!mine.length) return;
      // A coder with more than one part builds them together.
      const part = mine.reduce((a, b) => ({
        title: `${a.title} + ${b.title}`,
        brief: `${a.brief}\n\n${b.title}: ${b.brief}`,
        files: [...a.files, ...b.files],
        owner: a.owner ?? null,
      }));
      shares.push({ n: shares.length + 1, seat, part });
    });
    if (shares.length < 2) return null;
    // Whoever builds first works in place; the others work in their own copies.
    const leadSeat = shares[0]!.seat;
    await this.emit(state, {
      type: "split",
      agent: leadSeat.agent,
      phase: phase.name,
      parts: shares.map((s) => ({ title: s.part.title, worker: s.seat.worker, ...(team ? { agent: s.seat.agent, name: this.label(state, s.seat) } : {}) })),
    });

    const shared = { memory: await this.readMemory(state, brain), batonPath: join(this.store.dir(state.id), "baton.md") };
    const stepNo = state.step + 1;
    const desks: Array<{ n: number; seat: Seat; part: Part; cwd: string; branch: string | null }> = [];
    for (const share of shares) {
      if (share.n === 1) {
        desks.push({ ...share, cwd: worktree.path, branch: null });
        continue;
      }
      try {
        const made = await createPartWorktree(this.opts.repoDir, state.id, share.n, worktree.base);
        desks.push({ ...share, cwd: made.path, branch: made.branch });
      } catch (err) {
        // No worktree for this desk: its part goes back to the lead.
        await this.emit(state, { type: "helper.dropped", agent: share.seat.agent, worker: share.seat.worker, reason: `could not make its worktree (${(err as Error).message})`, ...named(share.seat) });
        desks.push({ ...share, cwd: "", branch: null });
      }
    }

    const runs = desks.filter((d) => d.cwd).map(async (d) => {
      const others = desks.filter((o) => o !== d).map((o) => ({ title: o.part.title, who: this.label(state, o.seat) }));
      const { agent, worker } = d.seat;
      await this.emit(state, {
        type: "step.started",
        step: stepNo,
        phase: phase.name,
        role: "author",
        agent,
        round: 0,
        worker,
        part: d.part.title,
        ...this.modelOf(state, agent, worker),
        ...(team ? { name: this.label(state, d.seat), lead: d.n === 1 } : {}),
      });
      const extra: Partial<PromptContext> = { part: { part: d.part, index: d.n, others }, ...named(d.seat) };
      const result = await this.attempt(state, phase, "author", 0, agent, { worker, cwd: d.cwd, lead: d.n === 1, ...named(d.seat), extra }, shared);
      return { d, result };
    });
    const results = await Promise.all(runs);

    const joined: JoinInfo = { built: [], leftToJoin: [], notBuilt: [] };
    for (const d of desks) if (!d.cwd) joined.notBuilt.push({ title: d.part.title, reason: `${this.label(state, d.seat)} could not start` });
    const partsDir = join_(this.store.dir(state.id), "parts");
    await mkdir(partsDir, { recursive: true });
    for (const { d, result } of results) {
      const who = this.label(state, d.seat);
      const { agent, worker } = d.seat;
      if (result.kind !== "ok") {
        if (result.kind === "limit" && !state.exhausted.includes(agent)) state.exhausted.push(agent);
        if (d.n > 1) await this.emit(state, { type: "helper.dropped", agent, worker, reason: result.message, ...named(d.seat) });
        // Stopped at the usage brake: this desk's folder goes away below, so what it had is kept for whoever joins the parts.
        const had = this.held && d.n > 1 ? await diffSince(d.cwd, worktree.base).catch(() => "") : "";
        const file = join_(partsDir, `part-${d.n}.patch`);
        if (had.trim()) await writeFile(file, had);
        joined.notBuilt.push({
          title: d.part.title,
          reason: had.trim()
            ? `${who} stopped halfway; what they had is in ${file}, so apply that first and finish it`
            : result.kind === "format"
              ? `${who} worked on it, but its report couldn't be read; check what it changed`
              : `${who} stopped: ${result.message}`,
        });
      } else {
        const work = result.report as WorkReport;
        await this.store.saveStep(state.id, stepNo, phase.name, "author", agent, work, `-part-${d.n}`);
        await this.emit(state, {
          type: "step.finished",
          step: stepNo,
          phase: phase.name,
          role: "author",
          agent,
          round: 0,
          summary: work.summary,
          files: work.filesChanged.slice(0, 50),
          worker,
          part: d.part.title,
          ...(result.subagents ? { subagents: result.subagents } : {}),
          ...(team ? { name: who, lead: d.n === 1 } : {}),
        });
        if (d.n === 1) {
          joined.built.push({ title: d.part.title, who, summary: work.summary });
        } else {
          const patch = await diffSince(d.cwd, worktree.base).catch(() => null);
          const file = join_(partsDir, `part-${d.n}.patch`);
          if (patch === null) {
            joined.notBuilt.push({ title: d.part.title, reason: `${who}'s changes couldn't be read from its worktree` });
          } else if (!patch.trim()) {
            joined.built.push({ title: d.part.title, who, summary: `${work.summary} (It changed no files.)` });
          } else {
            await writeFile(file, patch);
            if (await applyPatch(worktree.path, file)) joined.built.push({ title: d.part.title, who, summary: work.summary });
            else joined.leftToJoin.push({ title: d.part.title, patch: file });
          }
        }
      }
      if (d.branch) await removePartWorktree(this.opts.repoDir, d.cwd, d.branch);
    }
    await this.emit(state, {
      type: "parts.merged",
      agent: leadSeat.agent,
      applied: joined.built.map((b) => b.title),
      left: [...joined.leftToJoin.map((l) => l.title), ...joined.notBuilt.map((n) => n.title)],
    });
    return joined;
  }

  private async pauseForLimits(state: RunState): Promise<void> {
    const used = agentsUsed(state.recipe);
    const out = state.exhausted.length ? state.exhausted : used;
    const who = `${new Intl.ListFormat("en").format(out.map((a) => AGENT_LABEL[a]!))} ${out.length === 1 ? "has" : "have"} hit a usage limit${used.length === 1 || state.recipe.swapOnLimit ? "" : " (swapping is off)"}`;
    // The first agent free again is the one that can carry on, if its CLI said when that is.
    const now = this.now();
    const free = out
      .map((a) => ({ agent: a, at: freeAgainAt(state.limits?.[a], now) }))
      .filter((x): x is { agent: AgentName; at: string } => !!x.at)
      .sort((a, b) => a.at.localeCompare(b.at))[0];
    state.resumeAt = free?.at ?? null;
    const when = free
      ? ` ${AGENT_LABEL[free.agent]}'s limit resets ${timeText(free.at)}, and the app picks the task back up by itself then if it's open.`
      : "";
    await this.finish(state, "paused", `${who}.${when} Run \`ai-connectors resume ${state.id}\` once a limit resets.`);
  }

  private async handoff(state: RunState, to: AgentName, phase: string, note: string): Promise<void> {
    if (state.step === 0 || state.baton.agent === to) return; // nothing changes hands
    await this.emit(state, { type: "handoff", from: state.baton.agent, to, phase, note });
  }

  /** True once the person has asked the run to stop. */
  private get stopped(): boolean {
    return !!this.opts.signal?.aborted;
  }

  /** You stopped it to tell it something, so it goes on right after. */
  private get told(): boolean {
    return this.stopped && this.opts.signal!.reason === TOLD;
  }

  /** Ends every session of this run at once when the usage brake hits. */
  private hold = new AbortController();

  private get held(): boolean {
    return this.hold.signal.aborted;
  }

  /** True when the usage brake has hit, so no new session starts until you say go on. */
  private heldBack(state: RunState): boolean {
    if (state.brake && brakeHit(state.brake)) this.hold.abort();
    return this.held;
  }

  /** For a ticket: follow the 5-hour limit while a session works, for the usage brake and for what the ticket shows. */
  private brakeWatch(state: RunState): Pick<StepRequest, "onLimits"> {
    const brake = state.brake;
    if (!brake) return {};
    return {
      onLimits: (reading) => {
        readBrake(brake, reading);
        const most = this.opts.awayStopAt?.();
        if (most && brake.window && brake.window.now >= most) {
          brake.away = most;
          this.hold.abort();
        }
        const now = limitUsed(brake);
        if (now) this.opts.onEvent?.({ at: this.now().toISOString(), run: state.id, type: "limit.used", ...now });
        this.heldBack(state);
      },
    };
  }

  private tellLive(state: RunState, note: LiveNote & { lead?: string }): void {
    this.opts.onEvent?.({ at: this.now().toISOString(), run: state.id, type: "live", ...note });
  }

  /** Follow one session for the live line. `main`: it is the one that leads the ticket, so its steps need no name. */
  private liveOn(state: RunState, agent: AgentName, name: string, main: boolean, nameOf?: (id: string) => string | null): { feed: (line: string) => void; end: () => void } {
    const tell = (n: LiveNote) => this.tellLive(state, { ...n, who: n.who ?? (main ? null : name), lead: name });
    tell({ who: null, text: main ? `${toolName(agent)} is working` : "Working", busy: false, between: true });
    const watch = new LiveWatch(tell, nameOf);
    return { feed: (line) => watch.feed(line), end: () => tell({ who: null, text: "Reading its answer", busy: false, between: true }) };
  }

  /** The ticket waits at the usage brake with its work saved. Only your answer picks it up. */
  private async pauseAtBrake(state: RunState): Promise<void> {
    state.brake!.ask = brakeText(state.brake!);
    await this.finish(state, "paused", state.brake!.ask);
  }

  /** Wait, unless the person stops the run first. True when the wait ran its course. */
  private waitFor(ms: number): Promise<boolean> {
    if (this.stopped) return Promise.resolve(false);
    if (ms <= 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      const signal = this.opts.signal;
      const done = (ok: boolean) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onStop);
        resolve(ok);
      };
      const onStop = () => done(false);
      const timer = setTimeout(() => done(true), ms);
      signal?.addEventListener("abort", onStop, { once: true });
    });
  }

  private async finish(state: RunState, status: RunStatus, reason: string | null): Promise<void> {
    // A step cut short by Stop reads as a failure; it's a pause, ready to pick back up.
    if (this.stopped && status === "failed") {
      status = "paused";
      reason = STOPPED_REASON;
    } else if (this.held && status === "failed") {
      return this.pauseAtBrake(state);
    }
    state.status = status;
    state.reason = reason;
    if (status === "done") {
      state.baton = {
        ...state.baton,
        next: state.worktree
          ? `All phases are done. The changes are on branch ${state.worktree.branch}; look them over and merge when you're ready.`
          : "All phases are done.",
      };
    }
    await this.syncMemory(state);
    await this.emit(state, { type: "run.finished", status, reason });
  }

  /** Copy the shared memory into AGENTS.md (and CLAUDE.md), so sessions opened outside ai-connectors see it too. */
  private async syncMemory(state: RunState): Promise<void> {
    if (!state.recipe.brain.agentFiles) return;
    try {
      const { changed } = await syncAgentFiles(this.opts.repoDir, new Brain(this.opts.repoDir, state.recipe.brain));
      if (changed.length) await this.emit(state, { type: "memory.synced", files: changed });
    } catch {
      // The copy is a convenience; a read-only checkout shouldn't fail the run.
    }
  }

  private async persist(state: RunState): Promise<void> {
    state.updatedAt = this.now().toISOString();
    await this.store.save(state);
    const brain = new Brain(this.opts.repoDir, state.recipe.brain);
    await brain.writeRun(state);
    // The dashboard lists every office's runs, so one run at a time reads them and writes it.
    await inTurn(join(brain.baseDir, "Office.md"), async () => brain.writeOffice(await this.store.list()));
    await brain.writeTeam(state.recipe).catch(() => undefined);
  }

  private async emit(state: RunState, ev: NewRunEvent): Promise<void> {
    const full = await this.store.event(state.id, ev);
    this.opts.onEvent?.(full);
    if (ev.type === "qa.started") this.tellLive(state, { who: null, text: ev.what === "tests" ? "Running the tests" : ev.command === "pictures" ? "Taking pictures of the pages" : "Starting the app", busy: false });
  }
}
