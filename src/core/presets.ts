import { agentSettings, RecipeError, type Recipe, type Team, type TeamMember, type TeamRole } from "./recipe.js";
import { phasesForTeam } from "./team.js";
import { PROVIDER_PRESETS, resolveProvider, type ProviderSettings } from "./providers.js";
import type { AgentName } from "./schemas.js";
import { moveMember } from "./solo.js";

/**
 * Job titles that steer work: a member's title and its "works on" words decide who takes
 * frontend work, backend work and so on, and the software team preset fills in a whole team.
 */

/** Words that a job title brings with it, so "Frontend developer" knows that CSS work is its own. */
const TITLE_WORDS: Array<{ match: RegExp; words: string[] }> = [
  {
    match: /front[- ]?end|web dev|ui dev|client/i,
    words: ["frontend", "front-end", "ui", "css", "html", "style", "styles", "layout", "component", "components", "react", "vue", "svelte", "page", "pages", "button", "form", "responsive", "tailwind", "jsx", "tsx", "browser"],
  },
  {
    match: /back[- ]?end|server|api/i,
    words: ["backend", "back-end", "api", "endpoint", "endpoints", "server", "database", "db", "sql", "query", "migration", "migrations", "schema", "auth", "service", "cache", "queue", "webhook", "cron"],
  },
  {
    match: /design|ux/i,
    words: ["design", "ux", "ui", "layout", "color", "colour", "colors", "font", "fonts", "typography", "spacing", "mockup", "wireframe", "accessibility", "a11y", "theme", "icon", "icons"],
  },
  {
    match: /\bqa\b|quality|tester|test engineer/i,
    words: ["test", "tests", "testing", "bug", "bugs", "regression", "e2e", "coverage", "flaky", "qa", "vitest", "jest", "playwright"],
  },
  {
    match: /devops|\bops\b|infra|sre|release|platform/i,
    words: ["deploy", "deployment", "ci", "pipeline", "docker", "dockerfile", "kubernetes", "k8s", "release", "infra", "workflow", "workflows", "github actions", "env", "git", "branch", "build"],
  },
  {
    match: /project manager|product manager|\bpm\b|scrum|lead/i,
    words: ["plan", "planning", "roadmap", "scope", "milestone", "requirements", "spec", "estimate", "priorities"],
  },
  {
    match: /mobile|\bios\b|android/i,
    words: ["mobile", "ios", "android", "react native", "flutter", "expo", "swift", "kotlin", "app store", "play store", "push notification"],
  },
  {
    match: /\bdata\b|analytics|\betl\b/i,
    words: ["data", "sql", "query", "report", "reports", "etl", "pipeline", "import", "export", "csv", "analytics", "dashboard"],
  },
  {
    match: /security|appsec/i,
    words: ["security", "auth", "login", "password", "permission", "permissions", "secret", "secrets", "token", "xss", "csrf", "injection", "vulnerability", "encrypt"],
  },
  {
    match: /writer|docs|documentation/i,
    words: ["docs", "documentation", "readme", "guide", "changelog", "comments", "tutorial"],
  },
  {
    match: /architect/i,
    words: ["architecture", "structure", "refactor", "module", "modules", "design doc", "interfaces"],
  },
];

/** Everything a member works on: what its title brings, plus its own words. Lower case, no repeats. */
export function focusWords(title: string | null | undefined, focus: readonly string[] = []): string[] {
  const out = new Set<string>();
  if (title) for (const t of TITLE_WORDS) if (t.match.test(title)) for (const w of t.words) out.add(w);
  for (const w of focus) {
    const clean = w.trim().toLowerCase();
    if (clean) out.add(clean);
  }
  return [...out];
}

