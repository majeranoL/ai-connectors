import { blockingFindings, renderBatonMarkdown, renderFinding } from "./baton.js";
import { WEB_RULES } from "./best.js";
import type { Phase } from "./recipe.js";
import type { ChatSettings } from "./recipe.js";
import type { AgentName, Baton, Part, Role } from "./schemas.js";
import { labelOf, toolName } from "./agents.js";

type Replies = ChatSettings["replies"];

export interface PromptContext {
  task: string;
  /** For a chat message: the conversation so far. */
  conversation?: string | null;
  phase: Phase;
  role: Role;
  round: number;
  agent: AgentName;
  /** Who this agent works with on the step: the reviewer for an author, the author for a reviewer. Defaults to the other built-in agent. */
  partner?: AgentName | null;
  baton: Baton;
  batonPath: string;
  memory: string;
  testCommand: string | null;
  /** The app runs that command on the finished change itself, so the agent needn't run it whole. */
  appRunsTests?: boolean;
  /** What QA's own test run on this branch found, if it ran. */
  checked?: { command: string; passed: boolean; missing?: boolean } | null;
  /** Commit to diff against when reviewing a build. */
  reviewBase: string | null;
  /** Set when the step is retried because the last answer did not match the schema. */
  schemaError?: string;
  /** Desk number: 1 is the lead, 2 and up are helpers. */
  worker?: number;
  /** For a review with helpers: what this reviewer should look at most closely. */
  focus?: string;
  /** For a plan step: how many agents the build can be split across (2 or more), or null. */
  splitInto?: number | null;
  /** With a team: the coders who would share the build, so each part can name its owner. */
  splitCoders?: Array<{ name: string; title: string | null; focus: string[] }> | null;
  /** For a split build: the part this agent builds, and who builds the others. */
  part?: { part: Part; index: number; others: Array<{ title: string; who: string }> };
  /** For the step after a split build: what came back from each part. */
  join?: { built: Array<{ title: string; who: string; summary: string }>; leftToJoin: Array<{ title: string; patch: string }>; notBuilt: Array<{ title: string; reason: string }> };
  /** The CLI's own subagents are allowed in this step. */
  subagents?: boolean;
  /** With a team: this member's name. */
  name?: string;
  /** For a job the PM handed out: the PM's name. */
  pm?: string;
  /** With a team: the other members working on this step at the same time. */
  together?: string[];
  /** For the lead planner after a parallel plan: every planner's plan, its own included. */
  mergePlans?: Array<{ who: string; summary: string; plan: string }>;
  /** What the person said this agent does, and the skills they picked for it. */
  profile?: Profile | null;
  /** Token saving: a shorter baton (newest history and decisions only) and a request for short reports. */
  lean?: boolean;
  /** How chat answers read. Left out: short. */
  replies?: Replies;
  /** For a simple office: its name, what it is for, the folder its work goes in, and whether this step may search the web. Its work isn't code. */
  office?: { name: string; purpose: string; folder: string; web?: boolean } | null;
  /** What the project's other offices are working on right now, so two offices don't change the same files. */
  others?: OtherWork[];
  /** For a review of a ticket's change: how many numbered points say it's done. */
  points?: number;
  /** For a review of a ticket's change: the files it changed that set the project up. */
  setup?: string[];
  /** For a review: the pictures of the pages it changed, and what they printed. */
  pages?: string | null;
}

/** Another office's task that is running at the same time. */
export interface OtherWork {
  office: string;
  task: string;
  /** Files it has changed so far, at most a handful. */
  files: string[];
}

/** Lines about the other offices' work, for a step that may change files. */
export function otherWorkLines(others: OtherWork[] | undefined): string[] {
  if (!others?.length) return [];
  return [
    "",
    "<other-offices>",
    "Other offices of this project are working at the same time. Their changes will be merged into the same branch as yours, so stay clear of the files they're changing unless your task needs them, and say so in your report if it does.",
    ...others.map((o) => `- ${o.office}: ${o.task.length > 160 ? `${o.task.slice(0, 159)}…` : o.task}${o.files.length ? ` (changing ${o.files.join(", ")})` : ""}`),
    "</other-offices>",
  ];
}

export interface Profile {
  /** With a team: its job title, like "Frontend developer". */
  title?: string | null;
  about: string | null;
  skills: Array<{ name: string; description: string; body: string }>;
  /** Skills that were picked but could not be found on this computer. */
  missing?: string[];
}

