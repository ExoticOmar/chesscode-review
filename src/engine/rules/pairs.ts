import type { Language } from "../../../shared/language";
import type { LineEdit } from "../../../shared/schema";
import type { Node } from "../parser";
import { insertAtTop, type Context, type Rule } from "../rule";
import { BLOCKS, operatorOf, sidesOf, statementsOf, unwrap } from "../syntax";

/** Two loops that compare every item with every other one, where one loop and a hash set are enough. */

/** The simple counting loops: for (int i = 0; i < n; i++) and for i in range(n). */
interface Count {
  name: string;
  start: string;
  end: string;
}

/** What the pair must fulfill, and what the second item needs to be for that. */
interface Search {
  list: string;
  /** The value to look for, written with the first loop's variable. */
  wanted: string;
}

export const pairRules: Rule[] = [
  {
    nodeTypes: ["for_statement"],
    check(loop, context) {
      const inner = onlyStatement(loop);
      const outer = readCount(loop);
      const count = inner?.type === "for_statement" ? readCount(inner) : undefined;
      const test = count && inner ? onlyStatement(inner) : undefined;
      if (!outer || !count || test?.type !== "if_statement" || test.childForFieldName("alternative")) return;
      if (outer.start !== "0" || ![`${outer.name} + 1`, `${outer.name}+1`].includes(count.start)) return;
      if (outer.end !== count.end && outer.end.replace(/\s/g, "") !== `${count.end.replace(/\s/g, "")}-1`) return;
      const search = readSearch(unwrap(test.childForFieldName("condition")), outer.name, count.name);
      if (!search) return;

      const edits = rewrite(loop, test, outer, count, search, context);
      return {
        label: "Slow",
        shortReason: "Compares every item with every other one. A hash set finds the matching item in one step.",
        explanation: {
          why: "The number of pairs grows with the square of the size: 100,000 items make about 5,000,000,000 pairs, which takes far longer than a second.",
          fix: `Go through ${search.list} once. For each item, ask a hash set or map whether ${search.wanted} came earlier, and then add the item to it.`,
        },
        ...(edits && { edits }),
        complexityImpact: "O(n²) → O(n) on average",
        confidence: 0.65,
        work: { at: [test], each: 1 },
      };
    },
  },
];

function onlyStatement(node: Node): Node | undefined {
  const body = node.childForFieldName("body");
  if (!body) return;
  const steps = BLOCKS.has(body.type) ? statementsOf(body) : [body];
  return steps.length === 1 ? steps[0] : undefined;
}

function readCount(loop: Node): Count | undefined {
  const inPython = /^for (\w+) in range\((?:([^,\n]+), )?([^,\n]+)\):/.exec(loop.text);
  if (inPython) return { name: inPython[1]!, start: inPython[2] ?? "0", end: inPython[3]! };
  const header = /^for\s*\(\s*(?:int|size_t|auto)\s+(\w+)\s*=\s*([^;,]+);\s*(\w+)\s*<\s*([^;]+);\s*(?:(\w+)\+\+|\+\+(\w+))\s*\)/.exec(loop.text);
  if (!header || header[1] !== header[3] || header[1] !== (header[5] ?? header[6])) return;
  return { name: header[1]!, start: header[2]!.trim(), end: header[4]!.trim() };
}

/** Reads a[i] == a[j] and a[i] + a[j] == target. */
function readSearch(condition: Node | undefined, i: string, j: string): Search | undefined {
  const sides = condition && operatorOf(condition) === "==" ? sidesOf(condition) : undefined;
  if (!sides) return;
  const [left, right] = sides.map((side) => side.text.replace(/\s/g, ""));
  const item = `(\\w+)\\[(?:${i}|${j})\\]`;
  const same = new RegExp(`^${item}==\\1\\[(?:${i}|${j})\\]$`).exec(`${left}==${right}`);
  if (same && left !== right) return { list: same[1]!, wanted: `${same[1]}[${i}]` };
  const sum = new RegExp(`^${item}\\+\\1\\[(?:${i}|${j})\\]$`).exec(left!);
  const [first, second] = left!.split("+");
  if (!sum || first === second || !/^-?\w+$/.test(right!) || right === i || right === j) return;
  return { list: sum[1]!, wanted: `${right} - ${sum[1]}[${i}]` };
}

const JAVA_BOXES: Record<string, string> = { int: "Integer", long: "Long", String: "String", char: "Character" };