function escape(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** How many of the words appear in the text as whole words. Paths count too: "src/components/Nav.tsx" has "components" and "tsx". */
export function focusScore(words: readonly string[], text: string): number {
  const t = text.toLowerCase();
  let n = 0;
  for (const w of words) if (new RegExp(`(^|[^a-z0-9])${escape(w)}($|[^a-z0-9])`).test(t)) n++;
  return n;
}

export interface Fit<T> {
  desk: T;
  /** The words it matched, for the reason the person reads. */
  matched: string[];
}

/** The member whose job fits the text best, or null when none of them fits. Ties go to the first. */
export function bestFit<T extends { title?: string | null; focus?: readonly string[] }>(desks: readonly T[], text: string): Fit<T> | null {
  let best: Fit<T> | null = null;
  for (const d of desks) {
    const words = focusWords(d.title ?? null, d.focus ?? []);
    const matched = words.filter((w) => focusScore([w], text) > 0);
    if (matched.length && (!best || matched.length > best.matched.length)) best = { desk: d, matched };
  }
  return best;
}

/**
 * Which coder builds which part of a split plan. In order: the coder the plan named as the part's owner,
 * then the coder whose job fits the part best, then whoever has nothing yet; once everyone has a part,
 * the rest go to the first coder, who leads the build. Returns the coder's index for each part.
 */
export function assignParts(
  parts: ReadonlyArray<{ title: string; brief: string; files: readonly string[]; owner?: string | null }>,
  coders: ReadonlyArray<{ name?: string | null; title?: string | null; focus?: readonly string[] }>,
): number[] {
  if (!coders.length) return parts.map(() => 0);
  const out: Array<number | null> = parts.map(() => null);
  const load = coders.map(() => 0);
  const give = (p: number, c: number) => {
    out[p] = c;
    load[c]!++;
  };
  // 1. The plan named an owner.
  parts.forEach((part, p) => {
    const owner = part.owner?.trim().toLowerCase();
    if (!owner) return;
    const c = coders.findIndex((d) => d.name?.trim().toLowerCase() === owner);
    if (c >= 0) give(p, c);
  });
  // 2. The coder whose job fits the part, preferring one with less to do on a tie.
  const words = coders.map((d) => focusWords(d.title ?? null, d.focus ?? []));
  parts.forEach((part, p) => {
    if (out[p] !== null) return;
    const text = `${part.title}\n${part.brief}\n${part.files.join("\n")}`;
    let best = -1;
    let bestScore = 0;
    words.forEach((w, c) => {
      const s = focusScore(w, text);
      if (s > bestScore || (s === bestScore && s > 0 && best >= 0 && load[c]! < load[best]!)) {
        best = c;
        bestScore = s;
      }
    });
    if (best >= 0) give(p, best);
  });
  // 3. Whoever has nothing yet, in order; then the lead.
  parts.forEach((_, p) => {
    if (out[p] !== null) return;
    const free = load.findIndex((n) => n === 0);
    give(p, free >= 0 ? free : 0);
  });
  return out as number[];
}

/** One member of a preset, with the skills it suggests. */
export interface PresetMember {
  name: string;
  title: string;
  cli: AgentName;
  model: string;
  roles: TeamRole[];
  about: string;
  focus: string[];
  git?: boolean;
  /** Skills by name that suit the job. Ticked when they're on this computer. */
  skills: string[];
  /** Skills offered but left unticked: you tick them if you want them. */
  optional?: string[];
  /** Words in a skill's description that make it fit this job, for skills the preset doesn't name. */
  fits: string[];
}

/** A short-answers skill like caveman: offered to members whose output is mostly status and short answers. */
const SHORT_WORDS = ["terse", "concise", "brief", "fewer tokens", "less tokens", "token-efficient", "short answers"];

export const SOFTWARE_TEAM: PresetMember[] = [
  {
    name: "PM",
    title: "Project manager",
    cli: "claude",
    model: "opus:high",
    roles: ["plan", "answer"],
    about: "Leads planning: turns the request into a clear plan with steps and parts the developers can build at the same time, and merges everyone's plans. Answers questions about where the work stands. Does not write code.",
    focus: [],
    skills: ["brainstorming", "writing-plans"],
    optional: ["caveman"],
    fits: ["brainstorm", "plan", "planning", "spec", "requirements", "roadmap", "scope"],
  },
  {
    name: "Frontend",
    title: "Frontend developer",
    cli: "claude",
    model: "sonnet:high",
    roles: ["code", "answer"],
    about: "Builds the user interface: pages, components, styles and what runs in the browser. Leaves the server and database to the backend developer.",
    focus: [],
    skills: ["test-driven-development", "systematic-debugging", "frontend-design"],
    fits: ["frontend", "front-end", "react", "css", "html", "user interface", "web ui", "component"],
  },
  {
    name: "Backend",
    title: "Backend developer",
    cli: "codex",
    model: "astra:high",
    roles: ["code", "answer"],
    about: "Builds the server side: APIs, data, background jobs and the database. Leaves pages and styles to the frontend developer.",
    focus: [],
    skills: ["test-driven-development", "systematic-debugging"],
    fits: ["backend", "back-end", "api", "database", "sql", "server", "endpoint"],
  },
  {
    name: "Designer",
    title: "UI/UX designer",
    cli: "claude",
    model: "opus",
    roles: ["plan", "review"],
    about: "Plans how screens look and flow, and reviews changes for layout, wording and accessibility. Does not write code.",
    focus: [],
    skills: ["brainstorming", "frontend-design"],
    fits: ["design", "ux", "visual", "typography", "figma", "accessibility", "interface design", "layout"],
  },
  {
    name: "QA",
    title: "QA engineer",
    cli: "codex",
    model: "sol",
    roles: ["review"],
    about: "Reviews every change: runs the tests, looks for bugs and missing cases, and checks the work does what was asked before it's called done.",
    focus: [],
    skills: ["verification-before-completion", "requesting-code-review", "systematic-debugging"],
    optional: ["caveman"],
    fits: ["test", "testing", "qa", "code review", "verification", "verify", "bug"],
  },
  {
    name: "DevOps",
    title: "DevOps engineer",
    cli: "codex",
    model: "luna",
    roles: ["review"],
    about: "Reviews changes to builds, CI and deployment, and handles git: writes the commit message when you keep a run's changes. Pushing always waits for your press.",
    focus: [],
    git: true,
    skills: ["finishing-a-development-branch", "using-git-worktrees", "caveman"],
    fits: ["git", "deploy", "deployment", "ci", "docker", "release", "branch", "worktree", "pipeline"],
  },
];

/** A skill as the preset shows it: whether it's on this computer, whether it starts ticked, and why it's there. */
export interface SuggestedSkill {
  name: string;
  installed: boolean;
  ticked: boolean;
  why: "named" | "optional" | "matched";
}

const MAX_MATCHED = 3;

/** The skills to suggest for one preset member, from the skills found on this computer. */
export function suggestSkills(member: PresetMember, installed: ReadonlyArray<{ name: string; description: string }>, maxMatched = MAX_MATCHED): SuggestedSkill[] {
  const have = new Map(installed.map((s) => [s.name.toLowerCase(), s]));
  const out: SuggestedSkill[] = [];
  const seen = new Set<string>();
  const add = (name: string, why: SuggestedSkill["why"]) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const found = have.get(key);
    out.push({ name: found?.name ?? name, installed: !!found, ticked: !!found && why !== "optional", why });
  };
  for (const s of member.skills) add(s, "named");
  for (const s of member.optional ?? []) add(s, "optional");
  // Other skills whose own description fits the job, like a design skill under another name.
  const short = member.optional?.some((s) => s.toLowerCase() === "caveman") || member.skills.some((s) => s.toLowerCase() === "caveman");
  let matched = 0;
  for (const s of installed) {
    if (matched >= maxMatched || seen.has(s.name.toLowerCase())) continue;
    const text = `${s.name.replace(/[-_]/g, " ")} ${s.description}`;
    const fitsJob = focusScore(member.fits, text) > 0;
    const fitsShort = short && focusScore(SHORT_WORDS, text) > 0;
    if (!fitsJob && !fitsShort) continue;
    add(s.name, fitsShort && !fitsJob && member.optional?.some((o) => o.toLowerCase() === "caveman") ? "optional" : "matched");
    matched++;
  }
  return out;
}

