// Is there a newer release than the one running? One plain request to GitHub's public releases page for
// this project, with nothing about you or your projects in it, at most once a day. Turn it off with
// AI_CONNECTORS_NO_UPDATE_CHECK=1.
const RELEASES = "https://api.github.com/repos/majeranoL/ai-connectors/releases/latest";
export const RELEASES_PAGE = "https://github.com/majeranoL/ai-connectors/releases/latest";
const DAY = 24 * 60 * 60 * 1000;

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

let cached: { at: number; latest: string | null } | null = null;

export async function checkForUpdate(
  current: string,
  opts: { fetch?: typeof fetch; env?: NodeJS.ProcessEnv; now?: number; fresh?: boolean } = {},
): Promise<UpdateInfo> {
  const env = opts.env ?? process.env;
  const now = opts.now ?? Date.now();
  const none: UpdateInfo = { current, latest: null, newer: false, url: RELEASES_PAGE };
  if (env.AI_CONNECTORS_NO_UPDATE_CHECK === "1") return none;
  if (!opts.fresh && cached && now - cached.at < DAY) {
    return { ...none, latest: cached.latest, newer: !!cached.latest && compareVersions(cached.latest, current) > 0 };
  }
  try {
    const res = await (opts.fetch ?? fetch)(RELEASES, {
      headers: { accept: "application/vnd.github+json", "user-agent": "ai-connectors-app" },
      signal: AbortSignal.timeout(8_000),
    });
    const data = res.ok ? ((await res.json()) as { tag_name?: unknown; draft?: unknown; prerelease?: unknown }) : null;
    const latest = data && typeof data.tag_name === "string" && !data.draft && !data.prerelease ? data.tag_name.replace(/^v/i, "") : null;
    cached = { at: now, latest };
    return { ...none, latest, newer: !!latest && compareVersions(latest, current) > 0 };
  } catch {
    // Offline or GitHub is busy: say nothing, and try again tomorrow.
    cached = { at: now, latest: null };
    return none;
  }
}
