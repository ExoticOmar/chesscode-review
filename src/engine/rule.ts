import type { Explanation, LineEdit } from "../../shared/schema";
import type { Facts } from "./facts";
import type { Node } from "./parser";
import { all } from "./syntax";
import type { Workload } from "./workload";

/** What rules are made of. */

export type Finding = (
  | { label: "Bug" | "Warning" | "Slow"; explanation: Explanation }
  | { label: "OK" | "Clean" | "Optimal"; explanation?: undefined }
) & {
  shortReason: string;
  confidence: number;
  suggestedReplacement?: string;
  edits?: LineEdit[];
  complexityImpact?: string;
  work?: Work;
};

/** What makes a slow line slow, so that the problem's limits can tell if it matters. */
export interface Work {
  /** The code that runs too often. */
  at: Node[];
  /** Steps each time, compared with a simple loop. "size" means a walk through a whole list. */
  each: number | "size";
}

/** What a rule can look at besides the node itself. Answers about the whole file are worked out once. */
export interface Context {
  code: string;
  lines: string[];
  root: Node;
  facts: Facts;
  /** Only if a comment gives the limits of the problem. */
  workload?: Workload | undefined;
  /** True if the pattern appears anywhere in the code. */
  codeHas: (pattern: RegExp) => boolean;
  /** All nodes of these types in the file. */
  nodes: (...types: string[]) => Node[];
  /** How often a word appears in the code. */
  countWord: (word: string) => number;
}

export function createContext(code: string, root: Node, facts: Facts, workload?: Workload): Context {
  const words = once(() => {
    const counts = new Map<string, number>();
    for (const [word] of code.matchAll(/\w+/g)) counts.set(word, (counts.get(word) ?? 0) + 1);
    return counts;
  });
  const codeHas = remember((pattern: RegExp) => pattern.test(code), String);
  const nodes = remember((types: string[]) => all(root, ...types), String);
  return { code, lines: code.split("\n"), root, facts, workload, codeHas, nodes: (...types) => nodes(types), countWord: (word) => words().get(word) ?? 0 };
}

function once<T>(compute: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= compute());
}

function remember<K, T>(compute: (input: K) => T, keyOf: (input: K) => string): (input: K) => T {
  const known = new Map<string, T>();
  return (input) => {
    const key = keyOf(input);
    if (!known.has(key)) known.set(key, compute(input));
    return known.get(key)!;
  };
}

/** Looks at nodes of the given types and rates one, or returns nothing. */
export interface Rule {
  nodeTypes: string[];
  check: (node: Node, context: Context) => Finding | undefined;
}

/** The explanation of a problem. Edits are only for a fix that is sure to be right. Otherwise the text says what to do. */
interface Answer extends Explanation {
  edits?: LineEdit[] | undefined;
}

export const bug = (shortReason: string, answer: Answer, confidence = 0.9) => problem("Bug", shortReason, answer, confidence);
export const warning = (shortReason: string, answer: Answer, confidence = 0.8) => problem("Warning", shortReason, answer, confidence);

function problem(label: "Bug" | "Warning", shortReason: string, { why, fix, edits }: Answer, confidence: number): Finding {
  return { label, shortReason, explanation: { why, fix }, ...(edits && { edits }), confidence };
}

/** The node's line with one piece of it replaced. */
export function replaceOnLine({ lines }: Context, node: Node, newText: string): string {
  const { row, column } = node.startPosition;
  const line = lines[row]!;
  return line.slice(0, column) + newText + line.slice(column + node.text.length);
}

/** Replaces pieces of code, on any lines. Nothing if a piece is missing or longer than one line. */
export function editNodes({ lines }: Context, ...changes: [Node | null | undefined, string][]): LineEdit[] | undefined {
  const changed = new Map<number, string>();
  // From right to left, so that the earlier columns stay valid.
  const column = (node: Node | null | undefined) => node?.startPosition.column ?? 0;
  for (const [node, newText] of [...changes].sort(([a], [b]) => column(b) - column(a))) {
    if (!node || node.text.includes("\n")) return;
    const { row } = node.startPosition;
    const line = changed.get(row) ?? lines[row]!;
    changed.set(row, (line.slice(0, column(node)) + newText + line.slice(column(node) + node.text.length)).trimEnd());
  }
  return [...changed].map(([row, newText]) => ({ startLine: row + 1, endLine: row + 1, newText }));
}

/** Adds a line above the statement, with the same indentation. Nothing if the statement shares its line. */
export function insertAbove({ lines }: Context, statement: Node | null | undefined, newLine: string): LineEdit[] | undefined {
  if (!statement) return;
  const { row, column } = statement.startPosition;
  const indent = lines[row]!.slice(0, column);
  if (indent.trim() !== "") return;
  return [{ startLine: row + 1, endLine: row + 1, newText: `${indent}${newLine}\n${lines[row]}` }];
}

/** Adds a line at the top of the file, next to other edits. */
export function insertAtTop({ lines }: Context, newLine: string, others: LineEdit[] = []): LineEdit[] {
  const isTaken = others.some((edit) => edit.startLine === 1);
  if (!isTaken) return [{ startLine: 1, endLine: 1, newText: `${newLine}\n${lines[0]}` }, ...others];
  return others.map((edit) => (edit.startLine === 1 ? { ...edit, newText: `${newLine}\n${edit.newText}` } : edit));
}
