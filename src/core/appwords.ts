/**
 * The runner writes its reasons for the terminal, where `ai-connectors resume <run>` is how you go on.
 * In the app and in chat replies the same step is a button or a "go on", so those commands read as
 * the app's own words there.
 */
const RULES: Array<[RegExp, string]> = [
  // "..., and the app picks the task back up by itself then if it's open. Run `ai-connectors resume run-1` once a limit resets."
  [/(picks the task back up by itself then if it's open\.)\s*Run `ai-connectors resume [^`]*` once a limit resets\./g, "$1"],
  // "Run `ai-connectors resume run-1` once a limit resets."
  [/\s*Run `ai-connectors resume [^`]*` once a limit resets\./g, " Pick it up once a limit resets."],
  // "Read the baton, then run `ai-connectors resume run-1` for one more round."
  [/then run `ai-connectors resume [^`]*` for (one more [a-z]+)/g, "then pick it up for $1"],
  // "Pick one with `ai-connectors resume run-1 --pick <number>`, or leave out --pick to have Sage merge them."
  [/Pick one with `ai-connectors resume [^`]*`, or leave out --pick to have ([^.]+?) merge them/g, "Pick one, or let $1 merge them"],
  // "..., or run `ai-connectors resume run-1 --budget <tokens>`."
  [/,? or run `ai-connectors resume [^`]*`/g, ""],
  // "Connect it in the app, or run `claude auth login` in a terminal, then try again": the Connect button is right there.
  [/Connect it in the app, or run `(?:claude auth|codex) login` in a terminal/g, "Connect it"],
  // Anything else that still names the command.
  [/[Rr]un `ai-connectors resume[^`]*`/g, "pick it up"],
  [/`ai-connectors [^`]*`/g, "the app"],
];

export function forApp(text: string): string;
export function forApp(text: string | null | undefined): string | null;
export function forApp(text: string | null | undefined): string | null {
  if (!text) return text ?? null;
  let out = text;
  for (const [pattern, words] of RULES) out = out.replace(pattern, words);
  return out.replace(/\s{2,}/g, " ").trim();
}