/** The person's own words on what this agent does, and the skills they gave it. */
function profileLines(ctx: PromptContext): string[] {
  const p = ctx.profile;
  if (!p || (!p.about && !p.skills.length && !p.title)) return [];
  const lines: string[] = [];
  if (p.title) lines.push("", `Your job in this team: ${p.title}. Work that fits that job is yours; leave the rest to the members whose job it is, and say so in your summary.`);
  if (p.about) {
    lines.push("", `What you do here, in the person's words: ${p.about}`, "Keep to that. If this step asks for something outside it, do your part and say in your summary what you left for someone else.");
  }
  if (p.skills.length) {
    lines.push("", "<your-skills>", "These skills were given to you for this project. Use a skill when the work fits what it describes, and follow its steps.");
    for (const sk of p.skills) {
      lines.push("", `<skill name="${sk.name}">`, sk.description ? `When to use it: ${sk.description}` : "", sk.body.trim(), "</skill>");
    }
    lines.push("</your-skills>");
  }
  return lines.filter((l, i, all) => !(l === "" && all[i - 1] === ""));
}

export function agentLabel(agent: AgentName, worker = 1): string {
  const name = labelOf(agent);
  return worker > 1 ? `${name} ${worker}` : name;
}

/** For a ticket made from one chat message: the session that does the work also writes it up, so that costs no session of its own. */
export const WRITE_UP =
  "This ticket is one chat message, so write it up before anything else, and work from that: title (what changes, under 80 characters) and doneWhen " +
  "(1 to 6 short checks that say it's done, covering everything the message asks for).";

const ASK_FIRST = " If something the work can't go on without is unclear, change nothing and put your questions in ask. Otherwise leave ask empty and take the simplest reading.";

/** The same for a plan or build step, which can also ask you something first. */
export function withWriteUp(prompt: string): string {
  return `${prompt}\n\n${WRITE_UP}${ASK_FIRST}`;
}

/** Keep prompts well under the OS limit on a single argument. */
const MAX_INLINE_BATON = 40_000;
const MAX_PLAN = 30_000;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n…(cut for length)` : text;
}

/** With token saving, the baton keeps its newest history and decisions, and a smaller cap. */
export const LEAN_BATON = { chars: 12_000, history: 5, decisions: 10 };

function inlineBaton(b: Baton, path: string, lean = false): string {
  const short = lean ? { ...b, history: b.history.slice(-LEAN_BATON.history), decisions: b.decisions.slice(-LEAN_BATON.decisions) } : b;
  const max = lean ? LEAN_BATON.chars : MAX_INLINE_BATON;
  const md = renderBatonMarkdown(short);
  const body = md.length > max ? md.slice(0, max) + `\n…(cut; read the rest in ${path})` : md;
  return `<baton path="${path}">\n${body}\n</baton>`;
}

function teamHeader(ctx: PromptContext): string[] {
  const cli = toolName(ctx.agent);
  const lines = [
    `You are ${ctx.name}, a ${cli} agent in a team that works on this task through ai-connectors.`,
    "ai-connectors passes the work between the team. The baton below is the shared record of what was decided and what is still open.",
    "Read it first and build on it: do not redo finished work or undo earlier decisions without saying why.",
    ...(ctx.pm ? [`${ctx.pm}, the project manager, gave you this job and reads your report.`] : []),
    "",
    `Task: ${ctx.task}`,
    "",
    inlineBaton(ctx.baton, ctx.batonPath, ctx.lean),
  ];
  lines.push(...togetherLines(ctx));
  return lines;
}

/** For a simple office: which office this is, what it is for, and where its work goes. */
function officeLines(ctx: PromptContext): string[] {
  const o = ctx.office;
  if (!o) return [];
  return [
    "",
    `You work in the ${o.name} office.` + (o.purpose ? ` What it is for: ${o.purpose}` : ""),
    `Its work goes in the office folder, ${o.folder}, which is your working directory. This is not the project's code: there is no branch to commit to and no tests to run.`,
    ...(o.web ? [`You can search the web. Search only for what the files here don't answer, a few searches at most, and give the address of each source you use. ${WEB_RULES}`] : []),
  ];
}

