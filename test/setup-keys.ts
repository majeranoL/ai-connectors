// Every test reads and saves provider keys (and writes the problem log) in its own temporary files, never in ~/.ai-connectors.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AI_CONNECTORS_KEYS_FILE = join(mkdtempSync(join(tmpdir(), "aic-keys-")), "keys.json");
// The same for the problem log.
process.env.AI_CONNECTORS_LOG_FILE = join(mkdtempSync(join(tmpdir(), "aic-log-")), "app.log");
// No test asks GitHub for the newest release.
process.env.AI_CONNECTORS_NO_UPDATE_CHECK = "1";
process.env.AI_CONNECTORS_UPDATE_FILE = join(mkdtempSync(join(tmpdir(), "aic-update-")), "update.json");
