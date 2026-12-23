// What a hidden window may send while the app or QA looks at your pages. The pages run code an AI just wrote, and may
// use your real data, so this is decided here for every request and never left to the page or to an AI.

/**
 * open: nobody is signed in, as page pictures always worked. look: nothing that carries data goes out.
 * sign-in: as look, and what carries the test account goes to your app, so signing in works and nothing else does.
 * use: anything goes to your own app, nothing to anyone else.
 */
export type GateMode = "open" | "look" | "sign-in" | "use";

export interface PageRequest {
  url: string;
  method: string;
  /** Electron's name for what asks: mainFrame, xhr, image, webSocket and so on. */
  resourceType: string;
  /** What it sends holds the test account's name or password. */
  carriesAccount?: boolean;
}

const HERE = /^(localhost|127(\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0|.+\.localhost)$/i;
/** What a page may load from other sites: parts of how it looks. */
const PARTS = new Set(["image", "font", "stylesheet", "script", "media"]);

/**
 * Whether a local port belongs to something other than the ticket's app. before: what was listening before the app
 * started; null when that isn't known, and then only the app's own address is its own.
 */
export function notItsPort(port: number, home: URL, before: readonly number[] | null): boolean {
  return port !== portOf(home) && (before === null || before.includes(port));
}

const portOf = (u: URL) => Number(u.port || (/s:$/.test(u.protocol) ? 443 : 80));

/** Whether a request may go out. own: ports of ai-connectors itself, which no page may reach. others: see notItsPort. */
export function mayGo(r: PageRequest, mode: GateMode, own: readonly number[], others: (port: number) => boolean = () => false): boolean {
  let u: URL;
  try {
    u = new URL(r.url);
  } catch {
    return false;
  }
  // Made inside the page itself.
  if (/^(data|blob|about|devtools):$/.test(u.protocol)) return true;
  if (!/^(https?|wss?):$/.test(u.protocol)) return false;
  const here = HERE.test(u.hostname);
  if (own.includes(portOf(u))) return false;
  if (mode === "open") return true;
  // Another app of yours on this computer isn't what you said is test data.
  if (here && others(portOf(u))) return false;
  const reads = /^(GET|HEAD|OPTIONS)$/i.test(r.method) && !/^ws/.test(u.protocol) && !["webSocket", "ping"].includes(r.resourceType);
  if (here) return mode === "use" || reads || (mode === "sign-in" && r.carriesAccount === true && /^https?:$/.test(u.protocol));
  return reads && PARTS.has(r.resourceType);
}

/** A text without the password, also the way an address or JSON writes it. */
export function withoutPassword(text: string, password: string | null | undefined): string {
  if (!password) return text;
  for (const p of passwordForms(password)) text = text.split(p).join("•••");
  return text;
}

/** Whether a request's body holds the account, as a form or as JSON. */
export function carriesAccount(body: string, account: { name: string; password: string }): boolean {
  return [account.name, account.password].some((x) => passwordForms(x).some((f) => body.includes(f)));
}

export function showsPassword(text: string, password: string | null | undefined): boolean {
  return !!password && passwordForms(password).some((p) => text.includes(p));
}

function passwordForms(p: string): string[] {
  const forms = [p, encodeURIComponent(p), encodeURIComponent(p).replace(/%20/g, "+"), JSON.stringify(p).slice(1, -1), Buffer.from(p).toString("base64")];
  return [...new Set(forms)].sort((a, b) => b.length - a.length);
}
