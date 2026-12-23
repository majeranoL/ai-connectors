// The colours of both pages, the app's and the office's, dark and light. The same names mean the same thing in each.
const COLORS: Record<string, [dark: string, light: string]> = {
  bg: ["#0d171d", "#f3f6f8"],
  side: ["#0a1318", "#e2eaee"],
  panel: ["#132028", "#ffffff"],
  panel2: ["#172833", "#ebf1f4"],
  picked: ["#172833", "#ffffff"],
  floor: ["#0f1b22", "#eef3f5"],
  ink: ["#e7eef2", "#17242c"],
  muted: ["#93a5b1", "#4d5f6b"],
  line: ["#22343f", "#d0dbe1"],
  "line-over": ["#3a5566", "#93a9b6"],
  focus: ["#3d6b86", "#2f7ba6"],
  field: ["#0b151b", "#ffffff"],
  code: ["#0b151b", "#e6edf1"],
  claude: ["#ef8f66", "#ad4417"],
  codex: ["#6aa6f4", "#1f5cb0"],
  ok: ["#3fd07a", "#146f39"],
  warn: ["#f3b33d", "#865500"],
  bad: ["#ef5b5b", "#bd2b2b"],
  // Fills with dark words on them stay the same in both; accent-ink is the accent as words.
  accent: ["#ff8a3d", "#ff8a3d"],
  "accent-ink": ["#ff8a3d", "#a84400"],
  "warn-fill": ["#f3b33d", "#f3b33d"],
  "ok-fill": ["#3fd07a", "#3fd07a"],
  "on-fill": ["#1d1405", "#1d1405"],
  tint: ["#10232e", "#e4f0f6"],
  "tint-line": ["#2c5970", "#9cc3d8"],
  "tint-on": ["#163648", "#cde3ef"],
  sky: ["#8fd0f0", "#155a80"],
  "go-bg": ["#173a52", "#d5e8f6"],
  "go-ink": ["#9fd0ff", "#154a75"],
  "ok-bg": ["#14432a", "#d3efdd"],
  "ok-ink": ["#8ff0b4", "#125a2c"],
  "ok-line": ["#275c3d", "#8fcaa6"],
  "warn-bg": ["#2a2210", "#fdf3dc"],
  "warn-line": ["#6b5320", "#dcb96a"],
  "bad-bg": ["#4a1d1d", "#fadada"],
  "bad-ink": ["#ffb0b0", "#8f1f1f"],
  "bad-wash": ["#2c1414", "#fdecec"],
  "bad-line": ["#6b2525", "#e3a0a0"],
  you: ["#233746", "#d9e9f3"],
  veil: ["rgba(4, 9, 12, .72)", "rgba(30, 45, 55, .45)"],
  shadow: ["rgba(0, 0, 0, .4)", "rgba(30, 50, 65, .2)"],
  // The office: its buttons and panels, and the name tags and signs over the room.
  btn: ["#111a21", "#ffffff"],
  "btn-line": ["#2a3a46", "#c0ced6"],
  "btn-on": ["#23384a", "#d5e8f6"],
  "btn-on-line": ["#4f7ea3", "#4f7ea3"],
  glass: ["rgba(13, 22, 28, .97)", "rgba(255, 255, 255, .98)"],
  tag: ["rgba(9, 15, 20, .92)", "rgba(255, 255, 255, .95)"],
  "tag-over": ["rgba(20, 32, 40, .96)", "rgba(235, 241, 244, .98)"],
  sign: ["rgba(22, 60, 68, .92)", "rgba(208, 233, 238, .95)"],
  "sign-ink": ["#dafcff", "#0f444f"],
  "sign-sub": ["#a3dce6", "#245d68"],
  "sign-room": ["rgba(28, 44, 70, .92)", "rgba(212, 224, 242, .95)"],
  "sign-break": ["rgba(84, 56, 20, .92)", "rgba(250, 232, 203, .96)"],
  "break-ink": ["#ffe6c4", "#623d06"],
  "break-line": ["#7a5a2c", "#dcb96a"],
  "break-bg": ["#1d1a12", "#fdf6e8"],
  amber: ["#ffd27a", "#7d4c00"],
  "amber-line": ["#ffb52e", "#c98500"],
  notice: ["rgba(40, 28, 8, .94)", "rgba(255, 246, 224, .98)"],
  teal: ["#9fd3c7", "#1a6151"],
  "teal-bg": ["#17303a", "#dbefe9"],
  track: ["#26333d", "#d5dfe4"],
  say: ["#f3f7f9", "#17242c"],
  "say-ink": ["#10202a", "#f7fafb"],
  "stage-mid": ["#0f1d24", "#edf2f4"],
  "stage-edge": ["#0b151a", "#dfe7eb"],
  // How much of the office theme's own colour is in the middle of the background.
  "stage-tint": ["100%", "16%"],
};

const block = (i: 0 | 1): string =>
  Object.entries(COLORS)
    .map(([name, c]) => `--${name}: ${c[i]};`)
    .join(" ") + ` color-scheme: ${i ? "light" : "dark"};`;

export { COLORS };

/** How the app looks: light, dark, or the way this computer is set. */
export const LOOKS = ["system", "light", "dark"] as const;
export type Look = (typeof LOOKS)[number];

export const LOOK_CSS = `
  :root { ${block(0)} }
  @media (prefers-color-scheme: light) { :root:not([data-look="dark"]) { ${block(1)} } }
  :root[data-look="light"] { ${block(1)} }`;

/** A page with the look you picked already in it, so it never opens in the other one first. */
export function withLook(page: string, look: Look): string {
  return look === "system" ? page : page.replace('<html lang="en">', `<html lang="en" data-look="${look}">`);
}
