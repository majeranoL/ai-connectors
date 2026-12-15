#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { Command, InvalidArgumentError } from "commander";
import { startOffice } from "../office/server.js";
import { RecipeError } from "../core/recipe.js";
import { doctorCommand, initCommand, repoDirFor, resumeCommand, runCommand, statusCommand, usageCommand } from "./commands.js";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
const print = (line: string) => console.log(line);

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

const program = new Command()
  .name("ai-connectors")
  .description("Plan with Claude, build with Codex, review with Claude, without being the message bus.")
  .version(pkg.version);

program
  .command("init")
  .description("Add ai-connectors.yaml, a shared AGENTS.md and the shared brain to this repo")
  .option("--vault <path>", "Obsidian vault to use as the shared brain")
  .option("--force", "Overwrite an existing ai-connectors.yaml")
  .action(async (opts: { vault?: string; force?: boolean }) => {
    await initCommand(process.cwd(), opts, print);
  });

program
  .command("run")
  .description("Run a task through the recipe: plan, review, build, review, fix")
  .argument("<task>", "What you want done, in plain words")
  .option("--recipe <file>", "Recipe file to use instead of ai-connectors.yaml")
  .option("--max-rounds <n>", "Cap on review rounds for every phase", positiveInt)
  .option("--no-swap", "Pause instead of swapping agents when one hits a usage limit")
  .option("--office", "Open the AI Office view while it runs")
  .option("--port <n>", "Port for the office view", positiveInt)
  .action(async (task: string, opts: { recipe?: string; maxRounds?: number; swap?: boolean; office?: boolean; port?: number }) => {
    const state = await withOffice(opts.office, opts.port, () => runCommand(process.cwd(), task, opts, print));
    if (!opts.office) process.exitCode = state.status === "done" ? 0 : 1;
  });

program
  .command("resume")
  .description("Pick up a run where it stopped")
  .argument("[run]", "Run id (defaults to the newest unfinished run)")
  .option("--extra-rounds <n>", "Review rounds to add when a run stopped at its cap", positiveInt)
  .action(async (run: string | undefined, opts: { extraRounds?: number }) => {
    const state = await resumeCommand(process.cwd(), run, opts, print);
    if (state) process.exitCode = state.status === "done" ? 0 : 1;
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
  .command("doctor")
  .description("Check that both CLIs, git and the recipe are ready")
  .action(async () => {
    process.exitCode = (await doctorCommand(process.cwd(), print)) ? 0 : 1;
  });

program.parseAsync().catch((err: unknown) => {
  if (err instanceof RecipeError) console.error(err.message);
  else console.error(`ai-connectors: ${(err as Error).message ?? err}`);
  process.exitCode = 1;
});
