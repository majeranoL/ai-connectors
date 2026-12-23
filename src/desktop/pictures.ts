// Opens a ticket's pages in a window nobody sees, and saves a picture of each. The pages run code an AI just wrote, so
// the window has no access to this computer, keeps nothing, and leaves your app's address for nowhere else.
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BrowserWindow, session } from "electron";
import { asksLogin, MAX_PICTURE_HEIGHT, PAGE_WIDTHS, type PageShot, type PageTaker } from "../core/pages.js";

const LOAD_MS = 20_000;
/** Time for a page to draw what it fetches after it loaded. */
const SETTLE_MS = 1_500;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const within = <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(`it didn't load within ${Math.round(ms / 1000)} seconds`)), ms)))]).finally(() => clearTimeout(timer));
};

// How much wider than the window the page is, when it can be scrolled there. A page that hides what sticks out doesn't scroll.
const LOOK = `(() => {
  const h = document.documentElement, b = document.body;
  const own = getComputedStyle(h).overflowX, x = own === "visible" && b ? getComputedStyle(b).overflowX : own;
  const seen = (e) => !!(e.offsetWidth || e.offsetHeight);
  return {
    wide: x === "hidden" || x === "clip" ? 0 : h.scrollWidth - h.clientWidth,
    tall: Math.max(h.scrollHeight, b ? b.scrollHeight : 0),
    password: [...document.querySelectorAll("input[type=password]")].some(seen),
  };
})()`;

export const takePictures: PageTaker = async ({ base, pages, folder, stopped }) => {
  const home = new URL(base);
  // A session of its own that is never written to disk: no logins, and nothing left behind.
  const own = session.fromPartition(`pages-${randomUUID()}`);
  own.setPermissionRequestHandler((_w, _p, answer) => answer(false));
  own.setPermissionCheckHandler(() => false);
  own.on("will-download", (e) => e.preventDefault());
  // Your own app may answer https with a certificate it made itself.
  own.setCertificateVerifyProc((r, answer) => answer(r.hostname === home.hostname ? 0 : -3));
  const win = new BrowserWindow({
    show: false,
    width: PAGE_WIDTHS[1],
    height: 800,
    webPreferences: { session: own, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, disableDialogs: true, backgroundThrottling: false, offscreen: true },
  });
  const web = win.webContents;
  web.setAudioMuted(true);
  web.setWindowOpenHandler(() => ({ action: "deny" }));
  const stay = (e: { preventDefault(): void; url: string; isMainFrame: boolean }) => {
    if (!e.isMainFrame || new URL(e.url).origin === home.origin) return;
    e.preventDefault();
    left = true;
  };
  // It tried to go to another site, which is how a login with another company starts.
  let left = false;
  web.on("will-navigate", stay);
  web.on("will-redirect", stay);
  let errors: string[] = [];
  let status: number | null = null;
  web.on("console-message", (e) => void (e.level === "error" && !/\/favicon\.ico$/.test(e.sourceId) && errors.length < 50 && errors.push(e.message)));
  web.on("did-navigate", (_e, _url, code) => void (status = code));
  const shots: PageShot[] = [];
  try {
    await mkdir(folder, { recursive: true });
    // A window that never loaded anything doesn't answer the debugger.
    await within(web.loadURL("about:blank"), LOAD_MS);
    web.debugger.attach("1.3");
    const tell = (method: string, params: object) => within(web.debugger.sendCommand(method, params), LOAD_MS);
    await tell("Emulation.setScrollbarsHidden", { hidden: true });
    for (const [n, page] of pages.entries()) {
      const shot: PageShot = { page, login: false, problem: null, sideways: 0, errors: [], pictures: [] };
      shots.push(shot);
      errors = [];
      for (const width of PAGE_WIDTHS) {
        if (stopped()) return shots;
        status = null;
        left = false;
        try {
          await tell("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
          // A page that goes on to another of its own addresses while it loads ends the first load, which is fine.
          await within(web.loadURL(new URL(page, home).href), LOAD_MS).catch((err: Error & { code?: string }) => {
            if (err.code !== "ERR_ABORTED") throw err;
          });
          await pause(SETTLE_MS);
          const saw = (await within(web.executeJavaScript(LOOK), LOAD_MS)) as { wide?: unknown; tall?: unknown; password?: unknown };
          if (left || asksLogin(page, web.getURL(), status, saw.password === true)) {
            shot.login = true;
            break;
          }
          if (status !== null && status >= 400) {
            shot.problem = `answered with ${status}`;
            break;
          }
          if (width === PAGE_WIDTHS[0]) shot.sideways = Math.max(0, Math.round(Number(saw.wide) || 0));
          const height = Math.min(MAX_PICTURE_HEIGHT, Math.max(400, Math.round(Number(saw.tall) || 0)));
          const { data } = (await tell("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } })) as { data: string };
          const file = join(folder, `${n + 1}-${width}.png`);
          await writeFile(file, Buffer.from(data, "base64"));
          shot.pictures.push({ width, file });
        } catch (err) {
          web.stop();
          shot.problem = `didn't open: ${(err as Error).message.replace(/ loading '.*$/, "")}`;
          break;
        }
      }
      shot.errors = shot.login ? [] : errors;
    }
    return shots;
  } finally {
    win.destroy();
    await own.clearStorageData().catch(() => undefined);
  }
};
