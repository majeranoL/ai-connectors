// A finished ticket as a pull request on GitHub: its text, its branch, and where it stands there. Opening one is only
// ever your press, it always goes to the project your branch pushes to, and nothing here merges, closes or comments.
import type { Exec } from "../adapters/process.js";
import { gh, GitHubError } from "./github.js";

/** Saved with the ticket. */
export interface PullRequest {
  number: number;
  url: string;
  repo: string;
  /** The branch it holds, and the one it would go into. */
  branch: string;
  base: string;
  remote: string;
}

/** "owner/name" for an address on github.com, or null. */
export function repoOf(url: string): string | null {
  return /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([A-Za-z0-9][A-Za-z0-9-_]*\/[A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(url)?.[1] ?? null;
}

export function branchNameFor(id: string, title: string): string {
  const words = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-[^-]*$/, (m, at: number, all: string) => (all.length === 40 ? "" : m)).replace(/-+$/, "");
  return [id.toLowerCase(), words].filter(Boolean).join("-");
}

export function pullText(t: { title: string; summary?: string | undefined; acceptance: string[]; closes?: number | undefined }): { title: string; body: string } {
  const parts = [t.summary?.trim(), t.acceptance.length ? `**Done when**\n\n${t.acceptance.map((a) => `- ${a}`).join("\n")}` : "", t.closes ? `Closes #${t.closes}` : ""];
  return { title: t.title, body: `${parts.filter(Boolean).join("\n\n")}\n` };
}

interface Answer {
  number?: unknown;
  state?: unknown;
  merged?: unknown;
  merge_commit_sha?: unknown;
}

const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Opens it and answers with its number. One that is open for this branch already counts as opened. */
export async function openPull(exec: Exec, repo: string, o: { title: string; body: string; head: string; base: string }): Promise<number> {
  // The words go in as data, on standard input, so none of them can be read as an option.
  const r = await gh(exec, ["api", "-X", "POST", `repos/${repo}/pulls`, "--input", "-"], { input: JSON.stringify(o), timeoutMs: 60_000 });
  let got = r.code === 0 ? (json(r.stdout) as Answer | null) : null;
  if (!got && /already exists/i.test(`${r.stdout}${r.stderr}`)) {
    const list = await gh(exec, ["api", `repos/${repo}/pulls?head=${repo.split("/")[0]}:${o.head}&state=open`]);
    got = list.code === 0 ? ((json(list.stdout) as Answer[] | null)?.[0] ?? null) : null;
  }
  if (typeof got?.number !== "number") throw new GitHubError(`The work is on GitHub, on the branch ${o.head}, but the pull request didn't open. Press it again, or open it on github.com.`);
  return got.number;
}

export interface PullState {
  state: "open" | "merged" | "closed";
  /** The commit it went in with. */
  commit: string | null;
}

export async function readPull(exec: Exec, pr: Pick<PullRequest, "repo" | "number">): Promise<PullState> {
  const r = await gh(exec, ["api", `repos/${pr.repo}/pulls/${pr.number}`]);
  const got = r.code === 0 ? (json(r.stdout) as Answer | null) : null;
  if (!got) throw new GitHubError("GitHub didn't say how the pull request stands. Check your internet connection and that you're signed in, then try again.");
  const sha = typeof got.merge_commit_sha === "string" && /^[0-9a-f]{40,64}$/.test(got.merge_commit_sha) ? got.merge_commit_sha : null;
  return { state: got.merged === true ? "merged" : got.state === "closed" ? "closed" : "open", commit: got.merged === true ? sha : null };
}
