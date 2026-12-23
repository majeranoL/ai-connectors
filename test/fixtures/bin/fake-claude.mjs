#!/usr/bin/env node
// Stands in for the `claude` CLI in end-to-end tests. Prints stream-json lines,
// like `claude -p --output-format stream-json --verbose` does, ending with the result.
// Set AI_CONNECTORS_FAKE_CLAUDE_UTILIZATION (0 to 1) to add a rate_limit_event.
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const delay = Number(process.env.AI_CONNECTORS_FAKE_DELAY_MS || 0);
if (delay) await new Promise((r) => setTimeout(r, delay));
if (args[0] === "--version") { console.log("9.9.9 (Fake Claude Code)"); process.exit(0); }
// Signing in, the way `claude auth` does it. AI_CONNECTORS_FAKE_SIGNIN is the folder that remembers it.
const signIn = process.env.AI_CONNECTORS_FAKE_SIGNIN;
if (signIn && args[0] === "auth") {
  const mark = join(signIn, "claude");
  if (args[1] === "login") { await new Promise((r) => setTimeout(r, Number(process.env.AI_CONNECTORS_FAKE_SIGNIN_WAIT || 0))); console.log("If the browser didn't open, visit: https://claude.ai/oauth/authorize?code=not-a-real-one"); writeFileSync(mark, "in"); process.exit(0); }
  const loggedIn = existsSync(mark);
  console.log(JSON.stringify({ loggedIn, authMethod: loggedIn ? "claude.ai" : "none" }));
  process.exit(loggedIn ? 0 : 1);
}
// The prompt arrives on standard input, the way ai-connectors sends it.
const prompt = await new Promise((resolve) => {
  let text = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (text += c));
  process.stdin.on("end", () => resolve(text));
});
if (args[0] !== "-p" || !args[1] || !prompt.trim()) { console.error("fake: expected the prompt on standard input"); process.exit(2); }
if (process.env.AI_CONNECTORS_FAKE_PROMPT_LOG) appendFileSync(process.env.AI_CONNECTORS_FAKE_PROMPT_LOG, prompt.length + "\n");
const schema = JSON.parse(args[args.indexOf("--json-schema") + 1]);
const writes = args.includes("acceptEdits");
const isReview = "findings" in (schema.properties ?? {});
if (writes) writeFileSync("from-claude.txt", "hello\n");
const isCheck = "word" in (schema.properties ?? {});
// PM mode: the PM sizes a ticket, then calls each subagent it was given, and they report back.
const isSizing = "size" in (schema.properties ?? {});
const isPmWork = "outcome" in (schema.properties ?? {});
const crew = args.includes("--agents") ? Object.keys(JSON.parse(args[args.indexOf("--agents") + 1])) : [];
const output = isSizing
  ? { size: "normal", why: "A small change with a check.", questions: [], plan: "1. Write from-claude.txt", files: ["from-claude.txt"], findings: [], estimateTokens: 200000, touches: [], needs: [], summary: "Write one file." }
  : isPmWork
  ? { outcome: "done", summary: "The team built and checked it.", filesChanged: ["from-claude.txt"], qa: { called: crew.some((c) => c.startsWith("qa-")), passed: true, findings: [] }, question: null, decisions: [], lessons: [] }
  : isCheck
  ? { word: prompt.includes('"again"') ? "again" : "ready" }
  : isReview
  ? { summary: "Claude reviewed it.", findings: [] }
  : { summary: "Claude planned it.", plan: "1. Write from-codex.txt", decisions: ["One file is enough"], filesChanged: [], tests: { command: null, passed: null }, openQuestions: [], next: "Build" };
const line = (o) => console.log(JSON.stringify(o));
const session_id = "fake-claude-session";
line({ type: "system", subtype: "init", session_id });
const utilization = process.env.AI_CONNECTORS_FAKE_CLAUDE_UTILIZATION;
if (utilization) {
  line({
    type: "rate_limit_event",
    rate_limit_info: { status: "allowed", rateLimitType: "five_hour", utilization: Number(utilization), resetsAt: Math.floor(Date.now() / 1000) + 3600 },
    uuid: "00000000-0000-4000-8000-000000000001",
    session_id,
  });
}
if (isPmWork) {
  crew.forEach((who, i) => {
    const id = `call-${i}`;
    line({ type: "assistant", parent_tool_use_id: null, message: { id: `pm-${i}`, usage: { input_tokens: 100, output_tokens: 10 }, content: [{ type: "tool_use", id, name: "Agent", input: { subagent_type: who, description: `Job for ${who}`, prompt: "go" } }] } });
    line({ type: "assistant", parent_tool_use_id: id, message: { id: `sub-${i}`, usage: { input_tokens: 1000, output_tokens: 100 }, content: [] } });
    line({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: `${who} is done.` }] }] } });
  });
}
line({ type: "result", subtype: "success", is_error: false, result: "ok", session_id, total_cost_usd: 0.01, usage: { input_tokens: 50, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, structured_output: output });
