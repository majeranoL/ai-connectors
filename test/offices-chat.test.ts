import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import type { StepRequest } from "../src/adapters/types.js";
import { chatTurn } from "../src/core/chat.js";
import { parseRecipe } from "../src/core/recipe.js";
import { FakeAgent, ok, review, tempGitRepo, work } from "./helpers.js";

const recipe = () =>
  parseRecipe(
    stringify({
      offices: [{ id: "dev", name: "Development", flow: "development" }, { id: "social", name: "Social media" }],
      team: {
        members: [
          { name: "Writer", agent: "claude", roles: ["code", "answer"], office: "social" },
          { name: "Dev", agent: "codex", roles: ["code", "review", "answer"] },
        ],
      },
    }),
  );

const everything = (agent: FakeAgent) => {
  for (let i = 0; i < 12; i++) {
    agent.then((req: StepRequest) => ("findings" in ((req.schema.properties as object) ?? {}) ? ok(review()) : ok(work({ plan: "1. Post it" }))));
  }
  return agent;
};

describe("chat in an office", () => {
  it("a change sent to a simple office runs in its folder, with no worktree", async () => {
    const repoDir = tempGitRepo();
    const res = await chatTurn("/do write the weekly post", { repoDir, recipe: recipe(), adapters: { claude: everything(new FakeAgent("claude")), codex: new FakeAgent("codex") }, conversation: null, office: "social" });
    expect(res.state!.status).toBe("done");
    expect(res.state!.worktree).toBeNull();
    expect(res.state!.workDir!.split("\\").join("/")).toMatch(/\.ai-connectors\/offices\/social$/);
    expect(res.state!.office).toBe("social");
  });

  it("names the office when a chat goes to a simple office with nobody in it", async () => {
    const repoDir = tempGitRepo();
    const empty = parseRecipe(
      stringify({
        offices: [{ id: "dev", name: "Development", flow: "development" }, { id: "social", name: "Social media" }],
        team: { members: [{ name: "Dev", agent: "codex", roles: ["code", "review", "answer"] }] },
      }),
    );
    const adapters = { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") };
    await expect(chatTurn("/do write the weekly post", { repoDir, recipe: empty, adapters, conversation: null, office: "social" })).rejects.toThrow("Nobody in Social media does the work yet.");
    expect(adapters.codex.calls).toHaveLength(0);
  });

  it("answers a question in a simple office whose members only answer, but refuses a change there", async () => {
    const answerOnly = () =>
      parseRecipe(
        stringify({
          offices: [{ id: "dev", name: "Development", flow: "development" }, { id: "social", name: "Social media" }],
          team: {
            members: [
              { name: "Helper", agent: "claude", roles: ["answer"], office: "social" },
              { name: "Dev", agent: "codex", roles: ["code", "review", "answer"] },
            ],
          },
        }),
      );
    const claude = everything(new FakeAgent("claude"));
    const codex = new FakeAgent("codex");
    const res = await chatTurn("How should we word the weekly post?", { repoDir: tempGitRepo(), recipe: answerOnly(), adapters: { claude, codex }, conversation: null, office: "social" });
    expect(res.route!.kind).toBe("question");
    expect(res.state!.status).toBe("done");
    expect(claude.calls).toHaveLength(1);
    expect(codex.calls).toHaveLength(0);

    const adapters = { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") };
    await expect(chatTurn("/do write the weekly post", { repoDir: tempGitRepo(), recipe: answerOnly(), adapters, conversation: null, office: "social" })).rejects.toThrow("Nobody in Social media does the work yet.");
    expect(adapters.claude.calls).toHaveLength(0);
    expect(adapters.codex.calls).toHaveLength(0);
  });

  it("refuses a question to a simple office with nobody in it, naming the office", async () => {
    const empty = parseRecipe(
      stringify({
        offices: [{ id: "dev", name: "Development", flow: "development" }, { id: "social", name: "Social media" }],
        team: { members: [{ name: "Dev", agent: "codex", roles: ["code", "review", "answer"] }] },
      }),
    );
    const adapters = { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") };
    await expect(chatTurn("How should we word the weekly post?", { repoDir: tempGitRepo(), recipe: empty, adapters, conversation: null, office: "social" })).rejects.toThrow("Nobody in Social media does the work yet.");
    expect(adapters.codex.calls).toHaveLength(0);
  });

  it("records the main office when none is given but the project has offices", async () => {
    const repoDir = tempGitRepo();
    const res = await chatTurn("/do fix the typo", { repoDir, recipe: recipe(), adapters: { claude: new FakeAgent("claude"), codex: everything(new FakeAgent("codex")) }, conversation: null });
    expect(res.state!.office).toBe("dev");
    expect(res.state!.workDir ?? null).toBeNull();
  });

  it("records no office for a project without offices", async () => {
    const repoDir = tempGitRepo();
    const plain = parseRecipe(stringify({}));
    const res = await chatTurn("/do fix the typo", { repoDir, recipe: plain, adapters: { claude: everything(new FakeAgent("claude")), codex: everything(new FakeAgent("codex")) }, conversation: null });
    expect(res.state!.office).toBeUndefined();
  });
});
