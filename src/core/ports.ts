// Which ports something on this computer already listens on. Asked before a ticket's app starts, so that a test keeps
// to what that app opened itself and leaves your other local apps alone.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";

/** The listening TCP ports in what Linux's /proc/net/tcp, or netstat on Windows and macOS, says. */
export function listening(text: string): number[] {
  const ports = new Set<number>();
  for (const line of text.split(/\r?\n/)) {
    const linux = /^\s*\d+: [0-9A-F]+:([0-9A-F]{4}) [0-9A-F]+:[0-9A-F]{4} 0A /i.exec(line);
    // Windows translates the word LISTENING, so go by the other end, which has no port yet.
    const other = /^\s*TCP\s+\S+:(\d+)\s+\S+:0\s/i.exec(line) ?? /^tcp\S*\s+\d+\s+\d+\s+\S+\.(\d+)\s+\*\.\*\s+LISTEN/.exec(line);
    if (linux) ports.add(parseInt(linux[1]!, 16));
    else if (other) ports.add(Number(other[1]));
  }
  return [...ports];
}

/** null: it couldn't be found out. */
export async function portsInUse(): Promise<number[] | null> {
  try {
    if (process.platform === "linux") return listening((await Promise.all([readFile("/proc/net/tcp", "utf8"), readFile("/proc/net/tcp6", "utf8").catch(() => "")])).join("\n"));
    const text = await new Promise<string>((yes, no) => execFile("netstat", ["-an"], { windowsHide: true, timeout: 10_000, maxBuffer: 16 * 1024 * 1024 }, (err, out) => (err ? no(err) : yes(out))));
    return listening(text);
  } catch {
    return null;
  }
}