export interface PresetTeam {
  team: Team;
  /** Each member's suggested skills, by member name, for the person to look over before saving. */
  suggestions: Record<string, SuggestedSkill[]>;
}

/** The software team preset as a team you can save, with the skills on this computer ticked. Nothing is saved until you press Save. */
export function softwareTeam(installed: ReadonlyArray<{ name: string; description: string }>): PresetTeam {
  return presetTeam(SOFTWARE_TEAM, installed, { maxAtOnce: 4, maxMatched: MAX_MATCHED });
}

/**
 * The same six jobs for a small plan like Claude Pro: Opus only plans, Sonnet and Codex build at medium
 * effort, Haiku and Codex Luna review at low effort, and every member gets one skill plus caveman for short
 * answers. One member works on each step, picked by job, and token saving comes on with it.
 */
const LEAN: Record<string, { model: string; roles?: TeamRole[]; skill: string; about?: string }> = {
  PM: { model: "opus:medium", roles: ["plan"], skill: "writing-plans" },
  Frontend: { model: "sonnet:medium", skill: "test-driven-development" },
  Backend: { model: "astra:medium", skill: "test-driven-development" },
  Designer: {
    model: "haiku:low",
    roles: ["review"],
    skill: "frontend-design",
    about: "Reviews changes to screens for layout, wording and accessibility. Does not write code.",
  },
  QA: { model: "luna:low", skill: "verification-before-completion" },
  DevOps: { model: "luna:low", skill: "finishing-a-development-branch" },
};

