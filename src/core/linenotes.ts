// What you wrote on lines of a ticket's changes, sent to the team together as one fix.

export interface LineNote {
  file: string;
  line: number;
  /** The line is one the change took out, so `line` counts in the file as it was before. */
  gone: boolean;
  code: string;
  text: string;
}

const MAX_NOTES = 50;
const MAX_TEXT = 1000;
const MAX_CODE = 200;

export class LineNoteError extends Error {}

/** Check what the page sent. Your words stay as you wrote them; only the quoted code is cut short. */
export function readLineNotes(raw: unknown): LineNote[] {
  const list = Array.isArray(raw) ? raw : [];
  if (!list.length) throw new LineNoteError("Write a comment on a line first.");
  if (list.length > MAX_NOTES) throw new LineNoteError(`Send at most ${MAX_NOTES} comments at a time.`);
  return list.map((n: Partial<Record<keyof LineNote, unknown>> | null) => {
    const text = typeof n?.text === "string" ? n.text.trim() : "";
    const file = typeof n?.file === "string" ? n.file.trim() : "";
    if (!text) throw new LineNoteError("One of the comments is empty.");
    if (text.length > MAX_TEXT) throw new LineNoteError(`Keep each comment under ${MAX_TEXT} characters.`);
    if (!file || file.length > 500 || /[\r\n]/.test(file) || !Number.isInteger(n?.line) || (n!.line as number) < 1) throw new LineNoteError("One of the comments isn't on a line of the changes. Look at them again.");
    const code = typeof n!.code === "string" ? n!.code.replace(/\s+/g, " ").trim() : "";
    return { file, line: n!.line as number, gone: n!.gone === true, code: code.length > MAX_CODE ? `${code.slice(0, MAX_CODE)}…` : code, text };
  });
}

/** The comments as one message for whoever builds. */
export function lineNotesForBuilder(notes: LineNote[]): string {
  return [
    "The person read the changes and commented on these lines. Fix what each comment says and leave the rest of the work as it is. Line numbers are from before this fix.",
    ...notes.map((n, i) => `${i + 1}. ${n.file}, line ${n.line}${n.gone ? " of the old file, which the change removed" : ""}${n.code ? ` (${n.code})` : ""}: ${n.text}`),
  ].join("\n");
}
