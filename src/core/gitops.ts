import { labelOf } from "./agents.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { AgentAdapter } from "../adapters/types.js";
import type { Recipe } from "./recipe.js";
import { jsonSchemaFor, type AgentName } from "./schemas.js";

const run = promisify(execFile);

async function git(cwd: string, args: string[], timeout = 30_000): Promise<string> {
  const { stdout } = await run("git", ["-c", "core.longpaths=true", ...args], {
    cwd,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    timeout,
    // Never wait on a password typed in a terminal nobody can see. Git's own credential helper
    // (Git Credential Manager on Windows) still signs in the way it always does.
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return stdout.trim();
}

/** The agent or team member that handles git: the first one with "Handles git" ticked. */
export interface GitHelper {
  agent: AgentName;
  model: string | null;
  name: string;
  about: string | null;
  /** Start with only the tools it needs, as the project's token saving says. */
  light?: boolean;
}

export function gitHelperFor(recipe: Recipe): GitHelper | null {
  const light = recipe.saving?.lightStart ? { light: true } : {};
  if (recipe.team) {
    const m = recipe.team.members.find((x) => x.git);
    return m ? { agent: m.cli, model: m.model, name: m.name, about: m.about, ...light } : null;
  }
  for (const agent of ["claude", "codex"] as const) {
    const a = recipe.agents[agent];
    if (a.git) return { agent, model: a.model, name: labelOf(agent), about: a.about, ...light };
  }
  return null;
}

export const CommitMessage = z
  .object({
    subject: z.string().describe("One line, at most 72 characters, in the imperative, like the repository's own commits."),
    body: z.string().describe("A short body: what changed and why, wrapped at about 72 characters. Empty if the subject says it all."),
  })
  .strict();
export type CommitMessage = z.infer<typeof CommitMessage>;

const COMMIT_SCHEMA = jsonSchemaFor(CommitMessage);
const MAX_PROMPT_DIFF = 30_000;

/** Lines that credit an AI or a tool, which the commit must not carry: it goes out under your own name. */
const ATTRIBUTION = /^\s*(co-authored-by:|signed-off-by:|generated (with|by)\b|🤖)/i;

/** Tidy an agent's commit message: no attribution lines, a short first line, and the body wrapped as given. */
export function cleanCommitMessage(msg: CommitMessage, fallback: string): string {
  const subject = (msg.subject.split(/\r?\n/)[0] ?? "").trim().replace(/\.$/, "");
  const body = msg.body
    .split(/\r?\n/)
    .filter((l) => !ATTRIBUTION.test(l))
    .join("\n")
    .trim();
  const first = subject && !ATTRIBUTION.test(subject) ? (subject.length > 72 ? `${subject.slice(0, 71).trimEnd()}…` : subject) : fallback;
  return body ? `${first}\n\n${body}` : first;
}

/** The message without asking an AI: the task, and the session's own text for the whole ticket, or else what each build and fix reported. */
export function commitFromReport(subject: string, history: ReadonlyArray<{ phase: string; role: string; summary: string }>, commit?: string): string {
  const reports = history.filter((h) => h.role !== "review" && h.phase !== "plan").map((h) => h.summary.trim());
  return cleanCommitMessage({ subject, body: commit || [...new Set(reports)].join("\n\n") }, subject);
}

export function commitPrompt(info: {
  task: string;
  plan: string | null;
  files: Array<{ path: string; status: string }>;
  diff: string;
  recent: string[];
  about: string | null;
}): string {
  const diff = info.diff.length > MAX_PROMPT_DIFF ? `${info.diff.slice(0, MAX_PROMPT_DIFF)}\n…(cut for length)` : info.diff;
  return [
    "You handle git for a team that works on this project through ai-connectors.",
    info.about ? `What you do here, in the person's words: ${info.about}` : "",
    "The person is keeping the changes below. Write the commit message for them. ai-connectors makes the commit itself, under the person's own git name, so don't run git.",
    "Rules: write it as the person would, in the style of the repository's recent commits. Say what changed and why. No lines that credit an AI or a tool (no Co-authored-by, Signed-off-by or \"Generated with\").",
    "",
    `Task: ${info.task}`,
    info.plan ? `\nPlan that was approved:\n${info.plan.slice(0, 4000)}` : "",
    "",
    "Recent commits in this repository, newest first:",
    ...(info.recent.length ? info.recent.map((s) => `- ${s}`) : ["(none yet)"]),
    "",
    "Files changed:",
    ...info.files.map((f) => `- ${f.status} ${f.path}`),
    "",
    "<diff>",
    diff,
    "</diff>",
  ]
    .filter((l, i, all) => !(l === "" && all[i - 1] === ""))
    .join("\n");
}

/** Ask the git helper for a commit message. Returns null when it can't write one; the caller falls back. */
export async function writeCommitMessage(
  adapter: AgentAdapter,
  helper: GitHelper,
  cwd: string,
  info: Parameters<typeof commitPrompt>[0],
  fallback: string,
): Promise<string | null> {
  const outcome = await adapter.run({ prompt: commitPrompt({ ...info, about: helper.about }), cwd, access: "read", schema: COMMIT_SCHEMA, model: helper.model, light: helper.light });
  if (outcome.kind !== "ok") return null;
  const parsed = CommitMessage.safeParse(outcome.output);
  return parsed.success ? cleanCommitMessage(parsed.data, fallback) : null;
}

export async function recentSubjects(repoDir: string, n = 10): Promise<string[]> {
  return (await git(repoDir, ["log", `-${n}`, "--format=%s"]).catch(() => "")).split("\n").filter(Boolean);
}

export class PushError extends Error {}

export interface PushStatus {
  branch: string | null;
  /** The remote it would push to, with any password or token taken out of its address. */
  remote: { name: string; url: string } | null;
  /** The branch it pushes to on the remote. */
  upstream: string | null;
  /** Commits on your branch that the remote doesn't have yet, newest first (at most 30 listed). */
  commits: Array<{ sha: string; subject: string }>;
  ahead: number;
  head: string | null;
  /** Why it can't push right now, in plain words. */
  blocked: string | null;
}

/** Take any user name, password or token out of a remote's address before showing it. */
export function safeUrl(url: string): string {
  return url.replace(/^(\w+:\/\/)[^@/]+@/, "$1");
}

/** Whether a branch at head moved by exactly this keep: its merge sits right on head, with nobody's commit in between. */
export async function keptOnto(repoDir: string, kept: { target: string; commit: string | null }, branch: string, head: string): Promise<boolean> {
  if (kept.target !== branch) return false;
  return !kept.commit || (await git(repoDir, ["rev-parse", `${kept.commit}^1`]).catch(() => null)) === head;
}

/** What a push would send, and where. */
export async function pushStatus(repoDir: string): Promise<PushStatus> {
  const branch = await git(repoDir, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => null);
  const head = await git(repoDir, ["rev-parse", "HEAD"]).catch(() => null);
  const empty: PushStatus = { branch, remote: null, upstream: null, commits: [], ahead: 0, head, blocked: null };
  if (!branch) return { ...empty, blocked: "Your project isn't on a branch right now, so there's nothing to push. Check out a branch first." };
  if (!head) return { ...empty, blocked: "This project has no commits yet." };
  const remotes = (await git(repoDir, ["remote"]).catch(() => "")).split("\n").filter(Boolean);
  const tracking = await git(repoDir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).catch(() => null);
  const name = tracking ? tracking.split("/")[0]! : remotes.includes("origin") ? "origin" : (remotes[0] ?? null);
  if (!name) return { ...empty, blocked: "This project isn't on GitHub yet. Press Publish to GitHub on the Office page first." };
  const url = await git(repoDir, ["remote", "get-url", "--push", name]).catch(() => "");
  const upstream = tracking ?? `${name}/${branch}`;
  const known = await git(repoDir, ["rev-parse", "--verify", "--quiet", `refs/remotes/${upstream}`]).catch(() => null);
  const range = known ? [`${upstream}..HEAD`] : ["HEAD", "--not", "--remotes"];
  const ahead = Number(await git(repoDir, ["rev-list", "--count", ...range]).catch(() => "0")) || 0;
  const log = await git(repoDir, ["log", "-30", "--format=%H%x09%s", ...range]).catch(() => "");
  const commits = log
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [sha, ...rest] = l.split("\t");
      return { sha: sha!, subject: rest.join("\t") };
    });
  return {
    branch,
    remote: { name, url: safeUrl(url) },
    upstream,
    commits,
    ahead,
    head,
    blocked: ahead ? null : "Nothing to push: the remote already has every commit on this branch.",
  };
}

