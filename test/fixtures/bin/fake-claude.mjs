#!/usr/bin/env node
// Stands in for the `claude` CLI in end-to-end tests. Prints one result object,
// like `claude -p --output-format json` does.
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
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "ok", session_id: "fake-claude-session", total_cost_usd: 0.01, structured_output: output }));
