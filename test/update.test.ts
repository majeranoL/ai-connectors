import { describe, expect, it } from "vitest";
import { checkForUpdate, compareVersions } from "../src/core/update.js";

const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("the new-version notice", () => {
  it("compares versions the way releases are numbered", () => {
    expect(compareVersions("0.2.0", "0.1.9")).toBe(1);
    expect(compareVersions("v0.10.0", "0.9.9")).toBe(1);
    expect(compareVersions("0.2.0", "0.2.0")).toBe(0);
    expect(compareVersions("0.2.0-beta.1", "0.2.0")).toBe(-1);
  });

  it("says when a newer release is out, and stays quiet otherwise", async () => {
    expect(await checkForUpdate("0.2.0", { fetch: answer({ tag_name: "v0.3.0" }), fresh: true, env: {} })).toMatchObject({ newer: true, latest: "0.3.0" });
    expect((await checkForUpdate("0.2.0", { fetch: answer({ tag_name: "v0.2.0" }), fresh: true, env: {} })).newer).toBe(false);
    expect((await checkForUpdate("0.2.0", { fetch: answer({ tag_name: "v0.3.0", prerelease: true }), fresh: true, env: {} })).newer).toBe(false);
    expect((await checkForUpdate("0.2.0", { fetch: answer({ message: "Not Found" }, 404), fresh: true, env: {} })).newer).toBe(false);
    const offline = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect((await checkForUpdate("0.2.0", { fetch: offline, fresh: true, env: {} })).newer).toBe(false);
  });

  it("asks nothing when it's turned off", async () => {
    let asked = false;
    const spy = (async () => {
      asked = true;
      return new Response("{}");
    }) as unknown as typeof fetch;
    await checkForUpdate("0.2.0", { fetch: spy, fresh: true, env: { AI_CONNECTORS_NO_UPDATE_CHECK: "1" } });
    expect(asked).toBe(false);
  });
});
