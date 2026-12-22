import type { Language } from "../../shared/language";
import { applyEdits } from "../../shared/edits";
import type { LineEdit } from "../../shared/schema";
import type { Node, Parse } from "./parser";
import { bug, type Finding } from "./rule";

/** Finds the first syntax error, and tries the usual fixes until one makes the code readable. */

/** Starts the reason of every error that the parser itself found. */
export const SYNTAX_ERROR = "Syntax error:";

/** What is left of an error after its tree is gone. */
export interface SyntaxError {
  row: number;
  column: number;
  text: string;
  /** The piece that isn't there, such as ; or ). */
  missing?: string;
}

interface Fix {
  /** Which line gets the badge, counted from 0. */
  row: number;
  reason: string;
  fix: string;
  edit: LineEdit;
  /** Other lines that could have been meant. If the parser accepts one of them too, the fix would be a guess. */
  rivals?: string[];
}

/** The first place the parser couldn't understand. Later errors usually follow from it. */
export function findSyntaxError(root: Node, code: string, language: Language): SyntaxError | undefined {
  if (!root.hasError) return;
  // The parser can't expand macros such as #define rep(i, n), so it would report false errors.
  if (language === "cpp" && /^\s*#\s*define\s+\w+\(/m.test(code)) return;

  const visit = (node: Node): Node | undefined => {
    if (node.isError || node.isMissing) return node;
    for (const child of node.children) {
      const found = child?.hasError || child?.isMissing ? visit(child) : undefined;
      if (found) return found;
    }
  };
  const error = visit(root);
  if (!error) return;
  // Macros from a library, such as TEST_CASE(...), also look like errors.
  const { row, column } = error.startPosition;
  const near = language === "cpp" ? code.split("\n").slice(Math.max(0, row - 1), row + 1).join("\n") : "";
  const isMacro = [...near.matchAll(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+(?=\s*\()/g)].some(([name]) => !code.includes(`${name} =`));
  return isMacro ? undefined : { row, column, text: error.text, ...(error.isMissing && { missing: error.type }) };
}

/** The badge for a syntax error, and the line that it belongs on. */
export async function explainSyntaxError(parse: Parse, code: string, language: Language, error: SyntaxError): Promise<{ row: number; finding: Finding }> {
  const why = `${language === "python" ? "Python" : "The compiler"} can't read the file past this point, so nothing in it runs, not even the correct lines.`;
  const isAccepted = async (edit: LineEdit) => {
    const fixed = applyEdits(code, [edit]);
    const next = await parse(fixed, language, (root) => (root.hasError ? (findSyntaxError(root, fixed, language) ?? error) : undefined));
    // Another mistake further down is fine. It gets its own badge once this one is fixed.
    return !next || (error.missing !== "}" && next.row > Math.max(error.row, edit.endLine));
  };
  for (const { row, reason, fix, edit, rivals = [] } of possibleFixes(code, language, error)) {
    if (!(await isAccepted(edit))) continue;
    let isSure = true;
    for (const newText of rivals) isSure &&= !(await isAccepted({ ...edit, newText }));
    const edits = isSure ? [edit] : undefined;
    return { row, finding: bug(`${SYNTAX_ERROR} ${reason}`, { why, fix: isSure ? fix : `${fix} There is more than one place where it could go here, so check what you meant.`, edits }) };
  }
  const near = error.text.trim().split("\n")[0]!.slice(0, 40);
  const reason = error.missing ? `expected ${error.missing}.` : near ? `can't read "${near}".` : "check this line.";
  return { row: error.row, finding: bug(`${SYNTAX_ERROR} ${reason}`, { why, fix: advice(language, error) }) };
}

function advice(language: Language, { missing, text }: SyntaxError): string {
  if (missing === "}") return "A block was opened with { and never closed. Give every { its own }, on a line with the same indentation as the line that opened it.";
  if (text.trim() === "}") return "There is one } too many. Count the { and } above this line, and remove the } that closes nothing.";
  if (missing && missing.length < 3) return `Look for a missing ${missing} here or just before this spot.`;
  return language === "python"
    ? "Check this line and the one above it for a missing : at the end, a bracket or quote that was never closed, or a misspelled word."
    : "Check this line and the one above it for a missing ; at the end, a bracket or quote that was never closed, or a misspelled word.";
}

/** True for a line that a ; can complete. The header of an if or a loop must not get one. */
const canEnd = (line: string | undefined) =>
  !!line?.trim() && !/[;{},]\s*$|\/\/|#/.test(line) && (!HEADER.test(line) || /\)\s*(return|break|continue)\b[^;]*$/.test(line));

const HEADER = /^\s*(if|for|while|else|switch|do)\b/;

const SEMICOLON = "Every statement ends with a semicolon, which tells the compiler where the next one starts.";

/** The usual repairs, the most likely one first. None of them is shown unless the parser accepts the result. */
function* possibleFixes(code: string, language: Language, error: SyntaxError): Generator<Fix> {
  const lines = code.split("\n");
  const change = (row: number, newText: string, reason: string, fix: string): Fix => ({
    row,
    reason,
    fix,
    edit: { startLine: row + 1, endLine: row + 1, newText },
  });

  if (language === "python") {
    for (const row of nearest(lines, error.row)) {
      const line = lines[row]!;
      if (/^\s*(if|elif|else|for|while|def|class|try|except|finally|with)\b/.test(line) && !/[:,\\(\[{#]\s*$/.test(line) && !line.includes("#")) {
        yield change(row, `${line.trimEnd()}:`, "this line needs a : at the end.", "Lines such as if, for, while and def end with a colon. The indented lines below then belong to them.");
      }
      const condition = /^(\s*(?:if|elif|while)\b[^=]*[^=!<>:])=([^=].*)$/.exec(line);
      if (condition) yield change(row, `${condition[1]}==${condition[2]}`, "= can't be used in a condition.", "A single = stores a value. Use == to compare two values.");
    }
  }

  const line = lines[error.row] ?? "";
  if (error.missing === "}") yield* closeBlock(lines);

  if (error.missing === ";") {
    // The parser often notices a missing ; only on the next line, so that end comes first.
    const row = previousRow(lines, error.row);
    if (canEnd(lines[row])) yield change(row, `${lines[row]!.trimEnd()};`, "missing ; at the end of this line.", SEMICOLON);
    const [before, after] = [line.slice(0, error.column), line.slice(error.column)];
    const isHeader = HEADER.test(before) && /\)\s*$/.test(before);
    const isInText = line.split('"').length % 2 === 0;
    if (!isHeader && !isInText) yield change(error.row, `${before};${after}`, `missing ; ${/^\s*$/.test(after) ? "at the end of this line" : `after "${before.trim().slice(-30)}"`}.`, SEMICOLON);
  }

  for (const row of [error.row, previousRow(lines, error.row)]) {
    const text = lines[row];
    if (!text?.trim() || /\/\/|#/.test(text)) continue;
    const closed = closeQuote(text);
    if (closed) yield change(row, closed, "the text is never closed.", "Text needs a quote at both ends. Put the second quote right after the last letter of the text.");
    const complete = closeBrackets(text);
    if (complete) {
      const { newText, rivals } = complete;
      yield { ...change(row, newText, "a bracket is never closed.", "Every opening bracket needs a closing one of the same kind."), rivals };
    }
    if (language !== "python" && canEnd(text)) {
      yield change(row, `${text.trimEnd()};`, "missing ; at the end of this line.", SEMICOLON);
    }
    if (language === "cpp" && /^\s*(struct|class|enum)\b.*\}\s*$|^\}\s*$/.test(text)) {
      yield change(row, `${text.trimEnd()};`, "missing ; after the closing }.", "In C++, a struct, class or enum ends with }; and not only with }.");
    }
  }
}

/** The rows, starting with the ones closest to the error. */
function nearest(lines: string[], row: number): number[] {
  return lines.map((_, i) => i).sort((a, b) => Math.abs(a - row) - Math.abs(b - row)).slice(0, 12);
}

function previousRow(lines: string[], row: number): number {
  let previous = row - 1;
  while (previous >= 0 && !lines[previous]!.trim()) previous--;
  return previous;
}

/** Finds the block that the indentation says is over, although nothing closes it. */
function* closeBlock(lines: string[]): Generator<Fix> {
  const open: { row: number; indent: number }[] = [];
  let last = 0;
  const close = (): Fix => {
    const { row, indent } = open.at(-1)!;
    const brace = `${lines[row]!.slice(0, indent)}}`;
    return {
      row,
      reason: "the block that starts here is never closed.",
      fix: "Every { needs its own }. The indentation shows that this block ends there.",
      edit: { startLine: last + 1, endLine: last + 1, newText: `${lines[last]}\n${brace}` },
    };
  };
  for (const [row, line] of lines.entries()) {
    if (!line.trim()) continue;
    const indent = line.search(/\S/);
    const block = open.at(-1);
    if (block && indent <= block.indent) {
      if (!line.trim().startsWith("}") || indent < block.indent) return yield close();
      open.pop();
    }
    if (/\{\s*$/.test(line)) open.push({ row, indent });
    last = row;
  }
  if (open.length > 0) yield close();
}

/** Closes text such as cout << "hello; before the brackets and the semicolon that follow it. */
function closeQuote(line: string): string | undefined {
  const quotes = [...line.replace(/\\./g, "__").matchAll(/"/g)];
  if (quotes.length % 2 === 0) return;
  const start = quotes.at(-1)!.index;
  const before = line.slice(0, start).replace(/"[^"]*"/g, "");
  // Only as many ) as were opened before the text. Any others are part of it.
  const opened = Math.max(0, before.split("(").length - before.split(")").length);
  const tail = new RegExp(`\\){0,${opened}}[;:]?\\s*$`).exec(line)!;
  // With an operator or a comma inside, it isn't clear where the text ends.
  const text = line.slice(start + 1, tail.index);
  if (!/^[\w .!?:'\\-]*\w[\w .!?:'\\-]*$/.test(text)) return;
  return `${line.slice(0, tail.index)}"${tail[0].trimEnd()}`;
}

/** Closes the one bracket that a line leaves open, before a : or ; at its end, and lists the other places for it. */
function closeBrackets(line: string): { newText: string; rivals: string[] } | undefined {
  const open: { at: number; closing: string }[] = [];
  const pairs: Record<string, string> = { "(": ")", "[": "]" };
  // Text keeps its length, so that the positions stay right.
  const plain = line.replace(/"[^"]*"|'[^']*'/g, (text) => "_".repeat(text.length));
  for (const [at, char] of [...plain].entries()) {
    const closing = pairs[char];
    if (closing) open.push({ at, closing });
    else if (char === open.at(-1)?.closing) open.pop();
  }
  const [bracket] = open;
  if (!bracket || open.length > 1) return;
  const end = /\s*[:;{]?\s*$/.exec(plain)!.index;
  const insert = (at: number) => line.slice(0, at) + bracket.closing + line.slice(at).trimEnd();
  // In f(1, 2 and [1, 2, the bracket can only be meant for the end.
  const inside = plain.slice(bracket.at + 1, end);
  if (/^[\w\s.,]*$/.test(inside) && !/\b(if|else|for|in|and|or|not|is)\b/.test(inside)) return { newText: insert(end), rivals: [] };
  const places = [...plain.matchAll(/[\w)\]](?![\w])/g)].map((match) => match.index + 1).filter((at) => at > bracket.at && at < end);
  return { newText: insert(end), rivals: places.map(insert) };
}
