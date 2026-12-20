// Every test reads and saves provider keys in its own temporary file, never in ~/.ai-connectors.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AI_CONNECTORS_KEYS_FILE = join(mkdtempSync(join(tmpdir(), "aic-keys-")), "keys.json");
// No test asks GitHub for the newest release.
process.env.AI_CONNECTORS_NO_UPDATE_CHECK = "1";