/** Who else works on this step at the same time, for team members. */
function togetherLines(ctx: PromptContext): string[] {
  if (!ctx.together?.length) return [];
  const planning = ctx.phase.kind === "plan" && ctx.role === "author" && !ctx.mergePlans;
  return [
    "",
    `${ctx.together.join(", ")} ${ctx.together.length === 1 ? "works" : "work"} on this step at the same time as you.` +
      (planning ? " Each of you writes your own plan; the lead planner merges them afterwards, so write yours in full." : " Stay within your own share of the work."),
  ];
}

function header(ctx: PromptContext): string {
  const partner = ctx.partner ? labelOf(ctx.partner) : ctx.agent === "claude" ? "Codex" : "Claude";
  const me = agentLabel(ctx.agent, ctx.worker ?? 1);
  if (ctx.conversation !== undefined && ctx.conversation !== null) return chatHeader(ctx, me, partner);
  const lines = ctx.name ? teamHeader(ctx) : [
    `You are ${me}, working with ${partner} through ai-connectors.`,
    "ai-connectors passes the work between you two. The baton below is the shared record of what was decided and what is still open.",
    "Read it first and build on it: do not redo finished work or undo earlier decisions without saying why.",
    "",
    `Task: ${ctx.task}`,
    "",
    inlineBaton(ctx.baton, ctx.batonPath, ctx.lean),
  ];
  lines.push(...officeLines(ctx));
  lines.push(...otherWorkLines(ctx.others));
  if (!ctx.name && (ctx.worker ?? 1) > 1) {
    lines.push("", `You are a helper: other ${labelOf(ctx.agent)} sessions work on this step at the same time. Stay within your own share of the work.`);
  }
  if (ctx.subagents) {
    lines.push("", "You may hand pieces of this step to your own subagents when they can run in parallel. They share your usage limits, so use them only when it clearly saves time.");
  }
  lines.push(...profileLines(ctx));
  if (ctx.memory.trim()) {
    lines.push("", "<shared-memory>", "Notes from the team's shared brain (an Obsidian vault): rules and lessons that the agents and the user saved. Follow them unless the task says otherwise.", ctx.memory, "</shared-memory>");
  }
  return lines.join("\n");
}

/** In chat, the person talks to one assistant: Claude and Codex take turns behind it and share one memory. */
function chatHeader(ctx: PromptContext, me: string, partner: string): string {
  const lines = [
    ctx.name
      ? `You are ${ctx.name}, a ${toolName(ctx.agent)} agent in a team. The team's members take turns behind one assistant called ai-connectors, which the person chats with as if it were one AI.`
      : `You are ${me}. You and ${partner} take turns behind one assistant called ai-connectors, which the person chats with as if it were one AI.`,
    "Speak as ai-connectors: say \"I\", not your own name, and don't mention the hand-over unless the person asks.",
    `The conversation so far is below, oldest first. Some earlier answers were written by ${ctx.name ? "other members" : "the other agent"}; treat them as your own and build on them.`,
    "",
    "<conversation>",
    ctx.conversation!.trim() || "(this is the first message)",
    "</conversation>",
    "",
    `The person's new message: ${ctx.task}`,
    "",
    inlineBaton(ctx.baton, ctx.batonPath, ctx.lean),
  ];
  lines.push(...officeLines(ctx));
  lines.push(...togetherLines(ctx));
  if (ctx.subagents) {
    lines.push("", "You may hand pieces of this step to your own subagents when they can run in parallel. They share your usage limits, so use them only when it clearly saves time.");
  }
  lines.push(...profileLines(ctx));
  if (ctx.memory.trim()) {
    lines.push("", "<shared-memory>", "Notes from the shared brain (an Obsidian vault): rules and lessons that you, the other agent and the person saved. Follow them unless the message says otherwise.", ctx.memory, "</shared-memory>");
  }
  return lines.join("\n");
}

function findingsList(b: Baton): string {
  // What only the person can check isn't the builder's to fix.
  return b.openFindings.filter((f) => f.severity !== "person").map((f) => `- ${renderFinding(f)}`).join("\n");
}

/** For every AI that hands back lessons: which ones are about the person, and what never goes in one. */
export const LEARN_NOTE =
  'A lesson about the person that holds in all their projects (how they want work done, the kind of work they do, what they keep correcting) starts with "You: ", and comes only from their own words. ' +
  'End one about the project with a few other words for the same thing, like "(also: sign in, access)", so a later task finds it. ' +
  "Never put a password, a key, someone's name or contact details, health or money in a lesson.";

