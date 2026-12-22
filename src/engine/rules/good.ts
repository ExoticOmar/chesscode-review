import type { Language } from "../../../shared/language";
import type { Node } from "../parser";
import type { Finding, Rule } from "../rule";
import { field, isInLoop } from "../syntax";

/**
 * Rules that recognize good patterns. They praise a known technique on a line.
 * They don't claim that the whole solution is right.
 */

const good = (label: "OK" | "Clean" | "Optimal", shortReason: string, complexityImpact?: string): Finding => ({
  label,
  shortReason,
  confidence: 0.7,
  ...(complexityImpact && { complexityImpact }),
});

const BINARY_SEARCH = good("Optimal", "Binary search finds the position in a sorted range.", "O(log n) per search");
const PREFIX_SUMS = good("Optimal", "Prefix sums are built once and then answer any range total directly.", "O(n) to build, O(1) per total");
const MIDDLE = good("Clean", "Finds the middle in a way that can't overflow.");
const SORT = good("OK", "The built-in sort is fast enough for large inputs.", "O(n log n)");
const HASHING = good("OK", "Hashing finds a key without searching.", "O(1) per lookup on average");

/** Matches p[i + 1] = p[i] + ... and p[i] = p[i - 1] + ..., unless the rest uses p again, as in a DP. */
function isPrefixSum(node: Node): boolean {
  const match = /^(\w+)\[(\w+)(?: \+ 1)?\] = \1\[\2(?: - 1)?\] \+ (.+)$/s.exec(node.text);
  if (!match || !isInLoop(node)) return false;
  const [, name, index, rest] = match;
  return !new RegExp(`\\b${name}\\b`).test(rest!) && new RegExp(`\\[${index}\\b`).test(rest!);
}

const prefixSums = (nodeType: string): Rule => ({
  nodeTypes: [nodeType],
  check: (node) => (isPrefixSum(node) ? PREFIX_SUMS : undefined),
});

/** Matches low + (high - low) / 2. */
const middle = (nodeType: string): Rule => ({
  nodeTypes: [nodeType],
  check: (node) => (/(\b\w+) \+ \(\w+ - \1\) (\/ 2|>> 1|\/\/ 2)/.test(node.text) ? MIDDLE : undefined),
});

const cpp: Rule[] = [
  prefixSums("assignment_expression"),
  middle("init_declarator"),
  {
    nodeTypes: ["call_expression"],
    check(node) {
      const name = field(node, "function").replace("std::", "");
      const args = field(node, "arguments");
      if (/^(lower_bound|upper_bound|binary_search)$/.test(name) && args.includes("begin()")) return BINARY_SEARCH;
      if (/^(stable_)?sort$/.test(name) && !isInLoop(node)) return SORT;
      if (/\.reserve$/.test(name)) return good("Clean", "Reserves memory once, so growing never copies the elements.");
      if (/sync_with_stdio$/.test(name) && /^\((false|0)\)$/.test(args)) {
        return good("OK", "Makes cin and cout fast enough for large inputs.");
      }
    },
  },
  {
    nodeTypes: ["for_range_loop"],
    check(node) {
      const isReference = node.childForFieldName("declarator")?.type === "reference_declarator";
      const isSmall = /^(int|long long|ll|char|bool|double|float)$/.test(field(node, "type"));
      if (isReference && !isSmall) return good("Clean", "Loops by reference, so no element is copied.");
    },
  },
  {
    nodeTypes: ["declaration"],
    check: (node) => (/^(std::)?unordered_(map|set)\b/.test(field(node, "type")) ? HASHING : undefined),
  },
];

const java: Rule[] = [
  prefixSums("assignment_expression"),
  middle("variable_declarator"),
  {
    nodeTypes: ["method_invocation"],
    check(node) {
      const call = `${field(node, "object")}.${field(node, "name")}`;
      if (/^(Arrays|Collections)\.binarySearch$/.test(call)) return BINARY_SEARCH;
      if (/^(Arrays|Collections)\.sort$/.test(call) && !isInLoop(node)) return SORT;
    },
  },
  {
    nodeTypes: ["object_creation_expression"],
    check(node) {
      const type = field(node, "type").replace(/<.*/s, "");
      if (type === "StringBuilder") return good("Clean", "Builds text without copying it on each step.");
      if (type === "ArrayDeque") return good("Clean", "The fastest built-in stack or queue.", "O(1) at both ends");
      if (type === "HashMap" || type === "HashSet") return HASHING;
      if (type === "BufferedReader" || type === "StreamTokenizer") {
        return good("OK", "Reads large inputs much faster than Scanner.");
      }
    },
  },
];

const python: Rule[] = [
  prefixSums("assignment"),
  {
    nodeTypes: ["call"],
    check(node) {
      const name = field(node, "function").split(".").at(-1)!;
      if (/^bisect(_left|_right)?$/.test(name)) return BINARY_SEARCH;
      if (name === "accumulate") return PREFIX_SUMS;
      if (name === "deque") return good("Clean", "A deque adds and removes quickly at both ends.", "O(1) at both ends");
      if (/^heap(push|pop|ify|pushpop|replace)$/.test(name)) {
        return good("OK", "A heap keeps the smallest item ready.", "O(log n) per change");
      }
      if (/^(defaultdict|Counter|set|dict)$/.test(name)) return HASHING;
      if (/^(sorted|sort)$/.test(name) && !isInLoop(node)) return SORT;
    },
  },
  {
    nodeTypes: ["decorator"],
    check(node) {
      if (!/^@(functools\.)?(lru_cache|cache)\b/.test(node.text)) return;
      return good("Clean", "Remembers earlier answers, so each case is solved only once.");
    },
  },
  {
    nodeTypes: ["for_statement"],
    check(node) {
      const loop = /^(enumerate|zip)\(/.exec(field(node, "right"))?.[1];
      if (loop) return good("Clean", `${loop} gives the values directly, with no index bookkeeping.`);
    },
  },
  {
    nodeTypes: ["assignment"],
    check(node) {
      if (!/^input = sys\.stdin(\.buffer)?\.readline$/.test(node.text)) return;
      return good("OK", "Reads large inputs much faster than the built-in input().");
    },
  },
];

export const GOOD_RULES: Record<Language, Rule[]> = { cpp, java, python };
