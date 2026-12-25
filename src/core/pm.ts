// PM mode: the project manager is the only main agent. It reads a ticket, picks a size, and calls the
// devs, QA and anyone else as Claude Code subagents, only when the ticket needs them. The app watches
// the PM's session live: it counts tokens, sees each subagent start and finish, and holds the rules
// (the token limit, QA on normal and big tickets, at most a few devs at once) so the PM can't skip them.
import { LEARN_NOTE, PERSON_ONLY } from "./prompts.js";
import { z } from "zod";
import { agentInfo, canEdit, toolName } from "./agents.js";
import { moreToolsLines, strongQa, type MoreTools } from "./best.js";
import { splitModel } from "./models.js";
import { moveModel } from "./solo.js";
import type { Recipe } from "./recipe.js";
import type { HaikuPart } from "./trial.js";
import { PmSettings } from "./pmsettings.js";
import { jsonSchemaFor, Tick, type AgentName } from "./schemas.js";
import { formatTokens } from "./saving.js";
import { countOf, TokenCounter, totalOf, type ApiUsage, type TokenUse } from "./tokens.js";
import { membersFor, teamDesks, type TeamDesk } from "./team.js";
import { emptyOffice, listOffices, recipeForOffice } from "./offices.js";

import { SIZES, type Size } from "./pmsettings.js";
export { SIZES, type Size } from "./pmsettings.js";

/** What a size reads as. */
export const SIZE_LABEL: Record<Size, string> = { small: "Small", normal: "Normal", big: "Big" };

export { ALWAYS_QA, PmSettings } from "./pmsettings.js";

export function pmSettings(recipe: { pm?: PmSettings | undefined }): PmSettings {
  return recipe.pm ?? PmSettings.parse({});
}

/** What the PM answers first, after reading the ticket and the code it needs, before anyone changes a file. */
export const SizingReport = z.object({
  size: z.enum(SIZES),
  /** Why this size, in one or two sentences. */
  why: z.string(),
  /** What is missing from the ticket that the work needs. Empty when the PM can start. */
  questions: z.array(z.string()),
  /** The plan, step by step. */
  plan: z.string(),
  /** The files the work touches, so the workers don't search the code again. */
  files: z.array(z.string()),
  /** What the PM found in the code that the workers need to know. */
  findings: z.array(z.string()),
  /** The PM's guess at the whole ticket's tokens, every worker included. */
  estimateTokens: z.number().int().min(0),
  /** Which of the always-checked topics the ticket touches, in the words given, or none. */
  touches: z.array(z.string()),
  /** Jobs beyond dev and QA the ticket needs, like "designer" or "devops". Empty when none. */
  needs: z.array(z.string()),
  summary: z.string(),
  feature: z.boolean().default(false).describe("true when it adds something new that people will use, not a fix or a change to what's there."),
});
export type SizingReport = z.infer<typeof SizingReport>;

/** What the PM answers when the work is over, or when it stops to ask you. */
export const PmReport = z.object({
  /**
   * done: built and checked. bigger: the ticket is bigger than its size, so it stopped. stuck: a worker kept failing or QA still fails.
   * handoff: jobs for members on other AIs, listed in handoffs; the app runs them and the PM goes on with their reports.
   */
  outcome: z.enum(["done", "bigger", "stuck", "handoff"]),
  summary: z.string(),
  filesChanged: z.array(z.string()),
  /** What QA said, if QA was called. */
  qa: z.object({ called: z.boolean(), passed: z.boolean().nullable(), findings: z.array(z.string()) }),
  /** For bigger or stuck: what the PM asks you, in one or two sentences. */
  question: z.string().nullable(),
  decisions: z.array(z.string()),
  /** Things the team should remember next time; saved to the shared brain. */
  lessons: z.array(z.string()),
  /** For handoff: each job for a member on another AI. Empty otherwise. */
  handoffs: z.array(z.object({ to: z.string(), job: z.string(), files: z.array(z.string()) })).default([]),
  /** What only the person can check, for their checklist. */
  forPerson: z.array(z.string()).default([]),
  pages: z.array(z.string()).default([]).describe("The pages this change shows on, when it touches page files: up to 3 addresses in the running app, like /pricing, with a real id where one is needed. Empty otherwise."),
  preview: z.string().default("").describe("Only when you are asked for made-up answers for a preview: that JSON. Empty otherwise."),
  ticks: z.array(Tick).default([]).describe("One for each numbered acceptance criterion, as QA answered it, or as you saw it when QA wasn't called: passed, failed (why, in note) or person when only the person can check it (what to try, in note). Leave out one nobody checked."),
});
export type PmReport = z.infer<typeof PmReport>;

export const SIZING_SCHEMA = jsonSchemaFor(SizingReport);
export const PM_REPORT_SCHEMA = jsonSchemaFor(PmReport);

/** A job someone does on a PM ticket. */
export type PmJob = "dev" | "qa" | "designer" | "devops";

export interface CrewMember {
  desk: TeamDesk;
  job: PmJob;
  /** The subagent's name as Claude Code knows it, like dev-alex. */
  id: string;
}

export interface Crew {
  pm: TeamDesk;
  devs: CrewMember[];
  qa: CrewMember | null;
  extras: CrewMember[];
}

const DESIGNER = /\b(design(er)?|ux|ui\/ux|visual)\b/i;
const DEVOPS = /\b(dev\s?ops|ops|infra(structure)?|deploy(ment)?|sre|platform|release)\b/i;
const QA_WORDS = /\b(qa|test(er|ing)?|quality)\b/i;

