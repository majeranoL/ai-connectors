// Scores word search against search by meaning on the 40 test questions, and times it.
// Decided before the first run: what counts is "both", the two rankings joined (1 / (60 + place), added up). The right note has to be in the first five.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { env, pipeline } from "@huggingface/transformers";
import { wordScores } from "../dist/core/find.js";
const dir = new URL("../test/fixtures/memory-questions/", import.meta.url);
const read = (f) => readFileSync(new URL(f, dir), "utf8").trim().split(/\r?\n/);
const notes = read("notes.txt"), questions = read("questions.txt").map((l) => l.split("\t")[1]);
env.cacheDir = "./model-files";
let t = performance.now();
const since = () => { const ms = Math.round(performance.now() - t); t = performance.now(); return ms; };
const load = () => pipeline("feature-extraction", "Xenova/multilingual-e5-small", { dtype: "q8" });
let model = await load();
console.log("download and first load ms", since());
await model.dispose(); since(); model = await load();
console.log("load from disk ms", since());
const size = (d) => readdirSync(d, { withFileTypes: true }).reduce((n, e) => { const p = join(d, e.name); if (e.isDirectory()) return n + size(p); const s = statSync(p).size; if (s > 1e6) console.log("file", p, (s / 1e6).toFixed(1), "MB"); return n + s; }, 0);
console.log("model on disk MB", (size("./model-files") / 1e6).toFixed(1));
since();
const embed = async (texts) => (await model(texts, { pooling: "mean", normalize: true })).tolist();
const N = []; for (const n of notes) N.push(...await embed([`passage: ${n}`]));
console.log("40 notes ms", since());
const times = [], score = { words: 0, meaning: 0, both: 0 }, rows = [];
for (const [i, q] of questions.entries()) {
  const t0 = performance.now(); const [v] = await embed([`query: ${q}`]); times.push(performance.now() - t0);
  const w = wordScores(notes, q), m = N.map((n) => n.reduce((s, x, k) => s + x * v[k], 0));
  const place = (s) => s.map((x) => s.filter((y) => y > x).length);
  const pw = place(w), pm = place(m), b = notes.map((_, j) => (w[j] > 0 ? 1 / (60 + pw[j]) : 0) + 1 / (60 + pm[j]));
  const ok = { words: w[i] > 0 && pw[i] < 5, meaning: pm[i] < 5, both: place(b)[i] < 5 };
  for (const k in ok) score[k] += ok[k];
  rows.push(`${String(i + 1).padStart(2)} words ${ok.words ? "yes" : "NO "} meaning ${ok.meaning ? "yes" : "NO "} (place ${pm[i] + 1}) both ${ok.both ? "yes" : "NO "} | ${q}`);
}
times.sort((a, b) => a - b);
console.log("one question ms: middle", Math.round(times[20]), "slowest", Math.round(times[39]), "| memory MB", Math.round(process.memoryUsage().rss / 1e6));
console.log(rows.join("\n"));
console.log("SCORE of 40", JSON.stringify(score));
