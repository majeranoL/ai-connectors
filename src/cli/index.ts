#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Command, InvalidArgumentError } from "commander";
import { startOffice } from "../office/server.js";
import { defaultRecipe, RecipeError } from "../core/recipe.js";
import { parseTokens } from "../core/saving.js";
import { createInterface } from "node:readline/promises";
import {
  agentsCommand,
  needOffice,
  officesCommand,
  bestCommand,
  limitsCommand,
  teamCommand,
  chatCommand,
  doctorCommand,
  initCommand,
  makeAdapters,
  memoryCommand,
  repoDirFor,
  resumeCommand,
  skillsCommand,
  pushCommand,
  qaCommand,
  deployCommand,
  runCommand,
  savingCommand,
  statusCommand,
  usageCommand,
  type AgentFlags,
  type QuickOptions,
} from "./commands.js";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
const print = (line: string) => console.log(line);

function wholeNumber(value: string): number {
  const n = Number.parseInt(value, 10);
  if (!Number.isInteger(n) || n < 0) throw new InvalidArgumentError("must be a whole number of 0 or more");
  return n;
}

function positiveInt(value: string): number {
  const n = Number.parseInt(value, 10);
  if (!Number.isInteger(n) || n < 1) throw new InvalidArgumentError("must be a whole number of 1 or more");
  return n;
}

async function withOffice<T>(enabled: boolean | undefined, port: number | undefined, fn: () => Promise<T>): Promise<T> {
  if (!enabled) return fn();
  const office = await startOffice(await repoDirFor(process.cwd()), port);
  print(`AI Office: ${office.url}`);
  try {
    return await fn();
  } finally {
    print(`The office stays open at ${office.url}. Press Ctrl+C to close it.`);
  }
}

type RunFlags = { recipe?: string; maxRounds?: number; swap?: boolean; office?: boolean; in?: string; port?: number; lean?: boolean; budget?: number; full?: boolean } & AgentFlags & QuickOptions;

function tokens(value: string): number {
  const n = parseTokens(value);
  if (!n) throw new InvalidArgumentError("give a number of tokens, like 300000, 300k or 1.5m");
  return n;
}

function tokensOrNone(value: string): number | null {
  const n = parseTokens(value);
  if (n === undefined) throw new InvalidArgumentError("give a number of tokens, like 300k, or none");
  return n;
}

const program = new Command()
  .name("ai-connectors")
  .description("Plan with Claude, build with Codex, review with Claude, without being the message bus.")
  .version(pkg.version);

/** Asks one question and waits for the answer. Without a person at the terminal there is nobody to ask. */
function askInTerminal(): ((q: string) => Promise<string>) | undefined {
  if (!process.stdin.isTTY) return undefined;
  return async (q) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await rl.question(q);
    } finally {
      rl.close();
    }
  };
}

program
  .command("init")
  .description("Add ai-connectors.yaml, a shared AGENTS.md and the shared brain to this repo")
  .option("--vault <path>", "Obsidian vault to use as the shared brain")
  .option("--force", "Overwrite an existing ai-connectors.yaml")
  .option("--classic", "Start with Claude and Codex sharing the work, instead of no agents")
  .action(async (opts: { vault?: string; force?: boolean; classic?: boolean }) => {
    await initCommand(process.cwd(), { ...opts, check: makeAdapters(defaultRecipe()) }, print);
  });

const RUN_STOP = "Stopping. The run pauses where it is; pick it up with `ai-connectors resume`. Press Ctrl+C again to quit now.";
const CHAT_STOP = 'Stopping. Say "go on" to pick it up. Press Ctrl+C again to quit now.';

