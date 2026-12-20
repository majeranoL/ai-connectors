// A provider's OpenAI-style chat API (DeepSeek, Kimi, MiMo, OpenRouter, Ollama or any other service that
// speaks it) as a text-only agent: it plans, reviews and answers, but opens no files and edits nothing.
// The runner puts what it needs to see, like a build's diff, in the prompt. Keys come from an environment
// variable and are only ever sent to the provider's own address.
import type { AgentName } from "../core/schemas.js";
import { authHeaders, keyHint, providerKey, type Provider } from "../core/providers.js";
import { resolveModel, resolveEffort } from "../core/models.js";
import {
  extractJson,
  looksLikeLimit,
  retryAfterMs,
  type AgentAdapter,
  type AgentCheck,
  type Capabilities,
  type StepOutcome,
  type StepRequest,
} from "./types.js";

/** Price per million tokens in US dollars. */
export interface TokenPrice {
  inputPerM: number;
  outputPerM: number;
  cachedInputPerM?: number | undefined;
}

export interface CustomApiSettings {
  model?: string | null | undefined;
  timeoutMinutes?: number | undefined;
  price?: TokenPrice | undefined;
}

export interface CustomApiOptions {
  /** The agent's id, like ds-flash. */
  id: AgentName;
  provider: Provider;
  settings?: CustomApiSettings;
  label?: string;
  /** For tests: a stand-in for fetch. */
  fetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}

/** The cost of a step from token counts and a price, or undefined without a price. */
export function costFromPrice(price: TokenPrice | undefined, input: number, output: number, cached = 0): number | undefined {
  if (!price) return undefined;
  const cachedRate = price.cachedInputPerM ?? price.inputPerM;
  const fresh = Math.max(0, input - cached);
  return (fresh * price.inputPerM + cached * cachedRate + output * price.outputPerM) / 1_000_000;
}

const SYSTEM =
  "You are one member of a team of AI agents that works on a software project through ai-connectors. " +
  "You can't open files or run commands: work only from what the message gives you, and say what you couldn't check. " +
  "Answer with one JSON object and nothing else.";

interface ChatResponse {
  choices?: Array<{ message?: { content?: string | null }; finish_reason?: string | null }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_cache_hit_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
  error?: { message?: string } | string;
}

/** Cut a provider's error text to a readable size, without anything that looks like a key. */
function shortError(text: string, key: string | null): string {
  let t = text.replace(/\s+/g, " ").trim();
  if (key) t = t.split(key).join("[key]");
  return t.length > 300 ? `${t.slice(0, 300)}...` : t;
}

function errorText(body: string): string {
  try {
    const j = JSON.parse(body) as ChatResponse;
    if (typeof j.error === "string") return j.error;
    if (j.error?.message) return j.error.message;
  } catch {
    // not JSON
  }
  return body;
}

export class CustomApiAdapter implements AgentAdapter {
  readonly name: AgentName;
  readonly type = "custom-api" as const;
  readonly label: string;
  readonly capabilities: Capabilities;
  private readonly provider: Provider;
  private readonly settings: CustomApiSettings;
  private readonly fetchFn: typeof fetch;
  private readonly env: NodeJS.ProcessEnv;

  constructor(opts: CustomApiOptions) {
    this.name = opts.id;
    this.provider = opts.provider;
    this.settings = opts.settings ?? {};
    this.label = opts.label ?? opts.provider.label;
    this.fetchFn = opts.fetch ?? fetch;
    this.env = opts.env ?? process.env;
    this.capabilities = {
      readRepo: false,
      editFiles: false,
      runCommands: false,
      schema: opts.provider.json === "schema" ? "native" : "prompted",
      sessions: "none",
      subagents: false,
      billing: opts.provider.local ? "free" : "metered",
    };
  }

  private keyProblem(): string | null {
    if (!this.provider.apiKeyEnv || providerKey(this.provider, this.env)) return null;
    return `${this.label} needs its key. ${keyHint(this.provider)}.`;
  }

  private model(req: StepRequest): string | null {
    return resolveModel(this.name, req.model ?? this.settings.model) ?? this.provider.models[0] ?? null;
  }

