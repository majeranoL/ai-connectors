#!/usr/bin/env node
// Stands in for the `codex` CLI in end-to-end tests. Prints JSONL events,
// like `codex exec --json` does.
// Set CODEX_HOME to also write a session log with rate limits, the way Codex does.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const delay = Number(process.env.AI_CONNECTORS_FAKE_DELAY_MS || 0);
if (delay) await new Promise((r) => setTimeout(r, delay));
if (args[0] === "--version") { console.log("codex-cli 9.9.9"); process.exit(0); }
// Signing in, the way `codex login` does it. AI_CONNECTORS_FAKE_SIGNIN is the folder that remembers it.
const signIn = process.env.AI_CONNECTORS_FAKE_SIGNIN;
if (signIn && args[0] === "login") {
  const mark = join(signIn, "codex");
  if (args[1] !== "status") { writeFileSync(mark, "in"); process.exit(0); }
  const loggedIn = existsSync(mark);
  console.error(loggedIn ? "Logged in using ChatGPT" : "Not logged in");
  process.exit(loggedIn ? 0 : 1);
}
// The prompt arrives on standard input, the way ai-connectors sends it.
const prompt = await new Promise((resolve) => {
  let text = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (text += c));
  process.stdin.on("end", () => resolve(text));
});
if (args.at(-1) !== "-" || !prompt.trim()) { console.error("fake: expected the prompt on standard input"); process.exit(2); }
if (process.env.AI_CONNECTORS_FAKE_PROMPT_LOG) appendFileSync(process.env.AI_CONNECTORS_FAKE_PROMPT_LOG, prompt.length + "\n");
const schema = JSON.parse(readFileSync(args[args.indexOf("--output-schema") + 1], "utf8"));
const sandbox = args[args.indexOf("--sandbox") + 1];
const cwd = args[args.indexOf("-C") + 1];
const isReview = "findings" in (schema.properties ?? {});
if (sandbox === "workspace-write") writeFileSync(join(cwd, "from-codex.txt"), "hello\n");
const isCheck = "word" in (schema.properties ?? {});
const output = isCheck
  ? { word: prompt.includes('"again"') ? "again" : "ready" }
  : isReview
  ? { summary: "Codex reviewed it.", findings: [] }
  : { summary: "Codex built it.", plan: null, decisions: [], filesChanged: ["from-codex.txt"], tests: { command: "true", passed: true }, openQuestions: [], next: "Review" };
const ev = (o) => console.log(JSON.stringify(o));
ev({ type: "thread.started", thread_id: "fake-codex-thread" });
ev({ type: "turn.started" });
ev({ type: "item.completed", item: { id: "item_1", type: "agent_message", text: JSON.stringify(output) } });
ev({ type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 0, output_tokens: 20 } });
if (process.env.CODEX_HOME) {
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, "0");
  const day = join(process.env.CODEX_HOME, "sessions", String(now.getFullYear()), p2(now.getMonth() + 1), p2(now.getDate()));
  mkdirSync(day, { recursive: true });
  const used = Number(process.env.AI_CONNECTORS_FAKE_CODEX_USED || 30);
  const resets_at = Math.floor(now.getTime() / 1000) + 3600;
  const log = [
    { timestamp: now.toISOString(), type: "session_meta", payload: { id: "fake-codex-thread" } },
    { timestamp: now.toISOString(), type: "event_msg", payload: { type: "token_count", info: null, rate_limits: { primary: { used_percent: used, window_minutes: 300, resets_at }, secondary: { used_percent: 12, window_minutes: 10080, resets_at: resets_at + 86400 } } } },
  ];
  writeFileSync(join(day, "rollout-2026-12-15T10-00-00-fake-codex-thread.jsonl"), log.map((l) => JSON.stringify(l)).join("\n") + "\n");
}
