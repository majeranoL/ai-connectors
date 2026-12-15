import { blockingFindings, renderBatonMarkdown, renderFinding } from "./baton.js";
import type { Phase } from "./recipe.js";
import type { AgentName, Baton, Part, Role } from "./schemas.js";

export interface PromptContext {
  task: string;
  phase: Phase;
  role: Role;
  round: number;
  agent: AgentName;
  baton: Baton;
  batonPath: string;
  memory: string;
  testCommand: string | null;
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
  /** For a split build: the part this agent builds, and who builds the others. */
  part?: { part: Part; index: number; others: Array<{ title: string; who: string }> };
  /** For the step after a split build: what came back from each part. */
  join?: { built: Array<{ title: string; who: string; summary: string }>; leftToJoin: Array<{ title: string; patch: string }>; notBuilt: Array<{ title: string; reason: string }> };
  /** The CLI's own subagents are allowed in this step. */
  subagents?: boolean;
}

export function agentLabel(agent: AgentName, worker = 1): string {
  const name = agent === "claude" ? "Claude" : "Codex";
  return worker > 1 ? `${name} ${worker}` : name;
}

/** Keep prompts well under the OS limit on a single argument. */
const MAX_INLINE_BATON = 40_000;

function inlineBaton(b: Baton, path: string): string {
  const md = renderBatonMarkdown(b);
  const body = md.length > MAX_INLINE_BATON ? md.slice(0, MAX_INLINE_BATON) + `\n…(cut; read the rest in ${path})` : md;
  return `<baton path="${path}">\n${body}\n</baton>`;
}

function header(ctx: PromptContext): string {
  const partner = ctx.agent === "claude" ? "Codex" : "Claude";
  const me = agentLabel(ctx.agent, ctx.worker ?? 1);
  const lines = [
    `You are ${me}, working with ${partner} through ai-connectors.`,
    "ai-connectors passes the work between you two. The baton below is the shared record of what was decided and what is still open.",
    "Read it first and build on it: do not redo finished work or undo earlier decisions without saying why.",
    "",
    `Task: ${ctx.task}`,
    "",
    inlineBaton(ctx.baton, ctx.batonPath),
  ];
  if ((ctx.worker ?? 1) > 1) {
    lines.push("", `You are a helper: other ${ctx.agent === "claude" ? "Claude" : "Codex"} sessions work on this step at the same time. Stay within your own share of the work.`);
  }
  if (ctx.subagents) {
    lines.push("", "You may hand pieces of this step to your own subagents when they can run in parallel. They share your usage limits, so use them only when it clearly saves time.");
  }
  if (ctx.memory.trim()) {
    lines.push("", "<shared-memory>", "Notes from the team's shared brain (an Obsidian vault): rules and lessons that you, the other agent and the user saved. Follow them unless the task says otherwise.", ctx.memory, "</shared-memory>");
  }
  return lines.join("\n");
}

function findingsList(b: Baton): string {
  return b.openFindings.map((f) => `- ${renderFinding(f)}`).join("\n");
}

const LESSONS_NOTE =
  " lessons go into the project's shared memory, which both of you read before every step from now on:" +
  " only things worth knowing next time in this project, like a project rule, a gotcha, or a command that works, one short line each." +
  " Don't repeat what's already in shared memory, and leave lessons empty when there's nothing new, which is usual.";

const WORK_FORMAT =
  "When you finish, answer only with JSON matching the given schema: summary (what you did, two or three sentences), " +
  "plan (the full plan in Markdown, or null if you did not write one), parts (null unless you were asked to split the plan), decisions (short statements), filesChanged (paths), " +
  "tests ({command, passed}, null where unknown), openQuestions, next (what the next agent should do), and lessons." + LESSONS_NOTE;

const REVIEW_FORMAT =
  "Answer only with JSON matching the given schema: summary, and findings. Each finding has severity, file (or null) and note. " +
  'Use "blocking" only for problems that would make the result wrong, broken, unsafe or clearly off-task. ' +
  'Use "minor" for style and nice-to-haves. Return an empty findings list if there is nothing to fix. Do not edit any files.' +
  " Also give lessons." +
  LESSONS_NOTE;

function splitNote(n: number | null | undefined): string {
  if (!n || n < 2) return " Set parts to null.";
  return (
    ` The build will be shared by up to ${n} agents working at the same time, each in its own copy of the repository.` +
    ` If the work splits cleanly, put up to ${n} parts in parts: each with a title, a brief that someone could build from alone, and the files it changes.` +
    " Parts must not change the same files. If the work can't be split safely, set parts to null."
  );
}

function focusNote(ctx: PromptContext): string[] {
  return ctx.focus ? [`Other reviewers are checking this too. Look most closely at: ${ctx.focus}. Report anything else you notice as well.`] : [];
}

export function buildPrompt(ctx: PromptContext): string {
  const parts = [header(ctx), ""];
  const { phase, role } = ctx;

  if (phase.kind === "plan" && role === "author") {
    parts.push(
      `Your job (${phase.name}): write an implementation plan for the task. Look around the repository as much as you need, but do not edit any files.`,
      "The plan should name the files to change, the steps in order, and how to check the result.",
      WORK_FORMAT + splitNote(ctx.splitInto),
    );
  } else if (phase.kind === "plan" && role === "fix") {
    parts.push(
      `Your job (${phase.name}, round ${ctx.round}): the reviewer found problems with your plan. Revise the plan to deal with every blocking finding and any minor ones you agree with. Do not edit any files.`,
      "",
      "Findings:",
      findingsList(ctx.baton),
      "",
      WORK_FORMAT + " Put the complete revised plan in the plan field." + splitNote(ctx.splitInto),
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
      ctx.testCommand ? `Run the tests with \`${ctx.testCommand}\` before you finish and report the result.` : "Run the project's tests if it has any and report the result.",
      WORK_FORMAT + " Leave plan and parts as null.",
    );
  } else if (phase.kind === "build" && role === "author") {
    parts.push(
      `Your job (${phase.name}): carry out the plan in the baton. You may edit files in this working directory.`,
      ctx.testCommand ? `Run the tests with \`${ctx.testCommand}\` before you finish and report the result.` : "Run the project's tests if it has any and report the result.",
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
      ...focusNote(ctx),
      REVIEW_FORMAT,
    );
  }

  if (ctx.schemaError) {
    parts.push("", `Your previous answer could not be read (${ctx.schemaError}). Answer again with JSON only, matching the schema exactly.`);
  }
  return parts.join("\n");
}
