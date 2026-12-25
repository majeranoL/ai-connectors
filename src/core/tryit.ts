// Try it: start a ticket's version of your app, look at it in your browser, and stop it again. The ticket's copy
// borrows your .env files and packages while it runs. Nothing here uses AI.
import { constants, existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { inTurn, readShared, writeAtomic } from "./files.js";
import { putBack, snapshot } from "./git.js";
import { linkDependencies, missingPackages, packageManager, projectFolders, readPackage, unlinkDependencies, type InstallStep, type PackageJson } from "./packages.js";
import { launchApp, prepareCopy, probe, type StartedApp, suitesCommand, waitForPage } from "./qa.js";

/** How to start a project's app, and where its page answers. */
export interface StartWith {
  start: string;
  url: string;
}

/** What a copy borrowed while it is tried. Written down before anything changes there, so it is all undone after a crash too. */
interface Loan {
  repo: string;
  copy: string;
  /** Env files. */
  files: string[];
  /** The copy's own files as they were. */
  tree: string;
}

/** What Try it remembers, in the app's own folder. */
interface Notes {
  /** Projects where you said yes to running a ticket's code with your keys and your database. */
  agreed: string[];
  /** Start commands you confirmed, by project. */
  start: Record<string, StartWith>;
  loans: Loan[];
}

/** The ticket being tried, as the app shows it. */
export interface Trial {
  project: string;
  run: string;
  ticket: string | null;
  state: "installing" | "starting" | "running" | "stopping" | "failed";
  url: string;
  start: string;
  /** The env files it borrowed. Names only. */
  files: string[];
  /** Why it failed, or which of its programs ended. */
  note: string | null;
  /** The last lines it printed. */
  output: string;
}

export interface TrialStart extends StartWith {
  project: string;
  run: string;
  ticket: string | null;
  repo: string;
  copy: string;
  /** Installs what is missing first. Answers with what went wrong, or null. */
  install?: (() => Promise<string | null>) | undefined;
  /** The run it belongs to was stopped, so it needn't go on. */
  stopped?: () => boolean;
}

export class TryError extends Error {}
/** Something borrowed couldn't be taken out of a copy, so no AI may work there. */
export class LeftBehind extends Error {}

/** quiet: the app opens it for pictures, so nothing shows as being tried. */
type Live = Trial & { quiet?: boolean; stopped?: () => boolean; copy: string; repo: string; app: StartedApp | null; over: boolean; flow: Promise<void>; ending: Promise<void> | null };

/** Tries one ticket at a time. */
export class TryIt {
  private now: Live | null = null;

  constructor(
    private readonly configDir: string,
    private readonly open: (url: string) => void = () => undefined,
    private readonly waitMs = 90_000,
  ) {}

  /** The ticket being tried, or the one that last failed to start. */
  current(): Trial | null {
    const t = this.now;
    if (!t || t.quiet) return null;
    const { project, run, ticket, state, url, start, files, note, output } = t;
    if (state !== "running") return { project, run, ticket, state, url, start, files, note, output };
    // One of its programs can end while the page still answers, like a backend whose address is taken.
    const ended = t.app!.parts.find((p) => p.code);
    return { project, run, ticket, state, url, start, files, note: ended ? `\`${ended.command}\` stopped (exit code ${ended.code}).` : null, output: ended ? this.lastLines(t) : "" };
  }

  notes(): Promise<Notes> {
    return inTurn(this.file, () => this.read());
  }

  agree(project: string, start: StartWith | null): Promise<void> {
    return this.change((n) => {
      if (!n.agreed.includes(project)) n.agreed.push(project);
      if (start) n.start[project] = start;
    });
  }

  /** Start a ticket's version. It goes on in the background: `current` says how it stands. */
  begin(o: TrialStart): void {
    if (this.now?.quiet) throw new TryError("A ticket's pages are being opened for pictures right now. Try it again in a minute.");
    if (this.now && this.now.state !== "failed") throw new TryError(`${this.now.ticket ?? "Another change"} is being tried right now. Stop it first: only one can be tried at a time.`);
    const { install, ...rest } = o;
    const t: Live = { ...rest, state: install ? "installing" : "starting", files: [], note: null, output: "", app: null, over: false, flow: Promise.resolve(), ending: null };
    this.now = t;
    t.flow = this.run(t, install).catch((err: Error) => this.fail(t, err));
  }

  /**
   * Start a ticket's version, do something while it runs, and leave its copy as it was. Nothing shows as being tried.
   * TryError: it couldn't be started, with the last lines it printed. LeftBehind: something borrowed is still in the copy.
   */
  async during<T>(o: Omit<TrialStart, "install" | "ticket">, go: (at: { over: () => boolean; hide: (text: string) => string; output: () => string }) => Promise<T>): Promise<T> {
    if (this.now && this.now.state !== "failed") throw new TryError("Another ticket is being tried.");
    const t: Live = { ...o, ticket: null, quiet: true, state: "starting", files: [], note: null, output: "", app: null, over: false, flow: Promise.resolve(), ending: null };
    this.now = t;
    const work = this.start(t).then(() => {
      if (t.over) throw new TryError("It was stopped.");
      return go({ over: () => t.over || !!t.stopped?.() || t.app!.parts.every((p) => p.code !== undefined), hide: (text) => hideValues(text, t.repo, t.files), output: () => this.lastLines(t) });
    });
    t.flow = work.then(() => undefined, (err: Error) => void Object.assign(t, { output: this.lastLines(t), note: err.message }));
    try {
      return await work;
    } catch (err) {
      throw Object.assign(err as Error, { output: t.output });
    } finally {
      await this.end({ run: o.run, copy: o.copy }).catch((err: Error) => {
        throw new LeftBehind(err.message);
      });
    }
  }

  /** Stop trying this run (or whatever is tried) and leave its copy as it was. Throws when something borrowed couldn't be taken back. */
  async end(at?: { run: string; copy: string }): Promise<void> {
    const t = this.now;
    if (!t || (at && t.run !== at.run)) {
      if (at) await this.takeBack(at.copy);
      return;
    }
    t.over = true;
    if (t.state !== "failed") t.state = "stopping";
    try {
      await (t.ending ??= t.flow.then(() => this.clean(t)).finally(() => (t.ending = null)));
    } catch (err) {
      // Something borrowed is still in the copy: it stays on show, and the next press tries again.
      Object.assign(t, { state: "failed", note: (err as Error).message, over: false });
      throw err;
    }
    if (this.now === t) this.now = null;
  }

  /** Take back what a crash left in any copy. Answers with what couldn't be. */
  async sweep(): Promise<string[]> {
    const wrong: string[] = [];
    for (const loan of (await this.notes()).loans) {
      if (!existsSync(loan.repo)) continue;
      await this.takeBack(loan.copy).catch((err: Error) => wrong.push(err.message));
    }
    return wrong;
  }

  private async run(t: Live, install: TrialStart["install"]): Promise<void> {
    await this.start(t, install);
    if (t.over) return;
    t.state = "running";
    void t.app!.ended.then(() => {
      if (!t.over) t.flow = this.fail(t, new TryError("It stopped by itself."));
    });
    this.open(t.url);
  }

  /** Borrow what it needs and start it, until its page answers. */
  private async start(t: Live, install?: TrialStart["install"]): Promise<void> {
    await this.sweep();
    if (install) {
      const wrong = await install();
      if (wrong) throw new TryError(wrong);
      t.state = "starting";
    }
    if (t.over) return;
    if ((await probe(t.url, 1500)) !== null) throw new TryError(`Something is already running at ${t.url}, probably your own copy. Stop it first, then press Try it again. I never close it for you.`);
    t.files = await this.lend(t.repo, t.copy);
    await linkDependencies(t.copy, t.repo);
    // When it fails the app says so itself, in its own words.
    await prepareCopy(t.copy).catch(() => null);
    if (t.over) return;
    t.app = launchApp(t.start, t.copy);
    const seen = await waitForPage(t.app, t.url, this.waitMs, () => t.over || !!t.stopped?.());
    if (t.over) return;
    if (seen.status === null) throw new TryError(seen.note);
  }

  private async fail(t: Live, err: Error): Promise<void> {
    t.note = err.message;
    t.output = this.lastLines(t);
    await this.clean(t).catch((e: Error) => (t.note += ` ${e.message}`));
    if (!t.over) t.state = "failed";
  }

  /** End what it started, then leave its copy as it was. */
  private async clean(t: Live): Promise<void> {
    await t.app?.stop();
    await this.takeBack(t.copy);
    t.files = [];
  }

  private async lend(repo: string, copy: string): Promise<string[]> {
    const { files } = await envFiles(repo, copy);
    const tree = await snapshot(copy);
    await this.change((n) => void n.loans.push({ repo, copy, files, tree }));
    // Never over a file that is there.
    for (const f of files) await copyFile(join(repo, f), join(copy, f), constants.COPYFILE_EXCL);
    return files;
  }

  /** Take the packages' links and the env files out of a copy, and drop what the app wrote there meanwhile. */
  private async takeBack(copy: string): Promise<void> {
    const mine = (await this.notes()).loans.filter((l) => l.copy === copy);
    if (!mine.length) return;
    await unlinkDependencies(copy);
    for (const f of existsSync(copy) ? new Set(mine.flatMap((l) => l.files)) : []) {
      try {
        // A folder that became a link could lead to your own file.
        if (!ownFolder(copy, dirname(f))) throw new Error("its folder was moved or replaced");
        await rm(join(copy, f), { force: true, maxRetries: 10, retryDelay: 100 });
      } catch (err) {
        throw new TryError(`I couldn't take ${f} back out of the ticket's copy (${copy}): ${(err as Error).message}. Delete it there, or close what uses it, then try again.`);
      }
    }
    if (existsSync(copy)) await putBack(copy, mine[0]!.tree);
    await this.change((n) => void (n.loans = n.loans.filter((l) => l.copy !== copy)));
  }

  private lastLines(t: Live): string {
    return hideValues(t.app?.output() ?? "", t.repo, t.files).split("\n").slice(-15).join("\n");
  }

  private get file(): string {
    return join(this.configDir, "tryit.json");
  }

  private async read(): Promise<Notes> {
    let n: Partial<Notes> = {};
    if (existsSync(this.file)) {
      const text = await readShared(this.file);
      try {
        n = JSON.parse(text) as Partial<Notes>;
      } catch {
        // Not readable as notes: ask again rather than never start.
      }
    }
    return { agreed: n.agreed ?? [], start: n.start ?? {}, loans: n.loans ?? [] };
  }

  private change(go: (n: Notes) => void): Promise<void> {
    return inTurn(this.file, async () => {
      const n = await this.read();
      go(n);
      await mkdir(this.configDir, { recursive: true });
      await writeAtomic(this.file, JSON.stringify(n, null, 2) + "\n");
    });
  }
}

/** The .env files a ticket's copy can borrow, and the ones it can't, because git wouldn't ignore them there and Keep would commit them. */
export async function envFiles(repo: string, copy: string): Promise<{ files: string[]; held: string[] }> {
  const found = projectFolders(repo).flatMap((at) =>
    readdirSync(join(repo, at))
      .filter((n) => /^\.env(\..+)?$/.test(n) && statSync(join(repo, at, n), { throwIfNoEntry: false })?.isFile())
      .map((n) => (at ? `${at}/${n}` : n)),
  );
  const mine = await ignoredIn(repo, found);
  const free = mine.filter((f) => ownFolder(copy, dirname(f)) && !lstatSync(join(copy, f), { throwIfNoEntry: false }));
  const files = await ignoredIn(copy, free);
  return { files, held: free.filter((f) => !files.includes(f)) };
}

/** Which of these files git ignores in a folder. A file git keeps isn't one, whatever .gitignore says. */
function ignoredIn(cwd: string, files: string[]): Promise<string[]> {
  if (!files.length) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const git = execFile("git", ["check-ignore", "-z", "--stdin"], { cwd, windowsHide: true }, (err, out) => {
      // 1 means none of them.
      if (err && err.code !== 1) return reject(err);
      const said = new Set(out.split("\0"));
      resolve(files.filter((f) => said.has(f)));
    });
    git.stdin!.on("error", () => undefined).end(files.join("\0") + "\0");
  });
}

