// Bring your own AI: services that speak the OpenAI chat API, and the ones that also give Claude Code an
// Anthropic-style address, so their models can run as full agents. Presets fill in the address, the key's
// header and the JSON mode for known providers; any other service works by filling the same fields by hand.
// Addresses and models were checked against each provider's docs on 2026-12-18.
import { z } from "zod";
import { KeyStore, keysFile, lookupKey } from "./keys.js";

/** How a provider returns JSON: it enforces the schema, it promises valid JSON, or neither (the schema goes in the prompt). */
export const JsonMode = z.enum(["schema", "object", "prompt"]);
export type JsonMode = z.infer<typeof JsonMode>;

export const ProviderSettings = z
  .object({
    /** A known provider to start from: deepseek, kimi, mimo, openrouter or ollama. Leave out for any other service. */
    preset: z.string().trim().min(1).optional(),
    /** Shown in the app, the office and prompts, like "DeepSeek". */
    label: z.string().trim().min(1).max(40).optional(),
    /** The OpenAI-style address, like https://api.deepseek.com. Requests go to {baseUrl}/chat/completions. */
    baseUrl: z.string().trim().min(1).optional(),
    /** The Anthropic-style address Claude Code can use, like https://api.deepseek.com/anthropic. Without one, the provider is text-only. */
    anthropicUrl: z.string().trim().min(1).nullable().optional(),
    /** The environment variable that holds the key (or the name the app saves it under). Keys never go in ai-connectors.yaml. */
    apiKeyEnv: z.string().trim().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "use an environment variable name, like DEEPSEEK_API_KEY").nullable().optional(),
    /** How the key is sent: bearer (Authorization: Bearer ...), api-key, or the name of another header. */
    authHeader: z.string().trim().min(1).optional(),
    /** Extra headers sent with every request. No keys here: use apiKeyEnv. */
    headers: z.record(z.string(), z.string()).optional(),
    json: JsonMode.optional(),
  })
  .strict();
export type ProviderSettings = z.infer<typeof ProviderSettings>;

/** A provider with every field filled in, from its preset and the recipe. */
export interface Provider {
  id: string;
  label: string;
  baseUrl: string;
  anthropicUrl: string | null;
  apiKeyEnv: string | null;
  authHeader: string;
  headers: Record<string, string>;
  json: JsonMode;
  /** True for an address on this computer, like Ollama's: no key needed and nothing to pay. */
  local: boolean;
  /** Models the preset knows, strongest first, for menus and the one-provider office. */
  models: string[];
  /** Something worth knowing before relying on it. */
  note: string | null;
}

type Preset = Omit<Provider, "id" | "local">;

export const PROVIDER_PRESETS: Record<string, Preset> = {
  deepseek: {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    anthropicUrl: "https://api.deepseek.com/anthropic",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    authHeader: "bearer",
    headers: {},
    // DeepSeek's JSON mode promises valid JSON but takes no schema, and can come back blank.
    json: "object",
    models: ["deepseek-v4-pro", "deepseek-flash"],
    note: null,
  },
  kimi: {
    label: "Kimi",
    baseUrl: "https://api.moonshot.cn/v1",
    anthropicUrl: "https://api.moonshot.cn/anthropic",
    apiKeyEnv: "MOONSHOT_API_KEY",
    authHeader: "bearer",
    headers: {},
    json: "prompt",
    models: ["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"],
    note: "Kimi's temperature runs from 0 to 1, and kimi-k3 only takes 1.0.",
  },
  mimo: {
    label: "Xiaomi MiMo",
    baseUrl: "https://api.xiaomimimo.com/v1",
    anthropicUrl: "https://api.xiaomimimo.com/anthropic",
    apiKeyEnv: "MIMO_API_KEY",
    authHeader: "api-key",
    headers: {},
    json: "prompt",
    models: ["mimo-v2.6-pro", "mimo-v2.6-flash"],
    note: "Token Plan keys have their own address; set baseUrl and anthropicUrl to it.",
  },
  openrouter: {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    anthropicUrl: "https://openrouter.ai/api",
    apiKeyEnv: "OPENROUTER_API_KEY",
    authHeader: "bearer",
    headers: {},
    json: "schema",
    models: [],
    note: "Claude Code through OpenRouter is only sure to work with Claude models.",
  },
  ollama: {
    label: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    anthropicUrl: "http://localhost:11434",
    apiKeyEnv: null,
    authHeader: "bearer",
    headers: {},
    json: "schema",
    models: [],
    note: "Small local models often call tools badly; they suit reviews and answers more than building.",
  },
};