/** Goes only with a fix the person asked for. Their Keep decides whether the rule is saved. */
export const RULE_ASK =
  'If what the person just said should hold for later work too, not only for this ticket, add it once to lessons as a line that starts with "Rule: ": at most 15 plain words, from their words only. Leave it out when it is about this ticket alone, which is usual.';

const LESSONS_NOTE =
  " lessons go into the project's shared memory, which both of you read before every step from now on:" +
  " only things worth knowing next time in this project, like a project rule, a gotcha, or a command that works, one short line each." +
  " Don't repeat what's already in shared memory, and leave lessons empty when there's nothing new, which is usual." +
  ` ${LEARN_NOTE}`;

const ANSWER_FORMAT =
  "When you finish, answer only with JSON matching the given schema. Put your whole reply to the person in summary, in Markdown; it is shown to them as is, so write it for them, not for another agent. " +
  "Set plan and parts to null, filesChanged to [], tests to {command: null, passed: null}, and decisions and openQuestions to [] unless something is worth keeping. Set next to what you'd suggest doing next, or \"\". Also give lessons." +
  LESSONS_NOTE;

/** How long a chat answer may be, and in what voice. Ticket reports don't get this: commit messages are made from them. */
function replyStyle(replies: Replies = "short"): string {
  return (
    "Reply style, over any skill's: answer first, at most 3 short sentences" +
    (replies === "caveman" ? ", in caveman voice (drop articles and filler, keep every fact, number and not)." : ", in plain words.") +
    " A list, steps or code they ask for comes whole on top. Give warnings and errors in full, and explain in detail when asked."
  );
}

const WORK_FORMAT =
  "When you finish, answer only with JSON matching the given schema: summary (what you did, two or three sentences), " +
  "plan (the full plan in Markdown, or null if you did not write one), parts (null unless you were asked to split the plan), decisions (short statements), filesChanged (paths), " +
  "tests ({command, passed}, null where unknown), openQuestions, next (what the next agent should do), and lessons." + LESSONS_NOTE;

/** What goes on your checklist instead of failing the work. */
export const PERSON_ONLY =
  "what no agent can check and only the person can, like a real sign-in with their own account, a real payment, an email that has to arrive, or how it looks on a real phone (never for failing tests, or for what the code or the tests can show)";

const REVIEW_FORMAT =
  "Answer only with JSON matching the given schema: summary, and findings. Each finding has severity, file (or null) and note. " +
  'Use "blocking" only for problems that would make the result wrong, broken, unsafe or clearly off-task. ' +
  'Use "minor" for style and nice-to-haves. ' +
  `Use "person" for ${PERSON_ONLY}: say in note what to try and what should happen. That goes on the person's checklist and doesn't block the work. ` +
  'Return an empty findings list if there is nothing to report. Do not edit any files.' +
  " Also give lessons." +
  LESSONS_NOTE;

function ticksNote(points: number): string {
  return (
    `ticks: one for each of the ${points} numbered acceptance criteria of the task, by its number. passed: the change meets it. failed: it doesn't, with why in note; ` +
    "it goes back to be fixed, so don't put it in findings too. person: only the person can check it, with what to try and what should happen in note, and not in findings too. " +
    "Leave note empty for passed, and leave out one you couldn't check."
  );
}

/** What a check does with the ticket's own words, which say more than the numbered list. */
export const ASKS_NOTE =
  "asks: read the ticket's own text line by line and give one entry for each thing it asks for, also a wish inside a sentence and something it says to leave alone. ask: its words, short. met: whether the change does it, going by the code and not by the summary. where: the file that does it, or what is missing. " +
  "Leave out what only the person can check.";

/** For who fixes failed tests: the copy they work in lacks what git doesn't hold. */
export const COPY_NOTE =
  "If it fails only because this copy lacks something, like a package, a generated file or a setting, change nothing in the project for that: say so in your summary.";

