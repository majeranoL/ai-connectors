import { join } from "node:path";
import type { AgentAdapter } from "../adapters/types.js";
import { Brain } from "./brain.js";
import { ConversationStore, renderContext, writeConversationNote, type Conversation, type Turn } from "./conversation.js";
import type { Recipe } from "./recipe.js";
import { recipeForRoute, route, type Route } from "./router.js";
import { Runner } from "./runner.js";
import type { AgentName, Finding } from "./schemas.js";
import { STATE_DIR, type RunEvent, type RunState } from "./store.js";
import { UsageStore } from "./usage.js";

export interface ChatOptions {
  repoDir: string;
  recipe: Recipe;
  adapters: Record<AgentName, AgentAdapter>;
  /** Continue this conversation; leave out to start a new one. */
  conversation?: string | null;
  onEvent?: (event: RunEvent) => void;
  /** Called once the router has decided and the person's message is saved. */
  onRoute?: (info: { conversation: Conversation; route: Route }) => void;
  now?: () => Date;
}

export interface ChatResult {
  conversation: Conversation;
  route: Route;
  reply: Turn;
  state: RunState;
}

const CONTINUE = /^(?:ok(?:ay)?,?\s+)?(?:go on|continue|keep going|resume|try again|carry on|pick it up)\b[.!]*$/i;

const NAME: Record<AgentName, string> = { claude: "Claude", codex: "Codex" };

/** What the person reads back: the work's own answer, plus the check from the other agent when there was one. */
function replyText(r: Route, state: RunState, events: RunEvent[]): string {
  const finished = events.filter((e): e is Extract<RunEvent, { type: "step.finished" }> => e.type === "step.finished");
  const work = finished.filter((e) => e.role !== "review");
  const reviews = finished.filter((e) => e.role === "review");
  const lastWork = work[work.length - 1];
  const lastReview = reviews[reviews.length - 1];
  const parts: string[] = [];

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
        ? `${NAME[lastReview.agent]} checked it and still sees ${blocking.length} problem${blocking.length === 1 ? "" : "s"}: ${blocking.map((f) => f.note).join("; ")}`
        : `${NAME[lastReview.agent]} checked it: ${lastReview.summary.trim()}`,
    );
  }
  if (state.status !== "done") {
    const why = state.reason ?? state.status;
    parts.push(
      state.status === "paused"
        ? `I had to stop: ${why}. Say "go on" later and I'll pick it up.`
        : `This didn't finish (${state.status}): ${why}.`,
    );
  }
  return parts.filter(Boolean).join("\n\n") || "I couldn't get an answer this time.";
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

  const limits = await new UsageStore(join(opts.repoDir, STATE_DIR)).load();
  // "go on" after a reply that didn't finish picks that run back up.
  const last = [...conversation.turns].reverse().find((t) => t.from === "ai");
  const resuming = !!last?.run && !!last.status && last.status !== "done" && CONTINUE.test(text);
  const r: Route = resuming
    ? { kind: last!.kind ?? "change", agent: last!.agent ?? "claude", reviewer: last!.reviewer ?? null, text, reason: "picking up where it stopped" }
    : route(text, opts.recipe, { limits, now: now() });
  if (!r.text) throw new Error("Say what you'd like after the @name or /command.");

  // The agent sees the conversation before this message; the message itself is the task.
  const context = renderContext(conversation, opts.recipe.chat.history);
  conversation.turns.push({ at: now().toISOString(), from: "you", text });
  conversation.updatedAt = now().toISOString();
  await store.save(conversation);
  opts.onRoute?.({ conversation, route: r });

  const events: RunEvent[] = [];
  const runner = new Runner({
    repoDir: opts.repoDir,
    adapters: opts.adapters,
    now,
    onEvent: (e) => {
      events.push(e);
      opts.onEvent?.(e);
    },
  });
  const state = resuming ? await runner.resume(last!.run!) : await runner.start(r.text, recipeForRoute(opts.recipe, r), { conversation: context });

  // If a limit moved the work mid-way, credit whoever actually wrote the answer.
  const authors = events.filter((e) => e.type === "step.finished" && e.role !== "review") as Array<Extract<RunEvent, { type: "step.finished" }>>;
  const agent = authors[authors.length - 1]?.agent ?? r.agent;
  const reviewed = events.filter((e) => e.type === "step.finished" && e.role === "review") as Array<Extract<RunEvent, { type: "step.finished" }>>;
  const reply: Turn = {
    at: now().toISOString(),
    from: "ai",
    text: replyText(r, state, events),
    agent,
    reviewer: reviewed[reviewed.length - 1]?.agent ?? null,
    kind: r.kind,
    run: state.id,
    reason: r.reason,
    status: state.status,
  };
  conversation.turns.push(reply);
  conversation.updatedAt = reply.at;
  await store.save(conversation);
  await writeConversationNote(new Brain(opts.repoDir, opts.recipe.brain), conversation).catch(() => undefined);
  return { conversation, route: r, reply, state };
}
