#!/usr/bin/env node
// Stands in for GitHub's `gh` in tests. AI_CONNECTORS_FAKE_GH is a folder: it remembers the sign-in and every call,
// and holds the "GitHub" side as <login>/<name>.git, with <login>/<name>.json saying who may see it.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const at = process.env.AI_CONNECTORS_FAKE_GH, args = process.argv.slice(2);
if (args[0] === "--version") { console.log("gh version 9.9.9 (fake)"); process.exit(0); }
const stdin = args.includes("-") ? readFileSync(0, "utf8") : undefined;
appendFileSync(join(at, "calls.jsonl"), JSON.stringify({ args, stdin }) + "\n");
const fail = (say, code = 1) => { console.error(say); process.exit(code); };
const answers = existsSync(join(at, "answers.json")) ? JSON.parse(readFileSync(join(at, "answers.json"), "utf8")) : {};
if (args[0] === "auth" && args[1] === "login") { writeFileSync(join(at, "in"), "lian"); console.log("! First copy your one-time code: ABCD-1234"); process.exit(0); }
if (!existsSync(join(at, "in"))) fail("You are not logged into any GitHub hosts. To log in, run: gh auth login");
const login = readFileSync(join(at, "in"), "utf8");
if (args[0] === "auth") { console.log(`Logged in to github.com account ${login}\n - Token: gho_not-a-real-one`); process.exit(0); }
if (args[0] === "api" && args[1] === "user") { console.log(login); process.exit(0); }
if (args[0] === "repo" && args[1] === "create") {
  const file = join(at, args[2]);
  if (existsSync(file + ".git")) fail(`GraphQL: Name already exists on this account (createRepository)`);
  mkdirSync(file + ".git", { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", file + ".git"]);
  writeFileSync(file + ".json", JSON.stringify({ private: answers.makesPublic ? false : args.includes("--private") }));
  console.log(`https://github.com/${args[2]}`);
  process.exit(0);
}
const repo = args[0] === "api" && /^repos\/([^/]+\/[^/]+)$/.exec(args[1]);
if (repo) { if (!existsSync(join(at, repo[1] + ".json"))) fail("gh: Not Found (HTTP 404)"); process.stdout.write(readFileSync(join(at, repo[1] + ".json"), "utf8")); process.exit(0); }
// Pull requests, kept in pulls.json. A test says one is merged or closed by changing it there.
const pullsFile = join(at, "pulls.json"), pulls = existsSync(pullsFile) ? JSON.parse(readFileSync(pullsFile, "utf8")) : [];
if (args.join(" ").startsWith("api -X POST repos/") && args[3].endsWith("/pulls")) {
  if (answers.pullFails) fail(answers.pullFails);
  const o = JSON.parse(stdin);
  if (pulls.some((p) => p.head === o.head && p.state === "open")) fail("gh: Validation Failed (HTTP 422)\nA pull request already exists for lian:" + o.head);
  const pull = { number: pulls.length + 7, state: "open", merged: false, merge_commit_sha: null, repo: args[3], ...o };
  writeFileSync(pullsFile, JSON.stringify([...pulls, pull]));
  console.log(JSON.stringify(pull));
  process.exit(0);
}
const pull = args[0] === "api" && /\/pulls\/(\d+)$/.exec(args[1]);
if (pull) { const p = pulls.find((x) => x.number === Number(pull[1])); if (!p) fail("gh: Not Found (HTTP 404)"); console.log(JSON.stringify(p)); process.exit(0); }
if (args[0] === "api" && /\/pulls\?head=/.test(args[1])) { console.log(JSON.stringify(pulls.filter((p) => p.state === "open" && args[1].includes(`:${p.head}&`)))); process.exit(0); }
const key = Object.keys(answers).find((k) => args.join(" ").startsWith(k));
if (key) { const a = answers[key]; if (a.fail) fail(a.fail); process.stdout.write(typeof a === "string" ? a : JSON.stringify(a)); process.exit(0); }
fail(`fake gh: ${args.join(" ")}`, 2);
