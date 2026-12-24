// The live line: what an agent is doing right now, in plain words, read from what Claude Code and Codex print while
// they work. It costs no tokens and is never saved. Only file names and the kind of a command get out of here, since
// a command, its output or a file can hold a password.
import { redact } from "./applog.js";
import { riskyText } from "./safety.js";

/** One thing an agent does. */
export interface LiveNote {
  /** The worker doing it, or null for the main agent. */
  who: string | null;
  text: string;
  /** A step is going on, so stopping now would cut it off. */
  busy: boolean;
  /** Nothing to tell: it thinks, or its program doesn't say. */
  between?: boolean;
}

interface Item {
  id?: string;
  type?: string;
  command?: unknown;
  tool?: string;
  changes?: Array<{ path?: unknown } | null>;
}

interface Line {
  type?: string;
  parent_tool_use_id?: string | null;
  item?: Item;
  message?: { content?: unknown };
}

/** A file's name without its folders, or "a file" when the name itself looks like a key or a password. */
function fileName(path: unknown): string {
  const name = typeof path === "string" ? path.split(/[\\/]/).pop()!.replace(/\s+/g, " ").trim() : "";
  if (!name || riskyText(name) || redact(name) !== name) return "a file";
  return name.length > 60 ? `${name.slice(0, 57).replace(/[. ]+$/, "")}...` : name;
}

const RUNNER = "(?:(?:npm|pnpm|yarn|bun)(?: run)?)";
/** What a command is for, by how it starts. The first that fits says it. */
const COMMANDS: Array<[RegExp, string]> = [
  [new RegExp(`^(?:${RUNNER} (?:test|t)\\b|(?:${RUNNER} |bunx )?(?:vitest|jest|mocha|playwright|cypress)\\b|(?:python3?|py) -m (?:pytest|unittest)|pytest|(?:cargo|go|make|dotnet|deno|mvn|gradle|\\./gradlew) test|python3? manage\\.py test|phpunit|rspec|node --test)`), "Running the tests"],
  [new RegExp(`^(?:${RUNNER} )?(?:tsc|eslint|prettier|biome|ruff|mypy|lint|typecheck|type-check|check)\\b`), "Checking the code"],
  [/^(?:(?:npm|pnpm|yarn|bun) (?:ci|install|i|add)\b|pip3? install|yarn$)/, "Installing packages"],
  [new RegExp(`^(?:${RUNNER} build\\b|(?:cargo|go|dotnet|vite|next) build\\b|make\\b)`), "Building the app"],
  [/^git (?:-\S+ )*(?:diff|show|log|status|blame)\b/, "Reading the changes"],
  [/^git\b/, "Using git"],
  [/^(?:rg|grep|find|fd|ls|dir|tree|findstr|select-string|get-childitem)\b/i, "Searching the code"],
  [/^(?:cat|sed -n|head|tail|nl|less|type|wc|get-content|gc)\b/i, "Reading the code"],
];

/** The kind of a command, never the command itself. */
export function commandWords(command: unknown): string {
  if (typeof command !== "string") return "Running a command";
  // Only the start says the kind, and a command can hold a whole file.
  const start = command.trim().slice(0, 4000);
  // Codex hands each command to a shell.
  const inner = /^"?[^"]*?(?:bash|zsh|sh|pwsh|powershell)(?:\.exe)?"?\s+(?:-\w+\s+)*?(?:-l?c|-Command)\s+(["']?)([\s\S]*)\1$/i.exec(start)?.[2] ?? start;
  for (const part of inner.split(/&&|\|\||[;|\n]/)) {
    const bare = part.trim().replace(/^["']/, "").replace(/^(?:\w+=\S*\s+)+/, "").replace(/^npx (?:--?\S+ )*/, "");
    const kind = COMMANDS.find(([re]) => re.test(bare));
    if (kind) return kind[1];
  }
  return "Running a command";
}

function toolWords(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case "Read":
      return `Reading ${fileName(input.file_path)}`;
    case "Edit":
    case "MultiEdit":
      return `Editing ${fileName(input.file_path)}`;
    case "NotebookEdit":
      return `Editing ${fileName(input.notebook_path)}`;
    case "Write":
      return `Writing ${fileName(input.file_path)}`;
    case "Grep":
    case "Glob":
      return "Searching the code";
    case "Bash":
      return commandWords(input.command);
    case "WebSearch":
      return "Searching the web";
    case "WebFetch":
      return "Reading a web page";
    case "Skill":
      return "Opening a skill";
    case "StructuredOutput":
      return "Writing down what it did";
  }
  return name.startsWith("mcp__page__") ? "Using the app in a browser" : name.startsWith("mcp__") ? "Using a connected tool" : "Working";
}

/** Reads one session's output as it comes, line by line. */
export class LiveWatch {
  /** Steps that haven't ended, with the worker's call they belong to ("" for the main agent). */
  private readonly open = new Map<string, string>();
  /** Workers the main agent called, by their call. */
  private readonly workers = new Map<string, string>();

