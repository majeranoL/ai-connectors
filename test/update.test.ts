import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { checkForUpdate, compareVersions } from "../src/core/update.js";
import { tempDir } from "./helpers.js";

/** Its own file for the last look, so tests never touch ~/.ai-connectors. */
const own = () => ({ AI_CONNECTORS_UPDATE_FILE: join(tempDir(), "update.json") });

const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("the new-version notice", () => {
  it("compares versions the way releases are numbered", () => {
    expect(compareVersions("0.2.0", "0.1.9")).toBe(1);
    expect(compareVersions("v0.10.0", "0.9.9")).toBe(1);
    expect(compareVersions("0.2.0", "0.2.0")).toBe(0);
    expect(compareVersions("0.2.0-beta.1", "0.2.0")).toBe(-1);
  });

  it("says when a newer release is out, and stays quiet otherwise", async () => {
    expect(await checkForUpdate("0.2.0", { fetch: answer({ tag_name: "v0.3.0" }), fresh: true, env: own() })).toMatchObject({ newer: true, latest: "0.3.0" });
    expect((await checkForUpdate("0.2.0", { fetch: answer({ tag_name: "v0.2.0" }), fresh: true, env: own() })).newer).toBe(false);
    expect((await checkForUpdate("0.2.0", { fetch: answer({ tag_name: "v0.3.0", prerelease: true }), fresh: true, env: own() })).newer).toBe(false);
    expect((await checkForUpdate("0.2.0", { fetch: answer({ message: "Not Found" }, 404), fresh: true, env: own() })).newer).toBe(false);
    const offline = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect((await checkForUpdate("0.2.0", { fetch: offline, fresh: true, env: own() })).newer).toBe(false);
  });

  it("asks nothing when it's turned off", async () => {
    let asked = false;
    const spy = (async () => {
      asked = true;
      return new Response("{}");
    }) as unknown as typeof fetch;
    await checkForUpdate("0.2.0", { fetch: spy, fresh: true, env: { ...own(), AI_CONNECTORS_NO_UPDATE_CHECK: "1" } });
    expect(asked).toBe(false);
  });

  it("asks at most once a day, even when the app is closed and opened again", async () => {
    const env = own();
    let asked = 0;
    const counting = (async () => {
      asked += 1;
      return new Response(JSON.stringify({ tag_name: "v0.3.0" }));
    }) as unknown as typeof fetch;
    const start = Date.parse("2026-12-20T10:00:00Z");
    expect((await checkForUpdate("0.2.0", { fetch: counting, env, now: start })).newer).toBe(true);
    // Nothing is kept in memory between calls, as after a restart: the answer comes from the saved look.
    expect((await checkForUpdate("0.2.0", { fetch: counting, env, now: start + 3_600_000 })).newer).toBe(true);
    expect(asked).toBe(1);
    await checkForUpdate("0.2.0", { fetch: counting, env, now: start + 25 * 3_600_000 });
    expect(asked).toBe(2);
  });
});