/** The first Ctrl+C stops the work cleanly so it can be picked up; a second one quits. */
async function withStop<T>(go: (signal: AbortSignal) => Promise<T>, message = RUN_STOP): Promise<T> {
  const stop = new AbortController();
  const onInt = () => {
    if (stop.signal.aborted) process.exit(130);
    print(`\n${message}`);
    stop.abort();
  };
  process.on("SIGINT", onInt);
  try {
    return await go(stop.signal);
  } finally {
    process.off("SIGINT", onInt);
  }
}

program
  .command("run")
  .description("Run a task through the recipe: plan, review, build, review, fix")
  .argument("<task>", "What you want done, in plain words")
  .option("--recipe <file>", "Recipe file to use instead of ai-connectors.yaml")
  .option("--max-rounds <n>", "Cap on review rounds for every phase", positiveInt)
  .option("--no-swap", "Pause instead of swapping agents when one hits a usage limit")
  .option("--office", "Open the AI Office view while it runs")
  .option("--in <office>", "Send the task to this office (see: ai-connectors offices list)")
  .option("--port <n>", "Port for the office view", positiveInt)
  .option("--claude-model <name>", "Model for Claude's lead, e.g. opus, sonnet, haiku or claude-opus-5-5:high (model:effort)")
  .option("--codex-model <name>", "Model for Codex's lead, e.g. astra, sol or luna:max (model:effort)")
  .option("--claude-helpers <n>", "Extra Claude agents for this run (0 to 2)", wholeNumber)
  .option("--codex-helpers <n>", "Extra Codex agents for this run (0 to 2)", wholeNumber)
  .option("--claude-helper-model <name>", "Model for Claude's helpers")
  .option("--codex-helper-model <name>", "Model for Codex's helpers")
  .option("--quick", "Skip the plan: one agent does the task and the other reviews it once")
  .option("--by <agent>", "With --quick: who does the work, claude or codex")
  .option("--no-review", "With --quick: skip the other agent's review")
  .option("--here", "With --quick: work in this checkout instead of a separate branch")
  .option("--lean", "Token saving for this run: one member per step, shorter prompts")
  .option("--budget <tokens>", "Stop the run before it passes this many tokens, like 300k", tokens)
  .option("--full", "With token saving: the whole plan, build and review, even for a small task")
  .action(async (task: string, opts: RunFlags) => {
    const state = await withOffice(opts.office, opts.port, () => withStop((signal) => runCommand(process.cwd(), task, { ...opts, office: opts.in, signal }, print)));
    if (!opts.office) process.exitCode = state.status === "done" ? 0 : 1;
  });

program
  .command("ask")
  .description("A quick task: one agent does it and the other reviews it once, with no plan step")
  .argument("<task>", "What you want done, in plain words")
  .option("--by <agent>", "Who does the work, claude or codex (defaults to the recipe's builder)")
  .option("--no-review", "Skip the other agent's review")
  .option("--here", "Work in this checkout instead of a separate branch")
  .option("--office", "Open the AI Office view while it runs")
  .option("--in <office>", "Send the task to this office (see: ai-connectors offices list)")
  .option("--port <n>", "Port for the office view", positiveInt)
  .option("--claude-model <name>", "Model for Claude, e.g. opus, sonnet, haiku or claude-opus-5-5:high (model:effort)")
  .option("--codex-model <name>", "Model for Codex, e.g. astra, sol or luna:max (model:effort)")
  .addHelpText("after", '\nExamples:\n  ai-connectors ask "Fix the typo in the signup page"\n  ai-connectors ask "Add a test for parseDate" --by claude --here')
  .action(async (task: string, opts: RunFlags) => {
    const state = await withOffice(opts.office, opts.port, () => withStop((signal) => runCommand(process.cwd(), task, { ...opts, office: opts.in, quick: true, signal }, print)));
    if (!opts.office) process.exitCode = state.status === "done" ? 0 : 1;
  });