/** Whether a folder of the copy is really in it, with no link on the way there. */
function ownFolder(copy: string, at: string): boolean {
  let dir = copy;
  for (const name of at.split("/").filter((n) => n && n !== ".")) {
    dir = join(dir, name);
    if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return false;
  }
  return true;
}

/** What the app printed, without the values of your env files. */
function hideValues(text: string, repo: string, files: readonly string[]): string {
  const values = files.flatMap((f) => {
    try {
      // A value in quotes can go on over several lines, like a private key.
      return [...readFileSync(join(repo, f), "utf8").matchAll(/^[ \t]*(?:export[ \t]+)?[\w.-]+[ \t]*=[ \t]*(?:(["'`])([\s\S]*?)\1|(.*))/gm)].flatMap((m) =>
        // The password inside an address like a database's is printed on its own too.
        (m[2] ?? m[3] ?? "").split(/\r?\n|\\n/).flatMap((v) => [v.trim(), /:\/\/[^:/@\s]*:([^@\s]+)@/.exec(v)?.[1] ?? ""]),
      );
    } catch {
      return [];
    }
  });
  // Longest first, so a value inside another one doesn't leave the rest of it showing. Short ones, like a port or "true", say nothing.
  for (const v of values.filter((x) => x.length >= 6).sort((a, b) => b.length - a.length)) text = text.split(v).join("•••");
  return text;
}

const SCRIPTS = ["dev", "start:dev", "start", "serve"];
/** Where each tool's own dev server answers when nothing else is set. The first one a folder uses counts. */
const PORTS: Array<[string, number]> = [["next", 3000], ["nuxt", 3000], ["astro", 4321], ["@angular/core", 4200], ["react-scripts", 3000], ["vite", 5173]];

/** A start command and an address to suggest for a project, from its package.json files. null when there is nothing to go by. */
export function suggestStart(root: string): StartWith | null {
  const found: Array<{ dir: string; command: string; port: number; page: boolean }> = [];
  for (const dir of projectFolders(root)) {
    // A folder inside one that starts is part of that one: with a script at the top, that is the whole project.
    if (found.some((f) => !f.dir || dir.startsWith(`${f.dir}/`))) continue;
    const pkg = readPackage(join(root, dir));
    const script = SCRIPTS.find((s) => pkg?.scripts?.[s]);
    if (!pkg || !script) continue;
    const uses = { ...pkg.dependencies, ...pkg.devDependencies };
    const tool = PORTS.find(([name]) => uses[name]);
    const said = /(?:--port|-p)[ =](\d{2,5})\b/.exec(pkg.scripts![script]!)?.[1] ?? /\bport\s*:\s*(\d{2,5})\b/.exec(viteConfig(join(root, dir)))?.[1];
    found.push({ dir, command: `${packageManager(join(root, dir), pkg)} run ${script}`, port: said ? Number(said) : (tool?.[1] ?? 3000), page: !!tool });
  }
  if (!found.length) return null;
  return { start: found.map((f) => suitesCommand([f])).join(" & "), url: `http://localhost:${(found.find((f) => f.page) ?? found[0]!).port}` };
}

function viteConfig(dir: string): string {
  for (const ext of ["ts", "js", "mts", "mjs"]) {
    try {
      return readFileSync(join(dir, `vite.config.${ext}`), "utf8");
    } catch {
      // The next name.
    }
  }
  return "";
}

/** What is missing to start a ticket's version: in the project itself first, then what only the ticket's copy lists. */
export interface TryInstall {
  where: "project" | "copy";
  steps: InstallStep[];
  /** The packages the ticket added, by name: an AI picked them, so you see them before they are installed. */
  added: string[];
}

export function missingToStart(repo: string, copy: string): TryInstall | null {
  const steps = missingPackages(repo, { all: true });
  if (steps.length) return { where: "project", steps, added: [] };
  const own = missingPackages(copy, { all: true, lender: repo });
  const lists = (root: string) => projectFolders(root).flatMap((at) => (({ dependencies, devDependencies } = {} as PackageJson) => Object.keys({ ...dependencies, ...devDependencies }))(readPackage(join(root, at)) ?? undefined));
  const had = new Set(lists(repo));
  return own.length ? { where: "copy", steps: own, added: [...new Set(lists(copy))].filter((n) => !had.has(n)) } : null;
}
