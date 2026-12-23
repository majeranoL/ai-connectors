import { existsSync, readFileSync } from "node:fs";
import { win32 } from "node:path";

/** How to start a program: the file to run and any arguments that go before the caller's. */
export interface Launch {
  command: string;
  prefix: string[];
  /** Set when the program was found but can't be started safely (see resolveCommand). */
  error?: string;
}

export interface ResolveOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean;
  readText?: (path: string) => string;
  /** The Node.js program to run scripts with when none is found next to them or on PATH. */
  nodePath?: string | null;
}

const SCRIPT = /\.(?:js|mjs|cjs)$/i;

/**
 * Work out how to start `command` without a shell.
 *
 * On macOS and Linux the system finds programs and runs scripts by their `#!` line, so the
 * command is used as is (a `.js`/`.mjs`/`.cjs` file still runs with Node).
 *
 * Windows is different. Claude Code and Codex installed with npm are `claude.cmd` and
 * `codex.cmd` wrappers, and Node refuses to start a `.cmd` file without a shell. A shell would
 * read the prompt and flags as commands, so instead we read the wrapper, find the script or
 * program it starts, and run that directly. Native installs (`claude.exe`) run as they are.
 */
export function resolveCommand(command: string, opts: ResolveOptions = {}): Launch {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const exists = opts.exists ?? existsSync;
  const readText = opts.readText ?? ((p: string) => readFileSync(p, "utf8"));
  const nodeFallback = opts.nodePath !== undefined ? opts.nodePath : defaultNode();

  if (platform !== "win32") {
    if (SCRIPT.test(command)) return { command: nodeFallback ?? "node", prefix: [command] };
    return { command, prefix: [] };
  }

  const found = findOnWindows(command, env, exists);
  if (!found) return { command, prefix: [] }; // let spawn report that it isn't installed

  const ext = win32.extname(found).toLowerCase();
  if (ext === ".exe" || ext === ".com") return { command: found, prefix: [] };
  const node = () => findOnWindows("node", env, exists) ?? nodeFallback;
  if (SCRIPT.test(found)) {
    const n = node();
    return n ? { command: n, prefix: [found] } : missingNode(found);
  }
  if (ext === ".cmd" || ext === ".bat") {
    let text = "";
    try {
      text = readText(found);
    } catch {
      /* unreadable: handled below */
    }
    const target = shimTarget(text);
    if (target) {
      const full = win32.join(win32.dirname(found), target);
      if (/\.exe$/i.test(full)) return { command: full, prefix: [] };
      const beside = win32.join(win32.dirname(found), "node.exe");
      const n = exists(beside) ? beside : node();
      return n ? { command: n, prefix: [full] } : missingNode(found);
    }
    return {
      command: found,
      prefix: [],
      error:
        `"${found}" is a Windows batch file that ai-connectors can't start safely. ` +
        `Point ai-connectors at the real program instead, for example by setting AI_CONNECTORS_CLAUDE_BIN or AI_CONNECTORS_CODEX_BIN to its .exe or .js file.`,
    };
  }
  return { command: found, prefix: [] };
}

/** The script or program an npm wrapper (`cmd-shim`) starts, relative to the wrapper's folder. */
export function shimTarget(text: string): string | null {
  // npm writes lines like: "%_prog%"  "%dp0%\node_modules\@openai\codex\bin\codex.js" %*
  // The wrapper also mentions "%dp0%\node.exe" when it checks for a bundled Node, so skip that.
  const targets = [...text.matchAll(/"%~?dp0%?\\([^"%]+?\.(?:js|mjs|cjs|exe))"/gi)]
    .map((m) => m[1]!)
    .filter((t) => !/^node\.exe$/i.test(t));
  return targets.at(-1) ?? null;
}

/** Find a program the way Windows does: each PATH folder in turn, trying each PATHEXT ending. */
export function findOnWindows(command: string, env: NodeJS.ProcessEnv, exists: (p: string) => boolean): string | null {
  // Windows doesn't care about case; lower-case endings just read better in messages.
  const exts = (env.PATHEXT ?? env.Pathext ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean).map((e) => e.toLowerCase());
  const withExts = (base: string) => (win32.extname(base) ? [base, ...exts.map((e) => base + e)] : exts.map((e) => base + e));
  if (command.includes("\\") || command.includes("/") || win32.isAbsolute(command)) {
    return withExts(command).find(exists) ?? null;
  }
  const path = env.PATH ?? env.Path ?? env.path ?? "";
  const dirs = [...path.split(";").filter(Boolean), ...installDirs(env)];
  for (const dir of dirs) {
    for (const candidate of withExts(win32.join(dir.replace(/^"|"$/g, ""), command))) {
      if (exists(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Folders the official installers put programs in, tried after PATH. An installer adds its folder
 * to PATH, but a terminal or app that was already open keeps its old PATH until it restarts, so a
 * fresh install would otherwise look missing.
 */
export function installDirs(env: NodeJS.ProcessEnv): string[] {
  const home = env.USERPROFILE ?? env.UserProfile;
  const appData = env.APPDATA ?? env.AppData;
  const localAppData = env.LOCALAPPDATA ?? env.LocalAppData;
  return [
    home && win32.join(home, ".local", "bin"), // Claude Code's native installer
    appData && win32.join(appData, "npm"), // npm install -g
    localAppData && win32.join(localAppData, "Microsoft", "WinGet", "Links"), // winget
    localAppData && win32.join(localAppData, "Programs", "OpenAI", "Codex", "bin"), // Codex's own installer
  ].filter((d): d is string => !!d);
}

function defaultNode(): string | null {
  // Inside the Electron app, process.execPath is the app itself, not Node.
  return process.versions.electron ? null : process.execPath;
}

function missingNode(found: string): Launch {
  return {
    command: found,
    prefix: [],
    error: `"${found}" needs Node.js to run, and node wasn't found on PATH. Install Node.js 20 or newer, or point ai-connectors at the program's .exe.`,
  };
}
