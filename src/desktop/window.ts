// A window nobody sees that opens a ticket's pages. They run code an AI just wrote, so it has no access to this
// computer, keeps nothing, never leaves your app's address, and sends only what the gate lets through.
import { randomUUID } from "node:crypto";
import { BrowserWindow, net, session } from "electron";
import { asksLogin } from "../core/pages.js";
import { carriesAccount, type GateMode, mayGo, notItsPort } from "../core/pagegate.js";
import type { PreviewAnswer, PreviewRequest } from "../core/preview.js";
import type { TestAccount } from "../core/testaccount.js";

const LOAD_MS = 20_000;
/** A page is quiet once nothing was asked for this long. */
const QUIET_MS = 400;
/** This script's own world: the page's code can't see or change what runs there. */
const OWN_WORLD = 7001;
export const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const within = <T>(work: Promise<T>, ms = LOAD_MS): Promise<T> => {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(`it didn't load within ${Math.round(ms / 1000)} seconds`)), ms)))]).finally(() => clearTimeout(timer));
};

export interface WindowOptions {
  /** Your app's address. The window never leaves it. */
  base: string;
  mode: GateMode;
  /** Ports of ai-connectors itself. */
  own: readonly number[];
  /** Ports in use before the ticket's app started. null: not known. */
  before: readonly number[] | null;
  /** A safe preview: every request is answered here, and the window has no way to a network. */
  preview?: { answer: (r: PreviewRequest) => PreviewAnswer; storage: Record<string, string> };
}

/** The password box on show, or for a sign-in in two steps, the box for the email or name. */
const BOX = `(() => {
  const seen = (e) => !!(e.offsetWidth || e.offsetHeight) && !e.disabled && !e.readOnly;
  const all = [...document.querySelectorAll("input")].filter(seen);
  const says = (e) => [e.type, e.name, e.id, e.autocomplete, e.placeholder, e.getAttribute("aria-label")].join(" ").toLowerCase();
  const password = all.find((e) => e.type === "password");
  const names = all.filter((e) => ["email", "text", "tel", ""].includes(e.type) && !/one-time|otp|search/.test(says(e)));
  const form = password && password.form;
  const before = password ? names.filter((e) => (!form || e.form === form) && (e.compareDocumentPosition(password) & 4)) : names;
  const name = before.find((e) => /e-?mail|user|login|account/.test(says(e))) || (password ? before[before.length - 1] : null);
  const code = !password && all.some((e) => /one-time|otp|(verification|security|auth).?code|2fa/.test(says(e)));
  return { password: password || null, name: name || null, code };
})()`;

/** Answer every request of a preview's session here. The session also gets a proxy that isn't there, so what this doesn't see, like a live connection of a new kind, ends nowhere. */
async function answerAll(own: Electron.Session, answer: (r: PreviewRequest) => PreviewAnswer, kinds: ReadonlyMap<string, string>): Promise<void> {
  await own.setProxy({ proxyRules: "http=127.0.0.1:9;https=127.0.0.1:9;socks=127.0.0.1:9", proxyBypassRules: "<-loopback>" });
  const handle = async (req: Request): Promise<Response> => {
    const h = (name: string) => req.headers.get(name);
    const got = answer({ url: req.url, method: req.method, kind: kinds.get(`${req.method} ${req.url}`) ?? "other", origin: h("origin"), worker: h("service-worker") === "script", asks: h("access-control-request-headers") });
    if (got !== "google-fonts") return new Response(got.body as BodyInit | null, { status: got.status, headers: { ...got.headers, "content-type": got.type } });
    try {
      // Its own request, with nothing of the page's in it but the address.
      const res = await net.fetch(req.url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(5_000) });
      return new Response(await res.arrayBuffer(), { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "text/css", "access-control-allow-origin": "*" } });
    } catch {
      return new Response(null, { status: 404 });
    }
  };
  own.protocol.handle("http", handle);
  own.protocol.handle("https", handle);
}

export class HiddenWindow {
  /** It tried to go to another site, which is how a login with another company starts. */
  left = false;
  status: number | null = null;
  errors: string[] = [];
  /** What the gate held back, like "POST /api/bills". Addresses without their query, which can hold anything. */
  held: string[] = [];
  mode: GateMode;
  signedIn = false;
  readonly home: URL;
  /** Runs before each page's own code. */
  private atStart = "";
  /** While it signs in. */
  private account: TestAccount | null = null;
  private readonly going = new Set<number>();
  private lastAsked = 0;

  private constructor(readonly win: BrowserWindow, private readonly own: Electron.Session, o: WindowOptions) {
    this.home = new URL(o.base);
    this.mode = o.mode;
  }

  get web(): Electron.WebContents {
    return this.win.webContents;
  }