  constructor(
    private readonly tell: (note: LiveNote) => void,
    /** A worker's name on the team, by what the session calls it. Anything else is only "a helper". */
    private readonly nameOf: (id: string) => string | null = () => null,
  ) {}

  private say(by: string, text: string, between = false): void {
    this.tell({ who: by ? (this.workers.get(by) ?? "A helper") : null, text, busy: this.open.size > 0, ...(between ? { between } : {}) });
  }

  private ended(id: string): void {
    const by = this.open.get(id);
    if (by === undefined) return;
    this.open.delete(id);
    if (![...this.open.values()].includes(by)) this.say(by, "Thinking", true);
  }

  feed(line: string): void {
    let m: Line | null;
    try {
      m = JSON.parse(line) as Line | null;
    } catch {
      return;
    }
    if (!m || typeof m !== "object") return;
    if (m.type === "turn.started") return this.say("", "Thinking", true);
    if (m.item && typeof m.item === "object") return this.codex(m.type, m.item);
    if (!Array.isArray(m.message?.content)) return;
    const by = m.parent_tool_use_id ?? "";
    for (const c of m.message.content as Array<{ type?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string } | null>) {
      if (m.type === "assistant" && c?.type === "tool_use") {
        const name = String(c.name), id = String(c.id);
        if (name === "Agent" || name === "Task") {
          this.workers.set(id, this.nameOf(String(c.input?.subagent_type)) ?? "A helper");
          this.say(by, `Handing work to ${this.workers.get(id) === "A helper" ? "a helper" : this.workers.get(id)}`);
        } else {
          this.open.set(id, by);
          this.say(by, toolWords(name, c.input ?? {}));
        }
      } else if (m.type === "user" && c?.type === "tool_result" && c.tool_use_id) {
        if (this.workers.has(c.tool_use_id)) {
          // Whatever it left open ended with it.
          for (const [id, of] of this.open) if (of === c.tool_use_id) this.open.delete(id);
          this.workers.delete(c.tool_use_id);
          if (!this.workers.size) this.say("", "Thinking", true);
        } else this.ended(c.tool_use_id);
      }
    }
  }

  private codex(type: string | undefined, item: Item): void {
    const id = String(item.id), done = type === "item.completed";
    if (type !== "item.started" && !done) return;
    if (item.type === "command_execution" || item.type === "mcp_tool_call" || item.type === "web_search") {
      if (done && this.open.has(id)) return this.ended(id);
      if (!done) this.open.set(id, "");
      this.say("", item.type === "command_execution" ? commandWords(item.command) : item.type === "web_search" ? "Searching the web" : "Using a connected tool");
    } else if (item.type === "file_change") {
      if (done && this.open.has(id)) return this.ended(id);
      if (!done) this.open.set(id, "");
      const files = item.changes ?? [];
      this.say("", `Editing ${files.length > 1 ? `${files.length} files` : fileName(files[0]?.path)}`);
    } else if (item.type === "collab_tool_call") {
      if (!done) this.say("", item.tool === "spawn_agent" ? "Handing work to a helper" : "Waiting for its helpers");
    } else if (item.type === "reasoning") this.say("", "Thinking", true);
  }
}

/** The steps a ticket shows. */
export interface LiveView {
  /** The live line itself. */
  now: string;
  /** The last 10 steps, newest first. */
  steps: Array<{ at: string; text: string }>;
  /** What each person at a desk does, by name. */
  by: Record<string, string>;
}

const KEEP = 10;

/** A ticket's last steps, kept only while it works. */
export class LiveSteps {
  private steps: Array<{ at: string; text: string }> = [];
  private between: string | null = null;
  private readonly by = new Map<string, string>();
  private readonly going = new Set<string>();

  /** An edit or a command is going on somewhere, so stopping now would cut it off. */
  get busy(): boolean {
    return this.going.size > 0;
  }

  /** `lead`: who the main agent is, for its desk. */
  add(note: LiveNote & { lead?: string }, at: string): void {
    const text = note.who ? `${note.who}: ${note.text.charAt(0).toLowerCase()}${note.text.slice(1)}` : note.text;
    const desk = note.who ?? note.lead;
    if (note.busy) this.going.add(note.lead ?? "");
    else this.going.delete(note.lead ?? "");
    if (desk && (!note.between || !this.by.has(desk))) this.by.set(desk, note.text);
    this.between = note.between ? text : null;
    if (note.between || this.steps.at(-1)?.text === text) return;
    this.steps.push({ at, text });
    if (this.steps.length > KEEP) this.steps.shift();
  }

  view(): LiveView {
    const last = this.steps.at(-1)?.text;
    return { now: this.between ? (last ? `${this.between}. Last step: ${last}` : this.between) : (last ?? "Starting"), steps: [...this.steps].reverse(), by: Object.fromEntries(this.by) };
  }
}
