// QA's hands in the hidden window: what a page shows as short numbered text, and real presses and typing.
import { writeFile } from "node:fs/promises";
import type { HandsOptions, OpenHands, PageHands, Seen } from "../core/browsertest.js";
import { showsPassword, withoutPassword } from "../core/pagegate.js";
import { HiddenWindow, pause } from "./window.js";

/** The longest a page's text gets, near 1,500 tokens. find reaches the rest. */
const MAX_TEXT = 6_000;
const MAX_LINE = 160;
/** Signing in again after QA signed out, or a page did. */
const MAX_SIGN_INS = 3;

/** What the page's dialogs said. They can't open here, so OK is pressed where QA may click, and Cancel where it only looks. */
const DIALOGS = (ok: boolean) => `(() => {
  const say = (kind, m) => { document.documentElement && document.documentElement.setAttribute("data-aic-said", ((document.documentElement.getAttribute("data-aic-said") || "") + "\\n" + kind + ": " + String(m)).slice(-600)); };
  window.alert = (m) => say("The page said", m);
  window.confirm = (m) => { say("The page asked, and ${ok ? "OK" : "Cancel"} was pressed", m); return ${ok}; };
  window.prompt = (m) => { say("The page asked for text, and Cancel was pressed", m); return null; };
})();`;

/** Every line of the page as a person reads it. What can be used has a number that stays the same while it is on the page. */
const READ = `(() => {
  const w = globalThis; w.nums ??= new WeakMap(); w.byNum ??= new Map(); w.last ??= 0;
  const num = (e) => { let n = w.nums.get(e); if (!n) { n = ++w.last; w.nums.set(e, n); w.byNum.set(n, new WeakRef(e)); } return n; };
  const tidy = (s) => String(s || "").replace(/\\s+/g, " ").trim().slice(0, ${MAX_LINE});
  const lines = []; let text = "";
  const flush = () => { const t = tidy(text); text = ""; if (t) lines.push(t); };
  // A label's own words, without the options of a list inside it.
  const words = (l) => { const c = l.cloneNode(true); c.querySelectorAll("select, textarea, script, style").forEach((x) => x.remove()); return c.textContent; };
  const labelOf = (e) => tidy(e.getAttribute("aria-label") || (e.labels && e.labels[0] && words(e.labels[0])) || (e.getAttribute("aria-labelledby") && (document.getElementById(e.getAttribute("aria-labelledby").split(" ")[0]) || {}).textContent) || e.placeholder || e.name || "");
  const nameOf = (e) => tidy(e.getAttribute("aria-label") || e.innerText || e.value || e.title || (e.querySelector("img[alt]") || {}).alt || "");
  const shown = (e) => { const s = getComputedStyle(e); if (s.display === "contents") return true; const r = e.getBoundingClientRect(); return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0.01 && (r.width > 0 || r.height > 0 || e.children.length > 0); };
  const off = (e) => (e.disabled || e.getAttribute("aria-disabled") === "true" ? " (off)" : "");
  const use = (e) => {
    const tag = e.tagName, role = e.getAttribute("role"), type = (e.type || "").toLowerCase();
    if (tag === "INPUT" && type === "hidden") return "";
    if (tag === "SELECT") return "list \\"" + labelOf(e) + "\\" = \\"" + tidy((e.selectedOptions[0] || {}).textContent) + "\\", options: " + [...e.options].slice(0, 12).map((o) => tidy(o.textContent)).join(" | ") + (e.options.length > 12 ? " and more" : "");
    if (tag === "INPUT" && (type === "checkbox" || type === "radio")) return (type === "radio" ? "choice" : "box") + " \\"" + labelOf(e) + "\\" " + (e.checked ? "on" : "not on");
    if (tag === "INPUT" && ["submit", "button", "reset", "image"].includes(type)) return "button \\"" + nameOf(e) + "\\"";
    if (tag === "INPUT" && type === "file") return "file field \\"" + labelOf(e) + "\\" (can't be used here)";
    if (tag === "INPUT" || tag === "TEXTAREA") return "field \\"" + labelOf(e) + "\\"" + (type && !["text", "textarea"].includes(type) ? " (" + type + ")" : "") + " = \\"" + (type === "password" ? "•".repeat(Math.min(8, e.value.length)) : tidy(e.value)) + "\\"";
    if (e.isContentEditable && (!e.parentElement || !e.parentElement.isContentEditable)) return "field \\"" + labelOf(e) + "\\" = \\"" + tidy(e.innerText) + "\\"";
    if (tag === "A" && e.hasAttribute("href")) return "link \\"" + nameOf(e) + "\\" to " + tidy(e.origin === location.origin ? e.pathname + e.search + e.hash : e.href);
    if (tag === "BUTTON" || tag === "SUMMARY" || ["button", "tab", "menuitem", "option", "switch", "checkbox", "radio", "combobox"].includes(role)) return (role && role !== "button" ? role : "button") + " \\"" + nameOf(e) + "\\"" + (e.getAttribute("aria-expanded") ? (e.getAttribute("aria-expanded") === "true" ? " open" : " closed") : "") + (["true"].includes(e.getAttribute("aria-selected") || e.getAttribute("aria-checked")) ? " on" : "");
    return "";
  };
  const walk = (node) => {
    if (node.nodeType === 3) { text += node.nodeValue; return; }
    if (node.nodeType !== 1 || ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD"].includes(node.tagName) || node.getAttribute("aria-hidden") === "true" && !node.querySelector("a,button,input") || !shown(node)) return;
    const what = use(node);
    if (what) { flush(); lines.push("[" + num(node) + "] " + what + off(node)); return; }
    if (node.tagName === "IMG") { if (node.alt) { flush(); lines.push("picture \\"" + tidy(node.alt) + "\\"" + (node.complete && !node.naturalWidth ? " (didn't load)" : "")); } return; }
    if (node.tagName === "IFRAME") { flush(); lines.push("a frame with a page of its own, which isn't read"); return; }
    // Its words are on the line of its field.
    if (node.tagName === "LABEL" && node.control) { flush(); node.querySelectorAll("a, button, input, select, textarea").forEach(walk); return; }
    const head = /^H[1-6]$/.test(node.tagName), block = node.tagName === "BR" || !/^(inline|contents)/.test(getComputedStyle(node).display), cell = /^T[DH]$/.test(node.tagName);
    if (block && !cell) flush();
    if (head) text += "# ";
    if (cell && text.trim()) text += " | ";
    // Something made to be pressed with a script alone.
    const press = !head && getComputedStyle(node).cursor === "pointer" && (!node.parentElement || getComputedStyle(node.parentElement).cursor !== "pointer") && node.tagName !== "LABEL" && !node.querySelector("a,button,input,select,textarea");
    if (press && nameOf(node)) { flush(); lines.push("[" + num(node) + "] thing to press \\"" + nameOf(node) + "\\""); return; }
    for (const c of (node.shadowRoot || node).childNodes) walk(c);
    if (block && !cell) flush();
  };
  if (document.body) walk(document.body);
  flush();
  const root = document.documentElement, said = tidy(root.getAttribute("data-aic-said"));
  root.removeAttribute("data-aic-said");
  // The password would be in a value, not only in the text.
  const values = [...document.querySelectorAll("input, textarea")].filter((e) => e.type !== "password").map((e) => e.value).join("\\n");
  return { at: location.pathname + location.search + location.hash, title: tidy(document.title), lines, said, all: (document.body ? document.body.innerText : "") + "\\n" + values };
})()`;

