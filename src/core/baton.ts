import type { AgentName, Baton, Finding, ReviewReport, Role, WorkReport } from "./schemas.js";

export interface StepInfo {
  run: string;
  goal: string;
  step: number;
  phase: string;
  role: Role;
  round: number;
  agent: AgentName;
  at: string;
}

export function emptyBaton(run: string, goal: string, at: string): Baton {
  return {
    run,
    goal,
    step: 0,
    phase: "start",
    role: "author",
    round: 0,
    agent: "claude",
    at,
    summary: "Nothing has been done yet.",
    plan: null,
    decisions: [],
    filesChanged: [],
    tests: { command: null, passed: null },
    openFindings: [],
    openQuestions: [],
    next: "Start the first phase.",
    history: [],
  };
}

function unique(items: string[]): string[] {
  return [...new Set(items.map((s) => s.trim()).filter(Boolean))];
}

/** Fold an author's report (plan, build or fix) into the baton. */
export function applyWork(prev: Baton, info: StepInfo, report: WorkReport): Baton {
  return {
    ...prev,
    ...info,
    summary: report.summary,
    plan: report.plan ?? prev.plan,
    decisions: unique([...prev.decisions, ...report.decisions]),
    filesChanged: unique([...prev.filesChanged, ...report.filesChanged]),
    tests: report.tests.command || report.tests.passed !== null ? report.tests : prev.tests,
    // The author has answered the findings; the next review decides what is still open.
    openFindings: info.role === "fix" ? prev.openFindings : [],
    openQuestions: unique(report.openQuestions),
    next: report.next,
    history: [...prev.history, { step: info.step, phase: info.phase, role: info.role, agent: info.agent, summary: report.summary }],
  };
}

/** Fold a review into the baton. */
export function applyReview(prev: Baton, info: StepInfo, report: ReviewReport): Baton {
  const blocking = report.findings.filter((f) => f.severity === "blocking");
  return {
    ...prev,
    ...info,
    summary: report.summary,
    openFindings: report.findings,
    next:
      blocking.length > 0
        ? `Fix the ${blocking.length} blocking finding${blocking.length === 1 ? "" : "s"} below.`
        : "No blocking findings. Move to the next phase.",
    history: [...prev.history, { step: info.step, phase: info.phase, role: info.role, agent: info.agent, summary: report.summary }],
  };
}

export function blockingFindings(findings: Finding[]): Finding[] {
  return findings.filter((f) => f.severity === "blocking");
}

/** Says that tests, a build or a type check fail. That is never something for the person to check: the team has to fix it. */
const FAILS =
  /\b(?:tests|specs|suites?|builds?|lint(?:er)?|type ?checks?|compil\w+)\s+(?:(?:is|are|was|were|still|now|also|currently|do|does)\s+)*(?:(?:not|don't|doesn't)\s+pass|fail|broken|error)|\bfail(?:s|ed|ing)?\s+(?:\w+\s+){0,2}(?:tests|specs|builds?|lint)\b|\b(?:npm|pnpm|yarn|bun|vitest|jest|pytest)\b.*\bfail/i;

/** Whether a note says that something fails, which is never the person's to check. */
export function isFailure(note: string): boolean {
  return FAILS.test(note);
}

/** A review's findings, with a failure that was passed on to the person put back with the team. */
export function settled(findings: Finding[]): Finding[] {
  return findings.map((f) => (f.severity === "person" && isFailure(f.note) ? { ...f, severity: "blocking" } : f));
}

/** Two lines that differ only in punctuation or capitals are the same line. */
export function lineKey(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Put what only the person can check on the run's list, once each. Answers with the first item that is a failure instead, if any. */
export function forPerson(state: { checklist?: string[] }, items: readonly string[]): string | null {
  const list = state.checklist ?? [];
  for (const item of items.map((i) => i.trim()).filter((i) => i && !FAILS.test(i))) if (!list.some((l) => lineKey(l) === lineKey(item))) list.push(item);
  state.checklist = list.slice(0, MAX_CHECKLIST);
  return items.find((i) => FAILS.test(i)) ?? null;
}

const MAX_CHECKLIST = 20;

function bulletList(items: string[], empty = "_None._"): string {
  return items.length ? items.map((i) => `- ${i}`).join("\n") : empty;
}

export function renderFinding(f: Finding): string {
  return `**${f.severity === "person" ? "for the person to check" : f.severity}**${f.file ? ` \`${f.file}\`` : ""}: ${f.note}`;
}

const ROLE_LABEL: Record<Role, string> = { author: "work", review: "review", fix: "fixes" };

/** The readable side of the baton. Plain Markdown, so a person can read and edit it. */
export function renderBatonMarkdown(b: Baton): string {
  const tests =
    b.tests.command === null && b.tests.passed === null
      ? "_Not run yet._"
      : `\`${b.tests.command ?? "(no command)"}\`: ${b.tests.passed === null ? "unknown" : b.tests.passed ? "passed" : "failed"}`;
  return [
    `# Baton: ${b.goal}`,
    "",
    `Run \`${b.run}\` · step ${b.step} · ${b.phase} ${ROLE_LABEL[b.role]}${b.round ? ` (round ${b.round})` : ""} by **${b.agent}** · ${b.at}`,
    "",
    "## Next",
    b.next,
    "",
    "## Latest summary",
    b.summary,
    "",
    "## Open findings",
    bulletList(b.openFindings.map(renderFinding)),
    "",
    "## Decisions so far",
    bulletList(b.decisions),
    "",
    "## Files changed",
    bulletList(b.filesChanged.map((f) => `\`${f}\``)),
    "",
    "## Tests",
    tests,
    "",
    "## Open questions",
    bulletList(b.openQuestions),
    "",
    "## Plan",
    b.plan ?? "_No plan yet._",
    "",
    "## History",
    bulletList(b.history.map((h) => `${h.step}. ${h.phase} ${ROLE_LABEL[h.role]} by ${h.agent}: ${h.summary}`)),
    "",
  ].join("\n");
}
