import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chatTurn } from "../src/core/chat.js";
import { ConversationStore, renderContext } from "../src/core/conversation.js";
import { defaultRecipe } from "../src/core/recipe.js";
import { classify, recipeForRoute, route } from "../src/core/router.js";
import { UsageStore } from "../src/core/usage.js";
import { FakeAgent, limit, ok, planAt, review, tempGitRepo, work } from "./helpers.js";

describe("router", () => {
  it("tells questions, changes and big tasks apart", () => {
    expect(classify("How does the login work?").kind).toBe("question");
    expect(classify("what's in src/core").kind).toBe("question");
    expect(classify("Fix the typo on the signup page").kind).toBe("change");
    expect(classify("can you add a test for the parser").kind).toBe("change");
    expect(classify("Build a new feature: a dashboard for HOA dues with charts").kind).toBe("big");
    expect(classify("Add these:\n- a\n- b\n- c").kind).toBe("big");
    expect(["Put the phone number on it too", "hide the banner", "let people reply to a comment"].map((t) => classify(t).kind)).toEqual(["change", "change", "change"]);
    expect(["show me the menu", "let me know what's left"].map((t) => classify(t).kind)).toEqual(["question", "question"]);
    expect(classify("Redesign the shop from scratch").kind).toBe("big");
    expect(classify("hmm, not sure about this").kind).toBe("question");
  });

  it("sends questions to the answerer and changes to the builder, with the other one checking", () => {
    const recipe = defaultRecipe();
    expect(route("Why is CI slow?", recipe)).toMatchObject({ kind: "question", agent: "claude", reviewer: null });
    expect(route("Fix the flaky test", recipe)).toMatchObject({ kind: "change", agent: "codex", reviewer: "claude" });
    recipe.chat.review = false;
    expect(route("Fix the flaky test", recipe).reviewer).toBeNull();
  });

  it("follows @claude, @codex, /ask, /do and /plan", () => {
    const recipe = defaultRecipe();
    expect(route("@codex why is this slow?", recipe)).toMatchObject({ agent: "codex", kind: "question", text: "why is this slow?" });
    expect(route("@claude /do rename foo to bar", recipe)).toMatchObject({ agent: "claude", kind: "change", reviewer: "codex", text: "rename foo to bar" });
    expect(route("/plan add sign-in", recipe)).toMatchObject({ kind: "big", text: "add sign-in" });
    expect(route("/ask fix the bug?", recipe).kind).toBe("question");
  });

  it("hands a message to the other agent when one is past its hand-over point", () => {
    const recipe = defaultRecipe();
    const r = route("Fix the flaky test", recipe, { limits: { codex: planAt(97) } });
    expect(r).toMatchObject({ agent: "claude", reviewer: null });
    expect(r.reason).toContain("Codex is at 97%");
    // Both full: keep the setting.
    expect(route("Fix it", recipe, { limits: { codex: planAt(97), claude: planAt(99) } }).agent).toBe("codex");
    // auto picks whoever has more left.
    recipe.chat.answer = "auto";
    expect(route("why?", recipe, { limits: { claude: planAt(70), codex: planAt(20) } }).agent).toBe("codex");
  });

  it("builds a one-step recipe for questions and changes, and keeps the full steps for big tasks", () => {
    const recipe = defaultRecipe();
    expect(recipeForRoute(recipe, route("why?", recipe)).phases).toEqual([
      { name: "answer", kind: "answer", author: "claude", reviewer: null, maxRounds: 1, worktree: false },
    ]);
    expect(recipeForRoute(recipe, route("fix it", recipe)).phases[0]).toMatchObject({ kind: "build", author: "codex", reviewer: "claude", worktree: false });
    const big = recipeForRoute(recipe, route("@codex /plan add sign-in", recipe));
    expect(big.phases.map((p) => `${p.kind}:${p.author}>${p.reviewer}`)).toEqual(["plan:codex>claude", "build:claude>codex"]);
    expect(recipe.phases[0]!.author).toBe("claude"); // the project's recipe is untouched
  });
});