export const SOFTWARE_TEAM_LEAN: PresetMember[] = SOFTWARE_TEAM.map((m) => {
  const l = LEAN[m.name]!;
  return {
    ...m,
    model: l.model,
    roles: l.roles ?? [...m.roles],
    about: l.about ?? m.about,
    skills: [l.skill, "caveman"],
    optional: [],
  };
});

/** The low-usage software team, with token saving to turn on alongside it. */
export function softwareTeamLean(installed: ReadonlyArray<{ name: string; description: string }>): PresetTeam {
  return presetTeam(SOFTWARE_TEAM_LEAN, installed, { maxAtOnce: 1, maxMatched: 0 });
}

/** A preset moved onto one AI: members on the other CLI get the closest model on this one, same effort. */
export function presetFor(preset: PresetTeam, only: AgentName | null | undefined): PresetTeam {
  if (!only) return preset;
  return { ...preset, team: { ...preset.team, members: preset.team.members.map((m) => moveMember(m, only)) } };
}

function presetTeam(
  defs: PresetMember[],
  installed: ReadonlyArray<{ name: string; description: string }>,
  opts: { maxAtOnce: number; maxMatched: number },
): PresetTeam {
  const suggestions: Record<string, SuggestedSkill[]> = {};
  const members: TeamMember[] = defs.map((m) => {
    const skills = suggestSkills(m, installed, opts.maxMatched);
    suggestions[m.name] = skills;
    return {
      name: m.name,
      title: m.title,
      focus: [...m.focus],
      cli: m.cli,
      model: m.model,
      roles: [...m.roles],
      skills: skills.filter((s) => s.ticked).map((s) => s.name).slice(0, 12),
      about: m.about,
      ...(m.git ? { git: true } : {}),
    };
  });
  return {
    team: { members, leadPlanner: "PM", mergePlans: "auto", maxAtOnce: opts.maxAtOnce, backups: { plan: "Backend" } },
    suggestions,
  };
}

/**
 * The whole office on one provider: two agents, a strong model for planning and building and a fast one
 * for reviews, both running through Claude Code on the provider's Anthropic-style address so every member
 * can read, edit and run tests. DeepSeek is the first: ds-pro on deepseek-v4-pro, ds-flash on deepseek-flash.
 */
