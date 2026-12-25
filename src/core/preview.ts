// The safe preview: what a ticket's pages look like, before and after, with made-up data. The app copies the code to a
// folder of its own outside your project, turns only the frontend into plain files, and answers every request a page
// makes itself (desktop/pictures.ts opens the window). Your .env files, your backend and your database take no part.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, posix, relative, sep } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { snapshot } from "./git.js";
import { missingPackages, projectFolders, readPackage, unlinkFolders } from "./packages.js";
import { runCommand } from "./qa.js";
import { suggestStart } from "./tryit.js";

const exec = promisify(execFile);
const BUILD_MS = 3 * 60_000;

/** Where a preview's pages stand. Nothing listens there: the window's requests never leave the app. */
export const PREVIEW_BASE = "http://localhost/";
/** What a page gets for a setting that names an address. */
const MADE_UP_ADDRESS = `${PREVIEW_BASE}preview-api`;

/** The part of a project that draws its pages. vite: built into files first. files: plain HTML, used as it is. */
export interface Frontend {
  dir: string;
  kind: "vite" | "files";
}

const under = (dir: string, file: string) => !dir || file.startsWith(`${dir}/`);

/** Which frontend a ticket's changed files belong to, or null when it isn't one the preview can draw. */
export function findFrontend(root: string, changed: readonly string[]): Frontend | null {
  const uses = (at: string, name: string) => {
    const pkg = readPackage(join(root, at));
    return !!{ ...pkg?.dependencies, ...pkg?.devDependencies }[name];
  };
  // The deepest folder first, so a page belongs to its own app and not to the one around it.
  const folders = projectFolders(root).reverse();
  const vite = folders.find((at) => changed.some((f) => under(at, f)) && existsSync(join(root, at, "index.html")) && uses(at, "vite"));
  if (vite !== undefined) return { dir: vite, kind: "vite" };
  const html = changed.find((f) => /\.html?$/i.test(f) && existsSync(join(root, f)));
  // A project that starts something of its own, or a page with gaps for a server to fill, isn't plain HTML.
  if (html === undefined || suggestStart(root) || /\{[{%]|<%|<\?php/.test(readText(join(root, html)))) return null;
  // Plain pages: from the highest folder above it with a start page. One with a package.json has a tool that draws them.
  const parts = posix.dirname(html).split("/").filter((p) => p !== ".");
  const above = parts.map((_, i) => parts.slice(0, i + 1).join("/"));
  if (["", ...above].some((at) => Object.keys({ ...readPackage(join(root, at))?.dependencies, ...readPackage(join(root, at))?.devDependencies }).some((n) => TOOLS.has(n)))) return null;
  return { dir: ["", ...above].find((at) => existsSync(join(root, at, "index.html"))) ?? posix.dirname(html).replace(/^\.$/, ""), kind: "files" };
}

/** Tools that draw a page with a server of their own, which the preview doesn't run. */
const TOOLS = new Set(["next", "nuxt", "astro", "@angular/core", "react-scripts", "@remix-run/react", "@sveltejs/kit", "gatsby", "webpack", "parcel", "express", "ejs", "pug", "vite"]);

const CONFIG = /^(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|bun\.lockb?|\.pnpmfile\.cjs|\.[\w-]+rc(\.[\w.]+)?|[^/]+\.config\.([cm]?[jt]s|json))$/;
const CODE = ["", ".ts", ".js", ".mts", ".mjs", ".cts", ".cjs", ".tsx", ".jsx", ".json", "/index.ts", "/index.js", "/index.mjs", "/index.cjs"];

/** The project's files that run on your computer while a page is built: the tools' settings, and everything those import. */
export function runsInBuild(root: string, dir: string): Set<string> {
  const seen = new Set<string>();
  const folders = [dir, ...dir.split("/").map((_, i, all) => all.slice(0, all.length - 1 - i).join("/"))];
  const next = [...new Set(folders)].flatMap((at) => {
    try {
      return readdirSync(join(root, at)).filter((n) => CONFIG.test(n)).map((n) => posix.join(at, n));
    } catch {
      return [];
    }
  });
  while (next.length && seen.size < 500) {
    const file = next.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readText(join(root, file));
    for (const m of text.matchAll(/["'`](\.{1,2}\/[^"'`\n$]+)["'`]/g)) {
      const at = posix.join(posix.dirname(file), m[1]!);
      const bare = at.replace(/\.[cm]?js$/, "");
      const real = [...CODE.map((e) => at + e), ...CODE.map((e) => bare + e)].find((f) => !f.startsWith("..") && isFile(join(root, f)));
      if (real) next.push(real);
    }
  }
  return seen;
}

/** Which of a ticket's changed files run while the page is built. You look at those before the app runs them. */
export function filesToLookAt(root: string, dir: string, changed: readonly string[]): string[] {
  const runs = runsInBuild(root, dir);
  const inFront = (f: string) => under(dir, f) || under(posix.dirname(f).replace(/^\.$/, ""), `${dir}/x`);
  return changed.filter(
    (f) =>
      runs.has(f) ||
      // One that was deleted changes the build too.
      (inFront(f) && CONFIG.test(basename(f))) ||
      styleRuns(f, () => readText(join(root, f))),
  );
}

/** Whether a stylesheet names a script to run. In plain CSS a package's name is fine; Less looks for a file by that name first. */
function styleRuns(file: string, read: () => string): boolean {
  if (!/\.(css|pcss|postcss|less|s[ac]ss|styl|stylus|vue|svelte|html?)$/i.test(file)) return false;
  const text = read().replace(/\/\*[\s\S]*?\*\//g, " ");
  if ((/\.styl(us)?$/i.test(file) || /lang=["']?styl/i.test(text)) && /\buse\s*\(/.test(text)) return true;
  const less = /\.less$/i.test(file) || /lang=["']?less/i.test(text);
  return [...text.matchAll(/@(?:plugin|config)\b([^;{\n]*)/g)].some((m) => less || !/^\s*(["'])[@a-z][^"':]*\1\s*$/i.test(m[1]!));
}

/** A changed file of a package that the frontend uses from your project's own folder, where the ticket's version isn't. */
export function sharedChange(repo: string, dir: string, changed: readonly string[]): string | null {
  const pkg = readPackage(join(repo, dir));
  const root = realpathSync(repo);
  for (const name of Object.keys({ ...pkg?.dependencies, ...pkg?.devDependencies })) {
    for (const at of new Set([dir, ""])) {
      let real: string;
      try {
        real = relative(root, realpathSync(join(repo, at, "node_modules", name))).split(sep).join("/");
      } catch {
        continue;
      }
      if (!real || real.startsWith("..") || real.split("/").includes("node_modules")) continue;
      const hit = changed.find((f) => under(real, f));
      if (hit) return hit;
    }
  }
  return null;
}

function readText(path: string): string {
  try {
    return statSync(path).size < 2_000_000 ? readFileSync(path, "utf8") : "";
  } catch {
    return "";
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** An env file by its name, also one that git keeps. */
const ENV_FILE = /^\.env(\..+)?$/i;

/** Write one version of a project into an empty folder: what git has of it, without env files, links and packages. */
export async function copyVersion(repo: string, tree: string, to: string, env: NodeJS.ProcessEnv = {}): Promise<void> {
  await mkdir(to, { recursive: true });
  const index = `${to}.index`;
  const git = (...args: string[]) => exec("git", ["-c", "core.longpaths=true", "-c", "core.quotepath=off", ...args], { cwd: repo, env: { ...process.env, ...env, GIT_INDEX_FILE: index }, windowsHide: true, maxBuffer: 64_000_000 });
  try {
    await git("read-tree", tree);
    const { stdout } = await git("ls-files", "-s", "-z");
    const out = stdout.split("\0").filter(Boolean).flatMap((line) => {
      const [, mode, path] = /^(\d+) \w+ \d\t([\s\S]+)$/.exec(line)!;
      // 120000 is a link, which could lead to your own files, and 160000 another repository. Packages come from your
      // project's own folder, never from the ticket: those would run without you having seen them.
      return mode === "120000" || mode === "160000" || /(^|\/)node_modules\//i.test(path!) || ENV_FILE.test(basename(path!)) ? [path!] : [];
    });
    for (let i = 0; i < out.length; i += 200) await git("update-index", "--force-remove", "--", ...out.slice(i, i + 200));
    await git("checkout-index", "-a", "-f", `--prefix=${to.split(sep).join("/")}/`);
  } finally {
    await rm(index, { force: true });
    await rm(`${index}.lock`, { force: true });
  }
}

/** The settings a frontend's code reads, by name, with a made-up value for each. Your own values are never read. */
export function madeUpSettings(root: string, dir: string): Record<string, string> {
  const names = new Set<string>();
  const walk = (at: string, depth: number) => {
    for (const e of readdirSync(at, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const path = join(at, e.name);
      if (e.isDirectory()) {
        if (depth < 12) walk(path, depth + 1);
      } else if (/\.([cm]?[jt]sx?|vue|svelte|html)$/.test(e.name)) {
        const text = readText(path);
        for (const m of text.matchAll(/(?:import\.meta|process)\.env(?:\.|\??\.?\[["'])([A-Za-z_]\w*)|%([A-Z]\w*)%/g)) names.add((m[1] ?? m[2])!);
        // const { VITE_API_URL } = import.meta.env
        for (const m of text.matchAll(/\{([^{}]*)\}\s*=\s*(?:import\.meta|process)\.env\b/g)) for (const n of m[1]!.split(",")) names.add(n.split(/[:=]/)[0]!.trim());
      }
    }
  };
  walk(join(root, dir), 0);
  // Only a frontend's own settings, never one that steers a program, like PATH or NODE_OPTIONS.
  return Object.fromEntries([...names].filter((n) => /^[A-Z][A-Z0-9]*_\w+$/.test(n) && !/^(NODE|NPM|GIT|LD|DYLD)_/.test(n)).map((n) => [n, /URL|URI|HOST|ENDPOINT|API$|ORIGIN|SERVER|BACKEND/.test(n) ? MADE_UP_ADDRESS : "preview"]));
}

/** What a program needs to run at all. Everything else of this computer's settings stays out. */
const KEPT = /^(path|pathext|systemroot|systemdrive|windir|comspec|number_of_processors|processor_architecture|os|lang|lc_all|volta_home|nvm_\w+|fnm_\w+|asdf_\w+|n_prefix)$/i;

/**
 * Loaded into every Node program of a build: no connection opens and no other program starts, but for the builder's own.
 * shortcut: it stops what code does the usual way, not code written to get around it. A real wall needs a sandbox.
 */
const NO_NETWORK = `"use strict";
const net = require("node:net"), dgram = require("node:dgram"), cp = require("node:child_process"), path = require("node:path");
const no = () => new Error("ai-connectors: a preview is built without a network");
net.Socket.prototype.connect = function () { process.nextTick(() => this.destroy(no())); return this; };
dgram.Socket.prototype.send = function (...a) { const f = a[a.length - 1]; if (typeof f === "function") process.nextTick(f, no()); };
dgram.Socket.prototype.connect = function () { throw no(); };
const mine = (file) => /^(node|esbuild|sass|dart)(\\.exe)?$/i.test(path.basename(String(file)));
const spawn = cp.ChildProcess.prototype.spawn;
cp.ChildProcess.prototype.spawn = function (o) { return spawn.call(this, mine(o.file) ? o : { ...o, file: "ai-connectors-not-allowed", args: ["ai-connectors-not-allowed"], envPairs: [] }); };
for (const name of ["spawnSync", "execFileSync"]) { const real = cp[name]; cp[name] = function (file, ...rest) { if (!mine(file)) throw no(); return real.call(this, file, ...rest); }; }
cp.execSync = () => { throw no(); };
require("node:module").syncBuiltinESMExports();
`;

/** One version of the pages as plain files, or why it couldn't be made. */
export interface BuiltPages {
  /** The folder with the files. */
  files: string | null;
  /** What the build printed when it failed. */
  output: string;
}

/** Turn a copied version's frontend into plain files, in `out`. Only the packages' own build step runs, never a script of the project. */
export async function buildPages(copy: string, repo: string, front: Frontend, out: string, signal?: AbortSignal): Promise<BuiltPages> {
  if (front.kind === "files") return { files: join(copy, front.dir), output: "" };
  const links: string[] = [];
  const here = join(copy, front.dir);
  try {
    for (const at of new Set([front.dir, ...projectFolders(copy)])) {
      const theirs = join(repo, at, "node_modules"), ours = join(copy, at, "node_modules");
      if (!existsSync(theirs) || !existsSync(join(copy, at)) || existsSync(ours)) continue;
      await symlink(theirs, ours, process.platform === "win32" ? "junction" : "dir");
      links.push(ours);
    }
    let bin: string | null = null;
    for (let at = here; !bin; at = dirname(at)) {
      const file = join(at, "node_modules", "vite", "bin", "vite.js");
      if (existsSync(file)) bin = file;
      if (at === copy || dirname(at) === at) break;
    }
    if (!bin) return { files: null, output: "Vite isn't installed in this project." };
    const guard = `${out}.no-network.cjs`, home = `${out}.home`;
    await mkdir(home, { recursive: true });
    await writeFile(guard, NO_NETWORK);
    const env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => KEPT.test(k))),
      ...madeUpSettings(copy, front.dir),
      HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home, TMPDIR: home,
      NODE_OPTIONS: `--require "${guard.split(sep).join("/")}"`,
      CI: "1", NO_COLOR: "1", FORCE_COLOR: "0",
    };
    const res = await runCommand(`node "${bin}" build --outDir "${out}" --emptyOutDir --base / --minify false`, here, BUILD_MS, env, signal, {});
    return res.passed && existsSync(join(out, "index.html")) ? { files: out, output: "" } : { files: null, output: res.timedOut ? `The build took longer than ${BUILD_MS / 60_000} minutes.` : res.output.slice(-3_000) };
  } finally {
    await unlinkFolders(copy).catch(() => undefined);
    await rm(`${out}.home`, { recursive: true, force: true }).catch(() => undefined);
    await rm(`${out}.no-network.cjs`, { force: true });
  }
}

/** Remove a preview's folder. The links to your packages go first, so nothing can follow one. */
export async function clearPreview(folder: string): Promise<void> {
  if (!existsSync(folder)) return;
  await unlinkFolders(folder);
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

/** The packages to install before a ticket's version can be built: the first folder and its command, or null. */
export function packagesFirst(copy: string, repo: string, front: Frontend): { dir: string; command: string } | null {
  if (front.kind === "files") return null;
  return missingPackages(copy, { all: true, lender: repo }).find((s) => s.dir === front.dir || !s.dir) ?? null;
}

export interface Versions {
  before: BuiltPages | null;
  after: BuiltPages;
}

/**
 * Both versions of a ticket's pages as plain files, in a folder outside your project. The version before is kept for the
 * ticket's next round, since it stays the same.
 */
export async function bothVersions(o: { repo: string; copy: string; base: string; front: Frontend; folder: string; signal?: AbortSignal }): Promise<Versions> {
  const tree = await snapshot(o.copy);
  const make = async (name: string, version: string) => {
    const code = join(o.folder, `${name}-code`), out = join(o.folder, name);
    await clearPreview(code);
    await rm(out, { recursive: true, force: true });
    await copyVersion(o.repo, version, code);
    const built = await buildPages(code, o.repo, o.front, out, o.signal);
    if (o.front.kind === "files" && built.files) {
      await rm(out, { recursive: true, force: true });
      await rename(join(code, o.front.dir), out);
      built.files = out;
    }
    await clearPreview(code);
    return built;
  };
  const kept = join(o.folder, "before"), mark = join(o.folder, "before.of");
  const same = existsSync(kept) && (await readFile(mark, "utf8").catch(() => "")) === `${o.base} ${o.front.kind} ${o.front.dir}`;
  // One after the other: two builds at once would slow this computer down.
  const after = await make("after", tree);
  let before: BuiltPages | null = same ? { files: kept, output: "" } : null;
  if (!before) {
    await rm(mark, { force: true });
    // The page's own folder may be new, and then there is nothing to show.
    const was = await exec("git", ["cat-file", "-e", `${o.base}:${posix.join(o.front.dir, o.front.kind === "vite" ? "index.html" : ".")}`], { cwd: o.repo, windowsHide: true }).then(() => true, () => o.front.dir === "" && o.front.kind === "files");
    before = was ? await make("before", o.base) : null;
    if (before?.files) await writeFile(mark, `${o.base} ${o.front.kind} ${o.front.dir}`);
  }
  return { before, after };
}

// ---- Answering what a page asks for -----------------------------------------------------------

/** Made-up data for a project's pages, written by the builder from your code and kept for its next tickets. */
export const PreviewData = z.object({
  /** What the page keeps in the browser once someone signed in, like a made-up token. */
  storage: z.record(z.string(), z.string()).default({}),
  answers: z.array(z.object({ method: z.string().default("GET"), path: z.string(), status: z.number().int().min(200).max(599).default(200), body: z.unknown() })).max(60).default([]),
});
export type PreviewData = z.infer<typeof PreviewData>;
export const NO_DATA: PreviewData = { storage: {}, answers: [] };
const MAX_DATA = 60_000;

/** The builder's made-up data, or null when it isn't any. */
export function readData(text: string): PreviewData | null {
  try {
    const at = text.indexOf("{");
    if (at < 0 || text.length > MAX_DATA) return null;
    const got = PreviewData.safeParse(JSON.parse(text.slice(at, text.lastIndexOf("}") + 1)));
    return got.success && (got.data.answers.length || Object.keys(got.data.storage).length) ? got.data : null;
  } catch {
    return null;
  }
}

/** New answers over the old ones, which other pages still need. */
export function mergeData(old: PreviewData, more: PreviewData): PreviewData {
  const key = (a: PreviewData["answers"][number]) => `${a.method.toUpperCase()} ${a.path}`;
  const mine = new Set(more.answers.map(key));
  return { storage: { ...old.storage, ...more.storage }, answers: [...more.answers, ...old.answers.filter((a) => !mine.has(key(a)))].slice(0, 60) };
}

export interface PreviewRequest {
  url: string;
  method: string;
  /** Electron's name for what asks: mainFrame, xhr, image and so on. */
  kind: string;
  origin: string | null;
  /** The browser is about to start a service worker with it. */
  worker: boolean;
  /** Headers it wants to send to another address. */
  asks: string | null;
}

export type PreviewAnswer = { status: number; type: string; body: Buffer | string | null; headers: Record<string, string> } | "google-fonts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf", ".wasm": "application/wasm", ".txt": "text/plain", ".webmanifest": "application/manifest+json", ".mp4": "video/mp4",
};
const WHO = /(^|\/)(me|session|profile|refresh|current-?user|whoami|user|check|verify|status)\/?$/i;

/** Whether an answer's path fits a request's: * stands for one part, and the address before it doesn't matter. */
function fits(path: string, asked: string): boolean {
  const parts = (p: string) => p.replace(/^https?:\/\/[^/]+/i, "").split("?")[0]!.split("/").filter(Boolean);
  const want = parts(path), got = parts(asked);
  if (!want.length || want.length > got.length) return false;
  const tail = got.slice(got.length - want.length);
  return want.every((w, i) => w === "*" || /^:/.test(w) || w === tail[i]);
}

/**
 * Answers every request of a preview's window: the page's own files, made-up data, or nothing. No request goes further
 * than this, whatever its address is. `missing` lists the data requests nobody wrote an answer for.
 */
export function previewServer(files: string, data: PreviewData): { answer: (r: PreviewRequest) => PreviewAnswer; missing: string[] } {
  const missing: string[] = [];
  const root = realpathSync(files);
  const home = new URL(PREVIEW_BASE).origin;
  const fileAt = (path: string): string | null => {
    try {
      const real = realpathSync(join(root, decodeURIComponent(path)));
      const inside = real === root || real.startsWith(root + sep);
      if (!inside) return null;
      if (statSync(real).isFile()) return real;
      return isFile(join(real, "index.html")) ? join(real, "index.html") : null;
    } catch {
      return null;
    }
  };
  const answer = (r: PreviewRequest): PreviewAnswer => {
    const u = new URL(r.url);
    const cors: Record<string, string> = {
      ...(r.origin ? { "access-control-allow-origin": r.origin, "access-control-allow-credentials": "true", "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE", ...(r.asks ? { "access-control-allow-headers": r.asks } : {}) } : {}),
      "cache-control": "no-store",
    };
    const say = (status: number, type = "text/plain", body: Buffer | string | null = null): PreviewAnswer => ({ status, type, body, headers: cors });
    if (r.worker) return say(404);
    if (r.method === "OPTIONS") return say(204);
    const reads = /^(GET|HEAD)$/i.test(r.method);
    if (u.origin === home && reads) {
      const file = fileAt(u.pathname);
      if (file) return say(200, TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", readFileSync(file));
      // A page of an app that draws its own addresses.
      if (r.kind === "mainFrame" || r.kind === "subFrame") {
        const start = fileAt("/index.html");
        return start ? say(200, TYPES[".html"], readFileSync(start)) : say(404);
      }
    }
    if (reads && u.protocol === "https:" && !u.port && /^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname) && ["stylesheet", "font"].includes(r.kind)) return "google-fonts";
    if (r.kind === "ping") return say(204);
    if (r.kind !== "xhr") return say(404);
    const found = data.answers.find((a) => a.method.toUpperCase() === r.method.toUpperCase() && fits(a.path, u.pathname));
    if (found) return say(found.status, "application/json", [204, 304].includes(found.status) ? null : JSON.stringify(found.body ?? null));
    const line = `${r.method} ${u.origin === home ? u.pathname.replace(/^\/preview-api(?=\/)/, "") : u.pathname}`;
    if (!missing.includes(line) && missing.length < 30) missing.push(line);
    // Nobody is signed in and nothing is there, which a page knows how to show. Something sent is taken as fine.
    return reads ? say(WHO.test(u.pathname) ? 401 : 404, "application/json", '{"message":"Preview"}') : say(200, "application/json", "{}");
  };
  return { answer, missing };
}
