// The Electron shell: one window showing the app, served by its own engine on 127.0.0.1.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, powerSaveBlocker, safeStorage, shell } from "electron";
import { KeyStore, useKeyCipher } from "../core/keys.js";
import { logProblem } from "../core/applog.js";

// Anything that slips through is written to the problem log, so a crash leaves something to read or send.
process.on("uncaughtException", (err) => logProblem("crash", err));
process.on("unhandledRejection", (err) => logProblem("crash", err));
import { COLORS } from "../office/look.js";
import { takePictures } from "./pictures.js";
import { openHands } from "./testwindow.js";
import { startApp, type AppServer } from "./server.js";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Apps opened from the Dock or Finder get a bare PATH, so `claude`, `codex` and `git` from
 * Homebrew or npm wouldn't be found. Ask the login shell for the PATH it would give a terminal.
 */
function loginPath(): Promise<void> {
  if (process.platform === "win32") return Promise.resolve();
  const sh = process.env.SHELL || "/bin/sh";
  return new Promise((resolve) => {
    execFile(sh, ["-ilc", 'printf "%s" "$PATH"'], { timeout: 5000, encoding: "utf8" }, (err, out) => {
      const path = (out ?? "").trim().split("\n").pop() ?? "";
      if (!err && path.includes("/")) process.env.PATH = path;
      resolve();
    });
  });
}

function isExternal(url: string): boolean {
  try {
    const u = new URL(url);
    // obsidian: opens the shared memory in Obsidian.
    return u.protocol === "https:" || u.protocol === "http:" || u.protocol === "obsidian:";
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  // Windows shows the app's notices only for an app with its own id, the one the installer uses.
  if (process.platform === "win32") app.setAppUserModelId("io.github.majeranol.ai-connectors");
  await app.whenReady();
  await loginPath();
  // Keep provider keys encrypted with the system's own key store (DPAPI on Windows, the Keychain on macOS).
  try {
    if (safeStorage.isEncryptionAvailable()) {
      useKeyCipher({
        encrypt: (plain) => safeStorage.encryptString(plain).toString("base64"),
        decrypt: (sealed) => safeStorage.decryptString(Buffer.from(sealed, "base64")),
      });
      new KeyStore().sealAll();
    }
  } catch {
    // No system key store (a bare Linux desktop): keys stay in the private file as before.
  }

  let server: AppServer;
  let blocker: number | null = null;
  // The screen may still go dark; only sleep is held off, and only while a ticket runs without you.
  const keepAwake = (on: boolean) => {
    if (on && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
    else if (!on && blocker !== null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
    }
  };
  try {
    server = await startApp({ configDir: join(homedir(), ".ai-connectors", "app"), openUrl: (url) => void shell.openExternal(url), takePictures, openHands, keepAwake });
  } catch (err) {
    dialog.showErrorBox("ai-connectors couldn't start", (err as Error).message);
    app.quit();
    return;
  }
  const fromApp = (url: string) => {
    try {
      return new URL(url).origin === server.origin;
    } catch {
      return false;
    }
  };

  ipcMain.handle("aic:pick-folder", async (event) => {
    if (!fromApp(event.senderFrame?.url ?? "")) return null;
    const win = BrowserWindow.fromWebContents(event.sender);
    const opts = { title: "Pick a project folder", properties: ["openDirectory" as const, "createDirectory" as const] };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });

  // Something waits on you: flash the taskbar button until you look at the window.
  ipcMain.handle("aic:attention", (event) => {
    if (!fromApp(event.senderFrame?.url ?? "")) return;
    const w = BrowserWindow.fromWebContents(event.sender);
    if (w && !w.isFocused()) w.flashFrame(true);
  });

  const look = server.engine.look();
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    title: "ai-connectors",
    backgroundColor: COLORS.bg![look === "light" || (look === "system" && !nativeTheme.shouldUseDarkColors) ? 1 : 0],
    webPreferences: {
      preload: join(here, "..", "..", "desktop", "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // Links out of the app open in the person's browser; nothing else may open a window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!fromApp(url) && isExternal(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!fromApp(url)) event.preventDefault();
  });
  // A window that takes pictures of a page may still be open, so the app doesn't wait for the last one to close.
  win.on("closed", () => app.quit());
  win.on("focus", () => win.flashFrame(false));
  win.webContents.on("render-process-gone", (_e, details) => logProblem("window", `The window's page stopped: ${details.reason} (exit code ${details.exitCode}).`));
  app.on("second-instance", () => {
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on("window-all-closed", () => app.quit());
  // Closing the window ends the agents' programs first, so none of them runs on in the background
  // (on Windows, a program that the app started keeps going after the app is gone). Each running task
  // pauses where it was and can be picked up next time.
  let quitting = false;
  app.on("before-quit", (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    void server.engine
      .stopAll()
      .catch(() => undefined)
      .then(() => server.close())
      .finally(() => app.exit(0));
  });
  await win.loadURL(server.launchUrl);
}

void main();