/** A subagent name Claude Code takes: lowercase letters, digits and dashes. */
export function subagentId(job: PmJob, name: string, taken: Set<string>): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "member";
  let id = `${job}-${slug}`;
  for (let n = 2; taken.has(id); n++) id = `${job}-${slug}-${n}`;
  taken.add(id);
  return id;
}

/** Who works a PM ticket in this (office's) team: the PM, its devs, QA, and anyone with a special job. */
export function crewOf(recipe: Recipe): Crew | null {
  const team = recipe.team;
  if (!team?.members.length) return null;
  const pm = membersFor(team, "plan")[0];
  if (!pm) return null;
  const taken = new Set<string>();
  const others = teamDesks(team).filter((d) => d.name !== pm.name);
  const words = (d: TeamDesk) => [d.title ?? "", ...d.focus].join(" ");
  const extras: CrewMember[] = [];
  for (const d of others) {
    const w = words(d);
    if (DESIGNER.test(w)) extras.push({ desk: d, job: "designer", id: subagentId("designer", d.name, taken) });
    else if (DEVOPS.test(w) && !d.roles.includes("review")) extras.push({ desk: d, job: "devops", id: subagentId("devops", d.name, taken) });
  }
  const special = new Set(extras.map((e) => e.desk.name));
  const reviewers = others.filter((d) => d.roles.includes("review") && !special.has(d.name));
  const qaDesk = reviewers.find((d) => QA_WORDS.test(words(d))) ?? reviewers.find((d) => !d.roles.includes("code")) ?? reviewers[0] ?? null;
  const qa = qaDesk ? { desk: qaDesk, job: "qa" as const, id: subagentId("qa", qaDesk.name, taken) } : null;
  const devs = others
    .filter((d) => d.roles.includes("code") && !special.has(d.name) && d.name !== qaDesk?.name)
    .map((d) => ({ desk: d, job: "dev" as const, id: subagentId("dev", d.name, taken) }));
  return { pm, devs, qa, extras };
}

/**
 * Why this ticket can't run in PM mode, or null when it can. PM mode needs a PM that can open files (Claude Code or
 * Codex). Alone, it builds every ticket itself. Members on the PM's AI run as subagents inside its
 * session. Members on any other AI work in
 * steps of their own: QA checks the finished change after the tests, and devs, a designer and DevOps get the jobs the
 * PM hands off. A dev or DevOps has to be on an AI that can change files. Other teams keep the full team's way.
 */
export function pmProblem(recipe: Recipe): string | null {
  const crew = crewOf(recipe);
  if (!crew) return "project manager mode needs a team with a planner, who acts as the PM";
  if (!canEdit(crew.pm.agent)) return `the PM reads the code and builds small tickets, and ${crew.pm.name} is on ${toolName(crew.pm.agent)}, which can't open files; put the PM on Claude Code or Codex`;
  // Anyone may be on another AI: the app runs them in steps of their own. A dev or DevOps there has to be able to change files.
  const cant = [...crew.devs, ...crew.extras].filter((m) => m.job !== "designer" && !canEdit(m.desk.agent));
  if (cant.length) {
    const m = cant[0]!;
    return `${m.desk.name} is on ${toolName(m.desk.agent)}, which can't change files, so they can't build in project manager mode; make them QA or a designer, or run them through Claude Code with that provider`;
  }
  return null;
}

/**
 * Why PM mode can't run tickets with this team, per development office, said before any ticket runs.
 * Such tickets go to the full team instead. With one office, the office isn't named.
 */