program
  .command("chat")
  .description("Talk to Claude and Codex as one AI: each message goes to whichever fits, and both share one conversation and memory")
  .argument("[message...]", "Send one message and exit; leave out to keep chatting")
  .option("--new", "Start a new conversation instead of continuing the last one")
  .option("--conversation <id>", "Continue a particular conversation")
  .option("--in <office>", "Send the messages to this office (see: ai-connectors offices list)")
  .addHelpText(
    "after",
    "\nEach message goes to the agent that fits it: questions to the answerer, changes to the builder (the other one checks),\nbig tasks to the full plan, build and review. With a team, the members with the answer, code and review roles take them.\nStart a message with @claude, @codex or a member's @name to pick, or /ask, /do or /plan to say what kind it is.\nSay \"remember that ...\" to save a lesson to the shared memory. Ctrl+C stops the work; \"go on\" picks it up.\n\nExamples:\n  ai-connectors chat\n  ai-connectors chat \"How does the login work?\"\n  ai-connectors chat \"@claude /do add a test for parseDate\"",
  )
  .action(async (words: string[], opts: { new?: boolean; conversation?: string; in?: string }) => {
    if (opts.in) await needOffice(process.cwd(), opts.in);
    let conversation = opts.conversation;
    let fresh = opts.new;
    if (words.length) {
      const res = await withStop((signal) => chatCommand(process.cwd(), words.join(" "), { new: fresh, conversation, office: opts.in, signal }, print), CHAT_STOP);
      process.exitCode = res.ok ? 0 : 1;
      return;
    }
    print("Chat with Claude and Codex as one AI. Type exit to leave.");
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    // Ctrl+C while a message is being worked on stops that work; at the prompt it leaves.
    let working: AbortController | null = null;
    rl.on("SIGINT", () => {
      if (!working) return rl.close();
      if (working.signal.aborted) process.exit(130);
      print(`\n${CHAT_STOP}`);
      working.abort();
    });
    try {
      for (;;) {
        const line = (await rl.question("you > ").catch(() => "exit")).trim();
        if (!line) continue;
        if (/^(exit|quit|bye)$/i.test(line)) break;
        working = new AbortController();
        try {
          const res = await chatCommand(process.cwd(), line, { new: fresh, conversation, office: opts.in, signal: working.signal }, print);
          conversation = res.conversation;
          fresh = false;
        } catch (err) {
          print(`ai-connectors: ${(err as Error).message}`);
        } finally {
          working = null;
        }
      }
    } finally {
      rl.close();
    }
  });

program
  .command("memory")
  .description("Show, search or add to the memory Claude and Codex share, see who changed it and undo a change")
  .argument("[action]", "show, add, search, history, undo or sync")
  .argument("[text...]", "add: the line to remember; search: words to look for; undo: the change's number")
  .option("--rule", "With add: save it as a project rule (Conventions) instead of a lesson")
  .option("--from <who>", "With add: who it's from, claude, codex or you", "you")
  .addHelpText(
    "after",
    '\nExamples:\n  ai-connectors memory\n  ai-connectors memory add "Use pnpm, not npm" --rule\n  ai-connectors memory add "The auth tests need REDIS_URL set" --from claude\n  ai-connectors memory search auth tests\n  ai-connectors memory history\n  ai-connectors memory undo 12\n  ai-connectors memory sync',
  )
  .action(async (action: string | undefined, text: string[], opts: { from?: string; rule?: boolean }) => {
    await memoryCommand(process.cwd(), action, text, opts, print);
  });

program
  .command("agents")
  .description("List each desk and its model, add or remove a helper, set a desk's model, or use only one AI")
  .argument("[action]", "list, add, remove, model, git or only")
  .argument("[args...]", 'add/remove: claude or codex; model: a desk like "claude 2", then a model name or default; only: claude, codex or both')
  .option("--model <name>", "With add: the new agent's model, e.g. haiku or luna")
  .addHelpText(
    "after",
    '\nExamples:\n  ai-connectors agents\n  ai-connectors agents add claude --model haiku\n  ai-connectors agents add codex --model luna\n  ai-connectors agents model codex sol\n  ai-connectors agents remove claude\n  ai-connectors agents git claude      (Claude writes commit messages)\n  ai-connectors agents only claude     (no Codex: Claude does every step and review)\n  ai-connectors agents only both       (use Claude and Codex together again)',
  )
  .action(async (action: string | undefined, args: string[], opts: { model?: string }) => {
    await agentsCommand(process.cwd(), action, args, opts, print);
  });

