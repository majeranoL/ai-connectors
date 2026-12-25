import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { modelProblem } from "./models.js";
import { solo } from "./solo.js";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";
import { AgentName } from "./schemas.js";
import { ADAPTER_TYPES, AGENT_LABEL, agentType, registerAgents, type AdapterType } from "./agents.js";
import { ProviderSettings, providerProblems, resolveProvider } from "./providers.js";
import { usePlan } from "./plans.js";
import { PmSettings } from "./pmsettings.js";

export const Phase = z
  .object({
    name: z.string().min(1),
    /**
     * plan: the author only reads the repo and writes a plan. build: the author edits files.
     * answer: the author only reads the repo and answers the person (used by chat for questions).
     */
    kind: z.enum(["plan", "build", "answer"]),
    /** Who writes this phase. Needed without a team; with a team, the members with the matching role do. */
    author: AgentName.optional(),
    /** Leave out to skip review for this phase. Not used with a team: see review. */
    reviewer: AgentName.nullable().default(null),
    /** With a team: false skips the reviewers for this phase. Leave out to have it reviewed. */
    review: z.boolean().optional(),
    /** Cap on review rounds. The loop also stops as soon as no blocking findings are left. */
    maxRounds: z.number().int().min(1).max(10).default(2),
    /** Build in a separate git worktree and branch (git repos only). */
    worktree: z.boolean().default(true),
  })
  .strict();
export type Phase = z.infer<typeof Phase>;

/** What an agent or team member is for: its skills (by name) and, in your words, what it does or may do. */
const Profile = {
  /** Skills it has, by name: folders with a SKILL.md in ~/.claude/skills, ~/.codex/skills or the project's .claude/skills. */
  skills: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
  /** What it does, or may do, in your words. Goes into its prompt. */
  about: z.string().trim().max(600).nullable().default(null),
  /** Handles git: writes the commit message when you keep a run's changes. The first one ticked does it. */
  git: z.boolean().optional(),
};

/** Price per million tokens, in US dollars, from the provider's price page. Used to count cost against budgetUsd. */
export const Price = z
  .object({
    inputPerM: z.number().min(0),
    outputPerM: z.number().min(0),
    /** Input tokens the provider served from its cache, where it charges less for them. Leave out to count them as input. */
    cachedInputPerM: z.number().min(0).optional(),
  })
  .strict();
export type Price = z.infer<typeof Price>;

export const AgentSettings = z
  .object({
    /**
     * What runs this agent: claude (Claude Code), codex, or custom-api (a provider's OpenAI-style API,
     * which plans, reviews and answers but can't edit files). claude and codex entries are their own type;
     * an entry with a provider and no type runs through Claude Code when the provider allows it.
     */
    type: z.enum(ADAPTER_TYPES as [AdapterType, ...AdapterType[]]).optional(),
    /** The provider it runs on, from providers (or a preset name like deepseek). Leave out for Claude's and Codex's own accounts. */
    provider: z.string().trim().min(1).optional(),
    /** Shown in the app, the office and prompts, like "DeepSeek Pro". */
    label: z.string().trim().min(1).max(40).optional(),
    /** What the provider charges, so cost counts against budgetUsd. Claude and Codex plans don't need it. */
    price: Price.optional(),
    /** The model's context size in tokens, for Claude Code on a provider (it compacts the conversation before then). */
    contextWindow: z.number().int().positive().optional(),
    /** Model for this agent's lead desk, passed to the CLI's --model. null uses the CLI's default. */
    model: z.string().nullable().default(null),
    /** Models for helper desks 2 and 3, in order. A missing or null entry uses the lead's model. */
    helperModels: z.array(z.string().nullable()).max(2).default([]),
    /** Extra CLI arguments, added as given. */
    extraArgs: z.array(z.string()).default([]),
    /** Kill a step that runs longer than this. */
    timeoutMinutes: z.number().positive().default(30),
    /** Optional cap you set for one run, in tokens. Used for the usage percentage when the CLI reports no plan limits. */
    budgetTokens: z.number().int().positive().nullable().default(null),
    /** Optional cap you set for one run, in US dollars (Claude reports cost; Codex does not). */
    budgetUsd: z.number().positive().nullable().default(null),
    /**
     * Extra sessions of this agent that ai-connectors runs next to the lead, each at its own desk.
     * They review in parallel and, when the plan splits into parts, build parts in their own worktrees.
     * They share the account's plan limits with the lead, so usage climbs faster.
     */
    helpers: z.number().int().min(0).max(2).default(0),
    /**
     * The CLI's own built-in subagents (Claude Code's Agent tool, Codex's subagents).
     * true allows them, false turns them off, null leaves the CLI's default.
     * They run inside the agent's step, so the office can't show them at a desk.
     */
    subagents: z.boolean().nullable().default(null),
    ...Profile,
  })
  .strict();
