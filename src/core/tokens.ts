/**
 * What a call to an agent used, by kind of token, and what that weighs.
 *
 * Kinds differ a lot in price: a re-read from Claude's cache costs a twentieth of a fresh token, and
 * output five times one. Claude plans say long conversations, big models and high effort use more of the
 * limit but not how each token counts, so the weight goes by Anthropic's list prices of December 2026.
 */
export interface TokenUse {
  /** Read for the first time. */
  fresh: number;
  /** Saved to the cache that lasts five minutes, and to the one that lasts an hour. */
  saved5m: number;
  saved1h: number;
  /** Read again from the cache. */
  read: number;
  output: number;
  /** All of it, weighed by price: 1 is one fresh token on Sonnet. */
  weighted: number;
  /** Answers the model gave in the main session: each one sends the whole conversation again. */
  turns: number;
  /** What the first of them read: what this call started with. */
  start: number;
}

export interface ApiUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number } | null;
}

type Kinds = Pick<TokenUse, "fresh" | "saved5m" | "saved1h" | "read" | "output">;

export const noUse = (): TokenUse => ({ fresh: 0, saved5m: 0, saved1h: 0, read: 0, output: 0, weighted: 0, turns: 0, start: 0 });

/** Input price against Sonnet's. A model this doesn't know, like a provider's own, counts as Sonnet. */
export function modelWeight(model: string | null | undefined): number {
  const m = model ?? "";
  return /fable/i.test(m) ? 4 : /opus/i.test(m) ? 2 : /haiku/i.test(m) ? 0.05 : 1;
}

export function weigh(k: Kinds, model: string | null | undefined): number {
  return modelWeight(model) * (k.fresh + 1.25 * k.saved5m + 2 * k.saved1h + 0.05 * k.read + 5 * k.output);
}

export const totalOf = (k: Kinds): number => k.fresh + k.saved5m + k.saved1h + k.read + k.output;

/** What it comes to when a token limit counts it: every token the same, or each by its price. */
export const countOf = (u: TokenUse, by: "tokens" | "cost"): number => (by === "cost" ? Math.round(u.weighted) : totalOf(u));

/** The API's usage by kind. When it doesn't say how long a cache lasts, sub (a subagent) says five minutes, as on a plan. */
export function kindsOf(u: ApiUsage, sub = false): Kinds {
  const saved = u.cache_creation_input_tokens ?? 0;
  const split = u.cache_creation;
  const saved1h = split?.ephemeral_1h_input_tokens ?? (split || sub ? 0 : saved);
  return { fresh: u.input_tokens ?? 0, saved5m: Math.max(0, saved - saved1h), saved1h, read: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 };
}

export function addUse(a: TokenUse, b: TokenUse): TokenUse {
  return {
    fresh: a.fresh + b.fresh,
    saved5m: a.saved5m + b.saved5m,
    saved1h: a.saved1h + b.saved1h,
    read: a.read + b.read,
    output: a.output + b.output,
    weighted: a.weighted + b.weighted,
    turns: a.turns + b.turns,
    start: a.start || b.start,
  };
}

/**
 * What a call used, when its CLI may have said the whole session's total instead, earlier calls included.
 * shortcut: a call's own count that is above everything before it in every kind reads as a total, so it counts low.
 */
export function sinceLast(said: TokenUse, before: TokenUse | undefined): { use: TokenUse; total: TokenUse } {
  if (!before) return { use: said, total: said };
  if (said.fresh < before.fresh || said.read < before.read || said.output <= before.output) return { use: said, total: addUse(before, said) };
  const k = { fresh: said.fresh - before.fresh, saved5m: 0, saved1h: 0, read: said.read - before.read, output: said.output - before.output };
  return { use: { ...k, weighted: said.weighted - before.weighted, turns: said.turns, start: k.fresh + k.read }, total: said };
}

interface StreamMessage {
  type?: string;
  parent_tool_use_id?: string | null;
  message?: { id?: string; model?: string; usage?: ApiUsage };
}

/** Counts Claude Code's stream-json messages as they come, the session's own and its subagents' apart. */
export class TokenCounter {
  main = noUse();
  subs = noUse();
  /** The model the session itself runs. */
  model: string | null = null;
  private readonly seen = new Set<string>();

  /**
   * Returns what this message added, or null for one that adds nothing. Claude Code repeats a message's usage
   * on every block of it, so each message counts once.
   * shortcut: a streamed message's output is the count when it began. The result corrects the session's own; a
   * subagent's stays low, since the result only gives it for the whole session.
   */
  feed(m: StreamMessage): TokenUse | null {
    const msg = m.message;
    if (m.type !== "assistant" || !msg?.usage || (msg.id && this.seen.has(msg.id))) return null;
    if (msg.id) this.seen.add(msg.id);
    const sub = !!m.parent_tool_use_id;
    const k = kindsOf(msg.usage, sub);
    const added: TokenUse = { ...k, weighted: weigh(k, msg.model), turns: sub ? 0 : 1, start: sub ? 0 : totalOf(k) - k.output };
    if (sub) this.subs = addUse(this.subs, added);
    else {
      this.model ??= msg.model ?? null;
      this.main = addUse(this.main, added);
    }
    return added;
  }

  /** The whole call, with the session's own totals from the result message, which has the real output count. */
  total(result?: { usage?: ApiUsage | undefined; num_turns?: number | undefined }): TokenUse {
    if (!result?.usage) return addUse(this.main, this.subs);
    const k = kindsOf(result.usage);
    const main: TokenUse = { ...k, weighted: weigh(k, this.model), turns: this.main.turns || (result.num_turns ?? 0), start: this.main.start };
    return addUse(main, this.subs);
  }
}
