import type { Node } from "./parser";
import { all, FUNCTIONS } from "./syntax";

/** Reads a problem's limits from comments such as "// 1 <= n, m <= 2*10^5, 2s". */

export interface Limits {
  seconds: number;
  /** The largest value of a variable. */
  values: Map<string, number>;
  /** The largest length of a list or text, from nums.length <= 1000. */
  sizes: Map<string, number>;
  /** The largest total over all test cases, from "sum of n <= 200000". */
  sums: Map<string, number>;
}

const DEFAULT_SECONDS = 1;

const NUMBER = String.raw`-?\d[\d_]*(?:\.\d+)?(?:e\d+)?(?:\s*(?:\^|\*\*)\s*\d+)?(?:\s*[*·×]\s*\d+\s*(?:\^|\*\*)\s*\d+)?`;
const NAME = String.raw`(?:len\(\w+\)|\|\w+\||[A-Za-z_]\w*(?:\.\w+(?:\(\))?|\[[^\]]*\])*)`;
const LIMIT = new RegExp(String.raw`(?:${NUMBER}\s*<=?\s*)?(sum of (?:all )?)?(${NAME}(?:\s*,\s*${NAME})*)(?: over all test(?: ?case)?s)?\s*(<=?)\s*(${NUMBER})`, "iy");
const TIME = /(?:time(?: limit)?\s*[:=]?\s*)?(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?)\b/iy;
const IGNORED = /[\s,;.]+|and\b|&+|(?:constraints?|limits?)\b\s*:?|(?:memory(?: limit)?\s*:?\s*)?\d+\s*[mg]b\b/iy;

export function readLimits(root: Node): Limits | undefined {
  const limits: Limits = { seconds: DEFAULT_SECONDS, values: new Map(), sizes: new Map(), sums: new Map() };
  for (const comment of all(root, "comment", "line_comment", "block_comment")) {
    const isInside = isInFunction(comment);
    for (const line of comment.text.split("\n")) readLine(line, limits, isInside);
  }
  return limits.values.size + limits.sizes.size > 0 ? limits : undefined;
}

/** A line counts only if limits are all it holds, so an ordinary remark isn't read as one. */
function readLine(line: string, limits: Limits, isInFunction: boolean): void {
  const text = normalize(line);
  const found: { names: string[]; isSum: boolean; max: number }[] = [];
  let seconds: number | undefined;
  for (let at = 0; at < text.length; ) {
    const limit = matchAt(LIMIT, text, at);
    const time = limit ? null : matchAt(TIME, text, at);
    const match = limit ?? time ?? matchAt(IGNORED, text, at);
    if (!match) return;
    if (limit) {
      const max = parseNumber(limit[4]!) - (limit[3] === "<" ? 1 : 0);
      found.push({ names: limit[2]!.split(",").map((name) => name.trim()), isSum: !!limit[1], max });
    }
    if (time) seconds = Number(time[1]) / (/^m/i.test(time[2]!) ? 1000 : 1);
    at += match[0].length;
  }
  // "// n <= 10" inside a function can describe one branch. With a time it is clearly the problem's limit.
  if (isInFunction && seconds === undefined) return;
  if (seconds) limits.seconds = seconds;
  for (const { names, isSum, max } of found) {
    for (const name of names) {
      const list = /^len\((\w+)\)$|^\|(\w+)\|$|^(\w+)\.(?:length|size)(?:\(\))?$/.exec(name)?.slice(1).find(Boolean);
      const [group, key] = list ? [limits.sizes, list] : [isSum ? limits.sums : limits.values, name];
      if (max > 0 && /^\w+$/.test(key)) group.set(key, Math.max(max, group.get(key) ?? 0));
    }
  }
}

function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹";

function normalize(line: string): string {
  return line
    .replace(/^\s*(\/\/+|\/\*+|\*+\/?|#+)/, "")
    .replace(/\*+\/\s*$/, "")
    .replace(/≤/g, "<=")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (digits) => `^${[...digits].map((d) => SUPERSCRIPTS.indexOf(d)).join("")}`)
    // 200,000 is one number, but in "n <= 100,500ms" the second part is a time.
    .replace(/\b\d{1,3}(,\d{3})+\b(?!\s*m?s\b)/g, (number) => number.replace(/,/g, ""))
    .trim();
}

/** Reads 200000, 2e5, 10^5 and 2*10^5. */
function parseNumber(text: string): number {
  return text
    .replace(/[\s_]/g, "")
    .replace(/\*\*/g, "^")
    .split(/[*·×]/)
    .map((part) => {
      const [base, power] = part.split("^");
      return Number(base) ** Number(power ?? 1);
    })
    .reduce((a, b) => a * b);
}

function isInFunction(node: Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) if (FUNCTIONS.has(parent.type)) return true;
  return false;
}