export type AgentSettings = z.infer<typeof AgentSettings>;

export const BrainSettings = z
  .object({
    /** Path to an Obsidian vault. Defaults to .ai-connectors/brain, which you can open as a vault. */
    vault: z.string().nullable().default(null),
    /** Folder inside the vault that ai-connectors owns. */
    folder: z.string().default("AI Office"),
    /** How many characters of shared memory notes to put in each prompt. */
    memoryBudget: z.number().int().min(0).default(12000),
    /**
     * Keep a copy of the shared memory in AGENTS.md (and CLAUDE.md when it doesn't import AGENTS.md),
     * so Claude Code and Codex see it in every session, not only in ai-connectors runs.
     */
    agentFiles: z.boolean().default(true),
    /** Save what the AI learns while it works here. Off, this project teaches nothing, also nothing about you. */
    learn: z.boolean().default(true),
    /** Keep the text each step of a ticket was sent, on this computer for 30 days, for "What the AI saw". */
    keepSent: z.boolean().default(true),
  })
  .strict();
export type BrainSettings = z.infer<typeof BrainSettings>;

export const UsageSettings = z
  .object({
    /** Warn when an agent passes this percentage of its limit or budget. */
    warnAt: z.number().min(1).max(100).default(80),
    /** Hand the next step to the other agent once one passes this percentage. null turns early swaps off. */
    swapAt: z.number().min(1).max(100).nullable().default(95),
    /**
     * Who takes over near a limit, in order, by agent id. Left out: every other agent in the recipe, in
     * order, which with only Claude and Codex is the other one.
     */
    fallback: z.array(AgentName).max(12).optional(),
    /**
     * The usage brake: a ticket stops and asks you once your 5-hour Claude limit moved this many percent since it
     * started. null turns it off. Left out, it is 5 on the Pro plan choice and off otherwise.
     */
    pauseTicketAt: z.number().min(1).max(100).nullable().optional(),
  })
  .strict();
export type UsageSettings = z.infer<typeof UsageSettings>;

/**
 * Token saving, for small plans like Claude Pro. on keeps every run lean: one member per step, picked
 * by job; no helpers or subagents; shorter memory, baton, skills and chat history; small tasks as quick asks.
 * runTokens stops a run before it would pass that many tokens, across both agents.
 * lightStart starts every Claude Code step with only its own tools and no MCP servers.
 * oneSession has one Claude session do the whole team's part of a ticket, with only QA apart, and a chat's
 * next question go on in the session that answered the last one.
 */
export const SavingSettings = z
  .object({
    on: z.boolean().default(false),
    runTokens: z.number().int().positive().nullable().default(null),
    lightStart: z.boolean().default(false),
    oneSession: z.boolean().default(false),
  })
  .strict();
export type SavingSettings = z.infer<typeof SavingSettings>;

/** Only addresses on this computer: the app check is for your own app, not other sites. */
export const LocalUrl = z
  .string()
  .trim()
  .regex(/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i, "use an address on this computer, like http://localhost:3000");

