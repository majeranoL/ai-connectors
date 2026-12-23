import { request } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { initCommand, officesCommand, teamCommand } from "../src/cli/commands.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { OFFICE_PAGE } from "../src/office/page.js";
import { tempDir, tempGitRepo } from "./helpers.js";

function lastScript(page: string): string {
  const all = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  return all[all.length - 1]![1]!;
}

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});
const KEY = "test-key-menus";
function get(path: string): Promise<any> {
  const url = new URL(app!.origin);
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: Number(url.port), path, headers: { host: url.host, cookie: `aic_key=${KEY}` } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => resolve(JSON.parse(body)));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("offices in the app's menus", () => {
  it("serves an app page whose script parses, with an office menu in the chat, the ticket form, the Team page and + Worker", () => {
    expect(() => new Function(lastScript(APP_PAGE))).not.toThrow();
    for (const id of ["toOffice", "tkoffice", "teamoffice", "qaoffice"]) expect(APP_PAGE).toContain(`id="${id}"`);
    const s = lastScript(APP_PAGE);
    // The chat sends the office; the ticket form adds it; saving the team writes each office's own settings.
    expect(s).toMatch(/\/chat", \{ message: prefix \+ text, conversation: conv \? conv\.id : null, office: office, pictures: /);
    expect(s).toContain('if ($("tkoffice").value) body.office = $("tkoffice").value;');
    expect(s).toContain("officesWithSets(settings.recipe, members)");
    expect(s).toContain('data-k="office"');
    // Menus show only when a project has more than the main office.
    expect(s).toContain("sel.hidden = list.length < 2");
  });

  it("tells the chat which office each member works in", async () => {
    app = await startApp({ configDir: tempDir(), key: KEY, adapters: () => ({}) as never });
    const dir = tempGitRepo();
    await initCommand(dir, { classic: true }, () => {});
    await officesCommand(dir, "add", ["social"], { name: "Social media" }, () => {});
    await teamCommand(dir, "add", ["Mia"], { as: "fullstack", cli: "claude", office: "social" }, () => {});
    const id = (await app.engine.addProject(dir)).id;
    const chat = await get(`/api/projects/${id}/chat`);
    expect(chat.members.find((m: { name: string }) => m.name === "Mia").office).toBe("social");
    expect(chat.members.find((m: { name: string }) => m.name === "Claude").office).toBe("dev");
  });
});

describe("every office at once in the picture", () => {
  it("reads the latest run of each other office and seats everyone in the company", () => {
    const s = lastScript(OFFICE_PAGE);
    expect(() => new Function(s)).not.toThrow();
    expect(s).toContain("function refreshOthers(selectedId)");
    expect(s).toContain("function addOthers(agents, s, usage)");
    // Each tick reads the run you look at and the other offices' runs together, then draws them.
    expect(s).toMatch(/Promise\.all\(\[fetch\("api\/runs\/" \+ encodeURIComponent\(id\)\)[^\n]*refreshOthers\(id\)\]\)/);
    expect(s.indexOf("addOthers(agents, s, data.usage || []);")).toBeLessThan(s.indexOf("askId = askSeat(data.waiting"));
  });
});