function splitNote(n: number | null | undefined, coders?: PromptContext["splitCoders"]): string {
  if (!n || n < 2) return " Set parts to null.";
  const who = (coders ?? []).filter((c) => c.title || c.focus.length);
  const owners = who.length
    ? ` The coders are: ${(coders ?? []).map((c) => `${c.name}${c.title ? ` (${c.title}${c.focus.length ? `, works on ${c.focus.join(", ")}` : ""})` : c.focus.length ? ` (works on ${c.focus.join(", ")})` : ""}`).join("; ")}.` +
      " Split along their jobs where you can, and set each part's owner to the name of the coder whose job fits it best, or null if any of them could build it."
    : " Set each part's owner to null.";
  return (
    ` The build will be shared by up to ${n} agents working at the same time, each in its own copy of the repository.` +
    ` If the work splits cleanly, put up to ${n} parts in parts: each with a title, a brief that someone could build from alone, the files it changes, and an owner.` +
    owners +
    " Parts must not change the same files. If the work can't be split safely, set parts to null."
  );
}

function focusNote(ctx: PromptContext): string[] {
  return ctx.focus ? [`Other reviewers are checking this too. Look most closely at: ${ctx.focus}. Report anything else you notice as well.`] : [];
}

/** The next question in a session that has the conversation, the memory and the answer's format already. */
export function followUpPrompt(message: string, schemaError?: string, replies?: Replies): string {
  return [
    `The person's new message: ${message}`,
    "",
    "Answer it as you did the last one, in the same format. Read more of the repository only as far as you need, and don't edit any files.",
    replyStyle(replies),
    ...(schemaError ? ["", `Your previous answer could not be read (${schemaError}). Answer again with JSON only, matching the schema exactly.`] : []),
  ].join("\n");
}