/** What QA checks by itself after each build, before any review. None of it uses tokens. */
export const QaSettings = z
  .object({
    /** Run the project's tests on the run's branch after every build and fix. Failures go back to the builder. */
    tests: z.boolean().default(true),
    /** Give up on a test run that takes longer than this. */
    timeoutMinutes: z.number().positive().max(120).default(10),
    /** Command that starts your app, like "npm run dev". With url, QA starts it and checks the page answers. */
    start: z.string().trim().min(1).nullable().default(null),
    /** Where the started app answers, like http://localhost:3000. */
    url: LocalUrl.nullable().default(null),
    /** When a ticket changed page files, open those pages and take pictures. The app does it, and only in projects where you said yes to Try it. */
    pictures: z.boolean().default(true),
    /** On normal and big tickets that change a page, QA uses the app in a hidden window, up to 60k tokens on Haiku. Only where you said yes to Try it. */
    browser: z.boolean().default(true),
  })
  .strict();
export type QaSettings = z.infer<typeof QaSettings>;

/** A deploy command you run from the app or the command line. It runs when you press Deploy, or when autopilot ships a signed-off ticket (tickets.autoShip). */
export const DeploySettings = z
  .object({
    command: z.string().trim().min(1).nullable().default(null),
    timeoutMinutes: z.number().positive().max(120).default(15),
  })
  .strict();
export type DeploySettings = z.infer<typeof DeploySettings>;

/** How tickets go out once the project manager signs them off. */
export const TicketSettings = z
  .object({
    /**
     * Autopilot shipping: a ticket that isn't critical is kept, pushed (never forced) and deployed (if a
     * deploy command is set) once QA and the PM sign it off, without waiting on you. Critical tickets
     * always wait for your approval. Off, every ticket waits.
     */
    autoShip: z.boolean().default(false),
  })
  .strict();
export type TicketSettings = z.infer<typeof TicketSettings>;

/** How the one-AI chat decides who handles each message. */
export const ChatSettings = z
  .object({
    /** Who answers questions, by agent id. "auto" picks whoever has more usage left. */
    answer: AgentName.default("claude"),
    /** Who makes code changes, by agent id, or "auto". Needs an agent that can edit files. */
    change: AgentName.default("codex"),
    /** The other agent checks every change before the answer comes back. */
    review: z.boolean().default(true),
    /** Changes go straight into your checkout, like Claude Code or Codex on their own. false gives each change its own branch. */
    here: z.boolean().default(true),
    /** What to do with a big task: "plan" runs the full plan, build and review steps; "change" treats it like any change. */
    bigTasks: z.enum(["plan", "change"]).default("plan"),
    /** How many earlier messages of the conversation each agent sees. */
    history: z.number().int().min(0).max(50).default(12),
    /** How answers read: short and plain, or caveman. Both keep warnings, errors and asked-for explanations whole. */
    replies: z.enum(["short", "caveman"]).default("short"),
  })
  .strict();
export type ChatSettings = z.infer<typeof ChatSettings>;

/** What a team member does: write plans, write code, review, or answer questions in the chat. */
export const TeamRole = z.enum(["plan", "code", "review", "answer"]);
export type TeamRole = z.infer<typeof TeamRole>;

export const TeamMember = z
  .object({
    /** Shown in the office, the terminal and the app, like "Opus planner". */
    name: z.string().trim().min(1).max(40),
    /** Job title, like "Frontend developer". It steers work: frontend work goes to the frontend developer. */
    title: z.string().trim().max(40).nullable().default(null),
    /** More words for what it works on, like "payments" or "src/admin". Work that mentions them goes to it first. */
    focus: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
    /** Which agent runs it, by id: claude, codex, or one set up under agents. */
    agent: AgentName.optional(),
    /** The older name for agent, still read so saved teams keep loading. */
    cli: AgentName.optional(),
    /** Passed to the CLI's --model. null uses the CLI's default. */
    model: z.string().nullable().default(null),
    roles: z.array(TeamRole).min(1),
    /** The office it works in, by id. Left out: the main office. */
    office: z.string().optional(),
    ...Profile,
  })
  .strict()
  .refine((m) => !!(m.agent ?? m.cli), { message: "say which agent runs this member (agent: claude, codex or one set up under agents)", path: ["agent"] })
  .refine((m) => !m.agent || !m.cli || m.agent === m.cli, { message: "agent and cli name different agents; keep just agent", path: ["cli"] })
  .transform(({ agent, cli, ...rest }) => ({ ...rest, cli: (agent ?? cli)! }));
