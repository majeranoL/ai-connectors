import { suggestSkills, type PresetMember, type SuggestedSkill } from "./presets.js";
import type { TeamMember, TeamRole } from "./recipe.js";
import type { AgentName } from "./schemas.js";

/**
 * Ready-made jobs for one AI agent. A project starts with no agents, only the shared brain; when you
 * add an agent and don't know yet what it should do, the app suggests one of these: a job title, the
 * roles it plays, a description of how it works, the skills that suit it, and a few names to pick from.
 * Everything stays editable before you save.
 */
export interface RoleTemplate {
  /** Short id, for `ai-connectors team add --as frontend`. */
  id: string;
  /** Job title, like "Front-end developer". It also steers work: frontend work goes to it first. */
  title: string;
  /** Its line in the picker and on the Team page. */
  summary: string;
  roles: TeamRole[];
  /** How it works, in the words that go into its instructions. */
  about: string;
  /** More words for what it works on, beyond what its title brings. */
  focus: string[];
  /** Skills by name that suit the job. Ticked when they're on this computer. */
  skills: string[];
  /** Skills offered but left unticked. */
  optional?: string[];
  /** Words in a skill's description that make it fit this job, for skills the template doesn't name. */
  fits: string[];
  /** Handles git: writes the commit message when you keep changes. */
  git?: boolean;
  /** Names to suggest, so the office isn't only "Claude" and "Codex". The first free one is used. */
  names: string[];
  /** Words in what you type (a title or a name) that point to this job. */
  keywords: string[];
  /** The ready-made office whose own job this is. */
  office?: string;
}

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    id: "pm",
    title: "Project manager",
    summary: "Plans the work and answers questions",
    roles: ["plan", "answer"],
    about:
      "Leads planning: turns the request into a clear plan with steps and parts the developers can build at the same time, and merges everyone's plans. Answers questions about where the work stands. Does not write code.",
    focus: [],
    skills: ["brainstorming", "writing-plans"],
    optional: ["caveman"],
    fits: ["brainstorm", "plan", "planning", "spec", "requirements", "roadmap", "scope"],
    names: ["Sage", "Compass", "Juno"],
    keywords: ["project manager", "product manager", "pm", "manager", "planner", "plan", "lead", "scrum"],
  },
  {
    id: "frontend",
    title: "Front-end developer",
    summary: "Builds the screens",
    roles: ["code", "answer"],
    about:
      "Builds the user interface: pages, components, styles and what runs in the browser. Keeps screens responsive and accessible, and leaves the server and database to the back-end developer.",
    focus: [],
    skills: ["test-driven-development", "systematic-debugging", "frontend-design"],
    fits: ["frontend", "front-end", "react", "css", "html", "user interface", "web ui", "component"],
    names: ["Pixel", "Nova", "Iris"],
    keywords: ["front end", "front-end", "frontend", "ui developer", "react", "vue", "css", "web developer"],
  },
  {
    id: "backend",
    title: "Back-end developer",
    summary: "Builds the server and database",
    roles: ["code", "answer"],
    about:
      "Builds the server side: APIs, data, background jobs and the database. Writes migrations with care and leaves pages and styles to the front-end developer.",
    focus: [],
    skills: ["test-driven-development", "systematic-debugging"],
    fits: ["backend", "back-end", "api", "database", "sql", "server", "endpoint"],
    names: ["Atlas", "Forge", "Bolt"],
    keywords: ["back end", "back-end", "backend", "api", "server", "database", "node", "nestjs"],
  },
  {
    id: "fullstack",
    title: "Full-stack developer",
    summary: "Builds whole features",
    roles: ["code", "answer"],
    about:
      "Builds features end to end: the page, the API behind it and the data. Takes whatever work no specialist on the team covers, and keeps changes small and tested.",
    focus: [],
    skills: ["test-driven-development", "systematic-debugging"],
    fits: ["full stack", "full-stack", "feature", "debug", "test"],
    names: ["Echo", "Orion", "Remy"],
    keywords: ["full stack", "full-stack", "fullstack", "developer", "coder", "engineer", "programmer"],
  },
  {
    id: "mobile",
    title: "Mobile developer",
    summary: "Builds the phone app",
    roles: ["code", "answer"],
    about:
      "Builds the mobile app: screens, navigation, offline data and device features on iOS and Android. Checks changes on small screens and leaves the server to the back-end developer.",
    focus: [],
    skills: ["test-driven-development", "systematic-debugging"],
    fits: ["mobile", "ios", "android", "react native", "flutter", "expo"],
    names: ["Kite", "Mika", "Zephyr"],
    keywords: ["mobile", "ios", "android", "react native", "flutter", "app developer"],
  },
  {
    id: "designer",
    title: "UI/UX designer",
    summary: "Plans and checks how screens look",
    roles: ["plan", "review"],
    about: "Plans how screens look and flow, and reviews changes for layout, wording and accessibility. Does not write code.",
    focus: [],
    skills: ["brainstorming", "frontend-design"],
    fits: ["design", "ux", "visual", "typography", "figma", "accessibility", "interface design", "layout"],
    names: ["Muse", "Canvas", "Indigo"],
    keywords: ["design", "designer", "ux", "ui/ux", "figma"],
  },
  {
    id: "architect",
    title: "Software architect",
    summary: "Plans how the code fits together",
    roles: ["plan", "review"],
    about:
      "Plans how the pieces fit together before anyone builds: modules, data flow and the order of the work. Reviews changes for structure, naming and things that will be hard to change later. Does not write code.",
    focus: ["architecture", "refactor", "structure", "module", "modules"],
    skills: ["brainstorming", "writing-plans"],
    fits: ["architecture", "design doc", "plan", "refactor", "system design"],
    names: ["Keystone", "Vega", "Arden"],
    keywords: ["architect", "architecture", "tech lead", "system design"],
  },
  {
    id: "reviewer",
    title: "Code reviewer",
    summary: "Checks changes for bugs",
    roles: ["review"],
    about:
      "Reviews every change: reads the diff for bugs, missing cases and unclear code, and says exactly what to fix. Only blocks a change for real problems.",
    focus: [],
    skills: ["requesting-code-review", "verification-before-completion"],
    optional: ["caveman"],
    fits: ["code review", "review", "verify", "verification", "bug"],
    names: ["Hawk", "Lens", "Quinn"],
    keywords: ["reviewer", "review", "code review", "checker"],
  },
  {
    id: "qa",
    title: "QA engineer",
    summary: "Tests that the work does what you asked",
    roles: ["review"],
    about:
      "Reviews every change: runs the tests, looks for bugs and missing cases, and checks the work does what was asked before it's called done.",
    focus: [],
    skills: ["verification-before-completion", "requesting-code-review", "systematic-debugging"],
    optional: ["caveman"],
    fits: ["test", "testing", "qa", "code review", "verification", "verify", "bug"],
    names: ["Scout", "Probe", "Tess"],
    keywords: ["qa", "quality", "tester", "test", "testing"],
  },
  {
    id: "security",
    title: "Security reviewer",
    summary: "Checks changes for security risks",
    roles: ["review"],
    about:
      "Reviews changes for security: secrets in code, sign-in and permissions, unsafe input, injection and data that leaks to the wrong user. Explains each risk plainly and how to fix it.",
    focus: [],
    skills: ["security-review", "verification-before-completion"],
    fits: ["security", "vulnerability", "auth", "secret", "secrets", "owasp"],
    names: ["Shield", "Warden", "Onyx"],
    keywords: ["security", "secure", "pentest", "appsec"],
  },
  {
    id: "devops",
    title: "DevOps engineer",
    summary: "Checks deploys and writes commit messages",
    roles: ["review"],
    about:
      "Reviews changes to builds, CI and deployment, and handles git: writes the commit message when you keep a run's changes. Pushing always waits for your press.",
    focus: [],
    git: true,
    skills: ["finishing-a-development-branch", "using-git-worktrees"],
    optional: ["caveman"],
    fits: ["git", "deploy", "deployment", "ci", "docker", "release", "branch", "worktree", "pipeline"],
    names: ["Anchor", "Piper", "Rook"],
    keywords: ["devops", "ops", "infra", "deploy", "ci", "sre", "release"],
  },
  {
    id: "data",
    title: "Data engineer",
    summary: "Builds reports and data imports",
    roles: ["code", "answer"],
    about:
      "Builds what moves and shapes data: queries, reports, imports and pipelines. Checks numbers against the source and never changes real data without saying so first.",
    focus: [],
    skills: ["test-driven-development", "systematic-debugging"],
    fits: ["data", "sql", "etl", "analytics", "pipeline", "report"],
    names: ["Delta", "Cipher", "Ledger"],
    keywords: ["data", "analytics", "etl", "sql", "analyst"],
  },
  {
    id: "writer",
    title: "Technical writer",
    summary: "Writes the docs",
    roles: ["code", "answer"],
    about:
      "Writes and updates the docs: README, guides, code comments and the changelog, in plain words for the people who use them. Changes docs only, never the code itself.",
    focus: [],
    skills: [],
    optional: ["caveman"],
    fits: ["docs", "documentation", "readme", "writing", "changelog"],
    names: ["Quill", "Page", "Wren"],
    keywords: ["writer", "docs", "documentation", "readme", "technical writer"],
  },
  {
    id: "helper",
    title: "Helper",
    summary: "Answers questions, changes nothing",
    roles: ["answer"],
    about: "Answers questions about the project and where things are in the code. Reads only, and changes nothing.",
    focus: [],
    skills: [],
    optional: ["caveman"],
    fits: ["explain", "question", "search"],
    names: ["Buddy", "Milo", "Pip"],
    keywords: ["helper", "assistant", "answer", "questions", "support"],
  },
  {
    id: "visual",
    title: "Visual designer",
    summary: "Writes screen ideas, wording and style guides",
    roles: ["code", "answer"],
    about:
      "Turns an idea into something people can look at: screen layouts described or drawn as simple HTML or SVG, color and type choices, wording and style guides. Gives a reason for each choice in a line. Changes no code of the project.",
    focus: [],
    skills: ["frontend-design", "brainstorming"],
    fits: ["design", "visual", "typography", "brand", "style guide", "layout"],
    names: ["Lumi", "Fresco", "Opal"],
    keywords: ["visual designer", "graphic designer", "brand designer", "graphic", "brand", "illustrator"],
    office: "design",
  },
  {
    id: "social",
    title: "Social media marketer",
    summary: "Writes posts, campaigns and content plans",
    roles: ["code", "answer"],
    about:
      "Writes posts, captions, campaigns and content calendars in the project's own voice, ready to copy. Says which channel each piece is for, and never makes up numbers, reviews or quotes. Posts nothing itself.",
    focus: [],
    skills: ["brainstorming"],
    fits: ["marketing", "social media", "copywriting", "content", "campaign", "seo"],
    names: ["Poppy", "Blaze", "Jazz"],
    keywords: ["social media", "social media marketer", "marketer", "marketing", "content creator", "copywriter", "campaign"],
    office: "marketing",
  },
  {
    id: "researcher",
    title: "Researcher",
    summary: "Finds, compares and sums up",
    roles: ["code", "answer"],
    about:
      "Looks into a question, compares the options and sums up what it found in plain words, the answer first. Says where each fact comes from and what it couldn't check, and never fills a gap with a guess.",
    focus: [],
    skills: ["brainstorming"],
    fits: ["research", "compare", "summary", "analysis", "sources"],
    names: ["Newton", "Marlow", "Ada"],
    keywords: ["researcher", "research", "market research", "comparison"],
    office: "research",
  },
  {
    id: "support",
    title: "Support writer",
    summary: "Writes replies, help pages and FAQs",
    roles: ["code", "answer"],
    about:
      "Writes replies to customers, help pages and FAQs in kind, plain words, with the steps in order. Says what still needs a person to decide, like a refund, and promises nothing. Sends nothing itself.",
    focus: [],
    skills: [],
    fits: ["support", "customer", "help center", "faq", "documentation"],
    names: ["Clover", "Halo", "Bea"],
    keywords: ["support writer", "customer support", "customer service", "help center", "faq"],
    office: "support",
  },
];

