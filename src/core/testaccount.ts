// What QA needs to test a project in a browser: the account it signs in with, and your word that its data is test data.
// Both stay on this computer, in the app's own folder: never in the project, git, the vault, a log or a prompt.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { inTurn, readShared, writeAtomic } from "./files.js";
import { openSealed, seal } from "./keys.js";
import { projectFolders } from "./packages.js";

export interface TestAccount {
  /** The email or user name. */
  name: string;
  password: string;
  /** The sign-in page inside your app, like /login. */
  page: string;
}

interface Kept {
  accounts: Record<string, { name: string; page: string; sealed: string }>;
  /** Projects you said use test data, with what their .env files were then. */
  testData: Record<string, string>;
}

export class AccountError extends Error {}
/** Shorter ones could be part of ordinary words, and hiding them would leave holes in every page. */
const MIN_PASSWORD = 8;

export class TestAccounts {
  constructor(private readonly configDir: string) {}

  private get file(): string {
    return join(this.configDir, "browser-test.json");
  }

  private async read(): Promise<Kept> {
    let k: Partial<Kept> = {};
    if (existsSync(this.file)) {
      const text = await readShared(this.file);
      try {
        k = JSON.parse(text) as Partial<Kept>;
      } catch {
        // Not readable: ask again, which only ever does less.
      }
    }
    return { accounts: k.accounts ?? {}, testData: k.testData ?? {} };
  }

  private change(go: (k: Kept) => void): Promise<void> {
    return inTurn(this.file, async () => {
      const k = await this.read();
      go(k);
      await mkdir(dirname(this.file), { recursive: true });
      await writeAtomic(this.file, JSON.stringify(k, null, 2) + "\n");
    });
  }

  /** What Settings shows. Never the password. */
  async shown(project: string): Promise<{ name: string; page: string; opens: boolean } | null> {
    const a = (await this.read()).accounts[project];
    return a ? { name: a.name, page: a.page, opens: openSealed(a.sealed) !== null } : null;
  }

  async get(project: string): Promise<TestAccount | null> {
    const a = (await this.read()).accounts[project];
    const password = a ? openSealed(a.sealed) : null;
    return a && password ? { name: a.name, page: a.page, password } : null;
  }

  /** An empty password keeps the saved one. */
  async save(project: string, raw: { name?: unknown; password?: unknown; page?: unknown }): Promise<void> {
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    const typed = typeof raw.password === "string" ? raw.password : "";
    const page = typeof raw.page === "string" ? raw.page.trim() : "";
    if (!name || name.length > 200) throw new AccountError("Give the test account's email or user name.");
    if (!/^\/(?![/\\])[^\s\\]{0,300}$/.test(page)) throw new AccountError("Give the sign-in page inside your app, like /login.");
    if (typed && (typed.length < MIN_PASSWORD || typed.length > 200)) throw new AccountError(`Use a password of at least ${MIN_PASSWORD} characters for the test account, so it can be told apart from ordinary text and hidden.`);
    const sealed = typed ? seal(typed) : (await this.read()).accounts[project]?.sealed;
    if (typed && !sealed) throw new AccountError("This computer can't encrypt the password, so it isn't saved.");
    if (!sealed) throw new AccountError("Type the test account's password.");
    await this.change((k) => void (k.accounts[project] = { name, page, sealed }));
  }

  remove(project: string): Promise<void> {
    return this.change((k) => void delete k.accounts[project]);
  }

  /** Whether you said this project uses test data, and its .env files are still the ones you said it about. */
  async isTestData(project: string, repo: string): Promise<boolean> {
    const mark = (await this.read()).testData[project];
    return !!mark && mark === envMark(repo);
  }

  /** mark: what the .env files were when the box showed you their databases. */
  async confirm(project: string, repo: string, mark: unknown): Promise<void> {
    if (mark !== envMark(repo)) throw new AccountError("The project's .env files changed since this was shown. Look at the databases again.");
    await this.change((k) => void (k.testData[project] = mark as string));
  }

  unconfirm(project: string): Promise<void> {
    return this.change((k) => void delete k.testData[project]);
  }
}

function envTexts(repo: string): Array<{ file: string; text: string }> {
  return projectFolders(repo)
    .flatMap((at) =>
      readdirSync(join(repo, at))
        .filter((n) => /^\.env(\..+)?$/.test(n) && !/\.(example|sample|template|dist)$/.test(n) && statSync(join(repo, at, n), { throwIfNoEntry: false })?.isFile())
        .map((n) => (at ? `${at}/${n}` : n)),
    )
    .sort()
    .map((file) => ({ file, text: readFileSync(join(repo, file), "utf8") }));
}

/**
 * Whether a ticket's app starts with the project's env files. A ticket that changes or removes one could point the app
 * at another database. lent: the ones its copy borrows while the app runs.
 */
export function sameEnv(repo: string, copy: string, lent: readonly string[]): boolean {
  const mine = new Map(envTexts(repo).map((e) => [e.file, e.text]));
  const its = envTexts(copy), has = new Set([...lent, ...its.map((e) => e.file)]);
  return its.every((e) => mine.get(e.file) === e.text) && [...mine.keys()].every((f) => has.has(f));
}

/** Changes whenever one of the project's .env files does. */
export function envMark(repo: string): string {
  const h = createHash("sha256");
  for (const e of envTexts(repo)) h.update(`${e.file}\0${e.text}\0`);
  return h.digest("hex");
}

export interface FoundDatabase {
  file: string;
  /** Where it is and its name, like "db.example.com, community". Never the user or the password. */
  where: string;
  /** It is on this computer. That doesn't make it test data. */
  here: boolean;
}

/** The databases a project's .env files name. */
export function databasesOf(repo: string): FoundDatabase[] {
  const found: FoundDatabase[] = [];
  const add = (file: string, host: string, name: string) => {
    const where = [host, name].filter(Boolean).join(", ").replace(/[^\w.:,\-/ ]/g, "").slice(0, 120);
    if (host && !found.some((f) => f.file === file && f.where === where)) found.push({ file, where, here: /^(localhost|127\.0\.0\.1|::1|\[::1\]|host\.docker\.internal)$/i.test(host) });
  };
  for (const { file, text } of envTexts(repo)) {
    const values = new Map([...text.matchAll(/^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*(["'`]?)([^\r\n]*?)\2[ \t]*(?:#.*)?$/gm)].map((m) => [m[1]!.toUpperCase(), m[3]!.trim()]));
    for (const [key, value] of values) {
      // What comes after the last @, so a password with an @ or a / in it is never taken for the host.
      const m = /^(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|mssql|sqlserver|cockroachdb):\/\/(.*)$/i.exec(value);
      if (m) {
        const at = /^(\[[^\]]+\]|[\w.-]+)(?::\d+)?(?:[,\w.:-]*)(?:\/([\w.-]*))?/.exec(m[1]!.slice(m[1]!.lastIndexOf("@") + 1));
        if (at) add(file, at[1]!, at[2] ?? "");
      } else if (/^(DB|DATABASE|PG|POSTGRES|MYSQL|MONGO|TYPEORM)_?HOST(NAME)?$/.test(key)) {
        const base = key.replace(/_?HOST(NAME)?$/, "");
        const name = ["_DATABASE", "DATABASE", "_NAME", "_DB", "DB"].map((s) => values.get(base + s)).find(Boolean) ?? "";
        add(file, value, name);
      } else if (/SUPABASE_URL$/.test(key)) {
        try {
          add(file, new URL(value).hostname, "");
        } catch {
          // Not an address.
        }
      }
    }
  }
  return found;
}
