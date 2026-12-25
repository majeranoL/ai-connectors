import { NO_AGENTS_APP_MESSAGE, NO_AGENTS_MESSAGE } from "../core/team.js";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { RunStore } from "../core/store.js";
import { logProblem } from "../core/applog.js";
import { officeApi } from "../office/server.js";
import { withLook } from "../office/look.js";
import { OFFICE_PAGE } from "../office/page.js";
import { MAX_ATTACHED_BODY } from "../core/attached.js";
import { AppEngine, AppError, type EngineOptions } from "./engine.js";
import { APP_PAGE } from "./ui.js";

export interface AppServer {
  /** The app's address, without the key. */
  origin: string;
  /** Open this once: it hands the browser or window its key, then shows the app. */
  launchUrl: string;
  engine: AppEngine;
  close(): Promise<void>;
}

export interface AppServerOptions extends EngineOptions {
  /** 0 picks a free port. */
  port?: number;
  /** For tests. Normally a fresh random key each start. */
  key?: string;
}

const COOKIE = "aic_key";
const MAX_BODY = 1_000_000;
const PAGE_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";

/** Fills the page's storage before its own script runs: the address has a new port each start, so the storage starts empty. */
function withKept(page: string, kept: Record<string, string>): string {
  const data = JSON.stringify(kept).replace(/</g, "\\u003c");
  return page.replace("<script>", () => `<script>Object.entries(${data}).forEach(function (e) { localStorage.setItem(e[0], e[1]); });</script>\n<script>`);
}

function sameKey(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function cookieKey(req: IncomingMessage): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return undefined;
}

async function readJson(req: IncomingMessage, max = MAX_BODY): Promise<Record<string, unknown>> {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) throw new AppError("Send JSON.", 415);
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new AppError("That's too much to send at once.", 413);
    chunks.push(chunk as Buffer);
  }
  if (!size) return {};
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new AppError("That wasn't valid JSON.");
  }
}

/**
 * The desktop app's engine, served on 127.0.0.1 to its own window.
 *
 * Only the window that opened launchUrl can use it: that first visit swaps the one-time key in the
 * address for a cookie that other sites can't send (SameSite=Strict, HttpOnly). Every request must
 * also name this exact host, which stops a web page from reaching it through a look-alike domain,
 * and every change must come from this origin.
 */