/** A member as the app uses it: cli is the agent id, whichever field the file used. */
export type TeamMember = z.infer<typeof TeamMember>;

/** Who takes over a role, by member name. */
const Backups = z
  .object({ plan: z.string().optional(), code: z.string().optional(), review: z.string().optional(), answer: z.string().optional() })
  .strict();

/** The id of the implied main office, and the pattern every office id follows. */
export const OFFICE_ID = /^[a-z][a-z0-9-]{0,23}$/;

/** The most offices a project can have. */
export const MAX_OFFICES = 8;

/** A department: its members do the work sent to it. development works in the repo; simple works in its own folder. */
export const Office = z
  .object({
    id: z.string().regex(OFFICE_ID, "an office id starts with a lowercase letter and uses only lowercase letters, digits and dashes (up to 24 characters)"),
    name: z.string().trim().min(1).max(40),
    purpose: z.string().trim().max(300).default(""),
    flow: z.enum(["development", "simple"]).default("simple"),
    /** Its workers may search the web, which uses more tokens. A development office goes by Best quality instead. */
    web: z.boolean().optional(),
    /** This office's lead planner, by member name. null is its first planner. */
    leadPlanner: z.string().nullable().default(null),
    backups: Backups.default(() => ({})),
    /** The most of this office's members that work at the same time on one step. */
    maxAtOnce: z.number().int().min(1).max(12).optional(),
  })
  .strict();
export type Office = z.infer<typeof Office>;

/** The offices a new project opens with, all empty: you hire everyone yourself. The first is the main one. */
export const STARTING_OFFICES: ReadonlyArray<Pick<Office, "id" | "name" | "purpose" | "flow" | "web">> = [
  { id: "dev", name: "Software", purpose: "Plans, builds and checks your code", flow: "development" },
  { id: "design", name: "Design", purpose: "Screen ideas, wording and style guides", flow: "simple" },
  { id: "marketing", name: "Marketing and social media", purpose: "Posts, campaigns and content plans", flow: "simple" },
  { id: "research", name: "Research", purpose: "Finds, compares and sums up", flow: "simple", web: true },
  { id: "support", name: "Customer support", purpose: "Replies, help pages and FAQs", flow: "simple" },
];

/**
 * Your own team: any mix of Claude Code and Codex agents, each with a model and roles.
 * Every member with a role works on that role's steps at the same time.
 */
export const Team = z
  .object({
    /** Empty means no AI agents yet, only the shared brain: a new project starts that way. */
    members: z.array(TeamMember).max(40),
    /** The planner who merges everyone's plans and fixes the plan after review. null is the first planner. */
    leadPlanner: z.string().nullable().default(null),
    /** auto: the lead planner merges the plans. pick: the run waits for you to choose one. */
    mergePlans: z.enum(["auto", "pick"]).default("auto"),
    /** The most members that work at the same time on one step. */
    maxAtOnce: z.number().int().min(1).max(12).default(4),
    /**
     * Who takes over a role when everyone with it is out of usage or near the limit, by member name.
     * Most useful on the other CLI, since members on one CLI share that account's usage.
     */
    backups: Backups.default(() => ({})),
  })
  .strict();
export type Team = z.infer<typeof Team>;

function defaultPhases(): Phase[] {
  return [
    { name: "plan", kind: "plan", author: "claude", reviewer: "codex", maxRounds: 2, worktree: true },
    { name: "build", kind: "build", author: "codex", reviewer: "claude", maxRounds: 2, worktree: true },
  ];
}

