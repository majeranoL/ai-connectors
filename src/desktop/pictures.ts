// Opens a ticket's pages in a window nobody sees, and saves a picture of each. A page behind your login is opened with
// the project's test account, when there is one.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { showsPassword } from "../core/pagegate.js";
import { MAX_PICTURE_HEIGHT, PAGE_WIDTHS, type PageShot, type PageTaker } from "../core/pages.js";
import { HiddenWindow, pause } from "./window.js";

/** Time for a page to draw what it fetches after it loaded. */
const SETTLE_MS = 1_500;

// How much wider than the window the page is, when it can be scrolled there. A page that hides what sticks out doesn't scroll.
const LOOK = `(() => {
  const h = document.documentElement, b = document.body;
  const own = getComputedStyle(h).overflowX, x = own === "visible" && b ? getComputedStyle(b).overflowX : own;
  return {
    wide: x === "hidden" || x === "clip" ? 0 : h.scrollWidth - h.clientWidth,
    tall: Math.max(h.scrollHeight, b ? b.scrollHeight : 0),
    all: (b ? b.innerText : "") + [...document.querySelectorAll("input:not([type=password]), textarea")].map((e) => e.value).join(" "),
  };
})()`;

export const takePictures: PageTaker = async ({ base, pages, folder, privately, stopped, own, before, account, clicks, preview, name = "" }) => {
  const w = await HiddenWindow.open({ base, mode: "open", own, before, ...(preview ? { preview } : {}) });
  const shots: PageShot[] = [];
  let failed: string | null = null;
  try {
    for (const [n, page] of pages.entries()) {
      const shot: PageShot = { page, login: false, problem: null, sideways: 0, errors: [], pictures: [] };
      shots.push(shot);
      w.errors = [];
      for (const width of PAGE_WIDTHS) {
        if (stopped()) return shots;
        try {
          await w.tell("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
          const go = async () => {
            await w.load(page);
            await pause(SETTLE_MS);
            return w.wantsLogin(page);
          };
          let login = await go();
          if (login && account && !w.signedIn && failed === null) {
            // From here on the pages may show real data, so nothing is sent unless you said it is test data.
            w.mode = clicks ? "use" : "look";
            failed = await w.signIn(account);
            if (failed === null) login = await go();
          }
          if (login) {
            Object.assign(shot, { login: true, pictures: [], ...(failed !== null ? { why: failed } : w.signedIn ? { why: "it asked for a login again" } : {}) });
            break;
          }
          if (w.signedIn) shot.behind = true;
          if (w.status !== null && w.status >= 400) {
            shot.problem = `answered with ${w.status}`;
            break;
          }
          const saw = await w.run<{ wide?: unknown; tall?: unknown; all?: unknown }>(LOOK);
          if (width === PAGE_WIDTHS[0]) shot.sideways = Math.max(0, Math.round(Number(saw.wide) || 0));
          if (showsPassword(`${String(saw.all)} ${w.web.getURL()}`, account?.password)) {
            Object.assign(shot, { pictures: [], problem: "shows the test account's password" });
            break;
          }
          const height = Math.min(MAX_PICTURE_HEIGHT, Math.max(400, Math.round(Number(saw.tall) || 0)));
          const { data } = (await w.tell("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } })) as { data: string };
          const at = w.signedIn ? privately : folder;
          await mkdir(at, { recursive: true });
          const file = join(at, `${name}${n + 1}-${width}.png`);
          await writeFile(file, Buffer.from(data, "base64"));
          shot.pictures.push({ width, file });
        } catch (err) {
          w.web.stop();
          shot.problem = `didn't open: ${(err as Error).message.replace(/ loading '.*$/, "")}`;
          break;
        }
      }
      shot.errors = shot.login ? [] : w.errors;
    }
    return shots;
  } finally {
    await w.close();
  }
};
