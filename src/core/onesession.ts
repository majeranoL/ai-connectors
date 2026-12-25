// One session for the whole team: the PM's session does every member's part of a ticket itself, in one go, and
// only QA checks apart, from the change alone. A session's start and everything it read are paid for once, and
// each turn reads them back from the cache, so five members cost about what one does. The office still shows
// whose part is being done, going by the files.
import { z } from "zod";
import { LOOK_LINE } from "./best.js";
import { bestFit } from "./presets.js";
import { crewOf, forPersonLine, inPmSession, LEAN_LINES, pmHasSubagents, rulesLines, usesPm, type Crew } from "./pm.js";
import { SIZES, type PmSettings, type Size } from "./pmsettings.js";
import type { Recipe } from "./recipe.js";
import { formatTokens } from "./saving.js";
import { ASKS_NOTE, LEARN_NOTE, WRITE_UP } from "./prompts.js";
import { Ask, jsonSchemaFor, Tick, WriteUp } from "./schemas.js";
import type { TeamDesk } from "./team.js";

/** What the session answers each time. One format for every call: another one would throw its cache away. */
export const OneReport = z.object({
  /** done: the change is made. ask: something important is missing, in questions. big: it needs your go-ahead first. stuck: it can't go on. */
  outcome: z.enum(["done", "ask", "big", "stuck"]),
  size: z.enum(SIZES),
  why: z.string(),
  /** Which of the always-checked topics it touches, in the words given, or none. */
  touches: z.array(z.string()),
  /** What it will do (ask, big) or did, in a few lines. */
  plan: z.string(),
  questions: z.array(z.string()),
  /** For big: its guess at the tokens. */
  estimateTokens: z.number().int().min(0),
  summary: z.string(),
  feature: z.boolean().default(false).describe("true when it adds something new that people will use, not a fix or a change to what's there."),
  filesChanged: z.array(z.string()),
  decisions: z.array(z.string()),
  /** Things the team should remember next time; saved to the shared brain. */
  lessons: z.array(z.string()),
  /** What only the person can check, for their checklist. */
  forPerson: z.array(z.string()).default([]),
  pages: z.array(z.string()).default([]).describe("The pages this change shows on, when it touches page files: up to 3 addresses in the running app, like /pricing, with a real id where one is needed. Empty otherwise."),
  ticks: z.array(Tick).default([]).describe("For a small ticket: an answer for each numbered point that says it's done. Empty otherwise."),
  asks: z.array(Ask).default([]).describe("With outcome done: each thing the ticket's own text asks for. Empty otherwise."),
  preview: z.string().default("").describe("Only when you are asked for made-up answers for a preview: that JSON. Empty otherwise."),
  commit: z.string().default("").describe("The commit message's body for the whole ticket so far, not only this answer: what changed and why, in a few lines. Leave out what was run and whether it's committed. Empty when no file changed."),
});
export type OneReport = z.infer<typeof OneReport>;
export const ONE_REPORT_SCHEMA = jsonSchemaFor(OneReport);
/** The same for a ticket made from a chat message, on every call of its session. */
export const OneChatReport = OneReport.extend(WriteUp.shape);
export const ONE_CHAT_REPORT_SCHEMA = jsonSchemaFor(OneChatReport);

/** The same tools on every call, for the same reason. */
export const ONE_TOOLS = ["Read", "Grep", "Glob", "Edit", "Write", "MultiEdit", "Bash"];

/** Whether this team's tickets run in one session: the PM has nobody to build for it, or it's on and everyone who builds is on the PM's Claude Code account. */
export function worksAsOne(recipe: Recipe, crew: Crew): boolean {
  const builders = [...crew.devs, ...crew.extras];
  return pmHasSubagents(crew) && (!builders.length || (!!recipe.saving?.oneSession && builders.every((m) => inPmSession(crew, m))));
}

/** The same for a whole recipe: PM mode is on and its team fits it. */
export function oneSessionFor(recipe: Recipe): boolean {
  const crew = crewOf(recipe);
  return !!crew && usesPm(recipe) && worksAsOne(recipe, crew);
}

/** Whose part a file is: the member whose job its path fits, else whoever is at work, else the first dev. */
export function partOwner(crew: Crew, file: string, now: TeamDesk | null): TeamDesk | null {
  const builders = [...crew.devs, ...crew.extras].map((m) => m.desk);
  return bestFit(builders, file)?.desk ?? now ?? builders[0] ?? null;
}

const TOPIC_FILES: Array<[topic: RegExp, file: RegExp]> = [
  [/log[- ]?in|auth|password/i, /auth(?!or)|log-?in|sign-?in|session|password|permission|jwt/i],
  [/pay/i, /pay(ment|out|pal)?s?\b|billing|invoice|checkout|stripe|subscription/i],
  [/delet/i, /delete|purge|destroy/i],
  [/database|migration|\bdb\b/i, /migrat|schema|\.sql$|prisma/i],
];

/** The always-checked topics a change touches by its files' names, so QA's check doesn't rest on the session's own word. */
export function topicsInFiles(files: readonly string[], topics: readonly string[]): string[] {
  return topics.filter((t) => TOPIC_FILES.some(([topic, file]) => topic.test(t) && files.some((f) => file.test(f))));
}