const RecipeBase = z
  .object({
    version: z.literal(1).default(1),
    phases: z.array(Phase).min(1).default(defaultPhases),
    /** Your own team of agents and roles. null keeps one Claude and one Codex, set up under agents. */
    team: Team.nullable().default(null),
    /** Departments. Left out: one main development office. The first must be a development office. */
    offices: z.array(Office).max(MAX_OFFICES).default([]),
    /** When one agent reports a usage limit, give its work to the other agent. */
    swapOnLimit: z.boolean().default(true),
    /** Test command the author is asked to run (and that Claude is allowed to run). */
    test: z.string().nullable().default(null),
    /**
     * Stop after the plan and wait for you to approve it (or say what to change) before any file changes.
     * Left out, the command line goes straight on and the desktop app asks.
     */
    approvePlan: z.boolean().optional(),
    /** Services you bring, by id: a preset (deepseek, kimi, mimo, openrouter, ollama) or any OpenAI-style API. */
    providers: z.record(z.string().trim().min(1), ProviderSettings).default(() => ({})),
    /** Claude and Codex are always here; add any other agent by id, with a type and a provider. */
    agents: z
      .record(AgentName, AgentSettings)
      .default(() => ({}))
      .transform((a) => ({ ...a, claude: a.claude ?? AgentSettings.parse({}), codex: a.codex ?? AgentSettings.parse({}) }) as Agents),
    brain: BrainSettings.default(() => BrainSettings.parse({})),
    usage: UsageSettings.default(() => UsageSettings.parse({})),
    chat: ChatSettings.default(() => ChatSettings.parse({})),
    saving: SavingSettings.default(() => SavingSettings.parse({})),
    qa: QaSettings.default(() => QaSettings.parse({})),
    deploy: DeploySettings.default(() => DeploySettings.parse({})),
    tickets: TicketSettings.default(() => TicketSettings.parse({})),
    /** PM mode: tickets go to one PM, who calls the devs, QA and others as subagents only when a ticket needs them. */
    pm: PmSettings.default(() => PmSettings.parse({})),
    /**
     * Use one AI only, for someone with just one plan: "claude" runs every step and review with
     * Claude, so Codex needn't be installed. A provider id, like deepseek, keeps the whole office on
     * that provider's agents. null uses everyone, as the steps and team say.
     */
    only: AgentName.nullable().default(null),
  })
  .strict();

export const Recipe = RecipeBase
  .superRefine((r, ctx) => {
    checkAgents(r, ctx);
    checkOffices(r, ctx);
    if (r.only && r.team) {
      const onlyLabel = onlyLabelOf(r);
      r.team.members.forEach((m, i) => {
        if (!usesOnly(r, m.cli)) {
          ctx.addIssue({
            code: "custom",
            path: ["team", "members", i, "cli"],
            message: `${m.name} runs on ${AGENT_LABEL[m.cli]}, but this project uses only ${onlyLabel}. Move ${m.name} to ${onlyLabel} (ai-connectors agents only ${r.only} does it for the whole team), or use both again with ai-connectors agents only both.`,
          });
        }
      });
    }
    if (!r.team) {
      r.phases.forEach((p, i) => {
        if (!p.author) ctx.addIssue({ code: "custom", path: ["phases", i, "author"], message: "say who does this step (claude or codex), or set up a team" });
      });
      return;
    }
    const seen = new Set<string>();
    r.team.members.forEach((m, i) => {
      const key = m.name.toLowerCase();
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["team", "members", i, "name"], message: `two members are called "${m.name}"; give each its own name` });
      seen.add(key);
    });
    const lead = r.team.leadPlanner;
    if (lead !== null) {
      const m = r.team.members.find((x) => x.name.toLowerCase() === lead.toLowerCase());
      if (!m) ctx.addIssue({ code: "custom", path: ["team", "leadPlanner"], message: `nobody in the team is called "${lead}"` });
      else if (!m.roles.includes("plan")) ctx.addIssue({ code: "custom", path: ["team", "leadPlanner"], message: `${m.name} doesn't plan; give it the plan role or pick a planner` });
    }
    for (const [role, name] of Object.entries(r.team.backups) as Array<[TeamRole, string | undefined]>) {
      if (name === undefined) continue;
      if (!r.team.members.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
        ctx.addIssue({ code: "custom", path: ["team", "backups", role], message: `nobody in the team is called "${name}"` });
      }
    }
    // A team with nobody yet, or nobody for a step, can still be saved: you add agents one at a
    // time. A run checks before it starts and says who is missing (teamGaps in team.ts).
  })
  .transform((r) => {
    registerAgents(r.agents, r.providers);
    return solo(r);
  });