export function pmProblems(recipe: Recipe): string[] {
  // An empty office says what it needs by itself.
  const offices = listOffices(recipe).filter((o) => o.flow !== "simple" && !(recipe.offices.length && emptyOffice(recipe, o)));
  const named = recipe.offices.length > 1;
  return offices.flatMap((o) => {
    const problem = pmProblem(recipe.offices.length ? recipeForOffice(recipe, o.id) : recipe);
    return problem ? [`Project manager mode can't run ${named ? `${o.name}'s` : "the"} tickets: ${problem}. Until then the full team works them.`] : [];
  });
}

/** Said beside the PM mode switch when the PM is on another AI than every dev: its AI writes the code, not theirs. */
export function pmBuildNotes(recipe: Recipe): string[] {
  const offices = recipe.offices.length ? listOffices(recipe).filter((o) => o.flow !== "simple").map((o) => recipeForOffice(recipe, o.id)) : [recipe];
  return offices.flatMap((r) => {
    const crew = crewOf(r);
    if (!pmSettings(recipe).pmBuildsNormal || !crew?.devs.length || pmProblem(r) || crew.devs.some((d) => d.desk.agent === crew.pm.agent)) return [];
    const { pm, devs } = crew;
    const names = devs.map((d) => d.desk.name).join(" and ");
    const tools = [...new Set(devs.map((d) => toolName(d.desk.agent)))].join(" and ");
    return [
      `${pm.name}, the PM, is on ${toolName(pm.agent)} and writes the code for small and normal tickets itself. ${names} on ${tools} only ${devs.length > 1 ? "get" : "gets"} big ones. To give ${names} the normal ones too, untick "The project manager builds normal tickets itself" in Settings, under Project manager mode.`,
    ];
  });
}

/** Your words to a session that was stopped in the middle to hear them. */
export function interruptedNote(text: string): string {
  return `${text}\nThe person stopped you in the middle to tell you this. Look at your last edit first, since it may be half done. Then go on with the ticket, with this in mind.`;
}

/** What the PM or a worker is told next, with what you said when you let the ticket go on. */
export function withNote(text: string, note: string | null): string {
  return note ? `${text}\n\nFrom the person: ${note}` : text;
}

/** True when the PM's session can call the crew as subagents: on Claude Code (on any provider) and on Codex. */
export function pmHasSubagents(crew: Crew): boolean {
  return agentInfo(crew.pm.agent).type !== "custom-api";
}

/** True when the office runs on Codex. */
export function onCodex(crew: Pick<Crew, "pm">): boolean {
  return agentInfo(crew.pm.agent).type === "codex";
}

/**
 * True when this member works inside the PM's own session as a subagent: they share its AI. Not QA on Codex: a subagent
 * there may write wherever the PM may, so QA checks in a read-only session of its own.
 */
export function inPmSession(crew: Crew, m: CrewMember): boolean {
  return pmHasSubagents(crew) && m.desk.agent === crew.pm.agent && !(m.job === "qa" && onCodex(crew));
}

/** True when QA works outside the PM's session, so it checks the finished change in its own step, not as a subagent. */
export function outsideQa(crew: Crew): boolean {
  return !!crew.qa && !inPmSession(crew, crew.qa);
}

/** The ticket is in PM mode when PM mode is on and the team fits it. */
export function usesPm(recipe: Recipe): boolean {
  return !!recipe.pm?.on && !pmProblem(recipe);
}

/** The token limit for a size. A big ticket gets the estimate you approved, and never less than a normal one. */
export function limitFor(size: Size, settings: PmSettings, estimate: number | null): number {
  if (size === "small") return settings.limits.small;
  if (size === "normal") return settings.limits.normal;
  return Math.max(settings.limits.normal, Math.ceil((estimate ?? 0) * 1.25));
}

/** The always-checked topics the PM says the ticket touches, as you named them in the settings. */
export function sensitiveTopics(sizing: Pick<SizingReport, "touches">, settings: PmSettings): string[] {
  const want = settings.alwaysQa.map((t) => t.toLowerCase());
  return [...new Set(sizing.touches.map((t) => t.trim().toLowerCase()).filter((t) => want.some((w) => t.includes(w) || w.includes(t))))];
}

/** Whether QA has to check this ticket before the PM may finish. */
export function needsQa(size: Size, sizing: Pick<SizingReport, "touches">, settings: PmSettings): boolean {
  return settings.qa && (size !== "small" || sensitiveTopics(sizing, settings).length > 0);
}

/** Built-in tools only: no MCP servers and nothing else to load. */
const READ = ["Read", "Grep", "Glob"];
const EDIT = ["Edit", "Write", "MultiEdit"];

/** Each job's tools, and nothing more. Nobody but the PM may call another subagent. */
export const JOB_TOOLS: Record<PmJob, string[]> = {
  dev: [...READ, ...EDIT, "Bash"],
  qa: [...READ, "Bash"],
  designer: [...READ, ...EDIT],
  devops: [...READ, ...EDIT, "Bash"],
};

const JOB_WORDS: Record<PmJob, string> = {
  dev: "developer",
  qa: "QA",
  designer: "designer",
  devops: "DevOps engineer",
};

/** A Claude Code subagent definition, as --agents takes it. */
export interface SubagentDef {
  description: string;
  prompt: string;
  tools: string[];
  model: string;
  /** Skills Claude Code loads whole into the subagent when it starts: the ones ticked for its member on the Team page. */
  skills?: string[];
}

/** What the Team page says about a member, for its subagent: its words, and its ticked skills. */
export interface MemberProfile {
  about: string | null;
  /** Ticked skills that Claude Code can load, by the name it knows them by. */
  preload: string[];
  /** Ticked skills Claude Code can't load (a Codex-only folder, or not on this computer), named in the prompt only. */
  other: string[];
}

/** The model a subagent runs on. Claude Code takes an alias or a full Claude id; anything else runs on the PM's model. Codex takes the member's as it is, else the closest to the fallback. */
export function subagentModel(member: string | null, fallback: string, agent: AgentName): string {
  if (agentInfo(agent).type === "codex") return member ?? moveModel(fallback, "codex") ?? "inherit";
  if (agentInfo(agent).provider) return "inherit";
  const m = splitModel(member).model ?? splitModel(fallback).model;
  if (!m) return "inherit";
  return /^(opus|sonnet|haiku|fable|inherit)$/i.test(m) || /^claude-/i.test(m) ? m.toLowerCase() : "inherit";
}

/** The model the PM's own session runs: its member's, else the PM default. */
export function pmModel(crew: Crew, settings: PmSettings): string | undefined {
  // The PM-mode models are Claude's names, so a PM on Codex gets the closest one there.
  if (onCodex(crew)) return crew.pm.model ?? moveModel(settings.pmModel, "codex") ?? undefined;
  return crew.pm.model ?? settings.pmModel;
}

function oneLine(s: string, max = 200): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Your own rules for the work, as every builder reads them. */
export function rulesLines(rules: string): string[] {
  return rules ? ["The person's rules for this work. Where one names a skill, open that skill with the Skill tool if you have it:", "<rules>", rules, "</rules>"] : [];
}

/** Two lines every PM-mode session gets, to save tokens: short replies (caveman's idea) and the smallest change (Ponytail's). */
export const LEAN_LINES = [
  "Keep every reply and report short: plain words, no preamble, no recap.",
  "Make the smallest change that does everything the ticket asks: no extra options, layers or code nobody asked for. Leave package.json, lock files and settings alone unless the ticket needs them changed.",
];

/** How QA checks a change: from the diff alone, and whether the app runs the tests after the PM's session. */
export interface QaCheck {
  /** QA reads the change with git diff and opens a file only when the diff isn't enough. */
  diffOnly: boolean;
  /** The app runs the project's tests on the branch when the PM finishes, so nobody in the session needs to. */
  appRunsTests: boolean;
  /** The commit the ticket's branch started from, for git diff. */
  base: string | null;
}

const NO_QA_CHECK: QaCheck = { diffOnly: false, appRunsTests: false, base: null };

/** What one crew member's subagent knows about its job. Short: it is loaded every time the subagent starts. */
function memberPrompt(m: CrewMember, about: string | null, preload: string[], other: string[], testCommand: string | null, check: QaCheck, rules: string, more: MoreTools | null): string {
  const lines = [
    `You are ${m.desk.name}, the ${m.desk.title || JOB_WORDS[m.job]} on this team. The project manager (PM) gives you one job at a time.`,
    "Start from the files and findings the PM gives you. Don't search the whole repository again; open other files only when the job needs them.",
  ];
  if (m.job === "qa") {
    lines.push("Check the change with fresh eyes against the ticket's own text, line by line, and its acceptance criteria. Anything it asks for that isn't done is a FAIL, and so is a change to package.json or settings it didn't need. Don't edit files.");
    if (check.diffOnly) {
      lines.push(
        `Start with \`git diff ${check.base ?? "HEAD"}\` to see the whole change, and judge it from the diff. Open a file only when the diff alone isn't enough to tell, and then only the part you need.`,
      );
    }
    if (check.appRunsTests && testCommand) lines.push(`Don't run the tests: the app runs \`${testCommand}\` on the branch after you.`);
    else lines.push(testCommand ? `Run the tests with \`${testCommand}\`.` : "If the project has tests, say how they could be run; don't guess at commands.");
    lines.push(`End with PASS, or FAIL and each problem with its file. List apart, as FOR THE PERSON, ${PERSON_ONLY}; that is no reason to FAIL. Say for each numbered acceptance criterion whether it passed, failed or is for the person.`);
  } else {
    lines.push("Change only the files your job is about. Another dev may be working on other files at the same time.");
    if (testCommand) lines.push(check.appRunsTests ? `The app runs \`${testCommand}\` on the branch when the PM finishes; run only the tests for what you changed, if any.` : `You may run the tests with \`${testCommand}\`.`);
    lines.push("End with the files you changed and anything the PM should know, in a few lines.");
  }
  lines.push(...LEAN_LINES);
  if (more && m.job !== "qa") lines.push(...moreToolsLines(more));
  if (rules && m.job !== "qa") lines.push(...rulesLines(rules));
  if (about) lines.push(`What you do, in the team's words: ${oneLine(about, 600)}`);
  if (preload.length) lines.push(`Use the skills loaded for you (${preload.join(", ")}) where the job fits them.`);
  if (other.length) lines.push(`Your skills: ${other.join(", ")}.`);
  return lines.join("\n");
}

/** Who may work this ticket besides the PM: small tickets get only QA, and only for an always-checked topic. */
export function workersFor(crew: Crew, size: Size, sizing: Pick<SizingReport, "touches" | "needs">, settings: PmSettings): CrewMember[] {
  const out: CrewMember[] = [];
  if (size !== "small") {
    const devs = size === "big" ? crew.devs.slice(0, settings.maxDevs) : settings.pmBuildsNormal ? [] : crew.devs.slice(0, 1);
    out.push(...devs);
    const wanted = sizing.needs.map((n) => n.toLowerCase());
    for (const e of crew.extras) if (!settings.extrasWhenNeeded || wanted.some((w) => w.includes(e.job) || (e.job === "devops" && /ops|deploy|infra/.test(w)))) out.push(e);
  }
  if (crew.qa && !outsideQa(crew) && needsQa(size, sizing, settings)) out.push(crew.qa);
  return out;
}

/** The workers on other AIs than the PM: the PM hands them jobs, and the app runs each in its own step. QA there checks on its own. */
export function outsideWorkers(crew: Crew, size: Size, sizing: Pick<SizingReport, "touches" | "needs">, settings: PmSettings): CrewMember[] {
  return workersFor(crew, size, sizing, settings).filter((m) => m.job !== "qa" && !inPmSession(crew, m));
}

/** The subagents a ticket of this size may call: its workers on the PM's own AI. */
export function subagentsFor(
  crew: Crew,
  size: Size,
  sizing: Pick<SizingReport, "touches" | "needs">,
  settings: PmSettings,
  profile: (name: string) => MemberProfile,
  testCommand: string | null,
  check: QaCheck = NO_QA_CHECK,
  /** What best quality adds, or null without it. */
  more: MoreTools | null = null,
): Record<string, SubagentDef> {
  const out: Record<string, SubagentDef> = {};
  for (const m of workersFor(crew, size, sizing, settings)) {
    if (!inPmSession(crew, m)) continue;
    const p = profile(m.desk.name);
    out[m.id] = {
      description: `${m.desk.name}, ${m.desk.title || JOB_WORDS[m.job]}. ${m.job === "qa" ? "Checks a finished change with fresh eyes." : "Builds what the PM assigns."}`,
      prompt: memberPrompt(m, p.about, p.preload, p.other, testCommand, check, settings.rules, more),
      tools: more && m.job !== "qa" ? [...JOB_TOOLS[m.job], ...more.tools, ...more.allow.filter((t) => t.startsWith("mcp__"))] : JOB_TOOLS[m.job],
      model: subagentModel(more && m.job === "qa" ? strongQa(m.desk.model, m.desk.agent, settings) : m.desk.model, settings.workerModel, m.desk.agent),
      ...(p.preload.length ? { skills: p.preload } : {}),
    };
  }
  return out;
}

/** Whether the PM makes the change itself: on a small ticket, on a normal one unless a dev builds those, and always when it has no dev. */
export function pmEdits(size: Size | null, settings: Pick<PmSettings, "pmBuildsNormal">, crew: Pick<Crew, "devs">): boolean {
  return !crew.devs.length || size === "small" || (size === "normal" && settings.pmBuildsNormal);
}

/** The tools the PM's own session gets: reading, calling its crew, and editing when it builds the ticket itself. */
export function pmTools(size: Size | null, hasCrew: boolean, edits = size === "small"): string[] {
  const tools = [...READ];
  if (edits) tools.push(...EDIT, "Bash");
  if (hasCrew) tools.push("Agent");
  return tools;
}

/** Claude Code's own subagents the PM may not call: its crew is the only team. */
export const BUILT_IN_SUBAGENTS = ["general-purpose", "Explore", "Plan", "statusline-setup", "claude-code-guide"];


/** The PM's first look at a ticket: read it and the code, pick a size, plan it, and ask what's missing. */
export function sizingPrompt(o: {
  task: string;
  crew: Crew;
  settings: PmSettings;
  memory: string;
  forced: Size | null;
  feedback: string | null;
  /** The PM's own ticked skills, written out once: its work step continues this session, so it still has them. */
  skills?: Array<{ name: string; description: string; body: string }>;
}): string {
  const s = o.settings;
  const lines = [
    `You are ${o.crew.pm.name}, the project manager (PM) of this AI office. You are the only main agent: you read each ticket, pick its size and plan it, and you call on your team only when the ticket needs them.`,
    "",
    "This step is reading only: don't change any file. Read the ticket and only the code you need to plan it.",
    "",
    "Sizes:",
    `- small: you make the change alone (a few lines, one or two files). Limit ${formatTokens(s.limits.small)} tokens.`,
    `- normal: ${s.pmBuildsNormal || !o.crew.devs.length ? "you build it yourself" : "one dev builds it"}${o.crew.qa ? " and QA checks it" : ""}. Limit ${formatTokens(s.limits.normal)} tokens.`,
    `- big: ${o.crew.devs.length ? `up to ${s.maxDevs} devs at once, each on different files` : "several independent parts, which you build yourself"}${o.crew.qa ? ", then QA" : ""}. It waits for the person's approval of your plan and estimate first.`,
    o.forced ? `The person set this ticket's size to ${o.forced}: use it, and say in why if you think it's wrong.` : "Pick the smallest size that does the job well.",
    "",
    "Your team:",
    ...o.crew.devs.map((d) => `- ${d.desk.name} (${d.desk.title || "developer"})`),
    ...(o.crew.qa ? [`- ${o.crew.qa.desk.name} (${o.crew.qa.desk.title || "QA"})`] : []),
    ...o.crew.extras.map((e) => `- ${e.desk.name} (${e.desk.title || JOB_WORDS[e.job]}, only when the ticket needs a ${e.job})`),
    "",
    "Answer with:",
    "- questions: anything important the ticket leaves out, which the work can't go on without. Ask before any work starts; empty when you can start.",
    "- files and findings: the exact files the work touches and what you found in them, so the workers don't search the code again.",
    `- touches: which of these the ticket touches, if any: ${s.alwaysQa.length ? s.alwaysQa.join(", ") : "(none are listed)"}.`,
    "- needs: other jobs it needs, like designer or devops. Empty when none.",
    "- estimateTokens: your honest guess for the whole ticket, every worker included.",
  ];
  if (s.rules) lines.push("", ...rulesLines(s.rules));
  if (o.feedback) lines.push("", `What the person said: ${o.feedback}`);
  if (o.skills?.length) {
    lines.push("", "<your-skills>", "These skills were given to you for this project. Use a skill when the work fits what it describes.");
    for (const sk of o.skills) lines.push(`<skill name="${sk.name}">`, sk.description ? `When to use it: ${sk.description}` : "", sk.body.trim(), "</skill>");
    lines.push("</your-skills>");
  }
  if (o.memory.trim()) lines.push("", "<memory>", o.memory.trim(), "</memory>");
  lines.push("", "<ticket>", o.task, "</ticket>");
  return lines.join("\n");
}

/** The rule for what no agent can check, in every PM-mode session. */
export function forPersonLine(): string {
  return `- forPerson: ${PERSON_ONLY}. One line each: what to try and what should happen. It goes on the person's checklist, and isn't a reason to stop.`;
}

/** The PM's work step: call the crew, follow the rules, and report. */
export function workPrompt(o: {
  task: string;
  crew: Crew;
  size: Size;
  sizing: SizingReport;
  settings: PmSettings;
  agents: Record<string, SubagentDef>;
  limit: number;
  qaRequired: boolean;
  testCommand: string | null;
  note: string | null;
  /** How QA checks the change; leave out for the old way (QA runs the tests itself). */
  check?: QaCheck;
  /** QA on another AI, who checks the finished change in its own step after the PM finishes. */
  outsideQa?: { name: string; tool: string } | null;
  /** Workers on other AIs, who get the jobs the PM hands off. */
  outside?: CrewMember[];
}): string {
  const s = o.settings;
  const ids = Object.keys(o.agents);
  const devs = ids.filter((id) => id.startsWith("dev-"));
  const qa = ids.find((id) => id.startsWith("qa-"));
  const extras = ids.filter((id) => id.startsWith("designer-") || id.startsWith("devops-"));
  const lines = [
    `You are ${o.crew.pm.name}, the PM. Work this ${o.size} ticket to the end now, on this branch. Nothing reaches the person's main code until they keep it.`,
    "",
    "Rules (the app checks them):",
  ];
  const outside = o.outside ?? [];
  const outDevs = outside.filter((m) => m.job === "dev").map((m) => m.desk.name);
  if (pmEdits(o.size, s, o.crew)) lines.push("- Make the change yourself. Keep it small, and don't reread files you already read.");
  else {
    const who: string[] = [];
    if (devs.length) who.push(`${devs.length > 1 ? `your devs (${devs.join(", ")}), up to ${s.maxDevs} at once and only on different files,` : `your dev (${devs[0]})`} ${onCodex(o.crew) ? "as subagents: spawn one for each job, with its name as the agent type, and start its message with that name" : "with the Agent tool"}`);
    if (outDevs.length) who.push(`${outDevs.join(" and ")} by handing off`);
    lines.push(`- Don't edit files yourself: give the build to ${who.join(", or ") || "your devs"}.`);
    lines.push("- In each job, give the exact files and your findings, so the worker doesn't search the code again.");
  }
  if (outside.length) {
    const names = outside.map((m) => `${m.desk.name} (${JOB_WORDS[m.job]}, on ${toolName(m.desk.agent)})`);
    lines.push(
      `- ${names.join(", ")} ${outside.length === 1 ? "works" : "work"} on another AI, outside your session, so the Agent tool can't reach ${outside.length === 1 ? "them" : "any of them"}. To give them jobs, stop with outcome handoff and list each job in handoffs: to (the name), job (what to do, with your findings) and files. The app runs the jobs one after another on this branch and sends you each report; then go on. Leave handoffs empty otherwise.`,
    );
    for (const m of outside) if (!canEdit(m.desk.agent)) lines.push(`- ${m.desk.name} can't change files: hand off to them only for advice, then make the change yourself or give it to a dev.`);
  }
  if (extras.length) lines.push(`- ${extras.join(" and ")} ${extras.length === 1 ? "is" : "are"} here because this ticket needs ${extras.length === 1 ? "that job" : "those jobs"}; call them only for that part.`);
  const check = o.check ?? NO_QA_CHECK;
  if (o.qaRequired && qa) lines.push(`- When the change is built, call ${qa} to check it with fresh eyes. You can't finish without QA's check.`);
  if (o.outsideQa) lines.push(`- When the change is built, finish with outcome done. The app then has ${o.outsideQa.name} check it on ${o.outsideQa.tool} in a session of its own, and sends you what they find.`);
  if (qa && check.diffOnly) lines.push(`- When you call ${qa}, give it the ticket's text word for word, the acceptance criteria and a few lines on what changed; QA reads the diff itself, so don't paste code.`);
  lines.push(
    `- If QA finds a problem, ${pmEdits(o.size, s, o.crew) ? "fix it yourself in" : "give the dev"} ${s.fixRounds === 1 ? "one round" : `${s.fixRounds} rounds`} of fixes${s.fixRounds ? "" : " (none: stop)"}, then call QA again. If it still fails, stop with outcome stuck and say what's wrong.`,
    `- If a worker fails, try it ${s.retries === 1 ? "once more" : `${s.retries} more times`}. If it still fails, stop with outcome stuck.`,
    "- If the ticket turns out bigger than its size, don't add workers: stop with outcome bigger and say why.",
    `- This ticket's token limit is ${formatTokens(o.limit)}${s.countBy === "cost" ? " counted by price (a token read again from the cache counts a twentieth)" : ""}, every worker included. Work lean: don't reread what you already know.`,
    forPersonLine(),
    `- Put anything the team should remember next time in lessons. ${LEARN_NOTE}`,
    ...LEAN_LINES.map((l) => `- ${l}`),
  );
  if (o.testCommand) {
    lines.push(
      check.appRunsTests
        ? `- The app runs \`${o.testCommand}\` on the branch when you finish, at no token cost. Don't run the whole suite yourself; run only the tests for what you changed, if any.`
        : `- The project's tests: \`${o.testCommand}\`.`,
    );
  }
  // Codex can leave out what a named agent is set up with, so the PM passes it on with the job.
  if (onCodex(o.crew) && ids.length) lines.push("", "Put these words in each job you give:", ...ids.map((id) => `<${id}>\n${o.agents[id]!.prompt}\n</${id}>`));
  lines.push("", "Your plan:", o.sizing.plan, "", `Files: ${o.sizing.files.join(", ") || "(none named)"}`);
  if (o.sizing.findings.length) lines.push("Findings:", ...o.sizing.findings.map((f) => `- ${f}`));
  if (o.note) lines.push("", `From the person: ${o.note}`);
  lines.push("", "<ticket>", o.task, "</ticket>");
  return lines.join("\n");
}

/** What the PM is told when it tried to finish without the QA check the ticket needs. */
export function qaMissingPrompt(qa: string): string {
  return `You finished without ${qa} checking the change since its last edit, and this ticket needs QA's check. Call ${qa} now on the finished change, fix what it finds as the rules say, then answer again.`;
}

// ---- Watching the PM's session live ----------------------------------------------------------

/** Something the PM's session did, read from Claude Code's stream as it happens. */
export type WatchEvent =
  | { kind: "tokens"; total: number }
  | { kind: "assigned"; callId: string; subagent: string; job: string }
  | { kind: "reported"; callId: string; subagent: string; ok: boolean; text: string; tokens: number; raw: number }
  /** The PM changed files itself. */
  | { kind: "edited"; files: string[] };

/** One thing a Codex session did, as `codex exec --json` prints it. */
interface CodexItem {
  type?: string;
  tool?: string;
  status?: string;
  prompt?: string | null;
  receiver_thread_ids?: string[];
  agents_states?: Record<string, { status?: string; message?: string | null } | null>;
  changes?: Array<{ path?: string }>;
}

interface StreamMessage {
  type?: string;
  item?: CodexItem;
  parent_tool_use_id?: string | null;
  message?: {
    id?: string;
    content?: Array<{ type?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; is_error?: boolean; content?: unknown }>;
    model?: string;
    usage?: ApiUsage;
  };
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (c && typeof c === "object" && "text" in c ? String((c as { text: unknown }).text) : "")).join("\n");
  return "";
}

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/**
 * Reads Claude Code's stream-json lines as they come: the running token total (every API call the PM and its
 * subagents make, each counted once), and each subagent the PM calls and when it reports back.
 */