/** Lets git ask GitHub's own tool for the sign-in, after (or, with `only`, in place of) the ways it already has. Git talks to it directly: the app sees nothing. */
export const viaGh = (only = false) => [...(only ? ["-c", "credential.https://github.com.helper="] : []), "-c", "credential.https://github.com.helper=!gh auth git-credential"];

/**
 * Push your branch, exactly as you confirmed it: the same remote, branch and newest commit.
 * Never forces, and never runs on its own: the app and the CLI call it only after you say yes.
 */
export async function pushBranch(repoDir: string, confirmed: { remote: string; branch: string; head: string }, more: string[] = []): Promise<{ pushed: number; to: string; output: string }> {
  const now = await pushStatus(repoDir);
  if (now.blocked) throw new PushError(now.blocked);
  if (now.remote?.name !== confirmed.remote || now.branch !== confirmed.branch || now.head !== confirmed.head) {
    throw new PushError("Your branch changed since you looked, so I didn't push. Look again and confirm the new commits.");
  }
  const setUpstream = now.upstream && (await git(repoDir, ["rev-parse", "--abbrev-ref", "@{u}"]).catch(() => null)) ? [] : ["--set-upstream"];
  try {
    const { stderr, stdout } = await run("git", [...more, "push", "--porcelain", ...setUpstream, confirmed.remote, `HEAD:refs/heads/${confirmed.branch}`], {
      cwd: repoDir,
      windowsHide: true,
      timeout: 180_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return { pushed: now.ahead, to: `${confirmed.remote}/${confirmed.branch}`, output: `${stdout}${stderr}`.trim() };
  } catch (err) {
    const text = String((err as { stderr?: string }).stderr || (err as Error).message);
    throw new PushError(pushHint(text));
  }
}

/** Git's own words, with a plain hint for the usual reasons a push fails. */
export function pushHint(text: string): string {
  const said = safeUrl(text.trim().split("\n").slice(-6).join("\n")).replace(/(https?:\/\/)[^@\s/]+@/g, "$1");
  let hint = "";
  if (/rejected|non-fast-forward|fetch first/i.test(text)) hint = "GitHub has commits you don't have yet. Pull them first (git pull), then push again. I never force a push.";
  else if (/without `workflow` scope/i.test(text)) hint = "GitHub wants an extra permission for files in .github/workflows. In a terminal, run gh auth refresh -s workflow, then push again.";
  else if (/authentication|could not read username|permission denied|403|terminal prompts disabled/i.test(text))
    hint = "Git couldn't sign in to GitHub. Push once from a terminal (git push) so Git saves your sign-in, then try again here.";
  else if (/could not resolve host|unable to access|timed out/i.test(text)) hint = "Git couldn't reach GitHub. Check your internet connection and try again.";
  return hint ? `${hint}\n\nGit said:\n${said}` : `The push didn't go through. Git said:\n${said}`;
}

/** How many commits lead up to this one. */
export async function commitCount(repoDir: string, head: string): Promise<number> {
  return Number(await git(repoDir, ["rev-list", "--count", head]));
}

export async function addRemote(repoDir: string, name: string, url: string): Promise<void> {
  await git(repoDir, ["remote", "add", name, url]);
}

/** The address a remote was given, before any rewriting of git's own. */
export async function remoteUrl(repoDir: string, name: string): Promise<string> {
  return git(repoDir, ["config", "--get", `remote.${name}.pushurl`]).catch(() => git(repoDir, ["config", "--get", `remote.${name}.url`])).catch(() => "");
}

/** Sends one commit as a new branch. A name that's taken by other work gets a number; one that holds this commit already is used again. */
export async function pushAs(repoDir: string, remote: string, commit: string, name: string): Promise<string> {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  try {
    const { stdout } = await run("git", [...viaGh(), "ls-remote", "--heads", remote], { cwd: repoDir, windowsHide: true, timeout: 60_000, maxBuffer: 16 * 1024 * 1024, env });
    const there = new Map(stdout.split("\n").filter(Boolean).map((l) => l.split("\t") as [string, string]).map(([sha, ref]) => [ref.replace("refs/heads/", ""), sha]));
    let to = name;
    for (let i = 2; there.has(to) && there.get(to) !== commit; i++) to = `${name}-${i}`;
    if (!there.has(to)) await run("git", [...viaGh(), "push", "--porcelain", remote, `${commit}:refs/heads/${to}`], { cwd: repoDir, windowsHide: true, timeout: 180_000, env });
    return to;
  } catch (err) {
    throw new PushError(pushHint(String((err as { stderr?: string }).stderr || (err as Error).message)));
  }
}

/**
 * Brings your branch up to what the remote has, only when that is a plain step forward. `needs` is the commit that has to
 * be in there. Anything of yours in the way means nothing changes.
 */
export async function stepForward(repoDir: string, remote: string, branch: string, needs: string | null): Promise<void> {
  try {
    await run("git", [...viaGh(), "fetch", "--quiet", remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`], { cwd: repoDir, windowsHide: true, timeout: 180_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  } catch (err) {
    throw new PushError(pushHint(String((err as { stderr?: string }).stderr || (err as Error).message)));
  }
  const theirs = await git(repoDir, ["rev-parse", `refs/remotes/${remote}/${branch}`]);
  const holds = (a: string, b: string) => git(repoDir, ["merge-base", "--is-ancestor", a, b]).then(() => true, () => false);
  if (needs && !(await holds(needs, theirs))) throw new PushError(`The merged work isn't on ${branch} on GitHub. Look at the pull request there.`);
  if (await holds(theirs, "HEAD")) return;
  if (!(await holds("HEAD", theirs))) throw new PushError(`Your ${branch} and GitHub's both have new commits, so nothing was changed. Run git pull in a terminal, then press Get the latest again.`);
  try {
    await git(repoDir, ["merge", "--ff-only", "--quiet", theirs]);
  } catch (err) {
    const files = /overwritten by merge:\n((?:\t.*\n)+)/.exec(String((err as { stderr?: string }).stderr))?.[1]?.split("\n").map((f) => f.trim()).filter(Boolean) ?? [];
    throw new PushError(`You have work of your own ${files.length ? `in ${files.slice(0, 5).join(", ")}` : "in the way"} that the update would replace, so nothing was changed. Commit it or put it aside first.`);
  }
}