export interface ProviderOffice extends PresetTeam {
  provider: string;
  /** The agent entries to add under agents. */
  agents: Record<string, { provider: string; model: string; label: string }>;
  /** Who takes over near a limit, strongest first. */
  fallback: string[];
}

export const SHORT_ID: Record<string, string> = { deepseek: "ds", kimi: "kimi", mimo: "mimo" };

/** Which jobs get the strong model; the rest review and check on the fast one. */
const STRONG_JOBS = new Set(["PM", "Frontend", "Backend"]);

export function providerOffice(providerId: string, installed: ReadonlyArray<{ name: string; description: string }>, providers: Record<string, ProviderSettings> = {}): ProviderOffice {
  const p = resolveProvider(providerId, providers);
  if (!p) throw new RecipeError(`There's no provider called "${providerId}". Add it under providers, or use one of ${Object.keys(PROVIDER_PRESETS).join(", ")}.`);
  if (!p.anthropicUrl) {
    throw new RecipeError(`${p.label} has no Anthropic-style address, so its models can't edit files and can't run a whole office. Use it for reviews and answers instead.`);
  }
  const [strong, fast] = [p.models[0], p.models[1] ?? p.models[0]];
  if (!strong || !fast) throw new RecipeError(`Say which ${p.label} models to use: add them as agents with a model, then build the team by hand.`);
  const short = SHORT_ID[providerId.toLowerCase()] ?? providerId.toLowerCase();
  const pro = `${short}-pro`;
  const flash = `${short}-flash`;
  const agents = {
    [pro]: { provider: providerId, model: strong, label: `${p.label} Pro` },
    [flash]: { provider: providerId, model: fast, label: `${p.label} Flash` },
  };
  const defs: PresetMember[] = SOFTWARE_TEAM_LEAN.map((m) => {
    const onStrong = STRONG_JOBS.has(m.name);
    return { ...m, cli: onStrong ? pro : flash, model: onStrong ? strong : fast };
  });
  const preset = presetTeam(defs, installed, { maxAtOnce: 1, maxMatched: 0 });
  return { ...preset, provider: providerId, agents, fallback: [pro, flash] };
}

/** Providers that can run a whole office: an Anthropic-style address and at least one model. */
export function officeProviders(providers: Record<string, ProviderSettings> = {}): string[] {
  return Object.keys(PROVIDER_PRESETS).filter((id) => {
    const p = resolveProvider(id, providers);
    return !!p?.anthropicUrl && p.models.length > 0;
  });
}

/**
 * Put the whole office on one provider, in place: its two agents, the lean software team on them,
 * only that provider, the fallback order and token saving. The same change as `team preset deepseek`,
 * shared by the CLI and the app. Answers with what changed, in plain lines.
 */
export function applyProviderOffice(recipe: Recipe, providerId: string, installed: ReadonlyArray<{ name: string; description: string }>): { office: ProviderOffice; lines: string[] } {
  const id = providerId.toLowerCase();
  const office = providerOffice(id, installed, recipe.providers);
  for (const [agent, a] of Object.entries(office.agents)) recipe.agents[agent] = { ...agentSettings(recipe, agent), ...a };
  recipe.team = office.team;
  recipe.phases = phasesForTeam(recipe.phases);
  recipe.only = id;
  recipe.usage.fallback = office.fallback;
  recipe.saving.on = true;
  const [pro, flash] = office.fallback as [string, string];
  const env = resolveProvider(id, recipe.providers)?.apiKeyEnv;
  const lines = [
    `Saved the software team on ${office.agents[pro]!.label} and ${office.agents[flash]!.label} only, through Claude Code, with token saving on.`,
    `PM, Frontend and Backend use ${pro} (${office.agents[pro]!.model}); Designer, QA and DevOps use ${flash} (${office.agents[flash]!.model}).`,
    env
      ? `Claude Code gets the key from ${env} if it's set, or from the key saved in the app. ai-connectors never writes it into the project.`
      : "This provider needs no key.",
  ];
  return { office, lines };
}
