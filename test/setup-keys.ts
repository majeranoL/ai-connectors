// Every test reads and saves provider keys (and writes the problem log) in its own temporary files, never in ~/.ai-connectors.
import { vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AI_CONNECTORS_KEYS_FILE = join(mkdtempSync(join(tmpdir(), "aic-keys-")), "keys.json");
// The same for the problem log.
process.env.AI_CONNECTORS_LOG_FILE = join(mkdtempSync(join(tmpdir(), "aic-log-")), "app.log");
// No test asks GitHub for the newest release.
process.env.AI_CONNECTORS_NO_UPDATE_CHECK = "1";
process.env.AI_CONNECTORS_UPDATE_FILE = join(mkdtempSync(join(tmpdir(), "aic-update-")), "update.json");
// No test asks the real Claude Code which plan it's on. Here it runs on a key, which has no plan to limit; a test about the limiter says otherwise.
vi.mock("../src/core/claudeplan.js", () => ({ claudeSays: vi.fn(async () => ({ pays: "key", plan: null })) }));
