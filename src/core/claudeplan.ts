// Which plan Claude Code is signed in with, from `claude auth status`. It reads this computer only and uses no tokens.
import { execFileCapture } from "../adapters/process.js";
import { checkSignIn, type SignIn } from "./connect.js";

/** plan is null when Claude Code doesn't say, or isn't signed in. pays is key when it runs on an API key, which has no plan limits. */
export type ClaudeSays = Pick<SignIn, "pays" | "plan">;

const KEEP_MS = 10 * 60_000;
let last: { at: number; says: Promise<ClaudeSays> } | null = null;

/** The answer is kept for ten minutes, since a program starts for each. fresh asks again, like after you signed in. */
export function claudeSays(fresh = false): Promise<ClaudeSays> {
  if (!last || fresh || Date.now() - last.at > KEEP_MS) {
    const says = checkSignIn("claude", process.env.AI_CONNECTORS_CLAUDE_BIN ?? "claude", execFileCapture)
      .then((s) => (s.state === "in" ? { pays: s.pays, plan: s.plan } : { pays: null, plan: null }))
      .catch(() => ({ pays: null, plan: null }));
    last = { at: Date.now(), says };
  }
  return last.says;
}
