// API keys for providers like DeepSeek, saved from the app so a run needs no terminal.
//
// They live in one file in the person's home folder, ~/.ai-connectors/keys.json, readable only by
// them (0600, in a 0700 folder; on Windows the home folder is private to its owner already). That
// keeps them out of every project: never in ai-connectors.yaml, the vault, git or a log. The CLI and
// the app read the same file, so a key saved in the app works for `ai-connectors run` too.
// An environment variable that is set always wins over a saved key.
//
// In the desktop app the keys are also encrypted with the operating system's own key store (Windows'
// DPAPI, the macOS Keychain, the Linux secret service, through Electron's safeStorage), so the file
// alone is no use to anyone who copies it. The command line can't open those; it says so and points
// to the app or the environment variable.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Printable characters with no spaces: a key goes into a header, so a line break must never get in. */
const KEY_SHAPE = /^[\x21-\x7e]{8,400}$/;

export class KeyError extends Error {}

/** Turns a key into text that only this user on this computer can turn back. Electron's safeStorage, in the app. */
export interface KeyCipher {
  encrypt(plain: string): string;
  decrypt(sealed: string): string;
}

const SEALED = "enc:v1:";
let cipher: KeyCipher | null = null;

/** The app calls this once it's ready; keys saved from then on are encrypted, and encrypted ones can be read. */
export function useKeyCipher(c: KeyCipher | null): void {
  cipher = c;
}

/** A text only this user on this computer can open again, or null where the system can't do that. */
export function seal(plain: string): string | null {
  return cipher ? SEALED + cipher.encrypt(plain) : null;
}

export function openSealed(sealed: string): string | null {
  if (!cipher || !sealed.startsWith(SEALED)) return null;
  try {
    return cipher.decrypt(sealed.slice(SEALED.length));
  } catch {
    return null;
  }
}

/** Where saved keys live. AI_CONNECTORS_KEYS_FILE moves it, for tests and portable setups. */
export function keysFile(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const own = env.AI_CONNECTORS_KEYS_FILE?.trim();
  return own ? own : join(home, ".ai-connectors", "keys.json");
}

/** Why a key can't be saved, or null. Never repeats the key itself. */
export function keyProblem(key: string): string | null {
  if (!key) return "Paste the key first.";
  if (/\s/.test(key)) return "A key has no spaces or line breaks in it. Copy it again from the provider's page.";
  if (!KEY_SHAPE.test(key)) return "That doesn't look like an API key. Copy it again from the provider's page.";
  return null;
}

export class KeyStore {
  constructor(readonly file: string = keysFile()) {}

  private readRaw(): Record<string, string> {
    if (!existsSync(this.file)) return {};
    try {
      const data = JSON.parse(readFileSync(this.file, "utf8")) as { keys?: unknown };
      const keys = data && typeof data === "object" && data.keys && typeof data.keys === "object" ? (data.keys as Record<string, unknown>) : {};
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(keys)) if (ENV_NAME.test(k) && typeof v === "string" && v) out[k] = v;
      return out;
    } catch {
      // A broken file counts as no keys; saving writes a good one.
      return {};
    }
  }

  /** The saved keys, opened: an encrypted key that can't be opened here (the command line) is left out. */
  private read(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(this.readRaw())) {
      if (!v.startsWith(SEALED)) {
        out[k] = v;
        continue;
      }
      if (!cipher) continue;
      try {
        out[k] = cipher.decrypt(v.slice(SEALED.length));
      } catch {
        // Sealed by another user or computer: treat it as missing, so the app asks for it again.
      }
    }
    return out;
  }

  /** True when a key is saved but encrypted for the app, so it can't be used here. */
  locked(envName: string): boolean {
    const v = this.readRaw()[envName];
    return !!v && v.startsWith(SEALED) && this.get(envName) === null;
  }

  private write(keys: Record<string, string>): void {
    const dir = dirname(this.file);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!Object.keys(keys).length) {
      rmSync(this.file, { force: true });
      return;
    }
    // Write beside it, then swap in, so a crash never leaves half a file.
    const temp = `${this.file}.${process.pid}.tmp`;
    const sealed: Record<string, string> = {};
    for (const [k, v] of Object.entries(keys)) sealed[k] = v.startsWith(SEALED) || !cipher ? v : SEALED + cipher.encrypt(v);
    writeFileSync(temp, JSON.stringify({ keys: sealed }, null, 2) + "\n", { mode: 0o600 });
    try {
      chmodSync(temp, 0o600);
    } catch {
      // Windows has no Unix modes; the home folder's own permissions keep it private there.
    }
    renameSync(temp, this.file);
  }

  /** The saved key for an environment variable name, like DEEPSEEK_API_KEY, or null. */
  get(envName: string): string | null {
    return this.read()[envName] ?? null;
  }

  has(envName: string): boolean {
    return this.get(envName) !== null;
  }

  set(envName: string, key: string): void {
    if (!ENV_NAME.test(envName)) throw new KeyError(`"${envName}" isn't a key name ai-connectors uses.`);
    const value = key.trim();
    const bad = keyProblem(value);
    if (bad) throw new KeyError(bad);
    this.write({ ...this.readRaw(), ...this.read(), [envName]: value });
  }

  /** Encrypt any key still saved as plain text. The app does this once it starts. */
  sealAll(): void {
    if (!cipher) return;
    const raw = this.readRaw();
    if (Object.values(raw).every((v) => v.startsWith(SEALED))) return;
    this.write({ ...raw, ...this.read() });
  }

  /** True if there was one to remove. */
  remove(envName: string): boolean {
    const keys = { ...this.readRaw(), ...this.read() };
    if (!(envName in keys)) return false;
    delete keys[envName];
    this.write(keys);
    return true;
  }
}

/**
 * The key for an environment variable name: the variable itself if it's set, then the saved one.
 * Read fresh each time, so a key saved in the app is used on the next step without a restart.
 */
export function lookupKey(envName: string, env: NodeJS.ProcessEnv = process.env, store: KeyStore | null = new KeyStore(keysFile())): string | null {
  const fromEnv = env[envName]?.trim();
  if (fromEnv) return fromEnv;
  return store?.get(envName) ?? null;
}