  static async open(o: WindowOptions): Promise<HiddenWindow> {
    // A session of its own that is never written to disk: no logins, and nothing left behind.
    const own = session.fromPartition(`pages-${randomUUID()}`);
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      webPreferences: { session: own, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, disableDialogs: true, backgroundThrottling: false, offscreen: true },
    });
    const w = new HiddenWindow(win, own, o);
    own.setPermissionRequestHandler((_w, _p, answer) => answer(false));
    own.setPermissionCheckHandler(() => false);
    own.on("will-download", (e) => e.preventDefault());
    // Your own app may answer https with a certificate it made itself.
    own.setCertificateVerifyProc((r, answer) => answer(r.hostname === w.home.hostname ? 0 : -3));
    /** What asked for each address last: the answer goes by it, and a request itself doesn't say. */
    const kinds = new Map<string, string>();
    own.webRequest.onBeforeRequest((r, answer) => {
      // Only what the app answers itself, and what is made inside the page. A live connection has no answer.
      if (o.preview && !/^(https?|data|blob|about|devtools):$/.test(new URL(r.url).protocol)) return answer({ cancel: true });
      if (o.preview) kinds.set(`${r.method} ${r.url}`, r.resourceType);
      const body = w.account ? Buffer.concat((r.uploadData ?? []).map((d) => d.bytes ?? Buffer.alloc(0))).toString("utf8") : "";
      const go = mayGo({ ...r, carriesAccount: !!w.account && carriesAccount(body, w.account) }, w.mode, o.own, (port) => notItsPort(port, w.home, o.before));
      if (go) {
        w.going.add(r.id);
        w.lastAsked = Date.now();
      } else if (w.held.length < 20) {
        const u = new URL(r.url);
        const line = `${r.resourceType === "webSocket" ? "a live connection to" : r.method} ${u.host === w.home.host ? "" : u.origin}${u.pathname}`;
        if (!w.held.includes(line)) w.held.push(line);
      }
      answer({ cancel: !go });
    });
    const over = (r: { id: number }) => void w.going.delete(r.id);
    own.webRequest.onCompleted((r) => {
      over(r);
      if (r.statusCode >= 400 && r.resourceType === "xhr" && w.errors.length < 50) w.errors.push(`${r.method} ${new URL(r.url).pathname} answered ${r.statusCode}`);
    });
    own.webRequest.onErrorOccurred(over);
    const web = win.webContents;
    web.setAudioMuted(true);
    // The one way out that doesn't pass the gate.
    web.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    web.setWindowOpenHandler(() => ({ action: "deny" }));
    web.on("will-prevent-unload", (e) => e.preventDefault());
    const stay = (e: { preventDefault(): void; url: string; isMainFrame: boolean }) => {
      if (!e.isMainFrame || new URL(e.url).origin === w.home.origin) return;
      e.preventDefault();
      w.left = true;
    };
    web.on("will-navigate", stay);
    web.on("will-redirect", stay);
    web.on("console-message", (e) => void (e.level === "error" && !/\/favicon\.ico$/.test(e.sourceId) && !/ERR_BLOCKED_BY_CLIENT|WebSocket connection to/.test(e.message) && w.errors.length < 50 && w.errors.push(e.message)));
    web.on("did-navigate", (_e, _url, code) => void (w.status = code));
    try {
      if (o.preview) {
        await answerAll(own, o.preview.answer, kinds);
        if (Object.keys(o.preview.storage).length) {
          const keep = JSON.stringify(o.preview.storage).replace(/</g, "\\u003c");
          w.atStart = `if (location.origin === ${JSON.stringify(w.home.origin)}) for (const [k, v] of Object.entries(${keep})) { localStorage.setItem(k, v); sessionStorage.setItem(k, v); }`;
        }
      }
      // A window that never loaded anything doesn't answer the debugger.
      await within(web.loadURL("about:blank"));
      web.debugger.attach("1.3");
      await w.tell("Emulation.setScrollbarsHidden", { hidden: true });
      await w.tell("Page.enable", {});
      // A press on a file field or on print would open one of your computer's own dialogs.
      await w.tell("Page.setInterceptFileChooserDialog", { enabled: true });
      await w.tell("Page.addScriptToEvaluateOnNewDocument", { source: `window.print = () => undefined;${w.atStart}` });
      return w;
    } catch (err) {
      await w.close();
      throw err;
    }
  }

  tell(method: string, params: object): Promise<any> {
    return within(this.web.debugger.sendCommand(method, params));
  }

  /** Run a script where the page's own code can't reach it. */
  run<T>(code: string): Promise<T> {
    return within(this.web.executeJavaScriptInIsolatedWorld(OWN_WORLD, [{ code }])) as Promise<T>;
  }

  /** Go to one of your app's pages. */
  async load(page: string): Promise<void> {
    this.status = null;
    this.left = false;
    // A page that goes on to another of its own addresses while it loads ends the first load, which is fine.
    await within(this.web.loadURL(new URL(page, this.home).href)).catch((err: Error & { code?: string }) => {
      if (err.code !== "ERR_ABORTED") throw err;
    });
  }

  /** Wait until the page has what it asked for, a few seconds at most. */
  async quiet(ms = 5_000): Promise<void> {
    const end = Date.now() + ms;
    await pause(150);
    while (Date.now() < end && (this.going.size > 0 || Date.now() - this.lastAsked < QUIET_MS)) await pause(50);
  }

  /** Whether what is on show is a login in place of the page that was asked for. */
  async wantsLogin(page: string): Promise<boolean> {
    const password = await this.run<boolean>(`[...document.querySelectorAll("input[type=password]")].some((e) => !!(e.offsetWidth || e.offsetHeight))`);
    return this.left || asksLogin(page, this.web.getURL(), this.status, password);
  }

  async type(text: string): Promise<void> {
    await this.tell("Input.insertText", { text });
  }

  async press(key: "Enter"): Promise<void> {
    const at = { key, code: key, windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
    await this.tell("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", ...at });
    await this.tell("Input.dispatchKeyEvent", { type: "keyUp", ...at });
  }

  /**
   * Sign in with the test account. No AI takes part, and only this function ever types the password.
   * Answers with why it didn't work, or null. Where nothing may be sent, only what carries the account goes out meanwhile.
   */
  async signIn(account: TestAccount): Promise<string | null> {
    const after = this.mode;
    this.mode = after === "use" ? "use" : "sign-in";
    this.account = account;
    try {
      const why = await this.fillIn(account);
      this.signedIn = why === null;
      return why;
    } catch (err) {
      return `the sign-in page didn't open: ${(err as Error).message.replace(/ loading '.*$/, "")}`;
    } finally {
      this.mode = after;
      this.account = null;
      this.errors = [];
    }
  }

  private async fillIn(account: TestAccount): Promise<string | null> {
    const look = () => this.run<{ password: boolean; name: boolean; code: boolean }>(`(() => { const b = ${BOX}; return { password: !!b.password, name: !!b.name, code: b.code }; })()`);
    const until = async (ok: (b: Awaited<ReturnType<typeof look>>) => boolean, ms = 10_000) => {
      let b = await look();
      for (const end = Date.now() + ms; !ok(b) && Date.now() < end; b = await look().catch(() => b)) await pause(200);
      return b;
    };
    const fill = async (which: "name" | "password", text: string) => {
      const ready = await this.run<boolean>(`(() => { const e = ${BOX}.${which}; if (!e) return false; e.focus(); e.select(); return document.activeElement === e${which === "password" ? ' && e.type === "password"' : ""}; })()`);
      if (!ready || new URL(this.web.getURL()).origin !== this.home.origin) return false;
      await this.type(text);
      return true;
    };
    const send = async () => {
      await this.press("Enter");
      await this.quiet();
    };
    await this.load(account.page);
    await this.quiet();
    if (this.left) return "the sign-in page is on another site";
    let box = await until((b) => b.password || b.name);
    if (!box.password && !box.name) return "I found no email and password boxes on the sign-in page";
    if (box.name && !(await fill("name", account.name))) return "I couldn't type in the email box";
    if (!box.password) {
      await send();
      box = await until((b) => b.password || b.code);
      if (!box.password) return box.code ? "it asks for a code" : "it never asked for the password";
    }
    if (!(await fill("password", account.password))) return "I couldn't type in the password box";
    const sent = Date.now();
    await send();
    box = await until((b) => !b.password, 4_000);
    // Never a second try once something was sent: a wrong password twice can lock an account.
    if (box.password && this.lastAsked < sent) {
      // A form that Enter doesn't send.
      await this.run(`(() => { const p = ${BOX}.password; const all = [...((p && p.form) || document).querySelectorAll("button, input[type=submit]")].filter((e) => e.offsetWidth && !e.disabled); const b = all.find((e) => e.type === "submit" && (p && p.form)) || all.find((e) => /log.?in|sign.?in|continue|next|submit/i.test(e.textContent || e.value)); if (b) b.click(); })()`);
      await this.quiet();
      box = await until((b) => !b.password);
    }
    if (this.left) return "it goes on to another site";
    if (box.password) return "it didn't accept the test account";
    if (box.code) return "it asks for a code";
    return null;
  }

  async close(): Promise<void> {
    this.win.destroy();
    await this.own.clearStorageData().catch(() => undefined);
  }
}