const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

/** True for an address on this computer. */
export function isLocalUrl(url: string): boolean {
  return LOCAL.test(url.trim());
}

/** Why an address can't be used, or null. Keys and code go to it, so it must be https unless it's on this computer. */
export function urlProblem(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return `"${url}" isn't a web address`;
  }
  if (parsed.username || parsed.password) return "put the key in an environment variable (apiKeyEnv), not in the address";
  if (parsed.protocol === "https:") return null;
  if (parsed.protocol === "http:" && isLocalUrl(url)) return null;
  return `"${url}" must start with https:// (plain http is only for addresses on this computer, like Ollama's)`;
}

/** Every field filled in: the preset first, then what the recipe says. A provider named only by its preset needs no providers entry. */
export function resolveProvider(id: string, providers: Record<string, ProviderSettings> = {}): Provider | null {
  const own = providers[id];
  const presetName = own?.preset ?? (own ? undefined : id);
  const preset = presetName ? PROVIDER_PRESETS[presetName.toLowerCase()] : undefined;
  if (!own && !preset) return null;
  const baseUrl = (own?.baseUrl ?? preset?.baseUrl ?? "").replace(/\/+$/, "");
  const anthropicUrl = own?.anthropicUrl !== undefined ? own.anthropicUrl : (preset?.anthropicUrl ?? null);
  return {
    id,
    label: own?.label ?? preset?.label ?? id,
    baseUrl,
    anthropicUrl: anthropicUrl ? anthropicUrl.replace(/\/+$/, "") : null,
    apiKeyEnv: own?.apiKeyEnv !== undefined ? own.apiKeyEnv : (preset?.apiKeyEnv ?? null),
    authHeader: own?.authHeader ?? preset?.authHeader ?? "bearer",
    headers: { ...(preset?.headers ?? {}), ...(own?.headers ?? {}) },
    json: own?.json ?? preset?.json ?? "prompt",
    local: isLocalUrl(baseUrl),
    models: preset?.models ?? [],
    note: preset?.note ?? null,
  };
}

/** Problems with one provider entry, in the recipe's words. */
export function providerProblems(id: string, p: ProviderSettings): string[] {
  const out: string[] = [];
  if (p.preset && !PROVIDER_PRESETS[p.preset.toLowerCase()]) {
    out.push(`there's no preset called "${p.preset}"; use one of ${Object.keys(PROVIDER_PRESETS).join(", ")}, or leave preset out and fill in baseUrl`);
  }
  const r = resolveProvider(id, { [id]: p });
  if (r && !r.baseUrl) out.push("say where the provider answers: baseUrl, like https://llm.example.com/v1");
  if (r?.baseUrl) {
    const bad = urlProblem(r.baseUrl);
    if (bad) out.push(`baseUrl: ${bad}`);
  }
  if (r?.anthropicUrl) {
    const bad = urlProblem(r.anthropicUrl);
    if (bad) out.push(`anthropicUrl: ${bad}`);
  }
  for (const name of Object.keys(p.headers ?? {})) {
    if (/^(authorization|api-key|x-api-key)$/i.test(name)) out.push(`headers.${name}: keys go in an environment variable (apiKeyEnv), never in ai-connectors.yaml`);
  }
  return out;
}

/**
 * The key for a provider: its environment variable if set, otherwise the key saved in the app
 * (~/.ai-connectors/keys.json, see core/keys.ts). null when it needs none or has none.
 */
export function providerKey(p: Provider, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!p.apiKeyEnv) return null;
  return lookupKey(p.apiKeyEnv, env);
}

/** How a provider needing a key can get one, for messages: the app's form or the environment variable. */
export function keyHint(p: Provider): string {
  if (!p.apiKeyEnv) return "It needs no key";
  if (new KeyStore(keysFile()).locked(p.apiKeyEnv)) {
    return `The key saved in the app is encrypted for the app, so the command line can't use it: run this from the app, or set the ${p.apiKeyEnv} environment variable`;
  }
  return `Add the key in the app (Settings, under Advanced, AI keys), or set the ${p.apiKeyEnv} environment variable`;
}

/** The header that carries the key, for the OpenAI-style API. */
export function authHeaders(p: Provider, key: string | null): Record<string, string> {
  const out: Record<string, string> = { ...p.headers };
  if (!key) return out;
  const kind = p.authHeader.toLowerCase();
  if (kind === "bearer") out["Authorization"] = `Bearer ${key}`;
  else out[kind === "api-key" ? "api-key" : p.authHeader] = key;
  return out;
}