export function buildPrompt(ctx: PromptContext): string {
  const parts = [header(ctx), ""];
  const { phase, role } = ctx;

  if (ctx.office && phase.kind !== "answer") {
    parts.push(...officeJob(ctx));
  } else if (phase.kind === "answer") {
    parts.push(
      "Your job: reply to the person's new message. Look around the repository as much as you need to answer well, but do not edit any files or run commands that change anything.",
      "If they asked for a change, explain what you would do; they can ask for it to be done.",
      ANSWER_FORMAT,
      replyStyle(ctx.replies),
    );
  } else if (phase.kind === "plan" && role === "author" && ctx.mergePlans) {
    const plans = ctx.mergePlans;
    parts.push(
      `Your job (${phase.name}, merging): ${plans.length} planners wrote plans for this task at the same time, yours included. Merge them into one plan.`,
      "Keep the strongest ideas, settle any disagreements, drop duplicates, and keep the plan buildable in order. Look around the repository if you need to settle a disagreement, but do not edit any files.",
      "",
      ...plans.flatMap((p) => [`<plan by="${p.who}">`, `Summary: ${p.summary}`, "", clip(p.plan, MAX_PLAN), "</plan>", ""]),
      WORK_FORMAT + " Put the complete merged plan in the plan field, and say in decisions which disagreements you settled and how." + splitNote(ctx.splitInto, ctx.splitCoders),
    );
  } else if (phase.kind === "plan" && role === "author") {
    parts.push(
      `Your job (${phase.name}): write an implementation plan for the task. Look around the repository as much as you need, but do not edit any files.`,
      "The plan should name the files to change, the steps in order, and how to check the result.",
      WORK_FORMAT + splitNote(ctx.splitInto, ctx.splitCoders),
    );
  } else if (phase.kind === "plan" && role === "fix") {
    parts.push(
      `Your job (${phase.name}, round ${ctx.round}): the reviewer found problems with your plan. Revise the plan to deal with every blocking finding and any minor ones you agree with. Do not edit any files.`,
      "",
      "Findings:",
      findingsList(ctx.baton),
      "",
      WORK_FORMAT + " Put the complete revised plan in the plan field." + splitNote(ctx.splitInto, ctx.splitCoders),
    );
  } else if (phase.kind === "plan" && role === "review") {
    parts.push(
      `Your job (${phase.name} review, round ${ctx.round}): review the plan in the baton before anyone builds it.`,
      "Check that it solves the task, fits this repository, and has no missing steps, wrong assumptions or risky changes.",
      ...focusNote(ctx),
      REVIEW_FORMAT,
    );
  } else if (phase.kind === "build" && role === "author" && ctx.part) {
    const { part, others } = ctx.part;
    parts.push(
      `Your job (${phase.name}, one part of a split build): build only this part of the plan, "${part.title}". You may edit files in this working directory.`,
      "",
      part.brief,
      part.files.length ? `Files for this part: ${part.files.join(", ")}.` : "",
      "",
      others.length
        ? `Other agents are building these parts at the same time, in their own copies: ${others.map((o) => `"${o.title}" (${o.who})`).join(", ")}. Don't build them, and avoid their files.`
        : "",
      ctx.testCommand ? `Run \`${ctx.testCommand}\` if your part can be tested on its own, and report the result.` : "Run the tests that cover your part if you can, and report the result.",
      WORK_FORMAT + " Leave plan and parts as null.",
    );
  } else if (phase.kind === "build" && role === "author" && ctx.join) {
    const j = ctx.join;
    parts.push(
      `Your job (${phase.name}, joining a split build): the plan was built in parts at the same time. Make it one working change.`,
      "",
      "Parts that are already in this working directory:",
      ...(j.built.length ? j.built.map((b) => `- "${b.title}" (${b.who}): ${b.summary}`) : ["- none"]),
    );
    if (j.leftToJoin.length) {
      parts.push("", "Parts that couldn't be applied automatically, because they overlap other changes. Bring each one in by hand from its patch file:");
      parts.push(...j.leftToJoin.map((l) => `- "${l.title}": ${l.patch}`));
    }
    if (j.notBuilt.length) {
      parts.push("", "Parts that weren't built. Build them yourself:");
      parts.push(...j.notBuilt.map((n) => `- "${n.title}" (${n.reason})`));
    }
    parts.push(
      "",
      "Check that the parts fit together and match the plan in the baton.",
      ctx.testCommand ? `Run the tests with \`${ctx.testCommand}\` before you finish and report the result.` : "Run the project's tests if it has any and report the result.",
      WORK_FORMAT + " Leave plan and parts as null.",
    );
  } else if (phase.kind === "build" && role === "author" && !ctx.baton.plan) {
    parts.push(
      `Your job (${phase.name}): do the task directly. There's no separate plan step, so keep the change small and focused on what was asked. You may edit files in this working directory.`,
      ctx.testCommand && ctx.appRunsTests
        ? `The app runs \`${ctx.testCommand}\` when you finish, at no token cost. Run only the tests for what you changed, if any.`
        : ctx.testCommand ? `Run the tests with \`${ctx.testCommand}\` before you finish and report the result.` : "Run the project's tests if it has any and report the result.",
      WORK_FORMAT + " Leave plan and parts as null.",
    );
  } else if (phase.kind === "build" && role === "author") {
    parts.push(
      `Your job (${phase.name}): carry out the plan in the baton. You may edit files in this working directory.`,
      ctx.testCommand ? `Run the tests with \`${ctx.testCommand}\` before you finish and report the result.` : "Run the project's tests if it has any and report the result.",
      WORK_FORMAT + " Leave plan and parts as null.",
    );
  } else if (phase.kind === "build" && role === "fix" && ctx.baton.openFindings.some((f) => /^(Tests failed|The app check failed):/.test(f.note))) {
    parts.push(
      `Your job (${phase.name}, fixing what QA found): ai-connectors ran its checks on your changes and they failed. Fix the code so they pass.`,
      `Don't skip, delete or loosen tests to make them pass. If a test itself is wrong, fix it and say why in your summary. ${COPY_NOTE}`,
      "",
      "What failed:",
      findingsList(ctx.baton),
      "",
      ctx.testCommand ? `Run \`${ctx.testCommand}\` again when you are done; ai-connectors runs it again too.` : "Run the tests again when you are done.",
      WORK_FORMAT + " Leave plan and parts as null.",
    );
  } else if (phase.kind === "build" && role === "fix") {
    const blocking = blockingFindings(ctx.baton.openFindings).length;
    parts.push(
      `Your job (${phase.name}, round ${ctx.round}): the reviewer found ${blocking} blocking problem${blocking === 1 ? "" : "s"} in your changes. Fix every blocking finding; fix minor ones if they are quick and safe.`,
      "",
      "Findings:",
      findingsList(ctx.baton),
      "",
      ctx.testCommand ? `Run \`${ctx.testCommand}\` again when you are done.` : "Run the tests again when you are done.",
      WORK_FORMAT + " Leave plan and parts as null.",
    );
  } else {
    parts.push(
      `Your job (${phase.name} review, round ${ctx.round}): review the code changes made for this task.`,
      ctx.reviewBase
        ? `See them with \`git diff ${ctx.reviewBase}\` and \`git status\` in this directory.`
        : "See them with `git diff` and `git status`, or read the files listed in the baton.",
      "Check them against the plan and the task: correctness, missing pieces, tests, and anything unsafe.",
      ctx.checked?.passed
        ? `ai-connectors already ran \`${ctx.checked.command}\` on this branch and it passed, so you don't need to run it again. Look for what the tests don't cover.`
        : ctx.checked?.missing
          ? `ai-connectors couldn't run \`${ctx.checked.command}\` on this computer. That is on the person's checklist already, so don't report it.`
          : "",
      ctx.pages ?? "",
      ...focusNote(ctx),
      REVIEW_FORMAT,
      ctx.points ? ticksNote(ctx.points) : "",
      ctx.points ? ASKS_NOTE : "",
      ctx.setup?.length ? `It also changes files that set the project up: ${ctx.setup.join(", ")}. Unless the ticket needs that, it's a blocking finding: undo it.` : "",
    );
  }

  // An answer has its own length rule, which lets an explanation run long.
  if (ctx.lean) parts.push("", phase.kind === "answer" ? LEAN_READS : LEAN_NOTE);
  if (ctx.schemaError) {
    parts.push("", `Your previous answer could not be read (${ctx.schemaError}). Answer again with JSON only, matching the schema exactly.`);
  }
  return parts.join("\n");
}