  /** The request body for one step, in the provider's JSON mode. */
  buildBody(req: StepRequest): Record<string, unknown> {
    const mode = this.provider.json;
    const schemaText = JSON.stringify(req.schema);
    const ask =
      mode === "schema"
        ? "Answer with one JSON object that matches the format you were given."
        : `Answer with one JSON object, and nothing else, that matches this JSON Schema:\n${schemaText}`;
    const body: Record<string, unknown> = {
      model: this.model(req),
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `${req.prompt}\n\n${ask}` },
      ],
      stream: false,
    };
    if (mode === "schema") body.response_format = { type: "json_schema", json_schema: { name: "answer", schema: req.schema, strict: true } };
    if (mode === "object") body.response_format = { type: "json_object" };
    const effort = resolveEffort(req.model ?? this.settings.model);
    if (effort) body.reasoning_effort = effort;
    return body;
  }

  async run(req: StepRequest): Promise<StepOutcome> {
    if (req.access === "write") {
      return { kind: "error", message: `${this.label} works through its API, which can't edit files. Give build steps to Claude Code or Codex.` };
    }
    const missing = this.keyProblem();
    if (missing) return { kind: "error", message: missing };
    const body = this.buildBody(req);
    if (!body.model) return { kind: "error", message: `Say which ${this.label} model to use: set model for ${this.name} in ai-connectors.yaml.` };
    const key = providerKey(this.provider, this.env);
    const timeoutMs = (this.settings.timeoutMinutes ?? 30) * 60_000;
    const signals = [AbortSignal.timeout(timeoutMs), ...(req.signal ? [req.signal] : [])];
    let res: Response;
    try {
      res = await this.fetchFn(`${this.provider.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(this.provider, key) },
        body: JSON.stringify(body),
        signal: AbortSignal.any(signals),
      });
    } catch (err) {
      if (req.signal?.aborted) return { kind: "error", message: "Stopped." };
      const e = err as Error;
      if (e.name === "TimeoutError") return { kind: "error", message: `${this.label} took too long and was stopped.` };
      // A dropped connection or a name lookup that failed for a moment: worth another try.
      return { kind: "error", message: `Could not reach ${this.label} at ${this.provider.baseUrl}: ${shortError(e.message, key)}`, transient: true };
    }
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      const said = shortError(errorText(text), key);
      if (res.status === 401 || res.status === 403) {
        return { kind: "error", message: `${this.label} turned the key down (${res.status}). Check the key saved in the app, or in ${this.provider.apiKeyEnv ?? "its environment variable"}.${said ? ` ${this.label} said: ${said}` : ""}` };
      }
      // Out of money or quota is a limit: the run moves to someone else or waits. A plain 429 is
      // "too many requests right now" (DeepSeek, Kimi and others send it for a busy minute), which
      // passes in seconds, so the runner waits and asks again.
      const outOfCredit = /insufficient|balance|credit|quota|billing|payment|exceeded_current_quota/i.test(said);
      if (res.status === 402 || outOfCredit) {
        return { kind: "limit", message: `${this.label} is out of usage or credit (${res.status}).${said ? ` ${said}` : ""}` };
      }
      if (res.status === 429 || res.status === 408 || res.status >= 500) {
        const wait = retryAfterMs(res.headers?.get?.("retry-after"));
        const why = res.status === 429 ? "is busy right now" : res.status === 408 ? "timed out" : "had a problem on its side";
        return {
          kind: "error",
          message: `${this.label} ${why} (${res.status}).${said ? ` ${said}` : ""}`,
          transient: true,
          ...(wait !== undefined ? { retryAfterMs: wait } : {}),
        };
      }
      if (looksLikeLimit(said)) {
        return { kind: "limit", message: `${this.label} is out of usage or credit (${res.status}).${said ? ` ${said}` : ""}` };
      }
      return { kind: "error", message: `${this.label} answered ${res.status}.${said ? ` ${said}` : ""}` };
    }
    let data: ChatResponse;
    try {
      data = JSON.parse(text) as ChatResponse;
    } catch {
      return { kind: "error", message: `${this.label} sent back something that isn't JSON.` };
    }
    const u = data.usage ?? {};
    const input = u.prompt_tokens ?? 0;
    const output = u.completion_tokens ?? 0;
    const cached = u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0;
    const tokens = u.total_tokens ?? (input + output || undefined);
    const costUsd = this.provider.local ? 0 : costFromPrice(this.settings.price, input, output, cached);
    const choice = data.choices?.[0];
    const content = choice?.message?.content ?? "";
    if (choice?.finish_reason === "length") {
      return { kind: "error", message: `${this.label}'s answer was cut off at its length limit.` };
    }
    // A blank answer (DeepSeek's JSON mode can send one) or one that isn't JSON counts as the wrong
    // format: the runner asks once more with the problem named, as it does for any agent.
    const parsed = content.trim() ? extractJson(content) : undefined;
    return { kind: "ok", output: parsed ?? null, costUsd, tokens };
  }

  /** Ask the provider which models it has: proves the address and the key work, and spends nothing. */
  async check(): Promise<AgentCheck> {
    const missing = this.keyProblem();
    if (missing) return { ok: false, message: missing };
    const key = providerKey(this.provider, this.env);
    try {
      const res = await this.fetchFn(`${this.provider.baseUrl}/models`, {
        headers: authHeaders(this.provider, key),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 401 || res.status === 403) return { ok: false, message: `${this.label} turned the key down (${res.status}). Check the key saved in the app, or in ${this.provider.apiKeyEnv ?? "its environment variable"}.` };
      if (!res.ok) return { ok: false, message: `${this.label} answered ${res.status} at ${this.provider.baseUrl}/models.` };
      return { ok: true, version: `${this.label} API at ${new URL(this.provider.baseUrl).host}` };
    } catch (err) {
      return { ok: false, message: `Could not reach ${this.label} at ${this.provider.baseUrl}: ${shortError((err as Error).message, key)}` };
    }
  }
}
