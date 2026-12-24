import { AGENT_LABEL } from "./agents.js";
import type { OtherWork } from "./prompts.js";
import { forApp } from "./appwords.js";
import { join } from "node:path";
import type { Adapters, AgentAdapter } from "../adapters/types.js";
import { attachedFile, type Attached, AttachedError, saveAttached } from "./attached.js";
import { syncAgentFiles } from "./agentfiles.js";
import { Brain } from "./brain.js";
import { stripSource } from "./memory.js";
import { ConversationStore, renderContext, writeConversationNote, type Conversation, type Turn } from "./conversation.js";
import { checkOfficeReady, findOffice, mainOffice, officeDir, recipeForOffice } from "./offices.js";
import type { Recipe } from "./recipe.js";
import { routeSeen } from "./seers.js";
import { recipeForRoute, route, type Route } from "./router.js";
import { needAgents } from "./team.js";
import { Runner, STOPPED_REASON, type ResumeOptions } from "./runner.js";
import { lean } from "./saving.js";
import { oneSessionFor } from "./onesession.js";
import type { AgentName, Finding } from "./schemas.js";
import { RunStore, STATE_DIR, type RunEvent, type RunState } from "./store.js";
import { testsToRun } from "./qa.js";
import { ticketLabel, TicketStore } from "./tickets.js";
import { UsageStore } from "./usage.js";

export interface ChatOptions {
  repoDir: string;
  recipe: Recipe;
  adapters: Adapters;
  /** Continue this conversation; leave out to start a new one. */
  conversation?: string | null;
  onEvent?: (event: RunEvent) => void;
  /** Called once the router has decided and the person's message is saved. */
  onRoute?: (info: { conversation: Conversation; route: Route }) => void;
  /** Stops the work: the agents' programs end and the run pauses, so "go on" picks it up. */
  signal?: AbortSignal;
  /** Send the message to this office: only its members take part. Leave out for the main office. */
  office?: string | null;
  now?: () => Date;
  /** Where to look for the person's own skills. Defaults to the home folder. */
  home?: string;
  /** Pictures that came with the message, checked. */
  pictures?: Attached[];
  /** What the project's other offices are doing right now, for the run's prompts. */
  others?: (run: string) => Promise<OtherWork[]>;
}

export interface ChatResult {
  conversation: Conversation;
  /** null when the message only saved something to memory. */
  route: Route | null;
  reply: Turn;
  state: RunState | null;
}

/**
 * "remember that ..." saves a lesson to the shared memory without starting any work; "make it a rule
 * that ..." or /rule saves a rule; "forget that" or /forget takes back the newest memory change.
 * A question like "remember that bug we fixed?" is still a question.
 */
export function rememberRequest(message: string): { kind: "lesson" | "rule" | "forget"; text: string } | null {
  const t = message.trim();
  if (t.endsWith("?")) return null;
  if (/^(?:please\s+)?(?:\/forget|forget (?:that|it|the last (?:lesson|rule|note|thing)(?: you saved)?)|undo (?:that|the last) (?:lesson|rule|memory|note))[.!]*$/i.test(t)) {
    return { kind: "forget", text: "" };
  }
  const rule = /^(?:please\s+)?(?:\/rule\s+|(?:make it|add) a rule (?:that|to)\s+|remember (?:this )?as a rule(?: that)?[:,]?\s+)([\s\S]+)$/i.exec(t);
  if (rule) return { kind: "rule", text: tidy(rule[1]!) };
  const lesson = /^(?:please\s+)?(?:\/remember\s+|(?:always\s+)?remember(?: that)?[:,]\s*|(?:always\s+)?remember that\s+|note (?:for later )?that\s+|keep in mind(?: that)?[:,]?\s+)([\s\S]+)$/i.exec(t);
  if (lesson) return { kind: "lesson", text: tidy(lesson[1]!) };
  return null;
}

/** Claude Code keeps a plan's session in its cache for an hour; a little less leaves time to answer. */
const SESSION_CACHE_MS = 55 * 60_000;

const APPROVE_WORDS = new Set(
  "yes yep yeah yup ok okay sure fine approve approved approving go ahead on and now then do it looks good great perfect lgtm build proceed please thanks thank you sounds".split(" "),
);