export function roleTemplate(id: string): RoleTemplate | undefined {
  const key = id.trim().toLowerCase();
  return ROLE_TEMPLATES.find((t) => t.id === key || t.title.toLowerCase() === key);
}

/** The job whose keywords best match what was typed, like "front end dev" or "QA". null when none does. */
export function suggestRole(text: string): RoleTemplate | null {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9/+-]+/g, " ").trim()} `;
  if (t.trim() === "") return null;
  let best: RoleTemplate | null = null;
  let bestLen = 0;
  for (const r of ROLE_TEMPLATES) {
    for (const k of r.keywords) {
      // The longest keyword that matches wins, so "front end developer" is the front-end developer, not any developer.
      if (k.length > bestLen && t.includes(` ${k} `)) {
        best = r;
        bestLen = k.length;
      }
    }
  }
  return best;
}

/** The order jobs are suggested in when the team lacks a role: someone to plan, someone to build, someone to check. */
const FIRST_FOR: Record<TeamRole, string> = { plan: "pm", code: "fullstack", review: "reviewer", answer: "helper" };
const NEXT_UP = ["frontend", "backend", "qa", "designer", "devops"];

/**
 * The job to suggest for the next agent. An empty team gets a project manager first, then a developer,
 * then a reviewer, so a task can run as soon as possible; after that, the specialists the team doesn't have yet.
 */
export function nextRole(members: ReadonlyArray<{ roles: readonly TeamRole[]; title?: string | null }>): RoleTemplate {
  for (const role of ["plan", "code", "review"] as const) {
    if (!members.some((m) => m.roles.includes(role))) return roleTemplate(FIRST_FOR[role])!;
  }
  const titles = new Set(members.map((m) => (m.title ?? "").toLowerCase()));
  for (const id of NEXT_UP) {
    const t = roleTemplate(id)!;
    if (!titles.has(t.title.toLowerCase())) return t;
  }
  return roleTemplate("fullstack")!;
}

/** A name for a new agent with this job that nobody in the team has yet. */
export function suggestName(t: RoleTemplate, taken: ReadonlyArray<string>): string {
  const used = new Set(taken.map((n) => n.trim().toLowerCase()));
  const free = t.names.find((n) => !used.has(n.toLowerCase()));
  if (free) return free;
  for (let i = 2; ; i++) {
    const n = `${t.names[0]} ${i}`;
    if (!used.has(n.toLowerCase())) return n;
  }
}

/** A template as the preset helpers read it, so its skills are suggested the same way as the team presets'. */
function asPreset(t: RoleTemplate, cli: AgentName): PresetMember {
  return { name: t.title, title: t.title, cli, model: "", roles: t.roles, about: t.about, focus: t.focus, skills: t.skills, optional: t.optional ?? [], fits: t.fits, ...(t.git ? { git: true } : {}) };
}

/** Each job with its skills checked against the ones on this computer, for the app's picker. */
export interface RoleChoice extends Omit<RoleTemplate, "skills" | "optional" | "fits" | "keywords"> {
  skills: SuggestedSkill[];
  keywords: string[];
}

export function roleChoices(installed: ReadonlyArray<{ name: string; description: string }>): RoleChoice[] {
  return ROLE_TEMPLATES.map((t) => {
    const { skills: _s, optional: _o, fits: _f, ...rest } = t;
    return { ...rest, skills: suggestSkills(asPreset(t, "claude"), installed, 2) };
  });
}

export interface NewAgent {
  name?: string | null;
  /** Which agent runs it: claude, codex, or an agent id like ds-pro. */
  cli: AgentName;
  model?: string | null;
}

/**
 * A new team member from a job: its title, roles, description and the suggested skills found on this
 * computer. A name you give is kept; without one it gets a suggested name nobody in the team has.
 */
export function memberFromRole(
  t: RoleTemplate,
  agent: NewAgent,
  installed: ReadonlyArray<{ name: string; description: string }>,
  taken: ReadonlyArray<string> = [],
): TeamMember {
  const skills = suggestSkills(asPreset(t, agent.cli), installed, 2)
    .filter((s) => s.ticked)
    .map((s) => s.name)
    .slice(0, 12);
  return {
    name: agent.name?.trim() || suggestName(t, taken),
    title: t.title,
    focus: [...t.focus],
    cli: agent.cli,
    model: agent.model ?? null,
    roles: [...t.roles],
    skills,
    about: t.about,
    ...(t.git ? { git: true } : {}),
  };
}
