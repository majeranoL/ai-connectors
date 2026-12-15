import { join } from "node:path";
import type { AgentAdapter } from "../adapters/types.js";
import { applyReview, applyWork, blockingFindings, emptyBaton, type StepInfo } from "./baton.js";
import { Brain } from "./brain.js";
import { changedFiles, createWorktree, gitRoot, hasCommits } from "./git.js";
import { buildPrompt } from "./prompts.js";
import type { Phase, Recipe } from "./recipe.js";
import {
  jsonSchemaFor,
  otherAgent,
  ReviewReport,
  WorkReport,
  type AgentName,
  type Role,
} from "./schemas.js";
import { makeRunId, RunStore, STATE_DIR, type NewRunEvent, type RunEvent, type RunState, type RunStatus } from "./store.js";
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

  async start(task: string, recipe: Recipe): Promise<RunState> {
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
        const report = await this.step(state, phase, state.stage, state.round, brain);
        if (!report) break;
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

  private async step(
    state: RunState,
    phase: Phase,
    role: Role,
    round: number,
    brain: Brain,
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
    const access = isReview || phase.kind === "plan" ? "read" : "write";
    const cwd = state.worktree?.path ?? this.opts.repoDir;
    const memory = await brain.readMemory();
    const batonPath = join(this.store.dir(state.id), "baton.md");
    let schemaError: string | undefined;
    let schemaRetried = false;

    await this.emit(state, { type: "step.started", step: state.step + 1, phase: phase.name, role, agent, round });

    for (;;) {
      const prompt = buildPrompt({
        task: state.task,
        phase,
        role,
        round,
        agent,
        baton: state.baton,
        batonPath,
        memory,
        testCommand: state.recipe.test,
        reviewBase: state.worktree?.base ?? null,
        schemaError,
      });
      const outcome = await this.opts.adapters[agent].run({
        prompt,
        cwd,
        access,
        schema: isReview ? REVIEW_SCHEMA : WORK_SCHEMA,
        sessionId: state.sessions[agent],
        allowedCommands: state.recipe.test ? [state.recipe.test] : [],
      });
      if (outcome.sessionId) state.sessions[agent] = outcome.sessionId;
      await this.recordLimits(state, agent, outcome.limits);

      if (outcome.kind === "limit") {
        if (!state.exhausted.includes(agent)) state.exhausted.push(agent);
        const next = this.pickAgent(state, agent);
        if (!next) {
          await this.pauseForLimits(state);
          return null;
        }
        await this.emit(state, { type: "swap", from: agent, to: next.agent, reason: outcome.message });
        agent = next.agent;
        schemaError = undefined;
        schemaRetried = false;
        continue;
      }

      if (outcome.kind === "error") {
        await this.finish(state, "failed", `${agent} could not finish the ${phase.name} ${role} step: ${outcome.message}`);
        return null;
      }

      const usage = state.cost[agent];
      usage.steps += 1;
      usage.usd += outcome.costUsd ?? 0;
      usage.tokens += outcome.tokens ?? 0;
      await this.checkUsage(state, agent);

      const parsed = isReview ? ReviewReport.safeParse(outcome.output) : WorkReport.safeParse(outcome.output);
      if (!parsed.success) {
        const issue = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "answer"}: ${i.message}`).join("; ");
        if (!schemaRetried) {
          schemaRetried = true;
          schemaError = issue;
          await this.emit(state, { type: "retry", agent, reason: issue });
          continue;
        }
        await this.finish(state, "failed", `${agent}'s answer did not match the expected format twice (${issue}).`);
        return null;
      }

      state.step += 1;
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
      let report = parsed.data;
      if (isReview) {
        state.baton = applyReview(state.baton, info, report as ReviewReport);
      } else {
        const work = report as WorkReport;
        if (access === "write" && state.worktree) {
          // Trust git over the agent's own list of changed files.
          const actual = await changedFiles(state.worktree.path, state.worktree.base).catch(() => [] as string[]);
          report = { ...work, filesChanged: [...new Set([...work.filesChanged, ...actual])] };
        }
        state.baton = applyWork(state.baton, info, report as WorkReport);
      }
      await this.store.saveStep(state.id, state.step, phase.name, role, agent, report);
      await brain.writeStep(state, role, report);
      await this.emit(state, {
        type: "step.finished",
        step: state.step,
        phase: phase.name,
        role,
        agent,
        round,
        summary: report.summary,
        ...(isReview ? { findings: (report as ReviewReport).findings } : {}),
      });
      return report;
    }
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
    await this.emit(state, { type: "run.finished", status, reason });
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