/** "yes", "approve", "looks good, go ahead": an answer to a waiting plan that approves it, with nothing to change. */
export function approvesPlan(message: string): boolean {
  const words = message
    .toLowerCase()
    .replace(/make (?:the )?changes?|start building|go for it|ship it/g, " ")
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  return words.length > 0 && words.length <= 12 && words.every((w) => APPROVE_WORDS.has(w)) && !/^(?:on|it|please|thanks|thank|you)$/.test(words.join(" "));
}

const THANKS = String.raw`(?:many )?(?:thanks|thank (?:you|u)|thx|tnx|ty|tysm|salamat)(?: (?:a lot|so much|very much|again|po|team|all|claude|codex))?`;
const GOOD = "(?:good|great|nice|perfect|fine|awesome|amazing|excellent)";
const HAPPY = String.raw`ok(?:ay)?|cool|lgtm|[👍👌]|(?:(?:it|this|that|all) )?(?:(?:looks?|sounds?|is) )?(?:all |very |so |really )?${GOOD}(?: to me| now)?|(?:good|great|nice|well) (?:job|work|one|done)|(?:i )?(?:love|like) it|(?:(?:yes|yep|yeah) )?keep (?:it|this|that|them|the changes?)|approved?`;
const ONLY_THANKS = new RegExp(`^(?:ok(?:ay)? )?${THANKS}$`, "u");
const ONLY_REPLY = new RegExp(`^(?:${THANKS}|${HAPPY})(?: (?:and )?(?:${THANKS}|${HAPPY}))*$`, "u");
const ONLY_UNDO = /^(?:(?:no|ok|okay|please|pls|(?:can|could) you) )*(?:undo|revert)(?: (?:it|that|this|(?:the|that|this) (?:last )?(?:change|ticket|one)))?(?: (?:please|pls|thanks))?$/;

/**
 * A message that is nothing but a short reply, so no AI has to read it: a thank you, being happy with the work, or
 * "undo that". null for everything else, also when it might ask for something.
 */
export function smallReply(message: string): "thanks" | "fine" | "undo" | null {
  if (message.length > 80 || /[\n/@]/.test(message)) return null;
  const t = message.toLowerCase().replace(/[\s,.!🙏🎉😊🙂😀\uFE0F]+/gu, " ").replace(/([👍👌])/gu, " $1 ").replace(/ +/g, " ").trim();
  if (ONLY_UNDO.test(t.replace(/ ?\?$/, ""))) return "undo";
  return ONLY_THANKS.test(t) ? "thanks" : ONLY_REPLY.test(t) ? "fine" : null;
}

function tidy(text: string): string {
  const t = text.trim().replace(/\s+/g, " ");
  return t ? t[0]!.toUpperCase() + t.slice(1) : t;
}

export const CONTINUE = /^(?:ok(?:ay)?,?\s+)?(?:go on|continue|keep going|resume|try again|carry on|pick it up)\b[.!]*$/i;

const NAME = AGENT_LABEL;

