import { mkdir, writeFile } from "node:fs/promises";
import { join, join as join_ } from "node:path";
import type { AgentAdapter } from "../adapters/types.js";
import { applyReview, applyWork, blockingFindings, emptyBaton, type StepInfo } from "./baton.js";
import { syncAgentFiles } from "./agentfiles.js";
import { Brain } from "./brain.js";
import {
  applyPatch,
  changedFiles,
  createPartWorktree,
  createWorktree,
  diffSince,
  gitRoot,
  hasCommits,
  removePartWorktree,
} from "./git.js";
import { deskModel } from "./models.js";
import { agentLabel, buildPrompt, type PromptContext } from "./prompts.js";
import type { Phase, Recipe } from "./recipe.js";
import {
  jsonSchemaFor,
  otherAgent,
  ReviewReport,
  WorkReport,
  type AgentName,
  type Finding,
  type Part,
  type Role,
} from "./schemas.js";
import {
  makeRunId,
  RunStore,
  STATE_DIR,
  workerKey,
  type JoinInfo,
  type NewRunEvent, type RunEvent, type RunState, type RunStatus } from "./store.js";
import { computeUsage, usageSettings, UsageStore, type LimitReading, type UsageView } from "./usage.js";

export interface RunnerOptions {
  repoDir: string;
  adapters: Record<AgentName, AgentAdapter>;
  onEvent?: (event: RunEvent) => void;
  now?: () => Date;
}

export interface ResumeOptions {
  /** Extra review rounds for a run that stopped at its round cap. */
  extraRounds?: number;
}

const WORK_SCHEMA = jsonSchemaFor(WorkReport);
const REVIEW_SCHEMA = jsonSchemaFor(ReviewReport);

/** What each reviewer looks at hardest when a side reviews with helpers: lead, helper 2, helper 3. */
const BUILD_FOCUS = ["correctness: does it do what the plan says", "tests and edge cases", "safety, security and error handling"];
const PLAN_FOCUS = ["whether the plan solves the task", "missing steps and wrong assumptions about this repo", "risk: what could break, and the order of steps"];

/** Where one agent works for one step: worker 1 is the lead, 2 and 3 are helpers. */
interface Desk {
  worker: number;
  cwd: string;
  extra: Partial<PromptContext>;
}

type Attempt =
  | { kind: "ok"; report: WorkReport | ReviewReport; subagents?: number }
  | { kind: "limit" | "error" | "format"; message: string };