interface Read {
  at: string;
  title: string;
  lines: string[];
  said: string;
  /** Everything the page shows, only to look for the password in. */
  all: string;
}

const REF = (n: number) => `(globalThis.byNum && globalThis.byNum.get(${Math.trunc(n)}) ? globalThis.byNum.get(${Math.trunc(n)}).deref() : null)`;

export class Hands implements PageHands {
  /** Why the test account couldn't sign in. */
  loginFailed: string | null = null;
  private signIns = 0;
  private before: Read | null = null;

  private constructor(private readonly w: HiddenWindow, private readonly o: HandsOptions) {}

  static async open(o: HandsOptions): Promise<Hands> {
    const w = await HiddenWindow.open(o);
    const hands = new Hands(w, o);
    try {
      await w.tell("Page.addScriptToEvaluateOnNewDocument", { source: DIALOGS(o.mode === "use") });
      if (o.account) await hands.signIn();
      return hands;
    } catch (err) {
      await w.close();
      throw err;
    }
  }

  get signedIn(): boolean {
    return this.w.signedIn;
  }

  /** What the window held back, for the ticket. */
  get held(): string[] {
    return this.w.held;
  }

  private async signIn(): Promise<boolean> {
    if (!this.o.account || this.signIns >= MAX_SIGN_INS) return false;
    this.signIns += 1;
    this.loginFailed = await this.w.signIn(this.o.account);
    return this.loginFailed === null;
  }

