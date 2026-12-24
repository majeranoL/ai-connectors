import { afterEach, describe, expect, it } from "vitest";
import { readLineNotes, lineNotesForBuilder } from "../src/core/linenotes.js";
import type { AppServer } from "../src/desktop/server.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import { officeOn, tempGitRepo, ticketForm } from "./helpers.js";

const apps: AppServer[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) {
    await a.engine.stopAll();
    await a.close();
  }
});
const note = (over: object = {}) => ({ file: "work.txt", line: 1, gone: false, code: "build 1", text: "Say it nicer.", ...over });

describe("comments on lines of the changes", () => {
  it("reach the builder with the file, the line and what it says", () => {
    const text = lineNotesForBuilder(readLineNotes([note(), note({ line: 7, gone: true, code: "old", text: "Keep this one." })]));
    expect(text).toContain("1. work.txt, line 1 (build 1): Say it nicer.");
    expect(text).toContain("2. work.txt, line 7 of the old file, which the change removed (old): Keep this one.");
  });

  it("are turned back when there is none, one is empty or one is on no line", () => {
    for (const bad of [undefined, [], [note({ text: " " })], [note({ line: 0 })], [note({ file: "a\nb" })], [null], Array(51).fill(note()), [note({ text: "x".repeat(1001) })]]) expect(() => readLineNotes(bad), JSON.stringify(bad)?.slice(0, 60)).toThrow();
  });

  it("go to the team as one fix on the same ticket, which then waits for you again", async () => {
    const o = await officeOn(tempGitRepo(), undefined, (r) => { r.approvePlan = false; });
    apps.push(o.app);
    await o.engine.createTicket(o.id, ticketForm);
    await o.engine.settle(o.id);
    const before = await o.ticket(), builds = o.calls.filter((c) => c === "build").length;
    expect(before.status).toBe("needs-approval");
    await expect(o.engine.commentTicket(o.id, "T-1", [])).rejects.toThrow("comment");
    await o.engine.commentTicket(o.id, "T-1", [note(), note({ text: "And add a title." })]);
    await o.engine.settle(o.id);
    const after = await o.ticket();
    expect([after.status, after.run, after.more ?? []]).toEqual(["needs-approval", before.run, []]);
    expect(o.calls.filter((c) => c === "build").length).toBe(builds + 1);
    expect(o.prompts.filter((p) => p.includes("Say it nicer.") && p.includes("And add a title.")).length).toBeGreaterThan(0);
    await o.engine.approveTicket(o.id, "T-1", {});
    await expect(o.engine.commentTicket(o.id, "T-1", [note()])).rejects.toThrow("waiting for your approval");
  }, 60_000);
});

describe("the changes on screen", () => {
  const script = [...APP_PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1]!;
  const from = script.indexOf("  function diffLines(");
  const diffLines = new Function(`${script.slice(from, script.indexOf("  // end of diffLines"))}; return diffLines;`)() as (d: string, cut?: boolean) => Array<Record<string, unknown>>;
  const DIFF = [
    "diff --git a/src/a.ts b/src/a.ts", "index 1..2 100644", "--- a/src/a.ts", "+++ b/src/a.ts", "@@ -3,3 +3,3 @@ function x() {", " same", "--- old dashes", "+++ new pluses", " end",
    "\\ No newline at end of file", "diff --git a/gone.ts b/gone.ts", "deleted file mode 100644", "--- a/gone.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-bye", "diff --git a/p.png b/p.png", "Binary files a/p.png and b/p.png differ",
  ].join("\n");

  it("count every line in the old and the new file", () => {
    expect(diffLines(DIFF).map((l) => [l.k, l.file, l.old ?? null, l.now ?? null, l.code])).toEqual([
      ["file", "src/a.ts", null, null, "src/a.ts"],
      ["gap", "src/a.ts", null, null, "@@ -3,3 +3,3 @@ function x() {"],
      ["same", "src/a.ts", 3, 3, "same"],
      ["del", "src/a.ts", 4, null, "-- old dashes"],
      ["add", "src/a.ts", null, 4, "++ new pluses"],
      ["same", "src/a.ts", 5, 5, "end"],
      ["file", "gone.ts", null, null, "gone.ts"],
      ["gap", "gone.ts", null, null, "@@ -1 +0,0 @@"],
      ["del", "gone.ts", 1, null, "bye"],
      ["file", "p.png", null, null, "p.png"],
      ["gap", "p.png", null, null, "Binary files a/p.png and b/p.png differ"],
    ]);
  });

  it("leave out a last line that was cut in the middle", () => {
    expect(diffLines("diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -0,0 +1,2 @@\n+one\n+tw", true).map((l) => l.code)).toEqual(["a", "@@ -0,0 +1,2 @@", "one"]);
  });
});