/** What the person reads back: the work's own answer, plus the check from the other agent when there was one. */
function replyText(r: Route, state: RunState, events: RunEvent[]): string {
  const finished = events.filter((e): e is Extract<RunEvent, { type: "step.finished" }> => e.type === "step.finished");
  const work = finished.filter((e) => e.role !== "review");
  const reviews = finished.filter((e) => e.role === "review");
  const lastWork = work[work.length - 1];
  const lastReview = reviews[reviews.length - 1];
  const parts: string[] = [];

  if (state.status === "paused" && state.approval) {
    const plan = state.approval.plan.trim();
    return [
      lastWork?.summary.trim() ?? "",
      `Here's the plan:\n\n${plan.length > 6000 ? plan.slice(0, 6000) + "\n\n…(the full plan is saved with the run)" : plan}`,
      "Nothing has changed in your files yet. Say yes to approve it, or tell me what to change.",
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  if (lastWork) parts.push(lastWork.summary.trim());
  if (r.kind === "big" && state.baton.plan && !lastWork?.summary.includes(state.baton.plan.slice(0, 40))) {
    parts.push(`The plan is saved with the run (${state.id}).`);
  }
  if (state.baton.filesChanged.length && r.kind !== "question") {
    const files = state.baton.filesChanged.slice(0, 8).map((f) => `\`${f}\``).join(", ");
    parts.push(`Files changed: ${files}${state.baton.filesChanged.length > 8 ? ` and ${state.baton.filesChanged.length - 8} more` : ""}.`);
  }
  if (state.worktree) parts.push(`The changes are on the branch \`${state.worktree.branch}\`.`);
  if (lastReview) {
    const blocking = state.baton.openFindings.filter((f: Finding) => f.severity === "blocking");
    parts.push(
      blocking.length
        ? `${lastReview.name ?? NAME[lastReview.agent]} checked it and still sees ${blocking.length} problem${blocking.length === 1 ? "" : "s"}: ${blocking.map((f) => f.note).join("; ")}`
        : `${lastReview.name ?? NAME[lastReview.agent]} checked it: ${lastReview.summary.trim()}`,
    );
  }
  const yours = [...testsToRun(state.qa), ...(state.checklist ?? [])];
  if (yours.length && state.status === "done") parts.push(`Only you can check this:\n${yours.map((c) => `- ${c}`).join("\n")}`);
  if (state.status !== "done") {
    const why = forApp(state.reason ?? state.status).replace(/\.$/, "");
    parts.push(
      state.reason === STOPPED_REASON
        ? `Stopped, as you asked. Say "go on" when you want me to pick it back up.`
        : state.status === "paused"
        ? `I had to stop: ${why}. Say "go on" later and I'll pick it up.`
        : `This didn't finish: ${why}.`,
    );
  }
  return parts.filter(Boolean).join("\n\n") || "I couldn't get an answer this time.";
}

/**
 * The run this message goes on with, if any: "go on" after a reply that didn't finish picks that run back up,
 * and while a plan waits for your answer, a yes approves it and anything else is what to change.
 */
export async function runToResume(conversation: Conversation, text: string, repoDir: string): Promise<{ last: Turn; run: string; answer: ResumeOptions | null } | null> {
  const last = [...conversation.turns].reverse().find((t) => t.from === "ai");
  if (!last?.run || !last.status || last.status === "done") return null;
  const waiting = last.status === "paused" ? await new RunStore(repoDir).load(last.run).catch(() => null) : null;
  const answer: ResumeOptions | null = waiting?.status === "paused" && waiting.approval ? (approvesPlan(text) ? { approve: true } : { feedback: text }) : null;
  return answer || CONTINUE.test(text) ? { last, run: last.run, answer } : null;
}

/** Keep a message that became a ticket, or was added to one, in its conversation. The ticket itself says how it goes. */
export async function saveTicketTurn(repoDir: string, recipe: Recipe, conversation: Conversation, text: string, ticket: string, reply: string, pictures: string[] = [], aside = false, now = new Date()): Promise<void> {
  const at = now.toISOString();
  await new ConversationStore(repoDir).add(conversation, [{ at, from: "you", text, ...(pictures.length ? { pictures } : {}) }, { at, from: "ai", text: reply, kind: "change", ticket, ...(aside ? { aside } : {}) }]);
  await writeConversationNote(new Brain(repoDir, recipe.brain), conversation).catch(() => undefined);
}

/** The conversation as an agent reads it: a turn about a ticket says how that ticket stands now. */
export async function chatContext(repoDir: string, c: Conversation, maxTurns: number, pictures = false): Promise<string> {
  const store = new TicketStore(repoDir);
  const turns = await Promise.all(
    c.turns.slice(maxTurns > 0 ? -maxTurns : c.turns.length).map(async (t) => {
      const k = t.ticket ? await store.get(t.ticket) : null;
      // A follow-up may be about a picture from before, so whoever answers knows where it is.
      const shown = pictures && !k ? (await Promise.all((t.pictures ?? []).map((x) => attachedFile(repoDir, x)))).filter(Boolean) : [];
      if (shown.length) return { ...t, text: `${t.text}\n(Pictures with this message, to open only if you need them: ${shown.join(", ")})` };
      return k ? { ...t, text: `Ticket ${k.id}, ${k.title}: ${ticketLabel(k)}.${k.summary ? ` ${k.summary}` : ""}` } : t;
    }),
  );
  return renderContext({ ...c, turns }, maxTurns);
}

/**
 * One message in the one-AI chat: route it to Claude or Codex, run it with the
 * conversation and the shared memory, and add the answer to the conversation.
 */
export async function chatTurn(message: string, opts: ChatOptions): Promise<ChatResult> {
  const now = opts.now ?? (() => new Date());
  const text = message.trim();
  if (!text) throw new Error("Say something first.");
  const store = new ConversationStore(opts.repoDir);
  const conversation = opts.conversation ? await store.load(opts.conversation) : store.create(text, now());

  const remember = rememberRequest(text);
  if (remember && opts.pictures?.length) throw new AttachedError("The shared memory keeps words only. Take the pictures off, or say what to remember in words.");
  if (remember && (remember.text || remember.kind === "forget")) {
    const brain = new Brain(opts.repoDir, opts.recipe.brain);
    let answer: string;
    let changed = false;
    if (remember.kind === "forget") {
      const last = (await brain.history(200)).find((c) => c.canUndo && c.undoOf == null);
      if (!last) answer = "There's nothing in the memory's history to take back.";
      else {
        try {
          await brain.undo(last.id, "you");
          changed = true;
          answer = `Took back the newest memory change: ${last.what}. The rest of the memory is as it was.`;
        } catch (err) {
          answer = (err as Error).message;
        }
      }
    } else {
      const saved = await brain.remember(remember.kind, remember.text, "you", now());
      changed = saved.length > 0;
      const where = remember.kind === "rule" ? "a rule" : "a lesson";
      if (!saved.length) answer = `That's already in the shared memory.`;
      else {
        answer = `Saved to the shared memory as ${where}: "${saved[0]}". Every agent reads it before every step.`;
        const clash = (await brain.disagreements()).find((d) => d.yes.text.includes(saved[0]!) || d.no.text.includes(saved[0]!));
        if (clash) {
          const other = clash.yes.text.includes(saved[0]!) ? clash.no : clash.yes;
          answer += ` It may disagree with "${stripSource(other.text)}" in ${other.file.replace(/\.md$/, "")}, so you can edit either one on the Memory page, or say "forget that" to take this one back.`;
        }
      }
    }
    if (changed && opts.recipe.brain.agentFiles) await syncAgentFiles(opts.repoDir, brain).catch(() => undefined);
    conversation.turns.push({ at: now().toISOString(), from: "you", text });
    const reply: Turn = {
      at: now().toISOString(),
      from: "ai",
      text: answer,
      kind: "memory",
      status: "done",
    };
    conversation.turns.push(reply);
    conversation.updatedAt = reply.at;
    await store.save(conversation);
    await writeConversationNote(brain, conversation).catch(() => undefined);
    return { conversation, route: null, reply, state: null };
  }

  // "remember that ..." works with only the brain; everything else needs an agent to do it.
  needAgents(opts.recipe);
  // With offices, the message is routed among that office's members only.
  const teamRecipe = opts.office || opts.recipe.offices.length ? recipeForOffice(opts.recipe, opts.office) : opts.recipe;
  const limits = await new UsageStore(join(opts.repoDir, STATE_DIR)).load();
  const resuming = await runToResume(conversation, text, opts.repoDir);
  // A simple office with nobody in it can't take any message; resuming a run skips the office checks.
  if (!resuming) checkOfficeReady(teamRecipe, "anyone");
  const r: Route = resuming
    ? {
        kind: resuming.last.kind === "memory" || !resuming.last.kind ? "change" : resuming.last.kind,
        agent: resuming.last.agent ?? "claude",
        reviewer: resuming.last.reviewer ?? null,
        name: resuming.last.name ?? null,
        reviewerName: resuming.last.reviewerName ?? null,
        text,
        reason: resuming.answer ? (resuming.answer.approve ? "you approved the plan" : "redoing the plan with your changes") : "picking up where it stopped",
      }
    : (opts.pictures?.length ? routeSeen : route)(text, teamRecipe, { limits, now: now() });
  // A question needs only someone who answers; a change or a bigger task needs someone in the office who does the work.
  if (!resuming && r.kind !== "question") checkOfficeReady(teamRecipe);
  if (!r.text) throw new Error("Say what you'd like after the @name or /command.");

  // The agent sees the conversation before this message; the message itself is the task.
  const context = await chatContext(opts.repoDir, conversation, lean(opts.recipe).chat.history, true);
  const pictures = await saveAttached(opts.repoDir, conversation.id, opts.pictures ?? []);
  await store.add(conversation, [{ at: now().toISOString(), from: "you", text, ...(pictures.length ? { pictures } : {}) }]);
  opts.onRoute?.({ conversation, route: r });

  // A follow-up question goes on in the session that answered the last one: that costs a twentieth of reading it all again.
  const before = conversation.turns.at(-2);
  const goesOn =
    !resuming && r.kind === "question" && opts.recipe.saving?.oneSession && before?.kind === "question" && before.status === "done" && before.agent === r.agent && (before.name ?? null) === (r.name ?? null) && now().getTime() - Date.parse(before.at) < SESSION_CACHE_MS
      ? before.session
      : undefined;

  const events: RunEvent[] = [];
  const runner = new Runner({
    repoDir: opts.repoDir,
    adapters: opts.adapters,
    now,
    ...(opts.home ? { home: opts.home } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
    ...(opts.others ? { others: opts.others } : {}),
    onEvent: (e) => {
      events.push(e);
      opts.onEvent?.(e);
    },
  });
  // Without an office named, a recipe that has offices records the main one, as startInOffice does.
  const office = opts.office ? findOffice(opts.recipe, opts.office) : opts.recipe.offices.length ? mainOffice(opts.recipe) : null;
  const simple = office?.flow === "simple";
  // A simple office works in its own folder, with no branch of its own.
  const routed = async () => {
    const copy = recipeForRoute(teamRecipe, r);
    if (simple) copy.phases = copy.phases.map((p) => ({ ...p, worktree: false }));
    return copy;
  };
  const where = async () => (office ? { office: office.id, workDir: simple ? await officeDir(opts.repoDir, office.id) : null } : {});
  const files = (await Promise.all(pictures.map((x) => attachedFile(opts.repoDir, x)))).filter((f): f is string => !!f);
  const state = resuming ? await runner.resume(resuming.run, { ...resuming.answer, ...(files.length ? { pictures: files } : {}) }) : await runner.start(r.text, await routed(), {
    conversation: context,
    routed: r.kind !== "big",
    ...(files.length ? { pictures: files } : {}),
    ...(goesOn ? { session: goesOn } : {}),
    // Bigger work is one ticket for the one session, not a plan, a build and their reviews in sessions of their own.
    ...(r.kind === "big" && !simple && oneSessionFor(teamRecipe) ? { pm: { size: null } } : {}),
    ...(await where()),
  });

  // If a limit moved the work mid-way, credit whoever actually wrote the answer.
  const authors = events.filter((e) => e.type === "step.finished" && e.role !== "review") as Array<Extract<RunEvent, { type: "step.finished" }>>;
  const author = authors[authors.length - 1];
  const agent = author?.agent ?? r.agent;
  const reviewed = events.filter((e) => e.type === "step.finished" && e.role === "review") as Array<Extract<RunEvent, { type: "step.finished" }>>;
  const checker = reviewed[reviewed.length - 1];
  const reply: Turn = {
    at: now().toISOString(),
    from: "ai",
    text: replyText(r, state, events),
    agent,
    reviewer: checker?.agent ?? null,
    ...(r.name ? { name: author?.name ?? r.name, reviewerName: checker?.name ?? null } : {}),
    kind: r.kind,
    run: state.id,
    reason: r.reason,
    status: state.status,
    ...(state.status === "paused" && state.approval ? { waits: "plan" as const } : {}),
    ...(r.kind === "question" && opts.recipe.saving?.oneSession && Object.keys(state.sessions).length ? { session: { ids: state.sessions, ...(state.sessionUsd ? { usd: state.sessionUsd } : {}), ...(state.sessionUse ? { use: state.sessionUse } : {}) } } : {}),
  };
  await store.add(conversation, [reply]);
  await writeConversationNote(new Brain(opts.repoDir, opts.recipe.brain), conversation).catch(() => undefined);
  return { conversation, route: r, reply, state };
}