program
  .command("team")
  .description("Choose who plans, codes, reviews and answers, and on which CLI and model")
  .argument("[action]", "list, jobs, set, add, remove, ai, one-agent, model, roles, title, skills, about, git, lead, merge, max, backup, preset, from-agents or off")
  .argument("[args...]", "members as name:cli:model:roles for set; a member's name for the others")
  .option("--cli <cli>", "With add: claude, codex, or an agent the project adds, like ds-pro")
  .option("--as <job>", "With add: start from a job, like frontend, backend, pm, qa or designer (see: ai-connectors team jobs)")
  .option("--model <name>", "With add: the member's model, e.g. opus, haiku, astra or luna")
  .option("--roles <roles>", "With add: plan, code, review and/or answer, separated by commas")
  .option("--skills <names>", "With add: skills this member uses, separated by commas (see `ai-connectors skills`)")
  .option("--about <text>", "With add: what this member does and may do, in your own words")
  .option("--office <id>", "With add: the office the member works in (see: ai-connectors offices list)")
  .option("--yes", "Say yes to the questions a change asks first")
  .option("--title <title>", 'With add: its job title, like "Frontend developer"; work that fits the job goes to it first')
  .addHelpText(
    "after",
    [
      "",
      "Examples:",
      '  ai-connectors team jobs   (the jobs a new agent can take, with the one suggested next)',
      '  ai-connectors team add "Pixel" --as frontend --cli claude   (a front-end developer named Pixel)',
      '  ai-connectors team set "Opus coder:claude:opus:code" "Opus planner:claude:opus:plan,review" "Astra:codex:astra:plan,review"',
      '  ai-connectors team add "Luna reviewer" --cli codex --model luna --roles review',
      '  ai-connectors team preset software   (a project manager, frontend, backend, designer, QA and DevOps)',
      '  ai-connectors team preset software-lean   (the same jobs on cheaper models, one member per step)',
      '  ai-connectors team preset deepseek   (the whole office on DeepSeek through Claude Code; also kimi, mimo)',
      '  ai-connectors team title "Frontend" "Frontend developer"   (frontend work goes to Frontend first)',
      '  ai-connectors team ai "Opus planner" codex   (another AI for the project manager moves its whole office)',
      "  ai-connectors team one-agent   (each office on one main agent and one AI)",
      '  ai-connectors team lead "Opus planner"',
      '  ai-connectors team skills "Opus planner" db-migrations,review-checklist   (see: ai-connectors skills)',
      '  ai-connectors team about "Opus planner" "Plans the database work. Leaves the payment code alone."',
      '  ai-connectors team git "Opus planner"   (writes the commit message when you keep changes)',
      "  ai-connectors team merge pick",
      '  ai-connectors team backup plan "Astra"     (Astra plans when every planner runs low)',
      "  ai-connectors team backup plan none",
      "  ai-connectors team from-agents",
      "  ai-connectors team off",
    ].join("\n"),
  )
  .action(async (action: string | undefined, args: string[], opts: { cli?: string; model?: string; roles?: string; skills?: string; about?: string; title?: string; as?: string; yes?: boolean }) => {
    await teamCommand(process.cwd(), action, args, opts, print, askInTerminal());
  });

