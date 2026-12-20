// A small log of what went wrong, for the person to read or send when something breaks: crashes,
// errors the app answered with, and tasks that failed. It lives in ~/.ai-connectors/logs/app.log, never
// in a project, and anything that looks like a key is blanked out before it's written.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { homedir, platform, arch, release } from "node:os";
import { dirname, join } from "node:path";

const MAX_BYTES = 1024 * 1024;

/** Where the log lives. AI_CONNECTORS_LOG_FILE moves it, for tests. */
export function logFile(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const own = env.AI_CONNECTORS_LOG_FILE?.trim();
  return own ? own : join(home, ".ai-connectors", "logs", "app.log");
}

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /(authorization|api[-_]?key|x-api-key|token|password|secret)(["':=\s]+)(?:Bearer\s+)?[^\s"',}]{6,}/gi,
  /([?&](?:key|token|access_token)=)[^&\s]+/gi,
];

/** Blank out anything that looks like a key, token or password. */
export function redact(text: string): string {
  let out = text;
  for (const re of SECRETS) {
    out = out.replace(re, (m, a?: string, b?: string) => (typeof a === "string" && typeof b === "string" && !/^-/.test(m) ? `${a}${b}[hidden]` : "[hidden]"));
  }
  return out;
}

/** Write one problem to the log. Never throws: a log that can't be written must not break the app. */
export function logProblem(where: string, problem: unknown, file = logFile()): void {
  try {
    const e = problem as { stack?: unknown; message?: unknown };
    const text = typeof e?.stack === "string" ? e.stack : typeof e?.message === "string" ? e.message : String(problem);
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(file) && statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`);
    appendFileSync(file, `${new Date().toISOString()} [${where}] ${redact(text).trim()}\n`);
  } catch {
    // nothing more to do
  }
}

/** The newest lines of the log, oldest first. */
export function recentProblems(lines = 150, file = logFile()): string[] {
  try {
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8").trimEnd().split("\n").filter(Boolean).slice(-lines);
  } catch {
    return [];
  }
}

/** A report to paste into an issue: versions, the system and the newest problems, with keys blanked out. */
export function problemReport(info: { version: string; electron?: string | undefined; tools?: string[] }, file = logFile()): string {
  const lines = [
    "ai-connectors problem report",
    `version: ${info.version}`,
    `system: ${platform()} ${release()} (${arch()})`,
    `node: ${process.versions.node}${info.electron ? `, electron: ${info.electron}` : ""}`,
    ...(info.tools?.length ? ["tools:", ...info.tools.map((t) => `  ${t}`)] : []),
    "",
    "newest problems:",
    ...(recentProblems(150, file).map((l) => `  ${l}`) || []),
  ];
  if (lines[lines.length - 1] === "newest problems:") lines.push("  (none logged)");
  return redact(lines.join("\n"));
}
