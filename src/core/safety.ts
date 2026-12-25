// A last look at a run's changes before they go into your branch: files that look like they hold a
// password or a key, lines that look like a key, very big files and folders that never belong in git.
// It is a safety net, not a scanner: it names what it saw, and you decide.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { RunChanges } from "./git.js";

export interface SafetyWarning {
  path: string;
  why: string;
}

/** Bigger than this is almost always a build output, a data dump or a binary, not source. */
export const BIG_FILE_BYTES = 5 * 1024 * 1024;

const SECRET_FILES: Array<[RegExp, string]> = [
  [/(^|\/)\.env(\.(?!example$|sample$|template$|dist$)[^/]*)?$/i, "an .env file, which usually holds passwords and keys"],
  [/(^|\/)(id_rsa|id_dsa|id_ecdsa|id_ed25519)$/, "an SSH private key"],
  [/\.(pem|key|p12|pfx|keystore|jks)$/i, "a certificate or private key file"],
  [/(^|\/)(credentials|secrets?|service-account[^/]*)\.(json|ya?ml|toml)$/i, "a credentials file"],
  [/(^|\/)\.(npmrc|pypirc|netrc)$/, "a settings file that often holds a login token"],
];

const NEVER_IN_GIT: Array<[RegExp, string]> = [
  [/(^|\/)node_modules\//, "installed packages (node_modules), which never go in git"],
  [/(^|\/)\.?venv\//, "a Python virtual environment, which never goes in git"],
  [/(^|\/)__pycache__\//, "Python's cache files"],
  [/(^|\/)\.DS_Store$/, "a macOS folder file"],
];

const SECRET_LINES: Array<[RegExp, string]> = [
  [/-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/, "a private key"],
  [/\bAKIA[0-9A-Z]{16}\b/, "an AWS access key"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/, "a GitHub token"],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}\b/, "an Anthropic API key"],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/, "an API key (OpenAI, DeepSeek and others start theirs with sk-)"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, "a Slack token"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, "a Google API key"],
];

/** What a file's name alone says against it. `folder` is set when it's one of many in a folder that never belongs in git. */
export function riskyName(path: string): { why: string; folder: string | null; secret: boolean } | null {
  const p = path.replace(/\\/g, "/");
  const secret = SECRET_FILES.find(([re]) => re.test(p));
  if (secret) return { why: `This looks like ${secret[1]}.`, folder: null, secret: true };
  const junk = NEVER_IN_GIT.find(([re]) => re.test(p));
  if (!junk) return null;
  const m = junk[0].exec(p)!;
  return { why: `This is part of ${junk[1]}.`, folder: m[0].endsWith("/") ? p.slice(0, m.index + m[0].length) : null, secret: false };
}

/** What a text holds that looks like a key, or null. Never the key itself. */
export function riskyText(text: string): string | null {
  return SECRET_LINES.find(([re]) => re.test(text))?.[1] ?? null;
}

const HIDDEN = "[key hidden]";
// Every repeat is bounded, so a long line without spaces can't make a search slow.
const NAMED = "[\\w-]{0,40}(?:password|passwd|secret|token|api[-_]?key|private[-_]?key|access[-_]?key)[\\w-]{0,40}";
/** Where a name says that a key or a password follows it. */
const NAMED_KEYS: Array<[RegExp, string]> = [
  [/-----BEGIN ([A-Z ]*)PRIVATE KEY-----[\s\S]*?(?:-----END \1PRIVATE KEY-----|$)/g, HIDDEN],
  [/(\b[a-z][a-z0-9+]{0,20}:\/\/[^\s:@/]{0,200}:)[^\s@/]{1,500}(?=@)/gi, `$1${HIDDEN}`],
  [/(\bBearer\s+)[\w.~+/-]{12,}=*/gi, `$1${HIDDEN}`],
  // As in an .env file: NAME=value.
  [/^(\s*(?:export\s+)?[A-Z0-9_]{0,60}(?:PASSWORD|PASSWD|PASS|SECRET|TOKEN|KEY)[A-Z0-9_]{0,60}\s*=\s*)\S.*$/gm, `$1${HIDDEN}`],
  // As in code or JSON: a name, then a value in quotes.
  [new RegExp(`(\\b${NAMED}["']?\\s*[:=]\\s*)(["'\`])(?!\\2)[^"'\`\\n]{4,}\\2`, "gi"), `$1$2${HIDDEN}$2`],
  // As people write it. A value has a digit in it, so "the password is required" stays.
  [/(\b(?:password|passcode|pin|api key|secret|token)\s*(?:is|:|=)\s*)(?=\S{0,80}\d)[^\s"'`,;]{4,}/gi, `$1${HIDDEN}`],
];

/** The text with every key and password it can recognise blanked out. One of an unusual form can stay. */
export function hideKeys(text: string): string {
  // The first of them only finds where a private key begins; NAMED_KEYS takes all of it.
  const known = SECRET_LINES.slice(1).reduce((t, [re]) => t.replace(new RegExp(re.source, "g"), HIDDEN), text);
  return NAMED_KEYS.reduce((t, [re, to]) => t.replace(re, to), known);
}

export const bigFile = (size: number) => (size > BIG_FILE_BYTES ? `This file is ${(size / 1024 / 1024).toFixed(1)} MB, which is big for git.` : null);

/** What looks risky in a run's changes, one line per file, in the order the changes list them. */
export async function checkChanges(worktreePath: string, changes: Pick<RunChanges, "files" | "diff">): Promise<SafetyWarning[]> {
  const out: SafetyWarning[] = [];
  const seen = new Set<string>();
  const add = (path: string, why: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    out.push({ path, why });
  };
  for (const f of changes.files) {
    if (f.status === "deleted") continue;
    const name = riskyName(f.path);
    if (name) add(f.path, name.why);
    try {
      const big = bigFile((await stat(join(worktreePath, f.path))).size);
      if (big) add(f.path, big);
    } catch {
      // Gone or unreadable: nothing to say about its size.
    }
  }
  // Added lines only, file by file, so a key that was there before isn't blamed on this run.
  let file: string | null = null;
  for (const line of changes.diff.split("\n")) {
    // Git ends a name that has a space in it with a tab, and puts quotes round one with odd characters.
    const header = /^\+\+\+ "?b\/(.+?)"?\t?$/.exec(line);
    if (header) {
      file = header[1]!;
      continue;
    }
    if (!file || !line.startsWith("+") || line.startsWith("+++")) continue;
    const hit = riskyText(line);
    if (hit) add(file, `A new line in it looks like ${hit}.`);
  }
  return out;
}

/** The warnings as one message, for a keep that was turned back. */
export function describeWarnings(warnings: SafetyWarning[]): string {
  const list = warnings.slice(0, 6).map((w) => `${w.path}: ${w.why}`).join(" ");
  const more = warnings.length > 6 ? ` And ${warnings.length - 6} more.` : "";
  return `Before these changes go into your branch, look at ${warnings.length === 1 ? "this file" : `these ${warnings.length} files`}. ${list}${more}`;
}