export class SessionWatch {
  private readonly counter = new TokenCounter();
  private open = new Map<string, { subagent: string; tokens: number; raw: number }>();
  /** Every subagent call so far, in order. */
  readonly calls: Array<{ callId: string; subagent: string; ok: boolean | null }> = [];

  constructor(
    private readonly onEvent: (e: WatchEvent) => void = () => undefined,
    /** What a token counts as: one, or its price. */
    private readonly by: PmSettings["countBy"] = "tokens",
    /** The subagents it may call. Codex doesn't say which one a call is for, so its job's words do. */
    private readonly ids: string[] = [],
  ) {}

  /** The model that answers, by its full name. */
  get model(): string | undefined {
    return this.counter.model ?? undefined;
  }

  /** What the PM and its subagents used so far. */
  use(): TokenUse {
    return this.counter.total();
  }

  get total(): number {
    return countOf(this.use(), this.by);
  }

  /** The same, with every token counted as one. */
  get raw(): number {
    return totalOf(this.use());
  }

  /** Subagents running right now, by name. */
  running(): string[] {
    return [...this.open.values()].map((o) => o.subagent);
  }

  /** Codex prints what a session does as items. Its tokens come only at the end, for the whole session. */
  private codexItem(type: string | undefined, item: CodexItem): void {
    if (type !== "item.completed") return;
    // While a subagent works, a changed file may be its own.
    if (item.type === "file_change" && !this.open.size) {
      const files = (item.changes ?? []).map((c) => c.path).filter((f): f is string => typeof f === "string");
      if (files.length) this.onEvent({ kind: "edited", files });
    }
    if (item.type !== "collab_tool_call") return;
    if (item.tool === "spawn_agent" && item.status !== "failed") {
      const said = String(item.prompt ?? "");
      const busy = this.running();
      const subagent = this.ids.find((id) => said.includes(id)) ?? this.ids.find((id) => !busy.includes(id)) ?? this.ids[0] ?? "general-purpose";
      for (const callId of item.receiver_thread_ids ?? []) {
        if (this.open.has(callId)) continue;
        this.open.set(callId, { subagent, tokens: 0, raw: 0 });
        this.calls.push({ callId, subagent, ok: null });
        this.onEvent({ kind: "assigned", callId, subagent, job: oneLine(said.replace(subagent, "").replace(/^[\s:,.-]+/, ""), 80) });
      }
    }
    for (const [callId, s] of Object.entries(item.agents_states ?? {})) {
      const open = this.open.get(callId);
      if (!open || !s || !/^(completed|errored|failed)$/.test(String(s.status))) continue;
      this.open.delete(callId);
      const ok = s.status === "completed";
      const call = this.calls.find((x) => x.callId === callId);
      if (call) call.ok = ok;
      this.onEvent({ kind: "reported", callId, subagent: open.subagent, ok, text: oneLine(String(s.message ?? ""), 300), tokens: 0, raw: 0 });
    }
  }