program
  .command("offices")
  .description("Departments of the company: each has its own members and does the work sent to it")
  .argument("[action]", "list, add or remove")
  .argument("[id]", "the office's id, like social")
  .option("--name <name>", "With add: the office's name, like \"Social media\"")
  .option("--purpose <text>", "With add: what the office is for")
  .option("--yes", "Say yes to the questions a change asks first")
  .option("--flow <flow>", "With add: simple (the default: plan if there is a planner, then do it in its own folder) or development")
  .addHelpText("after", '\nExamples:\n  ai-connectors offices list\n  ai-connectors offices add social --name "Social media" --purpose "Posts and replies"\n  ai-connectors team add "Mia" --as fullstack --cli claude --office social\n  ai-connectors run --in social "Write this week\'s post"\n  ai-connectors offices remove social   (its members move to the main office)')
  .action(async (action: string | undefined, id: string | undefined, opts: { name?: string; purpose?: string; flow?: string; yes?: boolean }) => {
    await officesCommand(process.cwd(), action, id ? [id] : [], opts, print, askInTerminal());
  });

program
  .command("limits")
  .description("Who works on your plan: one agent on Pro, and the workers and offices you allowed on top")
  .argument("[action]", "show, allow, together, turns, one, keep or plan")
  .argument("[what]", "with allow: a worker or an office; with plan: pro or max")
  .option("--yes", "Say yes to the warning")
  .addHelpText("after", '\nExamples:\n  ai-connectors limits\n  ai-connectors limits allow "Dev"\n  ai-connectors limits together   (offices may work at the same time)\n  ai-connectors limits one        (back to one agent)')
  .action(async (action: string | undefined, what: string | undefined, opts: { yes?: boolean }) => {
    await limitsCommand(process.cwd(), action, what, opts, print, askInTerminal());
  });

program
  .command("best")
  .description("Best quality on normal and big tickets: a plan on Opus, your skills, web search. It uses more of your limit")
  .argument("[on|off]")
  .option("--yes", "Say yes to the warning")
  .action(async (to: string | undefined, opts: { yes?: boolean }) => {
    await bestCommand(process.cwd(), to, opts, print, askInTerminal());
  });

program
  .command("push")
  .description("Push your branch to GitHub: shows what would go where, then asks")
  .option("--yes", "Push without asking (it still never forces)")
  .action(async (opts: { yes?: boolean }) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const pushed = await pushCommand(process.cwd(), opts, print, (q) => rl.question(q));
      if (!pushed) process.exitCode = 1;
    } finally {
      rl.close();
    }
  });

program
  .command("deploy")
  .description("Run your deploy command: shows what would run where, then asks")
  .option("--yes", "Deploy without asking")
  .action(async (opts: { yes?: boolean }) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const ok = await deployCommand(process.cwd(), opts, print, (q) => rl.question(q));
      if (!ok) process.exitCode = 1;
    } finally {
      rl.close();
    }
  });

program
  .command("qa")
  .description("What QA checks by itself after each build (tests, the app's page), and the deploy command")
  .argument("[action]", "show, on, off, test, app, deploy or run")
  .argument("[args...]", "The command or address")
  .addHelpText(
    "after",
    [
      "",
      "Examples:",
      "  ai-connectors qa                                       (what QA runs, and the deploy command)",
      '  ai-connectors qa test "npm test"                       (or none to find it by itself)',
      '  ai-connectors qa app "npm run dev" http://localhost:3000',
      '  ai-connectors qa deploy "npm run deploy"',
      "  ai-connectors qa run                                   (run the checks now, no tokens used)",
      "  ai-connectors qa off                                   (reviewers still read the code)",
    ].join("\n"),
  )
  .action(async (action: string | undefined, args: string[]) => {
    const ok = await qaCommand(process.cwd(), action, args, print);
    if (!ok) process.exitCode = 1;
  });

program
  .command("skills")
  .description("List the skills on this computer that agents and team members can be given")
  .action(async () => {
    await skillsCommand(process.cwd(), print);
  });

