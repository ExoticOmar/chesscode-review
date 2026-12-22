import { isFlagged } from "./ratings";
import type { LineEdit, LineEvaluation } from "./schema";

/** Both kinds of suggestion as one list of edits, in line order. Empty if there is none. */
export function getEdits(evaluation: LineEvaluation): LineEdit[] {
  const { lineNumber, suggestedReplacement, edits } = evaluation;
  if (edits) return [...edits].sort((a, b) => a.startLine - b.startLine);
  if (!suggestedReplacement) return [];
  return [{ startLine: lineNumber, endLine: lineNumber, newText: suggestedReplacement }];
}

/** True if the line has a problem and a fix that can be applied. */
export const hasFix = (line: LineEvaluation) => isFlagged(line) && getEdits(line).length > 0;

export interface Hunk {
  startLine: number;
  removed: string[];
  added: string[];
}

/** What an edit really changes, without the lines it repeats at its start and end. */
export function toHunk(lines: string[], edit: LineEdit): Hunk {
  const removed = lines.slice(edit.startLine - 1, edit.endLine);
  const added = edit.newText === "" ? [] : edit.newText.split("\n");
  let startLine = edit.startLine;

  while (removed.length > 0 && removed[0] === added[0]) {
    removed.shift();
    added.shift();
    startLine++;
  }
  while (removed.length > 0 && removed.at(-1) === added.at(-1)) {
    removed.pop();
    added.pop();
  }
  return { startLine, removed, added };
}

/** Applies edits from the bottom up, so earlier line numbers stay valid. */
export function applyEdits(code: string, edits: LineEdit[]): string {
  const lines = code.split("\n");
  for (const { startLine, endLine, newText } of [...edits].sort((a, b) => b.startLine - a.startLine)) {
    lines.splice(startLine - 1, endLine - startLine + 1, ...(newText === "" ? [] : newText.split("\n")));
  }
  return lines.join("\n");
}