export async function startApp(opts: AppServerOptions): Promise<AppServer> {
  const engine = new AppEngine(opts);
  await engine.tidyTrials();
  await engine.tidyPictures();
  const key = opts.key ?? randomBytes(24).toString("base64url");
  let origin = "";
  let host = "";

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const send = (code: number, body: unknown, headers: Record<string, string> = {}) => {
      const isText = typeof body === "string";
      res.writeHead(code, {
        "content-type": isText ? "text/html; charset=utf-8" : "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        ...(isText ? { "content-security-policy": PAGE_CSP, "x-frame-options": "SAMEORIGIN" } : {}),
        ...headers,
      });
      res.end(isText ? body : JSON.stringify(body));
    };
    try {
      if (req.headers.host !== host) return send(403, { error: "wrong host" });
      const url = new URL(req.url ?? "/", origin);
      const method = req.method ?? "GET";

      if (url.pathname === "/" && url.searchParams.has("key")) {
        if (!sameKey(url.searchParams.get("key") ?? undefined, key)) return send(403, "<p>That link has an old key. Open ai-connectors again.</p>");
        return send(303, "", { location: "/", "set-cookie": `${COOKIE}=${key}; HttpOnly; SameSite=Strict; Path=/` });
      }
      if (!sameKey(cookieKey(req), key)) return send(401, "<p>Open ai-connectors from the app, or from the link <code>ai-connectors app</code> printed.</p>");
      if (method !== "GET" && req.headers.origin !== origin) return send(403, { error: "wrong origin" });

      if (method === "GET" && url.pathname === "/") return send(200, withKept(withLook(APP_PAGE, engine.look()), engine.kept()));

      // The office, one per project, reading that project's runs.
      const office = /^\/p\/([a-f0-9]{12})\/office(\/.*)?$/.exec(url.pathname);
      if (office && office[2] === "/api/design") {
        if (method === "GET") return send(200, await engine.officeDesign(office[1]!));
        if (method === "PUT") return send(200, await engine.saveOfficeDesign(office[1]!, await readJson(req)));
        return send(405, { error: "Use GET or PUT here." });
      }
      // The company's offices, changed from the office picture: add, rename or say what one does, remove, and who works where.
      const company = office ? /^\/api\/offices(?:\/([a-z][a-z0-9-]{0,23})(\/members)?)?$/.exec(office[2] ?? "") : null;
      if (office && company) {
        const [, oid, members] = company;
        if (!oid && method === "GET") return send(200, await engine.company(office[1]!));
        if (!oid && method === "POST") return send(200, await engine.changeCompany(office[1]!, null, "add", await readJson(req)));
        if (oid && members && method === "PUT") return send(200, await engine.changeCompany(office[1]!, oid, "member", await readJson(req)));
        if (oid && !members && method === "PUT") return send(200, await engine.changeCompany(office[1]!, oid, "update", await readJson(req)));
        if (oid && !members && method === "DELETE") return send(200, await engine.changeCompany(office[1]!, oid, "remove", {}));
        return send(405, { error: "That doesn't change the offices." });
      }
      if (office && method === "GET") {
        const p = await engine.project(office[1]!);
        const rest = office[2] ?? "";
        if (rest === "") return send(301, "", { location: `/p/${p.id}/office/` });
        if (rest === "/") return send(200, withLook(OFFICE_PAGE, engine.look()));
        const out = await officeApi(new RunStore(p.path), rest.slice(1), engine.shipsSoon(p.id), true, await engine.planLimits(), engine.live(p.id).runs);
        return send(out.code, out.body);
      }

      if (url.pathname === "/api/look" && method === "PUT") return send(200, await engine.saveLook((await readJson(req)).look));

      if (url.pathname === "/api/kept" && method === "PUT") return send(200, engine.keepChoices(await readJson(req)));

      if (url.pathname === "/api/about") {
        if (method === "GET") return send(200, engine.aboutYou());
        if (method === "POST") {
          const b = await readJson(req);
          return send(200, b.do === "keep" && b.where ? { ...(await engine.keepRule(b)), ...engine.aboutYou() } : engine.aboutYou(b));
        }
      }

      // The first-run check. ?again=1 re-reads PATH on Windows first.
      if (url.pathname === "/api/update" && method === "GET") return send(200, await engine.update());
      if (url.pathname === "/api/report" && method === "GET") return send(200, await engine.report());
      if (url.pathname === "/api/tools" && method === "GET") return send(200, await engine.tools(url.searchParams.get("again") === "1"));

      // Signing in to Claude Code or Codex, and installing them, with their makers' own programs.
      if (url.pathname === "/api/github" && method === "GET") return send(200, await engine.github());
      if (url.pathname === "/api/connect") {
        if (method === "GET") return send(200, engine.connecting());
        if (method === "POST") return send(200, await engine.connect(await readJson(req)));
      }

      // The project finder: browse folders, or search them by name. Read-only.
      if (url.pathname === "/api/folders" && method === "GET") return send(200, await engine.folders(url.searchParams.get("path")));
      if (url.pathname === "/api/folders/search" && method === "GET") return send(200, await engine.findFolders(url.searchParams.get("q") ?? ""));

      if (url.pathname === "/api/projects") {
        if (method === "GET") return send(200, await engine.projects());
        if (method === "POST") return send(200, await engine.addProject(String((await readJson(req)).path ?? "")));
      }
      const m = /^\/api\/projects\/([a-f0-9]{12})(?:\/([a-z]+)(?:\/(.+))?)?$/.exec(url.pathname);
      if (m) {
        const [, id, what, extra] = m as unknown as [string, string, string | undefined, string | undefined];
        // The window only looks by itself. Anything else is a press of yours.
        if (method !== "GET") engine.here(id);
        // Memory notes always end in .md, so "search" and "undo" can't be a note's name.
        const named = what === "memory" && ["search", "undo", "split"].includes(extra ?? "");
        const route = `${method} ${what ?? ""}${extra ? (named ? `/${extra}` : "/*") : ""}`;
        switch (route) {
          case "DELETE ":
            await engine.removeProject(id);
            return send(200, { ok: true });
          case "GET settings":
            return send(200, await engine.settings(id));
          case "PUT settings":
          {
            const b = await readJson(req);
            return send(200, await engine.saveSettings(id, b.recipe, b.allow));
          }
          case "POST oneagent":
            return send(200, await engine.oneAgent(id, (await readJson(req)).allow));
          case "POST tool":
            return send(200, await engine.tickTool(id, await readJson(req)));
          case "POST limiter":
          {
            const b = await readJson(req);
            return send(200, await engine.changeLimiter(id, b.change, b.allow));
          }
          case "POST plan":
          {
            const b = await readJson(req);
            return send(200, await engine.planPress(id, b.plan, b.team));
          }
          case "POST only":
          {
            const b = await readJson(req);
            return send(200, await engine.only(id, b.only ?? null, b.allow));
          }
          case "GET keys":
            return send(200, await engine.keyList(id));
          case "PUT keys/*":
            return send(200, await engine.saveKey(id, decodeURIComponent(extra!), (await readJson(req)).key));
          case "DELETE keys/*":
            return send(200, await engine.removeKey(id, decodeURIComponent(extra!)));
          case "POST office":
          {
            const b = await readJson(req);
            return send(200, await engine.office(id, b.provider, b.allow));
          }
          case "POST offices":
            return send(200, await engine.addFive(id, (await readJson(req)).allow));
          case "POST setup":
            return send(200, { lines: await engine.setUp(id) });
          case "GET memory":
            return send(200, await engine.memory(id));
          case "POST memory": {
            const b = await readJson(req);
            return send(200, { lines: await engine.remember(id, String(b.text ?? ""), b.kind === "rule" ? "rule" : "lesson") });
          }
          case "GET memory/search":
            return send(200, await engine.searchMemory(id, url.searchParams.get("q") ?? ""));
          case "POST memory/split":
            return send(200, await engine.splitMemory(id));
          case "POST memory/undo": {
            const b = await readJson(req);
            return send(200, { lines: await engine.undoMemory(id, Number(b.id)) });
          }
          case "PUT memory/*": {
            const b = await readJson(req);
            return send(200, await engine.saveMemoryFile(id, decodeURIComponent(extra!), String(b.text ?? ""), typeof b.base === "string" ? b.base : null));
          }
          case "GET chat": {
            const c = url.searchParams.get("conversation");
            return send(200, await engine.chats(id, c || undefined));
          }
          case "POST chat": {
            const b = await readJson(req, MAX_ATTACHED_BODY);
            return send(200, await engine.chat(id, String(b.message ?? ""), typeof b.conversation === "string" && b.conversation ? b.conversation : null, typeof b.office === "string" && b.office ? b.office : null, b.pictures, b.now === true, b.model));
          }
          case "GET checks":
            return send(200, await engine.checks(id));
          case "POST checks": {
            // A POST, because the live check spends a little of each plan.
            const b = await readJson(req);
            return send(200, await engine.checks(id, b.live === true));
          }
          case "POST runs": {
            const b = await readJson(req);
            const by = b.by === "claude" || b.by === "codex" ? b.by : undefined;
            return send(200, await engine.start(id, { task: String(b.task ?? ""), quick: b.quick === true, by, review: b.review !== false, here: b.here === true, full: b.full === true, office: typeof b.office === "string" && b.office ? b.office : undefined }));
          }
          case "POST resume": {
            const b = await readJson(req);
            const pick = typeof b.pick === "number" && Number.isInteger(b.pick) && b.pick > 0 ? b.pick : undefined;
            return send(200, await engine.resume(id, typeof b.run === "string" ? b.run : undefined, undefined, pick));
          }
          case "POST approve": {
            const b = await readJson(req);
            return send(200, await engine.approve(id, String(b.run ?? ""), typeof b.feedback === "string" ? b.feedback : null));
          }
          case "GET picture": {
            const n = (k: string) => Number(url.searchParams.get(k));
            const png = await engine.pagePicture(id, url.searchParams.get("run") ?? "", n("page"), n("width"), url.searchParams.get("when"));
            res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
            return void res.end(png);
          }
          case "GET testpicture": {
            const png = await engine.testPicture(id, url.searchParams.get("run") ?? "", Number(url.searchParams.get("point")));
            res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
            return void res.end(png);
          }
          case "GET browsertest":
            return send(200, await engine.browserTest(id));
          case "POST browsertest":
            return send(200, await engine.saveBrowserTest(id, await readJson(req)));
          case "GET attached": {
            const got = await engine.attached(id, url.searchParams.get("ref") ?? "");
            res.writeHead(200, { "content-type": got.ext === "png" ? "image/png" : "image/jpeg", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
            return void res.end(got.data);
          }
          case "GET changes":
            return send(200, await engine.changes(id, url.searchParams.get("run") ?? ""));
          case "POST keep":
          {
            const b = await readJson(req);
            return send(200, await engine.keep(id, String(b.run ?? ""), b.anyway === true));
          }
          case "POST catchup":
            return send(200, await engine.catchUp(id, String((await readJson(req)).run ?? "")));
          case "POST finish": {
            const body = await readJson(req);
            return send(200, await engine.finish(id, String(body.run ?? ""), body));
          }
          case "GET try":
            await engine.project(id);
            return send(200, { trial: engine.trial(id) });
          case "POST try":
            return send(200, await engine.tryIt(id, await readJson(req)));
          case "DELETE try":
            return send(200, await engine.stopTrying(id));
          case "GET git":
            return send(200, await engine.gitStart(id));
          case "POST git":
            return send(200, await engine.startGit(id, await readJson(req, MAX_ATTACHED_BODY)));
          case "GET publish":
            return send(200, await engine.publishInfo(id));
          case "POST publish":
            return send(200, await engine.publish(id, await readJson(req)));
          case "GET push":
            return send(200, await engine.pushInfo(id));
          case "POST push":
            return send(200, await engine.push(id, await readJson(req)));
          case "GET deploy":
            return send(200, await engine.deployInfo(id));
          case "POST deploy":
            return send(200, await engine.deploy(id, await readJson(req)));
          case "POST discard":
            return send(200, await engine.discard(id, String((await readJson(req)).run ?? "")));
          case "GET issues":
            return send(200, await engine.issues(id));
          case "GET issue":
            return send(200, await engine.issue(id, url.searchParams.get("n")));
          case "GET pull":
            return send(200, await engine.pullInfo(id, url.searchParams.get("ticket") ?? ""));
          case "GET pullstate":
            return send(200, await engine.pullState(id, url.searchParams.get("ticket") ?? ""));
          case "GET undo":
            return send(200, await engine.undoInfo(id, url.searchParams.get("ticket") ?? ""));
          case "GET live":
            await engine.project(id);
            return send(200, engine.live(id).tickets);
          case "GET results": {
            const days = Number(url.searchParams.get("days"));
            return send(200, await engine.results(id, { all: url.searchParams.get("all") === "1", days: days > 0 ? days : null }));
          }
          case "GET sent/*":
            return send(200, await engine.sent(id, extra!));
          case "DELETE sent":
            return send(200, await engine.deleteSent(id));
          case "DELETE sent/*":
            return send(200, await engine.deleteSent(id, extra!));
          case "GET rules":
            return send(200, await engine.rules(id));
          case "POST rules":
            return send(200, await engine.setRules(id, await readJson(req)));
          case "GET practice":
            return send(200, await engine.practice(id));
          case "GET practice/*":
            return send(200, await engine.practiceDiffs(id, extra!));
          case "POST practice":
            return send(200, await engine.setPractice(id, await readJson(req)));
          case "POST haiku":
            return send(200, await engine.setHaiku(id, await readJson(req)));
          case "GET tickets":
            return send(200, await engine.tickets(id));
          case "POST tickets":
            return send(200, await engine.createTicket(id, await readJson(req, MAX_ATTACHED_BODY)));
          case "GET goal":
            return send(200, await engine.goal(id));
          case "POST goal":
            return send(200, await engine.splitGoal(id, await readJson(req)));
          case "DELETE goal":
            return send(200, await engine.dropGoal(id));
          case "POST goal/*":
            if (extra !== "tickets") return send(404, { error: "not found" });
            return send(200, await engine.makeGoal(id, await readJson(req)));
          case "POST away":
            return send(200, await engine.setAway(id, await readJson(req)));
          case "POST tickets/*": {
            if (extra === "order") return send(200, await engine.orderTickets(id, (await readJson(req)).ids));
            const t = /^(T-\d+)\/(answer|approve|close|retry|startover|go|stophere|install|test|preview|fixbroken|undo|comments|pull|latest|takeback|move|why|model)$/.exec(extra ?? "");
            if (!t) return send(404, { error: "not found" });
            const body = await readJson(req);
            if (t[2] === "answer") return send(200, await engine.answerTicket(id, t[1]!, body.answer));
            if (t[2] === "approve") return send(200, await engine.approveTicket(id, t[1]!, body));
            if (t[2] === "close") return send(200, await engine.closeTicket(id, t[1]!, body.later));
            if (t[2] === "why") return send(200, await engine.judgeTicket(id, t[1]!, body.why, body.said));
            if (t[2] === "model") return send(200, await engine.pickModel(id, t[1]!, body.model));
            if (t[2] === "pull") return send(200, await engine.openPull(id, t[1]!, body));
            if (t[2] === "latest") return send(200, await engine.getLatest(id, t[1]!));
            if (t[2] === "move") return send(200, await engine.moveTicket(id, t[1]!, body.allow));
            if (t[2] === "takeback") return send(200, await engine.takeBack(id, t[1]!));
            if (t[2] === "undo") return send(200, await engine.undoTicket(id, t[1]!, body));
            if (t[2] === "stophere") return send(200, await engine.stopHere(id, t[1]!));
            if (t[2] === "startover") return send(200, await engine.startOverTicket(id, t[1]!));
            if (t[2] === "test") return send(200, await engine.testTicket(id, t[1]!));
            if (t[2] === "preview") return send(200, await engine.showPreview(id, t[1]!));
            if (t[2] === "fixbroken") return send(200, await engine.fixTicket(id, t[1]!));
            if (t[2] === "comments") return send(200, await engine.commentTicket(id, t[1]!, body.notes));
            if (t[2] === "install") return send(200, await engine.installTicket(id, t[1]!, body));
            if (t[2] === "go") return send(200, await engine.goAheadTicket(id, t[1]!, body));
            return send(200, await engine.retryTicket(id, t[1]!));
          }
          case "POST stop": {
            // A body is optional here, as it always was: { office } stops only that office.
            const b = (req.headers["content-type"] ?? "").startsWith("application/json") ? await readJson(req) : {};
            await engine.project(id);
            return send(200, engine.stop(id, typeof b.office === "string" && b.office ? b.office : null));
          }
        }
      }
      return send(404, { error: "not found" });
    } catch (err) {
      const status = err instanceof AppError ? err.status : 500;
      if (status >= 500) logProblem(`app ${req.method ?? ""} ${(req.url ?? "").split("?")[0]}`, err);
      // A message written for the terminal reads in the app's own words.
      const message = (err as Error).message === NO_AGENTS_MESSAGE ? NO_AGENTS_APP_MESSAGE : (err as Error).message;
      return send(status, { error: message, ...(err instanceof AppError && err.code ? { code: err.code } : {}), ...(err instanceof AppError && err.ask ? { ask: err.ask } : {}) });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : opts.port ?? 0;
  engine.ownPort = port;
  host = `127.0.0.1:${port}`;
  origin = `http://${host}`;
  return {
    origin,
    launchUrl: `${origin}/?key=${key}`,
    engine,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
