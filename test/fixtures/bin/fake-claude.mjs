#!/usr/bin/env node
// Stands in for the `claude` CLI in end-to-end tests. Prints stream-json lines,
// like `claude -p --output-format stream-json --verbose` does, ending with the result.
// Set AI_CONNECTORS_FAKE_CLAUDE_UTILIZATION (0 to 1) to add a rate_limit_event.
import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const delay = Number(process.env.AI_CONNECTORS_FAKE_DELAY_MS || 0);
if (delay) await new Promise((r) => setTimeout(r, delay));
if (args[0] === "--version") { console.log("9.9.9 (Fake Claude Code)"); process.exit(0); }
const schema = JSON.parse(args[args.indexOf("--json-schema") + 1]);
const writes = args.includes("acceptEdits");
const isReview = "findings" in (schema.properties ?? {});
if (writes) writeFileSync("from-claude.txt", "hello\n");
const output = isReview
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
line({ type: "result", subtype: "success", is_error: false, result: "ok", session_id, total_cost_usd: 0.01, usage: { input_tokens: 50, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, structured_output: output });