describe("one-AI chat", () => {
  it("answers a question without edits, then makes a change with the conversation in view", async () => {
    const dir = tempGitRepo();
    const claude = new FakeAgent("claude").then(
      ok(work({ summary: "The parser lives in `src/parse.ts`." })),
      ok(review([], "Looks right.")),
    );
    const codex = new FakeAgent("codex").then(ok(work({ summary: "Renamed `parse` to `parseInput`.", filesChanged: ["src/parse.ts"] })));
    const recipe = defaultRecipe();

    const first = await chatTurn("Where is the parser?", { repoDir: dir, recipe, adapters: { claude, codex } });
    expect(first.route).toMatchObject({ kind: "question", agent: "claude" });
    expect(first.reply).toMatchObject({ from: "ai", agent: "claude", kind: "question", status: "done" });
    expect(first.reply.text).toBe("The parser lives in `src/parse.ts`.");
    expect(claude.calls[0]!.access).toBe("read");
    expect(claude.calls[0]!.prompt).toContain("one assistant called ai-connectors");
    expect(claude.calls[0]!.prompt).toContain("(this is the first message)");

    const second = await chatTurn("Rename parse to parseInput", { repoDir: dir, recipe, adapters: { claude, codex }, conversation: first.conversation.id });
    expect(second.route).toMatchObject({ kind: "change", agent: "codex", reviewer: "claude" });
    expect(codex.calls[0]!.access).toBe("write");
    expect(codex.calls[0]!.cwd).toBe(dir); // straight into the checkout
    expect(codex.calls[0]!.prompt).toContain("Person: Where is the parser?");
    expect(codex.calls[0]!.prompt).toContain("ai-connectors (written by Claude): The parser lives in `src/parse.ts`.");
    expect(second.reply.text).toContain("Renamed `parse` to `parseInput`.");
    expect(second.reply.text).toContain("`src/parse.ts`");
    expect(second.reply.text).toContain("Claude checked it: Looks right.");
    expect(second.reply).toMatchObject({ agent: "codex", reviewer: "claude" });

    const saved = await new ConversationStore(dir).load(first.conversation.id);
    expect(saved.turns.map((t) => t.from)).toEqual(["you", "ai", "you", "ai"]);
    const note = join(dir, ".ai-connectors", "brain", "AI Office", "Conversations", `${saved.id}.md`);
    expect(existsSync(note)).toBe(true);
    expect(readFileSync(note, "utf8")).toContain("checked by Claude");
  });

  it("moves the answer to the other agent when one hits its limit, and credits who answered", async () => {
    const dir = tempGitRepo();
    const claude = new FakeAgent("claude").then(limit());
    const codex = new FakeAgent("codex").then(ok(work({ summary: "Here's how it works." })));
    const res = await chatTurn("How does the baton work?", { repoDir: dir, recipe: defaultRecipe(), adapters: { claude, codex } });
    expect(res.reply.agent).toBe("codex");
    expect(res.reply.text).toBe("Here's how it works.");
  });

  it("skips an agent the usage tracker says is nearly out", async () => {
    const dir = tempGitRepo();
    await new UsageStore(join(dir, ".ai-connectors")).record("codex", planAt(98));
    const claude = new FakeAgent("claude").then(ok(work({ summary: "Done." })));
    const codex = new FakeAgent("codex");
    const res = await chatTurn("Fix the typo", { repoDir: dir, recipe: defaultRecipe(), adapters: { claude, codex } });
    expect(res.route).toMatchObject({ agent: "claude", reviewer: null });
    expect(res.route!.reason).toContain("Codex is at 98%");
    expect(codex.calls).toHaveLength(0);
  });

  it("keeps the context to the newest turns that fit", () => {
    const store = new ConversationStore("/x");
    const c = store.create("hi");
    for (let i = 0; i < 30; i++) c.turns.push({ at: "", from: i % 2 ? "ai" : "you", text: `m${i}`, agent: "codex" });
    const ctx = renderContext(c, 4);
    expect(ctx.split("\n\n")).toEqual(["Person: m26", "ai-connectors (written by Codex): m27", "Person: m28", "ai-connectors (written by Codex): m29"]);
    expect(renderContext(c, 0)).toBe("");
  });
});

describe("chat command", () => {
  it("prints who's on it and the reply, and carries on the latest conversation", async () => {
    const { chatCommand } = await import("../src/cli/commands.js");
    const { initCommand } = await import("../src/cli/commands.js");
    const dir = tempGitRepo();
    await initCommand(dir, { classic: true }, () => {});
    const claude = new FakeAgent("claude").then(ok(work({ summary: "Line one.\nLine two." })), ok(work({ summary: "Still me." })));
    const codex = new FakeAgent("codex");
    const out: string[] = [];
    const a = await chatCommand(dir, "what is this repo?", { adapters: { claude, codex } }, (l) => out.push(l));
    expect(out[0]).toBe("  > Claude (a question)");
    expect(out).toContain("Line one.");
    expect(out).toContain("Line two.");
    const b = await chatCommand(dir, "and why?", { adapters: { claude, codex } }, () => {});
    expect(b.conversation).toBe(a.conversation);
    expect(claude.calls[1]!.prompt).toContain("Person: what is this repo?");
  });
});