program
  .command("resume")
  .description("Pick up a run where it stopped")
  .argument("[run]", "Run id (defaults to the newest unfinished run)")
  .option("--extra-rounds <n>", "Review rounds to add when a run stopped at its cap", positiveInt)
  .option("--pick <n>", "When several plans wait for you: the number of the one to use (leave out to have them merged)", positiveInt)
  .option("--change <text>", "When a plan waits for your approval: what to change in it (leave out to approve it)")
  .option("--budget <tokens>", "A new token budget for the whole run, like 600k, or none (after a budget stop it gets its first budget again)", tokensOrNone)
  .action(async (run: string | undefined, opts: { extraRounds?: number; pick?: number; change?: string; budget?: number | null }) => {
    const state = await withStop((signal) => resumeCommand(process.cwd(), run, { ...opts, signal }, print));
    if (state) process.exitCode = state.status === "done" ? 0 : 1;
  });

program
  .command("saving")
  .description("Token saving for small plans like Claude Pro, and a token budget per run")
  .argument("[action]", "show, on, off or budget")
  .argument("[args...]", "For budget: tokens per run, like 300k, or none")
  .addHelpText(
    "after",
    [
      "",
      "Examples:",
      "  ai-connectors saving              (what it does, and what a run will likely use)",
      "  ai-connectors saving on",
      "  ai-connectors saving budget 300k  (each run stops before it passes 300,000 tokens)",
      "  ai-connectors saving budget none",
      "  ai-connectors team preset software-lean   (the software team on cheaper models, with saving on)",
    ].join("\n"),
  )
  .action(async (action: string | undefined, args: string[]) => {
    await savingCommand(process.cwd(), action, args, print);
  });

program
  .command("status")
  .description("List runs, or show one run")
  .argument("[run]", "Run id")
  .action(async (run: string | undefined) => {
    await statusCommand(process.cwd(), run, print);
  });

program
  .command("usage")
  .description("Show how much of Claude's and Codex's plan limits are used, as a percentage")
  .action(async () => {
    await usageCommand(process.cwd(), print);
  });

program
  .command("office")
  .description("Open the AI Office: Claude and Codex at their desks, passing the baton")
  .option("--port <n>", "Port to listen on (127.0.0.1 only)", positiveInt, 4317)
  .action(async (opts: { port: number }) => {
    const office = await startOffice(await repoDirFor(process.cwd()), opts.port);
    print(`AI Office: ${office.url}  (Ctrl+C to close)`);
  });

program
  .command("app")
  .description("Open the app in your browser: projects, agents, memory and the office, no commands needed")
  .option("--port <n>", "Port to listen on (127.0.0.1 only)", positiveInt, 4318)
  .action(async (opts: { port: number }) => {
    const { startApp } = await import("../desktop/server.js");
    const app = await startApp({ configDir: join(homedir(), ".ai-connectors", "app"), port: opts.port });
    print(`ai-connectors app: ${app.launchUrl}`);
    print("Open that link once in your browser (it carries a one-time key). Ctrl+C to close.");
    // Ctrl+C pauses any running task and ends its agents' programs before the app goes away.
    process.once("SIGINT", () => {
      print("Stopping any running task, so it can be picked up next time...");
      void app.engine
        .stopAll()
        .catch(() => undefined)
        .then(() => app.close())
        .finally(() => process.exit(0));
    });
  });

program
  .command("doctor")
  .description("Check that both CLIs, git and the recipe are ready")
  .option("--live", "also send each agent two tiny prompts to prove a real step works (uses a little of each plan)")
  .action(async (opts: { live?: boolean }) => {
    process.exitCode = (await doctorCommand(process.cwd(), print, undefined, { live: opts.live })) ? 0 : 1;
  });

program.parseAsync().catch((err: unknown) => {
  if (err instanceof RecipeError) console.error(err.message);
  else console.error(`ai-connectors: ${(err as Error).message ?? err}`);
  process.exitCode = 1;
});