  feed(line: string): void {
    let m: StreamMessage;
    try {
      m = JSON.parse(line) as StreamMessage;
    } catch {
      return;
    }
    if (!m || typeof m !== "object") return;
    if (m.item) return this.codexItem(m.type, m.item);
    const content = Array.isArray(m.message?.content) ? m.message!.content! : [];
    if (m.type === "assistant") {
      const added = this.counter.feed(m);
      const n = added ? countOf(added, this.by) : 0;
      if (n) {
        const parent = m.parent_tool_use_id ? this.open.get(m.parent_tool_use_id) : undefined;
        if (parent) {
          parent.tokens += n;
          parent.raw += totalOf(added!);
        }
        this.onEvent({ kind: "tokens", total: this.total });
      }
      // A call the PM itself makes: subagents can't call others.
      if (!m.parent_tool_use_id) {
        const edits = content.filter((c) => c?.type === "tool_use" && EDIT_TOOLS.has(String(c.name)));
        if (edits.length) this.onEvent({ kind: "edited", files: edits.map((c) => c.input?.file_path).filter((f): f is string => typeof f === "string") });
        for (const c of content) {
          if (c?.type !== "tool_use" || (c.name !== "Agent" && c.name !== "Task") || !c.id) continue;
          const subagent = String(c.input?.subagent_type ?? "general-purpose");
          const job = oneLine(String(c.input?.description ?? c.input?.prompt ?? ""), 80);
          this.open.set(c.id, { subagent, tokens: 0, raw: 0 });
          this.calls.push({ callId: c.id, subagent, ok: null });
          this.onEvent({ kind: "assigned", callId: c.id, subagent, job });
        }
      }
    }
    if (m.type === "user" && !m.parent_tool_use_id) {
      for (const c of content) {
        if (c?.type !== "tool_result" || !c.tool_use_id) continue;
        const open = this.open.get(c.tool_use_id);
        if (!open) continue;
        this.open.delete(c.tool_use_id);
        const text = textOf(c.content);
        const ok = !c.is_error;
        const call = this.calls.find((x) => x.callId === c.tool_use_id);
        if (call) call.ok = ok;
        this.onEvent({ kind: "reported", callId: c.tool_use_id, subagent: open.subagent, ok, text: oneLine(text, 300), tokens: open.tokens, raw: open.raw });
      }
    }
  }
}