/** The whole double loop as one loop. Only for a plain return, where it is clear what the pair is used for. */
function rewrite(loop: Node, test: Node, outer: Count, inner: Count, { list, wanted }: Search, context: Context): LineEdit[] | undefined {
  const { facts, lines, codeHas, countWord } = context;
  const { language } = facts;
  const consequence = test.childForFieldName("consequence");
  const step = consequence && BLOCKS.has(consequence.type) ? (statementsOf(consequence).length === 1 ? statementsOf(consequence)[0] : undefined) : consequence;
  if (step?.type !== "return_statement" || step.text.includes("\n") || countWord("seen") > 0 || countWord("needed") > 0) return;
  // The loops must have their lines for themselves.
  const [first, last] = [loop.startPosition, loop.endPosition];
  if (lines[first.row]!.slice(0, first.column).trim() || lines[last.row]!.slice(last.column).trim() || /\/\/|\/\*|#/.test(loop.text)) return;

  const type = ["int", "long long", "long", "string", "String", "char"].find((t) => facts.hasType(list, new RegExp(`^(const )?(vector ?<${t}>&?|${t}\\[\\])$`), loop));
  if (language !== "python" && !type) return;
  const { name: i, end } = { name: outer.name, end: inner.end };
  const usesPlaces = new RegExp(`\\b(${i}|${inner.name})\\b`).test(step.text);
  // The pair is found when its second item comes up, so that one is now i.
  const place = { cpp: "seen[needed]", java: "seen.get(needed)", python: "seen[needed]" }[language];
  const result = step.text.replace(new RegExp(`\\b(${i}|${inner.name})\\b`, "g"), (name) => (name === i ? place : i));

  const program = write(language, { type: type ?? "", list, i, end, wanted, result, usesPlaces });
  const header = headerFor(language, usesPlaces, context);
  if (header === undefined || (language === "cpp" && !codeHas(/using\s+namespace\s+std\b/))) return;
  const indent = lines[first.row]!.slice(0, first.column);
  const newText = program.map((line) => indent + line).join("\n");
  const edit = { startLine: first.row + 1, endLine: last.row + 1, newText };
  if (!header) return [edit];
  return insertAtTop(context, header, [edit]);
}

interface Parts {
  type: string;
  list: string;
  i: string;
  end: string;
  wanted: string;
  result: string;
  /** True if the answer needs positions, which takes a map in place of a set. */
  usesPlaces: boolean;
}

function write(language: Language, { type, list, i, end, wanted, result, usesPlaces }: Parts): string[] {
  const item = `${list}[${i}]`;
  if (language === "python") {
    return [
      usesPlaces ? "seen = {}" : "seen = set()",
      `for ${i} in range(${end}):`,
      `    needed = ${wanted}`,
      "    if needed in seen:",
      `        ${result}`,
      usesPlaces ? `    seen[${item}] = ${i}` : `    seen.add(${item})`,
    ];
  }
  const box = JAVA_BOXES[type];
  const isCpp = language === "cpp";
  const created = isCpp
    ? usesPlaces ? `unordered_map<${type}, int> seen;` : `unordered_set<${type}> seen;`
    : usesPlaces ? `Map<${box}, Integer> seen = new HashMap<>();` : `Set<${box}> seen = new HashSet<>();`;
  const found = isCpp ? "seen.count(needed)" : usesPlaces ? "seen.containsKey(needed)" : "seen.contains(needed)";
  const stored = isCpp
    ? usesPlaces ? `seen[${item}] = ${i};` : `seen.insert(${item});`
    : usesPlaces ? `seen.put(${item}, ${i});` : `seen.add(${item});`;
  return [
    created,
    `for (int ${i} = 0; ${i} < ${end}; ${i}++) {`,
    `    ${type} needed = ${wanted};`,
    `    if (${found}) ${result}`,
    `    ${stored}`,
    "}",
  ];
}

/** The include or import that the new code needs, or "" if it is there. Nothing if there is no safe place for it. */
function headerFor(language: Language, usesPlaces: boolean, { codeHas }: Context): string | undefined {
  if (language === "python") return "";
  if (language === "cpp") {
    const name = usesPlaces ? "unordered_map" : "unordered_set";
    return codeHas(new RegExp(`#\\s*include\\s*<(bits/stdc\\+\\+\\.h|${name})>`)) ? "" : `#include <${name}>`;
  }
  const names = usesPlaces ? ["Map", "HashMap"] : ["Set", "HashSet"];
  if (codeHas(/import\s+java\.util\.\*/)) return "";
  const missing = names.filter((name) => !codeHas(new RegExp(`import\\s+java\\.util\\.${name}\\s*;`)));
  if (missing.length > 0 && codeHas(/^\s*package\s/m)) return;
  return missing.map((name) => `import java.util.${name};`).join("\n");
}