export type Recipe = z.infer<typeof Recipe>;

/** The agents map: Claude and Codex always, and any agent the person added. */
export type Agents = { claude: AgentSettings; codex: AgentSettings } & Record<string, AgentSettings>;

type RecipeShape = {
  agents: Record<string, AgentSettings>;
  providers: Record<string, ProviderSettings>;
  only: string | null;
};

/** True when the recipe's only names this agent, or the provider it runs on. */
export function usesOnly(r: RecipeShape, agent: AgentName): boolean {
  if (!r.only) return true;
  if (agent === r.only) return true;
  return !r.agents[r.only] && r.agents[agent]?.provider === r.only;
}

/** The agent that runs everything with only set: the agent it names, or the first agent on the provider it names. */
export function onlyAgent(r: RecipeShape): AgentName | null {
  if (!r.only) return null;
  if (r.agents[r.only]) return r.only;
  return Object.keys(r.agents).find((id) => r.agents[id]!.provider === r.only) ?? r.only;
}

/** What only names, in words: an agent's label or a provider's. */
export function onlyLabelOf(r: RecipeShape): string {
  if (!r.only) return "";
  if (r.agents[r.only]) return AGENT_LABEL[r.only] ?? r.only;
  return resolveProvider(r.only, r.providers)?.label ?? r.only;
}

/** Settings for an agent id, or the defaults when the recipe has no entry for it. */
export function agentSettings(recipe: { agents: Record<string, AgentSettings> }, agent: AgentName): AgentSettings {
  return recipe.agents[agent] ?? AgentSettings.parse({});
}

/** Office ids are unique and the first is a development office; every member's office is one of them. */
function checkOffices(r: z.infer<typeof RecipeBase>, ctx: z.RefinementCtx): void {
  const ids = new Set<string>();
  r.offices.forEach((o, i) => {
    if (ids.has(o.id)) ctx.addIssue({ code: "custom", path: ["offices", i, "id"], message: `two offices are called "${o.id}"; give each its own id` });
    ids.add(o.id);
  });
  if (r.offices.length && r.offices[0]!.flow !== "development") {
    ctx.addIssue({ code: "custom", path: ["offices", 0, "flow"], message: `the first office is the main one and must be a development office, but "${r.offices[0]!.id}" is simple` });
  }
  const known = r.offices.length ? ids : new Set(["dev"]);
  r.team?.members.forEach((m, i) => {
    if (m.office !== undefined && !known.has(m.office)) {
      ctx.addIssue({ code: "custom", path: ["team", "members", i, "office"], message: `${m.name} works in the office "${m.office}", but there is no such office; add it under offices or move ${m.name} to one that exists` });
    }
  });
}