/** The member a subagent name belongs to. */
export function memberOf(crew: Crew, subagent: string): CrewMember | null {
  return [...crew.devs, ...(crew.qa ? [crew.qa] : []), ...crew.extras].find((m) => m.id === subagent) ?? null;
}

// ---- Where a PM ticket stands, saved with its run ---------------------------------------------

/** Why a PM ticket stopped to ask you. */
export type PmAskKind = "plan" | "limit" | "bigger" | "stuck" | "sketch";

export interface PmState {
  /** size: the PM reads and plans. work: the PM and its crew build and check. check: the app runs the tests. qa: QA on another AI checks the change. browser: QA uses the app. */
  stage: "size" | "work" | "check" | "qa" | "browser";
  size: Size | null;
  /** Who picked the size: the PM, or you on the ticket. */
  sizeBy: "pm" | "you" | null;
  /** The size you set on the ticket, kept when the PM plans again. */
  forced: Size | null;
  sizing: SizingReport | null;
  /** The ticket's token limit, every worker included. null until it is sized. */
  limit: number | null;
  /** Tokens the ticket has used so far, every worker included. */
  tokens: number;
  /** Tokens by member name. */
  workers: Record<string, number>;
  /** Every subagent call so far, and the PM's own edits (job "pm") in between. */
  calls: Array<{ name: string; job: PmJob | "pm" | "other"; task: string; ok: boolean | null; tokens: number }>;
  /** What the PM asks you while the ticket waits, or null. */
  ask: { kind: PmAskKind; text: string } | null;
  /** What you said for the PM's next step. */
  note: string | null;
  /** The PM's own session failed this many times in a row. */
  tries: number;
  /** The PM was already told to call QA once. */
  qaNudged: boolean;
  /** The builder was already told once to do what its own check said is missing. */
  asksNudged?: boolean;
  /** The app's test run failed this many times. */
  testFails: number;
  /** The pages the builder says its change shows on. */
  pages?: string[];
  /** Sketches first. draw: the next call makes them. pick: they wait for you. done: you picked one, or none (null). */
  sketch?: { stage: "draw" | "pick" | "done"; titles: string[]; pick: number | null; file?: string };
  /** The builder looked at its own pages this many times: once, and once more when the first look had no picture. */
  looks?: number;
  /** That first look had no picture. */
  blind?: boolean;
  /** It looks at its pages now, under a limit of the look's own. */
  looking?: boolean;
  /** It just looked, and nothing was checked since. */
  looked?: boolean;
  /** The ticket's files when the app last ran the tests, and when it last took pictures: nothing runs twice on the same ones. */
  checkedTree?: string;
  picturedTree?: string;
  /** The builder made up new data, so the pages are drawn again. */
  newData?: boolean;
  /** A page had a problem this many times. */
  pageFails?: number;
  /** QA found something broken in the browser this many times. */
  browserFails?: number;
  /** The points to test again in the browser after a fix, by their place in the list. */
  retest?: number[] | undefined;
  /** QA on another AI found problems this many times. Left out by tickets saved before QA could be on another AI. */
  qaRounds?: number;
  /** Jobs the PM handed to members on other AIs that haven't run yet. */
  handoffs?: Array<{ to: string; job: string; files: string[] }>;
  /** What those members reported, kept until the PM hears it. */
  handoffDone?: string[];
  /** The next handed-off job failed this many times in a row. */
  handoffFails?: number;
  /** You answered the PM's questions, or let it go on without answers. */
  questionsDone: boolean;
  /** At best quality: the first look found more than a small ticket, so the strong model plans it. */
  deep?: boolean;
  /** You approved a big ticket's plan and estimate. */
  planOk: boolean;
  /** Every size waits for your yes on its plan, not only a big one. */
  planFirst?: boolean;
  /** Its session was stopped halfway to hear you, so it knows the job already. */
  cut?: boolean;
  /** What the PM is told next in place of the usual work prompt, like a nudge to call QA. */
  nextPrompt: string | null;
  /** The size was already shown for this plan. */
  announced: boolean;
  /** The PM's own guess at the tokens, when it was asked for one. sizing.estimateTokens is that one corrected by the project's finished tickets. */
  guess?: number;
  /** The app's own estimate, shown from the start: no AI has read the ticket yet. */
  start?: number;
  /** One session's commit text for everything the ticket changed so far. */
  commit?: string;
  /** The model you picked for this ticket. */
  model?: string;
  /** Haiku took the first look at it. */
  haiku?: HaikuPart;
}

/** What a ticket's run starts with from its form. */
export interface PmStart {
  size: Size | null;
  sketch?: boolean;
  /** The model you picked. */
  model?: string;
  /** Haiku may take a first look. check: a stronger model checks its work. */
  haiku?: { check: boolean };
}

export function newPmState(forced: Size | null, planFirst = false): PmState {
  return {
    stage: "size",
    size: null,
    sizeBy: null,
    forced,
    sizing: null,
    limit: null,
    tokens: 0,
    workers: {},
    calls: [],
    ask: null,
    note: null,
    tries: 0,
    qaNudged: false,
    testFails: 0,
    qaRounds: 0,
    questionsDone: false,
    planOk: false,
    ...(planFirst ? { planFirst } : {}),
    nextPrompt: null,
    announced: false,
  };
}
