import { z } from "zod";

/**
 * An agent's id, as named under agents in ai-connectors.yaml: "claude" and "codex" are built in,
 * and any other id ("ds-pro", "kimi-review", "local-qa") names an entry the person added.
 */
export const AgentName = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_-]{0,39}$/i, "an agent id is a short name of letters, digits, - or _, like ds-pro");
export type AgentName = z.infer<typeof AgentName>;

/** The two agents every recipe has, whether or not it uses them. */
export const AGENTS: readonly AgentName[] = ["claude", "codex"] as const;

/** The other built-in agent. With more agents, use fallbackOrder() in solo.ts, which reads the recipe. */
export function otherAgent(agent: AgentName): AgentName {
  return agent === "claude" ? "codex" : "claude";
}

/** blocking: the team fixes it. minor: nice to have. person: no agent can check it, only you, so it goes on your checklist. */
export const Severity = z.enum(["blocking", "minor", "person"]);
export type Severity = z.infer<typeof Severity>;

/**
 * Structured-output schemas are written so they work for both CLIs:
 * every field is required and optional values are `null` instead of missing,
 * which is what OpenAI structured outputs expect.
 */
export const Finding = z.object({
  severity: Severity,
  file: z.string().nullable(),
  note: z.string(),
});
export type Finding = z.infer<typeof Finding>;

/** What a check, or the builder itself, says about one numbered point of the ticket's "done when" list. */
export const Tick = z.object({ point: z.number().int(), result: z.enum(["passed", "failed", "person"]), note: z.string().default("") });
export type Tick = z.infer<typeof Tick>;

/** One thing the ticket's own text asks for, and where the change does it. Lines that aren't an ask are left out. */
export const Ask = z.object({ ask: z.string(), met: z.boolean(), where: z.string().default("") });
export type Ask = z.infer<typeof Ask>;

export const TestResult = z.object({
  command: z.string().nullable(),
  passed: z.boolean().nullable(),
});
export type TestResult = z.infer<typeof TestResult>;

/** One piece of a plan that a helper can build on its own, in parallel with the others. */
export const Part = z.object({
  title: z.string(),
  brief: z.string(),
  files: z.array(z.string()),
  /** With a team: the coder whose job fits this part best, by name, or null. */
  owner: z.string().nullable().default(null),
});
/** A part as written: owner may be left out. */
export type Part = z.input<typeof Part>;

/** What an author step (plan, build, fix) hands back. */
export const WorkReport = z.object({
  summary: z.string(),
  plan: z.string().nullable(),
  /** A plan split into parts that can be built at the same time; null when it isn't split. */
  parts: z.array(Part).nullable().default(null),
  decisions: z.array(z.string()),
  filesChanged: z.array(z.string()),
  tests: TestResult,
  openQuestions: z.array(z.string()),
  next: z.string(),
  /** Things the team should remember in this project next time; saved to the shared brain. */
  lessons: z.array(z.string()).default([]),
});
export type WorkReport = z.infer<typeof WorkReport>;

/** What the first session on a chat message adds to its report, whatever kind of report that is: the ticket, written up. */
export const WriteUp = z.object({ title: z.string().default(""), doneWhen: z.array(z.string()).default([]) });
export type WriteUp = z.infer<typeof WriteUp>;

/** A work report on a chat message: the write-up, and what it has to ask before it can do the work. */
export const ChatWorkReport = WorkReport.extend({ ...WriteUp.shape, ask: z.array(z.string()).default([]) });
export type ChatWorkReport = z.infer<typeof ChatWorkReport>;

/** What a review step hands back. */
export const ReviewReport = z.object({
  summary: z.string(),
  findings: z.array(Finding),
  /** For a review of a ticket's change: an answer for each point of its list. */
  ticks: z.array(Tick).default([]),
  /** The same review, against the ticket's own words. */
  asks: z.array(Ask).default([]),
  /** Things the team should remember in this project next time; saved to the shared brain. */
  lessons: z.array(z.string()).default([]),
});
export type ReviewReport = z.infer<typeof ReviewReport>;

export type Role = "author" | "review" | "fix";

/** The baton: the shared record every agent reads first. */
export const Baton = z.object({
  run: z.string(),
  goal: z.string(),
  step: z.number().int(),
  phase: z.string(),
  role: z.enum(["author", "review", "fix"]),
  round: z.number().int(),
  agent: AgentName,
  at: z.string(),
  summary: z.string(),
  plan: z.string().nullable(),
  decisions: z.array(z.string()),
  filesChanged: z.array(z.string()),
  tests: TestResult,
  openFindings: z.array(Finding),
  openQuestions: z.array(z.string()),
  next: z.string(),
  history: z.array(
    z.object({
      step: z.number().int(),
      phase: z.string(),
      role: z.enum(["author", "review", "fix"]),
      agent: AgentName,
      summary: z.string(),
    }),
  ),
});
export type Baton = z.infer<typeof Baton>;

export function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, unknown>;
  delete out["$schema"];
  return stripDefaults(out) as Record<string, unknown>;
}

/** Drop "default" keywords: every field is required anyway, and strict structured outputs reject them. */
function stripDefaults(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripDefaults);
  if (node && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) if (k !== "default") out[k] = stripDefaults(v);
    return out;
  }
  return node;
}

/** One value per agent: Claude and Codex always, and any agent the person added. */
export type PerAgent<T> = { claude: T; codex: T } & Record<AgentName, T>;
