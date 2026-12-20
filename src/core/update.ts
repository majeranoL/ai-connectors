// Is there a newer release than the one running? One plain request to GitHub's public releases page for
// this project, with nothing about you or your projects in it, at most once a day. Turn it off with
// AI_CONNECTORS_NO_UPDATE_CHECK=1. The time and answer of the last look are kept in
// ~/.ai-connectors/update.json, so restarting the app doesn't ask again the same day.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const RELEASES = "https://api.github.com/repos/majeranoL/ai-connectors/releases/latest";
export const RELEASES_PAGE = "https://github.com/majeranoL/ai-connectors/releases/latest";
const DAY = 24 * 60 * 60 * 1000;

/** Where the last look is kept, so a restart doesn't ask again. AI_CONNECTORS_UPDATE_FILE moves it, for tests. */
export function updateFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.AI_CONNECTORS_UPDATE_FILE?.trim() || join(homedir(), ".ai-connectors", "update.json");
}

function readLast(file: string): { at: number; latest: string | null } | null {
  try {
    const d = JSON.parse(readFileSync(file, "utf8")) as { at?: unknown; latest?: unknown };
    return typeof d.at === "number" ? { at: d.at, latest: typeof d.latest === "string" ? d.latest : null } : null;
  } catch {
    return null;
  }
}

function writeLast(file: string, last: { at: number; latest: string | null }): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(last) + "\n");
  } catch {
    // Can't keep it: the next start asks again, which is harmless.
  }
}

export interface UpdateInfo {
  current: string;
  latest: string | null;
  newer: boolean;
  url: string;
}

/** -1, 0 or 1, comparing two versions like 0.2.0 and v0.10.1. Anything after a dash counts as older. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [main = "", pre] = v.trim().replace(/^v/i, "").split("-", 2);
    return { nums: main.split(".").map((n) => Number.parseInt(n, 10) || 0), pre: pre ?? null };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  if (x.pre && !y.pre) return -1;
  if (!x.pre && y.pre) return 1;
  return 0;
}


export async function checkForUpdate(
  current: string,
  opts: { fetch?: typeof fetch; env?: NodeJS.ProcessEnv; now?: number; fresh?: boolean } = {},
): Promise<UpdateInfo> {
  const env = opts.env ?? process.env;
  const now = opts.now ?? Date.now();
  const none: UpdateInfo = { current, latest: null, newer: false, url: RELEASES_PAGE };
  if (env.AI_CONNECTORS_NO_UPDATE_CHECK === "1") return none;
  const file = updateFile(env);
  const cached = readLast(file);
  if (!opts.fresh && cached && now - cached.at < DAY && now >= cached.at) {
    return { ...none, latest: cached.latest, newer: !!cached.latest && compareVersions(cached.latest, current) > 0 };
  }
  try {
    const res = await (opts.fetch ?? fetch)(RELEASES, {
      headers: { accept: "application/vnd.github+json", "user-agent": "ai-connectors-app" },
      signal: AbortSignal.timeout(8_000),
    });
    const data = res.ok ? ((await res.json()) as { tag_name?: unknown; draft?: unknown; prerelease?: unknown }) : null;
    const latest = data && typeof data.tag_name === "string" && !data.draft && !data.prerelease ? data.tag_name.replace(/^v/i, "") : null;
    writeLast(file, { at: now, latest });
    return { ...none, latest, newer: !!latest && compareVersions(latest, current) > 0 };
  } catch {
    // Offline or GitHub is busy: say nothing, and try again tomorrow.
    writeLast(file, { at: now, latest: null });
    return none;
  }
}