/** The first call: who the session is, the rules, and the ticket. */
export function onePrompt(o: {
  task: string;
  crew: Crew;
  settings: PmSettings;
  about: (name: string) => string | null;
  skills: Array<{ name: string; description: string; body: string }>;
  memory: string;
  forced: Size | null;
  limit: number;
  testCommand: string | null;
  appRunsTests: boolean;
  note: string | null;
  /** Your yes on the plan comes first, whatever the size. */
  planFirst?: boolean;
  /** The ticket is a chat message this session writes up. */
  writeUp?: boolean;
  /** Best quality: this is the first look, which builds only a small ticket. */
  look?: boolean;
  /** What this model never builds, said beside that rule. */
  never?: string;
}): string {
  const s = o.settings;
  const builders = [...o.crew.devs, ...o.crew.extras].map((m) => m.desk);
  const lines = [
    builders.length
      ? `You are the whole team of this AI office in one session. ${o.crew.pm.name} (project manager) reads the ticket and plans, then you do each builder's part yourself, the way that member would:`
      : `You are ${o.crew.pm.name}, the one agent of this AI office: you read the ticket, plan it and build it yourself.`,
    ...builders.map((d) => {
      const about = o.about(d.name)?.replace(/\s+/g, " ").trim();
      return `- ${d.name} (${d.title || "developer"})${about ? `: ${about.length > 200 ? `${about.slice(0, 199)}…` : about}` : ""}`;
    }),
    ...(o.crew.qa ? [`${o.crew.qa.desk.name} (${o.crew.qa.desk.title || "QA"}) checks the finished change in a session of their own.`] : []),
    "",
    "Work the ticket to the end now, on this branch. Nothing reaches the person's main code until they keep it.",
    ...(o.writeUp ? [`- ${WRITE_UP}`] : []),
    "- Read only the code the ticket needs, and don't read a file twice.",
    o.look
      ? LOOK_LINE
      : o.planFirst
      ? "- Change no file yet, whatever the size: the person wants to see your plan first. Answer with outcome big, its real size, your plan and a guess at the tokens, or with outcome ask and your questions when the ticket leaves out something the work can't go on without."
      : "- Stop before you change any file only when the ticket leaves out something the work can't go on without (outcome ask, with your questions), or when it's big (outcome big, with your plan and a guess at the tokens): then it waits for the person.",
    ...(o.never ? [o.never] : []),
    `- Sizes: small is a few lines in one or two files, normal is one feature or fix, big is several independent parts.${o.forced ? ` The person set this one to ${o.forced}.` : ""}`,
    `- touches: which of these it touches, if any: ${s.alwaysQa.join(", ") || "(none are listed)"}.`,
    o.testCommand
      ? o.appRunsTests
        ? `- The app runs \`${o.testCommand}\` on the branch when you finish, at no token cost. Run only the tests for what you changed, if any.`
        : `- Run the tests with \`${o.testCommand}\` before you finish.`
      : "- Add or update a test for new logic when the project has tests.",
    `- The limit is ${formatTokens(o.limit)} tokens${s.countBy === "cost" ? ", counted by price (one read again from the cache counts a twentieth)" : ""}.`,
    forPersonLine(),
    `- ticks: only when it's small, one for each numbered ${o.writeUp ? "check in your doneWhen" : "acceptance criterion"}: passed when you saw that it's met, failed when it isn't, with why in note, or person when it's for forPerson, with that line in note. Leave out one you can't tell.`,
    `- Before you answer done, check your change against the ticket and do what is missing. ${ASKS_NOTE}`,
    `- Put anything the team should remember next time in lessons. ${LEARN_NOTE}`,
    ...LEAN_LINES.map((l) => `- ${l}`),
  ];
  if (s.rules) lines.push("", ...rulesLines(s.rules));
  if (o.skills.length) {
    lines.push("", "<skills>", "The person gave the team these skills. Use one when the work fits it.");
    for (const k of o.skills) lines.push(`<skill name="${k.name}">`, ...(k.description ? [`When to use it: ${k.description}`] : []), k.body.trim(), "</skill>");
    lines.push("</skills>");
  }
  if (o.memory.trim()) lines.push("", "<memory>", o.memory.trim(), "</memory>");
  if (o.note) lines.push("", `From the person: ${o.note}`);
  lines.push("", "<ticket>", o.task, "</ticket>");
  return lines.join("\n");
}

/** Where a session leaves its sketches, in the ticket's copy. The app takes them out before anything else happens there. */
export const SKETCH_DIR = "ticket-sketches";

export const SKETCH_LINES = [
  "Before you build: the person wants to pick from sketches first. In this answer change no file of the project, whatever the lines above say.",
  `Look at the page as it is now and at the project's own colors and fonts. Then write 2 or 3 sketches of the page the ticket asks for, as ${SKETCH_DIR}/1.html, 2.html and 3.html.`,
  "Each is one plain HTML file of up to about 120 lines with its CSS inside: no script, no other file, no address on the web, and made-up names and numbers. It has to work at 375 and 1280 pixels wide. Make them really different in layout, and each true to the project's look.",
  "Then answer with outcome ask. Put in questions a short name for each sketch, in order, like Split screen. The person sees pictures of them, so nothing else is needed.",
].join("\n");

/** Any later call: the session has the ticket and the rules already. */
export function goOnPrompt(o: { planOk: boolean; size: Size | null; note: string | null; planFirst?: boolean }): string {
  return [
    `Go on with the ticket by the same rules.${o.planOk ? " The person approved your plan, so build it now." : o.planFirst ? " Change no file yet: answer with outcome big and your plan, which waits for the person." : ""}${o.size ? ` The person set this ticket's size to ${o.size}: do what fits that, and say in your summary what you left out.` : ""}`,
    ...(o.note ? [`From the person: ${o.note}`] : []),
  ].join("\n");
}