/** A simple office's step: the task itself, done in the office folder, with no code, branch or tests. */
function officeJob(ctx: PromptContext): string[] {
  const { phase, role } = ctx;
  const folder = ctx.office!.folder;
  if (phase.kind === "plan" && role === "author" && ctx.mergePlans) {
    const plans = ctx.mergePlans;
    return [
      `Your job (${phase.name}, merging): ${plans.length} people wrote plans for this task at the same time, yours included. Merge them into one plan.`,
      "Keep the strongest ideas, settle any disagreements and drop duplicates. Don't do the work yet.",
      "",
      ...plans.flatMap((p) => [`<plan by="${p.who}">`, `Summary: ${p.summary}`, "", clip(p.plan, MAX_PLAN), "</plan>", ""]),
      WORK_FORMAT + " Put the complete merged plan in the plan field. Set parts to null.",
    ];
  }
  if (phase.kind === "plan" && role === "author") {
    return [
      `Your job (${phase.name}): write a short plan for the task: the steps in order, and what the finished work should be. Don't do the work yet.`,
      WORK_FORMAT + " Set parts to null.",
    ];
  }
  if (phase.kind === "plan" && role === "fix") {
    return [
      `Your job (${phase.name}, round ${ctx.round}): the reviewer found problems with your plan. Revise it to deal with every blocking finding and any minor ones you agree with. Don't do the work yet.`,
      "",
      "Findings:",
      findingsList(ctx.baton),
      "",
      WORK_FORMAT + " Put the complete revised plan in the plan field. Set parts to null.",
    ];
  }
  if (phase.kind === "plan") {
    return [
      `Your job (${phase.name} review, round ${ctx.round}): review the plan in the baton before anyone does the work.`,
      "Check that it does what the task asks, fits what the office is for, and has no missing steps.",
      ...focusNote(ctx),
      REVIEW_FORMAT,
    ];
  }
  if (role === "author") {
    return [
      `Your job (${phase.name}): ${ctx.baton.plan ? "do the task, following the plan in the baton" : "do the task"}. Put what you make in the office folder, ${folder}, and say in your summary what you made and where.`,
      WORK_FORMAT + " Leave plan and parts as null.",
    ];
  }
  if (role === "fix") {
    return [
      `Your job (${phase.name}, round ${ctx.round}): the reviewer found problems in the work. Fix every blocking finding; fix minor ones if they are quick.`,
      "",
      "Findings:",
      findingsList(ctx.baton),
      "",
      WORK_FORMAT + " Leave plan and parts as null.",
    ];
  }
  return [
    `Your job (${phase.name} review, round ${ctx.round}): review the work done for this task, in the office folder, ${folder}, and the files listed in the baton.`,
    "Check it against the task and what the office is for: is it right, complete, and ready to use?",
    ...focusNote(ctx),
    REVIEW_FORMAT,
  ];
}

const LEAN_READS = "The person is saving tokens. Open only the files this step needs, and don't explore the repository beyond them.";

/** Token saving: read only what the step needs and keep the report short. */
export const LEAN_NOTE =
  LEAN_READS +
  " Keep your report short: a summary of one or two sentences, and a plan with no more detail than the build needs.";
