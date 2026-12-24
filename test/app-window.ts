import { APP_PAGE } from "../src/desktop/ui.js";

type Json = Record<string, any>;
const SCRIPT = [...APP_PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1]!;

/**
 * Runs the app page's own script against a bare stand-in for the browser: every id is an element that
 * remembers its value and listeners. Markup set with innerHTML stays text, so tests reach only elements with an id.
 */
export async function appWindow(answer: (method: string, path: string, body: Json | undefined) => unknown, opts: { confirm?: (text: string) => boolean; stored?: Json } = {}) {
  const els = new Map<string, Json>(), heard = new Map<Json, Array<[string, (e: Json) => void]>>(), timers: Array<() => void> = [];
  const calls: Array<{ method: string; path: string; body: any }> = [], asked: string[] = [], stored: Json = { "aic.firstrun": "done", ...opts.stored };
  const on = (el: Json) => (type: string, f: (e: Json) => void) => void heard.set(el, [...(heard.get(el) ?? []), [type, f]]);
  const make = (id = ""): Json => {
    const attrs: Json = {}, classes = new Set<string>();
    const el: Json = {
      id, tagName: "DIV", type: "text", innerHTML: "", textContent: "", value: "", checked: false, className: "", title: "", hidden: false, disabled: false, open: false, style: { setProperty() {}, removeProperty() {} }, dataset: {}, attrs,
      classList: { add: (c: string) => void classes.add(c), remove: (c: string) => void classes.delete(c), contains: (c: string) => classes.has(c), toggle: (c: string, to = !classes.has(c)) => (to ? classes.add(c) : classes.delete(c), to) },
      setAttribute: (k: string, v: string) => void (attrs[k] = v), getAttribute: (k: string) => attrs[k] ?? null, getBoundingClientRect: () => ({ left: 0, width: 400 }), hasAttribute: (k: string) => k in attrs, removeAttribute: (k: string) => void delete attrs[k],
      insertAdjacentElement() {}, insertAdjacentHTML: (_: string, h: string) => void (el.innerHTML += h), contains: () => false, querySelector: () => null, querySelectorAll: () => [], closest: (q: string) => (q === "#" + id ? el : null),
      focus() { document.activeElement = el; }, blur() {}, select() {}, scrollIntoView() {}, remove() {},
    };
    el.addEventListener = on(el);
    return el;
  };
  const $ = (id: string) => { if (!els.has(id)) els.set(id, make(id)); return els.get(id)!; };
  const document: Json = { getElementById: $, querySelector: () => null, querySelectorAll: () => [], createElement: () => make(), title: "", hidden: false, hasFocus: () => true, activeElement: null, body: make(), documentElement: make() };
  document.addEventListener = on(document);
  const window: Json = { location: { origin: "app" } };
  window.addEventListener = on(window);
  const fetch = async (path: string, init: Json) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method, path, body });
    try {
      const d = await answer(init.method, path, body);
      return { ok: true, status: 200, json: async () => structuredClone(d ?? {}) };
    } catch (err) {
      return { ok: false, status: 400, json: async () => ({ error: (err as Error).message, code: (err as { code?: string }).code }) };
    }
  };
  const confirm = (text: string) => { asked.push(text); return opts.confirm ? opts.confirm(text) : true; };
  class Watch { observe() {} }
  new Function("window", "document", "localStorage", "location", "fetch", "setInterval", "setTimeout", "clearTimeout", "confirm", "MutationObserver", "navigator", SCRIPT)(
    window, document, { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => void (stored[k] = v), removeItem: (k: string) => void delete stored[k] },
    window.location, fetch, () => 0, (f: () => void) => timers.push(f), () => {}, confirm, Watch, {},
  );
  const settle = async () => { for (let i = 0; i < 15; i++) await new Promise((r) => setTimeout(r, 0)); };
  /** An event on `on` (an id, or the document), from `target`. */
  const fire = async (at: string, type: string, target: Json = $(at), more: Json = {}) => {
    const e = { type, target, preventDefault() {}, stopPropagation() {}, ...more };
    for (const [t, f] of heard.get(at === "document" ? document : $(at)) ?? []) if (t === type) f(e);
    await settle();
  };
  await settle();
  return {
    $, fire, settle, calls, asked, stored, document,
    /** Lets everything the page put off for later happen. */
    tick: async () => { timers.splice(0).forEach((f) => f()); await settle(); },
    click: (id: string) => fire(id, "click"),
    /** A press on markup the page drew: an element with these attributes. */
    press: (at: string, attrs: Json, tag = "button") => { const t = make(); Object.assign(t.attrs, attrs); t.id = attrs.id ?? ""; t.tagName = tag.toUpperCase(); t.closest = (q: string) => (q.includes(tag) || Object.keys(attrs).some((k) => q.includes("[" + k)) ? t : null); return fire(at, "click", t); },
    /** Type in a box, or tick one, inside the part of the page that listens for it. */
    edit: async (id: string, value: string | boolean, within: string) => {
      const el = $(id);
      if (typeof value === "boolean") { el.type = "checkbox"; el.checked = value; } else el.value = value;
      await fire(within, "input", el); await fire(within, "change", el);
    },
  };
}
