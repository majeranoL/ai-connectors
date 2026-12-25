// PM mode's settings, kept apart from pm.ts so the recipe can read them without a loop of imports.
import { z } from "zod";

export const SIZES = ["small", "normal", "big"] as const;
export type Size = (typeof SIZES)[number];

/** The models you can pick for one ticket. */
export const PICKS = ["haiku", "sonnet", "opus"] as const;
export type PickedModel = (typeof PICKS)[number];

/** The topics that always get a QA check, even on a small ticket (point 1 of the plan's "Please confirm"). */
export const ALWAYS_QA = ["logins", "payments", "deleting data", "database changes"];

/**
 * PM mode's settings. Every point the plan asked you to confirm is one of these, so each is easy to change
 * in ai-connectors.yaml or Settings.
 */
export const PmSettings = z
  .object({
    /** Tickets run in PM mode: one PM that calls subagents. Off, they run the full team's way. */
    on: z.boolean().default(false),
    /** Token limits, in tokens (point 2). A big ticket's limit is the estimate you approve. */
    limits: z
      .object({
        small: z.number().int().positive().default(500_000),
        normal: z.number().int().positive().default(4_000_000),
      })
      .strict()
      .default(() => ({ small: 500_000, normal: 4_000_000 })),
    /**
     * What the limits count. tokens: every token the same. cost: each by its price, so one read again from the cache
     * counts a twentieth and one the model writes counts five, on Sonnet's prices.
     */
    countBy: z.enum(["tokens", "cost"]).default("tokens"),
    /** Work on these always gets a QA check, even on a small ticket (point 1). Empty turns it off. */
    alwaysQa: z.array(z.string().trim().min(1).max(40)).max(12).default(() => [...ALWAYS_QA]),
    /** QA checks normal and big tickets, and small ones on the topics above. false: nobody checks but the app's tests and you. */
    qa: z.boolean().default(true),
    /** true: the PM builds normal tickets itself even when it has a dev, to save tokens. false: one dev builds them. */
    pmBuildsNormal: z.boolean().default(false),
    /** The most devs that work at the same time on a big ticket, each on different files (point 4). */
    maxDevs: z.number().int().min(1).max(4).default(2),
    /** Designer and DevOps members are called only when a ticket needs them (point 5). false offers them on every normal and big ticket. */
    extrasWhenNeeded: z.boolean().default(true),
    /** Chat questions go to the PM alone (point 6). false lets the chat pick whoever answers questions. */
    chatAlone: z.boolean().default(true),
    /** How many times the PM tries again after a worker or its own session fails, before it asks you (point 7). */
    retries: z.number().int().min(0).max(3).default(1),
    /** Rounds of fixes a dev gets after QA finds a problem, before the PM asks you. */
    fixRounds: z.number().int().min(0).max(3).default(1),
    /**
     * Models for members that have none set on the Team page: Sonnet for the PM and everyone else, so a ticket
     * doesn't spend an Opus share of a Pro plan's limit. Set opus here, or on the Team page, for a stronger PM.
     */
    pmModel: z.string().trim().min(1).default("sonnet"),
    workerModel: z.string().trim().min(1).default("sonnet"),
    /** QA's own, for when it checks in a session apart. null uses the one above, as do checks of the topics in alwaysQa. */
    qaModel: z.string().trim().min(1).nullable().default(null),
    /** Best quality on normal and big tickets: a plan from the strongest model, any installed skill, web search and the connected tools you ticked. It uses more of your limit. */
    best: z.boolean().default(false),
    /** The model that plans at best quality. null is Opus on Claude and Sol on Codex. */
    bestPlan: z.string().trim().min(1).nullable().default(null),
    /** How you want the work done, in your words. Every ticket's builders read it. */
    rules: z.string().trim().max(4000).default(""),
    /** Start each session with only the tools its job needs: no MCP servers, only the built-in tools listed for it. */
    lightStart: z.boolean().default(true),
    /** QA reads only the change (git diff), opening a file only when the diff isn't enough, and leaves the tests to the app, which runs them on the branch after the PM's session. */
    qaDiffOnly: z.boolean().default(true),
  })
  .strict();
export type PmSettings = z.infer<typeof PmSettings>;

