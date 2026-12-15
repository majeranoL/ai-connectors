import { blockingFindings, renderBatonMarkdown, renderFinding } from "./baton.js";
import type { Phase } from "./recipe.js";
import type { AgentName, Baton, Role } from "./schemas.js";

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
  const lines = [
    `You are ${ctx.agent === "claude" ? "Claude" : "Codex"}, working with ${partner} through ai-connectors.`,
    "ai-connectors passes the work between you two. The baton below is the shared record of what was decided and what is still open.",
    "Read it first and build on it: do not redo finished work or undo earlier decisions without saying why.",
    "",
    `Task: ${ctx.task}`,
    "",
    inlineBaton(ctx.baton, ctx.batonPath),
  ];
  if (ctx.memory.trim()) {
    lines.push("", "<shared-memory>", "Notes from the team's shared brain (an Obsidian vault). Follow them unless the task says otherwise.", ctx.memory, "</shared-memory>");
  }
  return lines.join("\n");
}

function findingsList(b: Baton): string {
  return b.openFindings.map((f) => `- ${renderFinding(f)}`).join("\n");
}

const WORK_FORMAT =
  "When you finish, answer only with JSON matching the given schema: summary (what you did, two or three sentences), " +
  "plan (the full plan in Markdown, or null if you did not write one), decisions (short statements), filesChanged (paths), " +
  "tests ({command, passed}, null where unknown), openQuestions, and next (what the next agent should do).";

const REVIEW_FORMAT =
  "Answer only with JSON matching the given schema: summary, and findings. Each finding has severity, file (or null) and note. " +
  'Use "blocking" only for problems that would make the result wrong, broken, unsafe or clearly off-task. ' +
  'Use "minor" for style and nice-to-haves. Return an empty findings list if there is nothing to fix. Do not edit any files.';

export function buildPrompt(ctx: PromptContext): string {
  const parts = [header(ctx), ""];
  const { phase, role } = ctx;

  if (phase.kind === "plan" && role === "author") {
    parts.push(
      `Your job (${phase.name}): write an implementation plan for the task. Look around the repository as much as you need, but do not edit any files.`,
      "The plan should name the files to change, the steps in order, and how to check the result.",
      WORK_FORMAT,
    );
  } else if (phase.kind === "plan" && role === "fix") {
    parts.push(
      `Your job (${phase.name}, round ${ctx.round}): the reviewer found problems with your plan. Revise the plan to deal with every blocking finding and any minor ones you agree with. Do not edit any files.`,
      "",
      "Findings:",
      findingsList(ctx.baton),
      "",
      WORK_FORMAT + " Put the complete revised plan in the plan field.",
    );
  } else if (phase.kind === "plan" && role === "review") {
    parts.push(
      `Your job (${phase.name} review, round ${ctx.round}): review the plan in the baton before anyone builds it.`,
      "Check that it solves the task, fits this repository, and has no missing steps, wrong assumptions or risky changes.",
      REVIEW_FORMAT,
    );
  } else if (phase.kind === "build" && role === "author") {
    parts.push(
      `Your job (${phase.name}): carry out the plan in the baton. You may edit files in this working directory.`,
      ctx.testCommand ? `Run the tests with \`${ctx.testCommand}\` before you finish and report the result.` : "Run the project's tests if it has any and report the result.",
      WORK_FORMAT + " Leave plan as null.",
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
      WORK_FORMAT + " Leave plan as null.",
    );
  } else {
    parts.push(
      `Your job (${phase.name} review, round ${ctx.round}): review the code changes made for this task.`,
      ctx.reviewBase
        ? `See them with \`git diff ${ctx.reviewBase}\` and \`git status\` in this directory.`
        : "See them with `git diff` and `git status`, or read the files listed in the baton.",
      "Check them against the plan and the task: correctness, missing pieces, tests, and anything unsafe.",
      REVIEW_FORMAT,
    );
  }

  if (ctx.schemaError) {
    parts.push("", `Your previous answer could not be read (${ctx.schemaError}). Answer again with JSON only, matching the schema exactly.`);
  }
  return parts.join("\n");
}