/** Every agent id is set up, every provider is usable, and each job goes to an agent that can do it. */
function checkAgents(r: z.infer<typeof RecipeBase>, ctx: z.RefinementCtx): void {
  for (const [id, p] of Object.entries(r.providers)) {
    for (const message of providerProblems(id, p)) ctx.addIssue({ code: "custom", path: ["providers", id], message });
  }
  const types = new Map<string, AdapterType>();
  for (const [id, a] of Object.entries(r.agents)) {
    const path = ["agents", id];
    const type = agentType(id, a, r.providers);
    if (!type) {
      ctx.addIssue({ code: "custom", path, message: `say what runs ${id}: type claude, codex or custom-api, and a provider` });
      continue;
    }
    types.set(id, type);
    const provider = a.provider ? resolveProvider(a.provider, r.providers) : null;
    if (a.provider && !provider) {
      ctx.addIssue({ code: "custom", path: [...path, "provider"], message: `there's no provider called "${a.provider}"; add it under providers, or use a preset (deepseek, kimi, mimo, openrouter, ollama)` });
      continue;
    }
    if (type === "custom-api" && !provider) ctx.addIssue({ code: "custom", path: [...path, "provider"], message: `${id} talks to a provider's API, so say which: provider: deepseek, or one under providers` });
    if (type === "codex" && provider) ctx.addIssue({ code: "custom", path: [...path, "provider"], message: `Codex can't run on another provider yet; use type: claude to run ${provider.label} through Claude Code` });
    if (type === "claude" && provider && !provider.anthropicUrl) {
      ctx.addIssue({
        code: "custom",
        path: [...path, "type"],
        message: `${provider.label} has no Anthropic-style address, so Claude Code can't run it; use type: custom-api (it can plan, review and answer, but not build), or set anthropicUrl on the provider`,
      });
    }
  }
  const known = (id: string) => types.has(id);
  const unknown = (id: string) => `there's no agent called "${id}"; add it under agents, or use claude or codex`;
  const textOnly = (id: string) => types.get(id) === "custom-api";
  const noBuild = (id: string, what: string) =>
    `${AGENT_LABEL[id] ?? id} only talks to its provider's API, so it can't ${what}. Give it the plan, review or answer role, or run it through Claude Code with type: claude`;
  r.phases.forEach((p, i) => {
    for (const key of ["author", "reviewer"] as const) {
      const id = p[key];
      if (id && !known(id)) ctx.addIssue({ code: "custom", path: ["phases", i, key], message: unknown(id) });
    }
    if (p.kind === "build" && p.author && textOnly(p.author)) ctx.addIssue({ code: "custom", path: ["phases", i, "author"], message: noBuild(p.author, "build") });
  });
  r.team?.members.forEach((m, i) => {
    if (!known(m.cli)) ctx.addIssue({ code: "custom", path: ["team", "members", i, "agent"], message: unknown(m.cli) });
    else if (m.roles.includes("code") && textOnly(m.cli)) ctx.addIssue({ code: "custom", path: ["team", "members", i, "roles"], message: `${m.name}: ${noBuild(m.cli, "write code")}` });
  });
  for (const key of ["answer", "change"] as const) {
    const id = r.chat[key];
    if (id === "auto") continue;
    if (!known(id)) ctx.addIssue({ code: "custom", path: ["chat", key], message: unknown(id) });
    else if (key === "change" && textOnly(id)) ctx.addIssue({ code: "custom", path: ["chat", key], message: noBuild(id, "make changes") });
  }
  r.usage.fallback?.forEach((id, i) => {
    if (!known(id)) ctx.addIssue({ code: "custom", path: ["usage", "fallback", i], message: unknown(id) });
  });
  if (r.only && !known(r.only) && !Object.values(r.agents).some((a) => a.provider === r.only)) {
    ctx.addIssue({ code: "custom", path: ["only"], message: `"${r.only}" is neither an agent nor a provider an agent uses` });
  }
}

export const RECIPE_FILE = "ai-connectors.yaml";

/** Plan with Claude, review with Codex, build with Codex, review with Claude. */
export function defaultRecipe(): Recipe {
  return Recipe.parse({ phases: defaultPhases() });
}

/**
 * What a new project starts with: five empty offices and the shared brain, with no AI agents. You add each agent yourself,
 * with its own name, job, skills and the AI that runs it (the app suggests jobs, like a front-end developer).
 * Its plan choice is Pro, the one that uses the fewest tokens, and its project manager runs the tickets.
 */