function findingKey(f: Finding): string {
  return `${f.file ?? ""}|${f.note.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
}

/** Runs a recipe: each phase's author works, its reviewer checks, and the baton carries everything between them. */
export class Runner {
  private readonly store: RunStore;
  private readonly usageStore: UsageStore;
  private readonly now: () => Date;

  constructor(private readonly opts: RunnerOptions) {
    this.store = new RunStore(opts.repoDir);
    this.usageStore = new UsageStore(join(opts.repoDir, STATE_DIR));
    this.now = opts.now ?? (() => new Date());
  }

  async start(task: string, recipe: Recipe, extra: { conversation?: string | null } = {}): Promise<RunState> {
    const at = this.now();
    const id = makeRunId(task, at);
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
      recipe,
      phaseIndex: 0,
      stage: "author",
      round: 0,
      step: 0,
      sessions: {},
      exhausted: [],
      cost: { claude: { usd: 0, tokens: 0, steps: 0 }, codex: { usd: 0, tokens: 0, steps: 0 } },
      // Plan limits belong to the account, so start from what earlier runs last saw.
      limits: await this.usageStore.load(),
      usageWarned: {},
      worktree: null,
      baton: emptyBaton(id, task, at.toISOString()),
      conversation: extra.conversation ?? null,
    };
    await this.emit(state, { type: "run.started", task });
    await this.persist(state);
    return this.advance(state);
  }

  async resume(id: string, options: ResumeOptions = {}): Promise<RunState> {
    const state = await this.store.load(id);
    if (state.status === "done") return state;
    // A run left as "running" was interrupted; it picks up at the step it was on.
    if (state.status === "stopped") {
      const phase = state.recipe.phases[state.phaseIndex];
      const extra = options.extraRounds ?? 1;
      if (phase) {
        phase.maxRounds = Math.max(phase.maxRounds, state.round) + extra;
        state.stage = "fix";
      }
    }
    // Limits may have reset since the run paused; try both agents again.
    state.exhausted = [];
    state.limits = await this.newestLimits(state.limits);
    state.status = "running";
    state.reason = null;
    await this.emit(state, { type: "run.resumed" });
    await this.persist(state);
    return this.advance(state);
  }

  private async advance(state: RunState): Promise<RunState> {
    const brain = new Brain(this.opts.repoDir, state.recipe.brain);
    while (state.status === "running") {
      const phase = state.recipe.phases[state.phaseIndex];
      if (!phase) {
        await this.finish(state, "done", null);
        break;
      }

      if (state.stage === "author" || state.stage === "fix") {
        if (state.stage === "author" && phase.kind === "build" && phase.worktree && !state.worktree) {
          await this.setUpWorktree(state);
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
        state.join = null;
        if (phase.reviewer) {
          state.stage = "review";
          await this.handoff(state, phase.reviewer, phase.name, `${phase.name} is ready for review`);
        } else {
          await this.nextPhase(state);
        }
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
          await this.handoff(state, phase.author, phase.name, `${blocking.length} blocking finding${blocking.length === 1 ? "" : "s"} to fix`);
        }
      }
      await this.persist(state);
    }
    await this.persist(state);
    return state;
  }

  private async nextPhase(state: RunState): Promise<void> {
    state.phaseIndex += 1;
    state.stage = "author";
    state.round = 0;
    const next = state.recipe.phases[state.phaseIndex];
    if (next) await this.handoff(state, next.author, next.name, `on to ${next.name}`);
  }

  private async setUpWorktree(state: RunState): Promise<void> {
    const root = await gitRoot(this.opts.repoDir);
    if (!root || !(await hasCommits(root))) return;
    state.worktree = await createWorktree(this.opts.repoDir, state.id);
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
    );
  }

  /** True when the agent is past the recipe's swapAt percentage. */
  private nearLimit(state: RunState, agent: AgentName): UsageView | null {
    const swapAt = usageSettings(state.recipe).swapAt;
    if (swapAt === null) return null;
    const view = this.usageOf(state, agent);
    return view.percent !== null && view.percent >= swapAt ? view : null;
  }

  /** Pick who does a step, honouring usage limits and the swap setting. */
  private pickAgent(state: RunState, assigned: AgentName): { agent: AgentName; reason?: string; early?: boolean } | null {
    const other = otherAgent(assigned);
    if (state.exhausted.includes(assigned)) {
      if (state.recipe.swapOnLimit && !state.exhausted.includes(other)) {
        return { agent: other, reason: `${assigned} is out of usage` };
      }
      return null;
    }
    // Swap before the limit hits, if the other agent has room to spare.
    const near = state.recipe.swapOnLimit ? this.nearLimit(state, assigned) : null;
    if (near && !state.exhausted.includes(other) && !this.nearLimit(state, other)) {
      return {
        agent: other,
        early: true,
        reason: `${assigned} is at ${near.percent}% of ${near.basis === "plan" ? `its ${near.label}` : near.label}`,
      };
    }
    return { agent: assigned };
  }

  /** Keep the newest reading per agent from the run and from usage.json. */
  private async newestLimits(
    current: Partial<Record<AgentName, LimitReading>> | undefined,
  ): Promise<Partial<Record<AgentName, LimitReading>>> {
    const saved = await this.usageStore.load();
    const merged: Partial<Record<AgentName, LimitReading>> = { ...current };
    for (const agent of ["claude", "codex"] as const) {
      const s = saved[agent];
      const c = merged[agent];
      if (s && (!c || Date.parse(s.at) > Date.parse(c.at))) merged[agent] = s;
    }
    return merged;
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
    const n = state.recipe.agents[agent].helpers ?? 0;
    if (n < 1 || state.exhausted.includes(agent) || this.nearLimit(state, agent)) return 0;
    return n;
  }

  /** How many agents the next build phase can be split across, for the plan's parts. */
  private splitInto(state: RunState): number | null {
    const build = state.recipe.phases.slice(state.phaseIndex + 1).find((p) => p.kind === "build");
    if (!build || !build.worktree) return null;
    const n = state.recipe.agents[build.author].helpers ?? 0;
    return n > 0 ? n + 1 : null;
  }

  /** One agent at one desk does one step: call the CLI, keep its session, count usage, retry once on a bad answer. */
  private async attempt(
    state: RunState,
    phase: Phase,
    role: Role,
    round: number,
    agent: AgentName,
    desk: Desk,
    shared: { memory: string; batonPath: string },
  ): Promise<Attempt> {
    const isReview = role === "review";
    const access = isReview || phase.kind !== "build" ? "read" : "write";
    const lead = desk.worker === 1;
    let schemaError: string | undefined;
    let schemaRetried = false;
    for (;;) {
      const prompt = buildPrompt({
        task: state.task,
        conversation: state.conversation ?? null,
        phase,
        role,
        round,
        agent,
        baton: state.baton,
        batonPath: shared.batonPath,
        memory: shared.memory,
        testCommand: state.recipe.test,
        reviewBase: state.worktree?.base ?? null,
        schemaError,
        worker: desk.worker,
        subagents: state.recipe.agents[agent].subagents === true,
        splitInto: phase.kind === "plan" && !isReview ? this.splitInto(state) : null,
        ...desk.extra,
      });
      const outcome = await this.opts.adapters[agent].run({
        prompt,
        cwd: desk.cwd,
        access,
        schema: isReview ? REVIEW_SCHEMA : WORK_SCHEMA,
        // Helpers start fresh each step: the baton tells them what they need.
        sessionId: lead ? state.sessions[agent] : undefined,
        allowedCommands: state.recipe.test ? [state.recipe.test] : [],
        model: deskModel(state.recipe.agents[agent], desk.worker),
      });
      if (lead && outcome.sessionId) state.sessions[agent] = outcome.sessionId;
      await this.recordLimits(state, agent, outcome.limits);
      if (outcome.kind === "limit" || outcome.kind === "error") return { kind: outcome.kind, message: outcome.message };

      for (const bucket of [state.cost[agent], this.workerBucket(state, agent, desk.worker)]) {
        bucket.steps += 1;
        bucket.usd += outcome.costUsd ?? 0;
        bucket.tokens += outcome.tokens ?? 0;
      }
      await this.checkUsage(state, agent);

      const parsed = isReview ? ReviewReport.safeParse(outcome.output) : WorkReport.safeParse(outcome.output);
      if (!parsed.success) {
        const issue = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "answer"}: ${i.message}`).join("; ");
        if (!schemaRetried) {
          schemaRetried = true;
          schemaError = issue;
          await this.emit(state, { type: "retry", agent, reason: issue, ...(lead ? {} : { worker: desk.worker }) });
          continue;
        }
        return { kind: "format", message: `${agentLabel(agent, desk.worker)}'s answer did not match the expected format twice (${issue}).` };
      }
      return { kind: "ok", report: parsed.data, ...(outcome.subagents ? { subagents: outcome.subagents } : {}) };
    }
  }

  /** The desk's model for its step.started event, when one is set. */
  private modelOf(state: RunState, agent: AgentName, worker: number): { model?: string } {
    const m = deskModel(state.recipe.agents[agent], worker);
    return m ? { model: m } : {};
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
    const assigned = role === "review" ? (phase.reviewer as AgentName) : phase.author;
    const pick = this.pickAgent(state, assigned);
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
    const cwd = state.worktree?.path ?? this.opts.repoDir;
    const shared = { memory: await brain.readMemory(), batonPath: join(this.store.dir(state.id), "baton.md") };
    const stepNo = state.step + 1;

    // A review with helpers: every reviewer on this side looks at the same work at once, each with its own focus.
    const helpers = isReview && agent === assigned ? this.helperCount(state, agent) : 0;
    const focus = phase.kind === "plan" ? PLAN_FOCUS : BUILD_FOCUS;
    await this.emit(state, { type: "step.started", step: stepNo, phase: phase.name, role, agent, round, ...this.modelOf(state, agent, 1) });
    const helperRuns: Array<Promise<{ worker: number; result: Attempt }>> = [];
    for (let w = 2; w <= helpers + 1; w++) {
      await this.emit(state, { type: "step.started", step: stepNo, phase: phase.name, role, agent, round, worker: w, ...this.modelOf(state, agent, w) });
      helperRuns.push(
        this.attempt(state, phase, role, round, agent, { worker: w, cwd, extra: { focus: focus[w - 1] } }, shared).then((result) => ({ worker: w, result })),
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
    if (result.kind === "error") {
      await this.finish(state, "failed", `${agent} could not finish the ${phase.name} ${role} step: ${result.message}`);
      return null;
    }
    if (result.kind !== "ok") {
      await this.finish(state, "failed", result.message);
      return null;
    }

    let report = result.report;
    const helperSide = assigned;
    if (isReview && helperResults.length) {
      const merged = [...(report as ReviewReport).findings];
      const seen = new Set(merged.map(findingKey));
      const joined: string[] = [];
      for (const { worker, result: r } of helperResults) {
        if (r.kind !== "ok") {
          if (r.kind === "limit" && !state.exhausted.includes(helperSide)) state.exhausted.push(helperSide);
          await this.emit(state, { type: "helper.dropped", agent: helperSide, worker, reason: r.message });
          continue;
        }
        const hr = r.report as ReviewReport;
        await this.store.saveStep(state.id, stepNo, phase.name, role, helperSide, hr, `-helper-${worker}`);
        await this.emit(state, {
          type: "step.finished",
          step: stepNo,
          phase: phase.name,
          role,
          agent: helperSide,
          round,
          summary: hr.summary,
          findings: hr.findings,
          worker,
          ...(r.subagents ? { subagents: r.subagents } : {}),
        });
        joined.push(agentLabel(helperSide, worker));
        for (const f of hr.findings) {
          const key = findingKey(f);
          if (!seen.has(key)) {
            seen.add(key);
            merged.push(f);
          }
        }
      }
      if (joined.length) {
        const lessons = [...(report.lessons ?? [])];
        for (const { result: r } of helperResults) if (r.kind === "ok") lessons.push(...((r.report as ReviewReport).lessons ?? []));
        report = {
          ...(report as ReviewReport),
          summary: `${report.summary} (Also reviewed by ${joined.join(" and ")}.)`,
          findings: merged,
          lessons: [...new Set(lessons)],
        };
      }
    }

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
    } else {
      let work = report as WorkReport;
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
    const learned = await brain.writeStep(state, role, report);
    await this.emit(state, {
      type: "step.finished",
      step: state.step,
      phase: phase.name,
      role,
      agent,
      round,
      summary: report.summary,
      ...(isReview ? { findings: (report as ReviewReport).findings } : {}),
      ...(result.subagents ? { subagents: result.subagents } : {}),
    });
    if (learned.length) await this.emit(state, { type: "memory.saved", agent, lessons: learned });
    return report;
  }

  /**
   * A build split across helpers: each agent builds one part of the plan at the same time,
   * helpers in their own worktrees. Their changes come back as patches; whatever won't apply
   * cleanly is left for the lead's joining step. Returns null when the build isn't split.
   */
  private async splitBuild(state: RunState, phase: Phase, brain: Brain): Promise<JoinInfo | null> {
    const lead = phase.author;
    const parts = state.parts ?? [];
    const worktree = state.worktree;
    const helpers = this.helperCount(state, lead);
    if (!worktree || helpers < 1 || parts.length < 2) return null;
    const pick = this.pickAgent(state, lead);
    if (!pick || pick.agent !== lead) return null;

    const workers = Math.min(parts.length, helpers + 1);
    const shares: Array<{ worker: number; part: Part }> = [];
    for (let w = 1; w <= workers; w++) shares.push({ worker: w, part: parts[w - 1]! });
    // More parts than desks: the lead takes the rest too.
    for (const extra of parts.slice(workers)) {
      const mine = shares[0]!.part;
      shares[0]!.part = {
        title: `${mine.title} + ${extra.title}`,
        brief: `${mine.brief}\n\n${extra.title}: ${extra.brief}`,
        files: [...mine.files, ...extra.files],
      };
    }
    await this.emit(state, { type: "split", agent: lead, phase: phase.name, parts: shares.map((s) => ({ title: s.part.title, worker: s.worker })) });

    const shared = { memory: await brain.readMemory(), batonPath: join(this.store.dir(state.id), "baton.md") };
    const stepNo = state.step + 1;
    const desks: Array<{ worker: number; part: Part; cwd: string; branch: string | null }> = [];
    for (const share of shares) {
      if (share.worker === 1) {
        desks.push({ ...share, cwd: worktree.path, branch: null });
        continue;
      }
      try {
        const made = await createPartWorktree(this.opts.repoDir, state.id, share.worker, worktree.base);
        desks.push({ ...share, cwd: made.path, branch: made.branch });
      } catch (err) {
        // No worktree for this helper: its part goes back to the lead.
        await this.emit(state, { type: "helper.dropped", agent: lead, worker: share.worker, reason: `could not make its worktree (${(err as Error).message})` });
        desks.push({ ...share, cwd: "", branch: null });
      }
    }

    const runs = desks.filter((d) => d.cwd).map(async (d) => {
      const others = desks.filter((o) => o !== d).map((o) => ({ title: o.part.title, who: agentLabel(lead, o.worker) }));
      await this.emit(state, { type: "step.started", step: stepNo, phase: phase.name, role: "author", agent: lead, round: 0, worker: d.worker, part: d.part.title, ...this.modelOf(state, lead, d.worker) });
      const result = await this.attempt(state, phase, "author", 0, lead, { worker: d.worker, cwd: d.cwd, extra: { part: { part: d.part, index: d.worker, others } } }, shared);
      return { d, result };
    });
    const results = await Promise.all(runs);

    const joined: JoinInfo = { built: [], leftToJoin: [], notBuilt: [] };
    for (const d of desks) if (!d.cwd) joined.notBuilt.push({ title: d.part.title, reason: `${agentLabel(lead, d.worker)} could not start` });
    const partsDir = join_(this.store.dir(state.id), "parts");
    await mkdir(partsDir, { recursive: true });
    for (const { d, result } of results) {
      const who = agentLabel(lead, d.worker);
      if (result.kind !== "ok") {
        if (result.kind === "limit" && !state.exhausted.includes(lead)) state.exhausted.push(lead);
        if (d.worker > 1) await this.emit(state, { type: "helper.dropped", agent: lead, worker: d.worker, reason: result.message });
        joined.notBuilt.push({
          title: d.part.title,
          reason:
            result.kind === "format"
              ? `${who} worked on it, but its report couldn't be read; check what it changed`
              : `${who} stopped: ${result.message}`,
        });
      } else {
        const work = result.report as WorkReport;
        await this.store.saveStep(state.id, stepNo, phase.name, "author", lead, work, `-part-${d.worker}`);
        await this.emit(state, {
          type: "step.finished",
          step: stepNo,
          phase: phase.name,
          role: "author",
          agent: lead,
          round: 0,
          summary: work.summary,
          worker: d.worker,
          part: d.part.title,
          ...(result.subagents ? { subagents: result.subagents } : {}),
        });
        if (d.worker === 1) {
          joined.built.push({ title: d.part.title, who, summary: work.summary });
        } else {
          const patch = await diffSince(d.cwd, worktree.base).catch(() => null);
          const file = join_(partsDir, `part-${d.worker}.patch`);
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
      agent: lead,
      applied: joined.built.map((b) => b.title),
      left: [...joined.leftToJoin.map((l) => l.title), ...joined.notBuilt.map((n) => n.title)],
    });
    return joined;
  }

  private async pauseForLimits(state: RunState): Promise<void> {
    await this.finish(
      state,
      "paused",
      `Both agents have hit a usage limit${state.recipe.swapOnLimit ? "" : " (swapping is off)"}. ` +
        `Run \`ai-connectors resume ${state.id}\` once a limit resets.`,
    );
  }

  private async handoff(state: RunState, to: AgentName, phase: string, note: string): Promise<void> {
    if (state.step === 0 || state.baton.agent === to) return; // nothing changes hands
    await this.emit(state, { type: "handoff", from: state.baton.agent, to, phase, note });
  }

  private async finish(state: RunState, status: RunStatus, reason: string | null): Promise<void> {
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
    await brain.writeOffice(await this.store.list());
  }

  private async emit(state: RunState, ev: NewRunEvent): Promise<void> {
    const full = await this.store.event(state.id, ev);
    this.opts.onEvent?.(full);
  }
}
