// Finding the notes that bear on a task by their words: endings don't matter, rare words count more, and the
// other words saved with a note, "(also: sign in, access)", count like its own.

const COMMON = new Set("the and for with that this from into when then than them they your you are was were but not all any can use make add fix have has its our out should would could will what which about also just only each every how why who does did now new get let one two after before ang mga pero may sa ng lang hindi".split(" "));

/** The other words an AI saved with a note. They help find it, and stay out of prompts. */
const ALSO = /\s*\(also: ([^()]*)\)/i;
export const withoutAlso = (line: string): string => line.replace(ALSO, "");

const stem = (w: string) => {
  const s = w.replace(/(?:ations?|ings?|edly|ed|ers?|ies|es|s|ly|y|e)$/, "");
  return s.length >= 3 ? s : w;
};

/** The words worth matching, without their endings. ordersTable and auth.guard.ts count as their parts. */
export function searchWords(text: string): string[] {
  return text
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !COMMON.has(w))
    .map(stem);
}

/** How well each line fits the text: 0 when no word is shared. A word that few lines have counts more. */
export function wordScores(lines: readonly string[], text: string): number[] {
  const asked = new Set(searchWords(text));
  const has = lines.map((l) => new Set(searchWords(l)));
  const weight = new Map([...asked].map((w) => [w, Math.log(1 + lines.length / (1 + has.filter((h) => h.has(w)).length))]));
  return has.map((h) => [...asked].reduce((n, w) => n + (h.has(w) ? weight.get(w)! : 0), 0));
}