export function starterRecipe(): Recipe {
  return usePlan(Recipe.parse({ phases: defaultPhases(), team: { members: [] }, offices: STARTING_OFFICES, pm: { on: true } }), "pro");
}

/** True when the project has a team with nobody in it yet: only the brain. */
export function hasNoAgents(recipe: { team: Team | null }): boolean {
  return !!recipe.team && recipe.team.members.length === 0;
}

export class RecipeError extends Error {}

export function parseRecipe(text: string, source = RECIPE_FILE): Recipe {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (err) {
    throw new RecipeError(`${source}: not valid YAML (${(err as Error).message})`);
  }
  const result = Recipe.safeParse(raw ?? {});
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new RecipeError(`${source} has problems:\n${lines.join("\n")}`);
  }
  checkModels(result.data, source);
  return result.data;
}

/** Refuse model names that clearly belong to the other CLI, like haiku for Codex or luna for Claude. */
export function checkModels(recipe: Recipe, source = RECIPE_FILE): void {
  const lines: string[] = [];
  recipe.team?.members.forEach((m, i) => {
    const problem = modelProblem(m.cli, m.model);
    if (problem) lines.push(`  - team.members[${i}].model (${m.name}): ${problem.replace(/Put it under agents\.(claude|codex) instead\./, "Set that member's cli to $1 instead.")}`);
  });
  for (const agent of ["claude", "codex"] as const) {
    const a = recipe.agents[agent];
    const problem = modelProblem(agent, a.model);
    if (problem) lines.push(`  - agents.${agent}.model: ${problem}`);
    a.helperModels.forEach((m, i) => {
      const p = modelProblem(agent, m);
      if (p) lines.push(`  - agents.${agent}.helperModels[${i}]: ${p}`);
    });
  }
  if (lines.length) throw new RecipeError(`${source} has problems:\n${lines.join("\n")}`);
}

export async function loadRecipe(dir: string, file?: string): Promise<Recipe> {
  const path = file ?? join(dir, RECIPE_FILE);
  if (!file && !existsSync(path)) return defaultRecipe();
  return parseRecipe(await readFile(path, "utf8"), path);
}

export function recipeToYaml(recipe: Recipe): string {
  const header =
    "# ai-connectors recipe: who plans, who builds, who reviews.\n" +
    "# With a team, every member with a role works on that role's steps at the same time.\n" +
    "# Each phase: an author does the work, a reviewer checks it, and the loop\n" +
    "# stops when no blocking findings are left or maxRounds is reached.\n";
  // A member with no job title or extra words keeps the file as short as it was.
  const tidy = recipe.team
    ? {
        ...recipe,
        team: {
          ...recipe.team,
          members: recipe.team.members.map((m) => {
            const { name, title, focus, ...rest } = m;
            const { office, ...others } = rest;
            return { name, ...(title ? { title } : {}), ...(focus?.length ? { focus } : {}), ...others, ...(office !== undefined ? { office } : {}) };
          }),
        },
      }
    : recipe;
  // Token saving left at its defaults stays out of the file.
  const { saving, only, qa, deploy, tickets, providers, offices, pm, ...restOf } = tidy;
  const qaDefault = QaSettings.parse({});
  const pmDefault = PmSettings.parse({});
  const savingDefault = SavingSettings.parse({});
  const out = {
    ...restOf,
    ...(saving && JSON.stringify(saving) !== JSON.stringify(savingDefault) ? { saving } : {}),
    ...(only ? { only } : {}),
    ...(offices?.length ? { offices } : {}),
    ...(providers && Object.keys(providers).length ? { providers } : {}),
    ...(qa && JSON.stringify(qa) !== JSON.stringify(qaDefault) ? { qa } : {}),
    ...(deploy && deploy.command ? { deploy } : {}),
    ...(tickets && tickets.autoShip ? { tickets } : {}),
    ...(pm && JSON.stringify(pm) !== JSON.stringify(pmDefault) ? { pm } : {}),
  };
  return header + stringifyYaml(out);
}
