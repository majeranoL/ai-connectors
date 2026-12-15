#!/usr/bin/env node
// Stands in for the `codex` CLI in end-to-end tests. Prints JSONL events,
// like `codex exec --json` does.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const delay = Number(process.env.AI_CONNECTORS_FAKE_DELAY_MS || 0);
if (delay) await new Promise((r) => setTimeout(r, delay));
if (args[0] === "--version") { console.log("codex-cli 9.9.9"); process.exit(0); }
const schema = JSON.parse(readFileSync(args[args.indexOf("--output-schema") + 1], "utf8"));
const sandbox = args[args.indexOf("--sandbox") + 1];
const cwd = args[args.indexOf("-C") + 1];
const isReview = "findings" in (schema.properties ?? {});
if (sandbox === "workspace-write") writeFileSync(join(cwd, "from-codex.txt"), "hello\n");
const output = isReview
  ? { summary: "Codex reviewed it.", findings: [] }
  : { summary: "Codex built it.", plan: null, decisions: [], filesChanged: ["from-codex.txt"], tests: { command: "true", passed: true }, openQuestions: [], next: "Review" };
const ev = (o) => console.log(JSON.stringify(o));
ev({ type: "thread.started", thread_id: "fake-codex-thread" });
ev({ type: "turn.started" });
ev({ type: "item.completed", item: { id: "item_1", type: "agent_message", text: JSON.stringify(output) } });
ev({ type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 0, output_tokens: 20 } });