  private safe(text: string): string {
    return withoutPassword(this.o.hide(text), this.o.account?.password);
  }

  private async read(): Promise<Read | null> {
    const saw = await this.w.run<Read>(READ);
    // A page that prints the password is told about, never shown.
    return showsPassword(saw.all + saw.at, this.o.account?.password) ? null : saw;
  }

  /** What to say about the page now: all of it, or only what a press changed. */
  private async tell(o: { full: boolean; find?: string | undefined }): Promise<Seen> {
    const errors = this.w.errors.splice(0).slice(0, 5).map((e) => this.safe(e.replace(/\s+/g, " ").slice(0, 300)));
    const more = errors.length ? [`Errors since the last look:\n${errors.map((e) => `- ${e}`).join("\n")}`] : [];
    const now = await this.read();
    if (!now) {
      this.before = null;
      return { text: ["This page shows the test account's password, so nothing of it is shown to you. Record that as broken.", ...more].join("\n") };
    }
    const was = this.before;
    this.before = now;
    const said = now.said ? [now.said] : [];
    const status = this.w.status !== null && this.w.status >= 400 ? [`The page answered with ${this.w.status}.`] : [];
    let lines = now.lines, head = `Page ${now.at}${now.title ? `, "${now.title}"` : ""}`;
    if (o.find) {
      const want = o.find.toLowerCase();
      lines = lines.filter((l) => l.toLowerCase().includes(want));
      head += `. Lines with "${o.find}":`;
      if (!lines.length) lines = ["(none)"];
    } else if (!o.full && was && was.at === now.at) {
      const old = new Set(was.lines), here = new Set(now.lines);
      const added = now.lines.filter((l) => !old.has(l)), gone = was.lines.filter((l) => !here.has(l));
      if (added.length + gone.length < now.lines.length) {
        head += added.length || gone.length ? ". What changed:" : ". Nothing on it changed.";
        lines = [...added.map((l) => `+ ${l}`), ...gone.map((l) => `- ${l}`)];
      }
    }
    let text = lines.join("\n");
    if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}\n(The page goes on. Use look with find to reach the rest.)`;
    return { text: this.safe([...status, ...said, head, text, ...more].filter(Boolean).join("\n")) };
  }

  async goTo(page: string): Promise<Seen> {
    let to: URL;
    try {
      to = new URL(page, this.w.home);
    } catch {
      return { text: "That isn't an address." };
    }
    if (to.origin !== this.w.home.origin) return { text: "Only the ticket's own app can be opened, with an address like /bills." };
    const path = to.pathname + to.search + to.hash;
    this.before = null;
    try {
      await this.w.load(path);
    } catch (err) {
      return { text: this.safe(`${path} didn't open: ${(err as Error).message.replace(/ loading '.*$/, "")}`) };
    }
    await this.w.quiet();
    if (await this.w.wantsLogin(path)) {
      if (!this.o.account) return { text: `${path} needs a login, and there is none here. Leave the points that need it without a result.`, login: true };
      if (!(await this.signIn())) return { text: `${path} needs a login, and signing in with the test account didn't work: ${this.loginFailed ?? "too many tries"}. Leave the points that need it without a result.`, login: true };
      await this.w.load(path).catch(() => undefined);
      await this.w.quiet();
    }
    return this.tell({ full: true });
  }

  async look(find?: string): Promise<Seen> {
    return this.tell({ full: true, find });
  }

  async click(n: number): Promise<Seen> {
    const at = await this.w.run<{ x: number; y: number; over: string } | string>(`(() => {
      const e = ${REF(n)}; if (!e || !e.isConnected) return "gone";
      e.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      if (e.disabled) return "off";
      const boxes = [...e.getClientRects()].filter((r) => r.width && r.height); if (!boxes.length) return "hidden";
      const r = boxes[0], x = r.left + r.width / 2, y = r.top + r.height / 2;
      let top = document.elementFromPoint(x, y); while (top && top.shadowRoot && top.shadowRoot.elementFromPoint(x, y) && top.shadowRoot.elementFromPoint(x, y) !== top) top = top.shadowRoot.elementFromPoint(x, y);
      const mine = top && (e.contains(top) || top.contains(e) || (e.labels && [...e.labels].some((l) => l.contains(top))) || (e.getRootNode().host && e.getRootNode().host.contains(top)));
      return { x, y, over: mine ? "" : top ? (top.innerText || top.tagName).trim().slice(0, 80) : "the edge of the page" };
    })()`);
    if (typeof at === "string") return { text: { gone: `[${n}] isn't on the page any more. Use look for the numbers now.`, off: `[${n}] is switched off, so a press does nothing.`, hidden: `[${n}] isn't visible.` }[at]! };
    if (at.over) return { text: this.safe(`[${n}] can't be pressed: "${at.over}" is over it.`) };
    const mouse = { x: at.x, y: at.y, button: "left", clickCount: 1 };
    await this.w.tell("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
    await this.w.tell("Input.dispatchMouseEvent", { type: "mousePressed", ...mouse });
    await this.w.tell("Input.dispatchMouseEvent", { type: "mouseReleased", ...mouse });
    return this.after();
  }

  async type(n: number, text: string, enter: boolean): Promise<Seen> {
    const how = await this.w.run<string>(`(() => {
      const e = ${REF(n)}; if (!e || !e.isConnected) return "gone";
      if (e.disabled || e.readOnly) return "off";
      if (e.type === "file") return "file";
      e.scrollIntoView({ block: "center", behavior: "instant" });
      // Fields the browser draws parts of itself, like a date, take a whole value.
      if (/^(date|time|datetime-local|month|week|color|range)$/.test(e.type)) { e.value = ${JSON.stringify(text)}; if (e.value !== ${JSON.stringify(text)}) return "shape"; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); return "set"; }
      if (!e.isContentEditable && !("value" in e && /^(INPUT|TEXTAREA)$/.test(e.tagName) && !/^(checkbox|radio|submit|button|reset|image)$/.test(e.type))) return "no";
      e.focus(); if (e.select) e.select(); else getSelection().selectAllChildren(e);
      return "ready";
    })()`);
    if (how === "gone") return { text: `[${n}] isn't on the page any more. Use look for the numbers now.` };
    if (how === "off") return { text: `[${n}] is switched off, so nothing can be typed.` };
    if (how === "file") return { text: "Files can't be picked here. Record the point as unsure." };
    if (how === "shape") return { text: "That field takes another form, like 2026-12-31 for a date or 14:30 for a time." };
    if (how === "no") return { text: `[${n}] isn't a field to type in.` };
    if (how === "ready") {
      if (text) await this.w.type(text);
      else await this.w.run(`(() => { document.execCommand("delete"); })()`);
    }
    if (enter) await this.w.press("Enter");
    return this.after();
  }

  async choose(n: number, option: string): Promise<Seen> {
    const how = await this.w.run<string>(`(() => {
      const e = ${REF(n)}; if (!e || !e.isConnected) return "gone";
      if (e.tagName !== "SELECT") return "no";
      if (e.disabled) return "off";
      const want = ${JSON.stringify(option)}.trim().toLowerCase(), all = [...e.options].filter((o) => !o.disabled);
      const o = all.find((x) => x.textContent.trim().toLowerCase() === want) || all.find((x) => x.value.toLowerCase() === want) || all.find((x) => x.textContent.toLowerCase().includes(want));
      if (!o) return "none";
      e.value = o.value; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true }));
      return "set";
    })()`);
    if (how !== "set") return { text: { gone: `[${n}] isn't on the page any more. Use look for the numbers now.`, no: `[${n}] isn't a list. Press it instead.`, off: `[${n}] is switched off.`, none: "There is no such option in it." }[how]! };
    return this.after();
  }

  private async after(): Promise<Seen> {
    await this.w.quiet();
    if (this.w.left) {
      this.w.left = false;
      return { text: "That goes to another site, which can't be opened here. The page stayed where it was." };
    }
    return this.tell({ full: false });
  }

  /** What is on show now, as a picture. null when the page shows the password. */
  async picture(): Promise<Buffer | null> {
    const clean = async () => (await this.read()) !== null;
    if (!(await clean())) return null;
    await pause(150);
    const { data } = (await this.w.tell("Page.captureScreenshot", { format: "png" })) as { data: string };
    // Looked at again: the page may have changed while it was taken.
    return (await clean()) ? Buffer.from(data, "base64") : null;
  }

  async save(file: string): Promise<boolean> {
    const png = await this.picture().catch(() => null);
    if (png) await writeFile(file, png);
    return !!png;
  }

  close(): Promise<void> {
    return this.w.close();
  }
}

export const openHands: OpenHands = (o) => Hands.open(o);
