import type { Node } from "../parser";
import type { LineEdit } from "../../../shared/schema";
import { bug, editNodes, insertAbove, insertAtTop, replaceOnLine, warning, type Context, type Rule } from "../rule";
import { callOf, field, functionOf, isInLoop, operatorOf, previousStatement, sidesOf } from "../syntax";
import { changeMark, readMarks } from "./formats";
import { findIntProduct, isNarrowed, PRODUCT_REASON } from "./wide";

/** Mistakes that only C++ has. */

const LONG = /^(vector ?<\s*)?(long long|ll|int64_t)\s*>?$/;
const CPP_TREE = /^(multi)?(set|map) ?</;

/** The header that each common name needs. Names that other headers often bring along are left out. */
const HEADERS: Record<string, string> = {
  cout: "iostream", cin: "iostream", endl: "iostream", cerr: "iostream",
  vector: "vector", map: "map", set: "set", unordered_map: "unordered_map", unordered_set: "unordered_set",
  queue: "queue", priority_queue: "queue", stack: "stack", deque: "deque",
};
const STD_NAMES = new Set([...Object.keys(HEADERS), "string", "sort", "swap", "getline", "to_string", "pair", "make_pair", "reverse"]);
const BYTES: Record<string, number> = { "long long": 8, ll: 8, double: 8, int: 4, float: 4, char: 1, bool: 1 };

export const cppRules: Rule[] = [
  {
    nodeTypes: ["init_declarator"],
    check(node, context) {
      const product = findIntProduct(node, context, LONG);
      if (!product) return;
      return {
        label: "Warning",
        shortReason: PRODUCT_REASON,
        explanation: {
          why: "A number that doesn't fit wraps around and turns into a wrong one, often a negative number. Small tests still pass, so it is easy to miss.",
          fix: "Make the first number wider, so the whole multiplication happens in 64 bits: put 1LL * in front of it.",
        },
        suggestedReplacement: replaceOnLine(context, product, `1LL * ${product.text}`),
        confidence: 0.65,
      };
    },
  },
  {
    nodeTypes: ["call_expression"],
    check(node, context) {
      const name = field(node, "function").replace("std::", "");
      const args = /^\((\w+)\.begin\(\), \1\.end\(\), ([\w.]+)\)$/.exec(field(node, "arguments"));
      if (!["lower_bound", "upper_bound"].includes(name) || !args || !context.facts.hasType(args[1]!, CPP_TREE, node)) return;
      return {
        label: "Slow",
        shortReason: `On a set or map, the general ${name} walks one element at a time. The member function doesn't.`,
        explanation: {
          why: "A set can't jump to its middle from outside, so the general version takes a step for every element. With 100,000 searches that is far too slow.",
          fix: `Ask the container itself: ${args[1]}.${name}(${args[2]})`,
        },
        suggestedReplacement: replaceOnLine(context, node, `${args[1]}.${name}(${args[2]})`),
        complexityImpact: "O(n) → O(log n) per call",
        confidence: 0.95,
        work: { at: [node], each: "size" },
      };
    },
  },
  {
    nodeTypes: ["function_definition"],
    check(node) {
      const declarator = node.childForFieldName("declarator");
      const name = declarator?.childForFieldName("declarator")?.text;
      const body = field(node, "body");
      if (!name || !new RegExp(`\\b${name}\\(`).test(body)) return;
      const copied = declarator!
        .childForFieldName("parameters")
        ?.namedChildren.find(
          (p) =>
            p?.type === "parameter_declaration" &&
            /^(std::)?(vector|map|set|unordered_map|unordered_set)\b/.test(field(p, "type")) &&
            p.childForFieldName("declarator")?.type === "identifier",
        );
      const parameter = copied && field(copied, "declarator");
      // Changing the copy on purpose is a normal way to backtrack.
      const changes = new RegExp(`\\b${parameter}\\s*(\\.(push|pop|insert|erase|clear|emplace|resize)|\\[[^\\]]*\\]\\s*[-+*/|&^]?=[^=])`);
      if (!parameter || changes.test(body)) return;
      return {
        label: "Slow",
        shortReason: `Copies ${parameter} on every recursive call. Pass it as a const reference.`,
        explanation: {
          why: "Each call spends time and memory on a new copy of all the items, even though nothing changes them.",
          fix: `Write const ${field(copied!, "type")}& ${parameter}. The & passes the original, and const promises not to change it.`,
        },
        confidence: 0.75,
      };
    },
  },
  {
    nodeTypes: ["identifier"],
    check(node, context) {
      if (node.text !== "endl" || node.parent?.type !== "binary_expression" || !isInLoop(node)) return;
      return {
        label: "Slow",
        shortReason: "endl flushes the output on every pass of the loop. A newline character doesn't.",
        explanation: {
          why: "Flushing sends the output away at once, which takes much longer than printing. With 100,000 lines it can cost most of the time limit.",
          fix: "Print '\\n' instead. It also starts a new line.",
        },
        suggestedReplacement: replaceOnLine(context, node, "'\\n'"),
        confidence: 0.9,
        work: { at: [node], each: 1000 },
      };
    },
  },
  {
    nodeTypes: ["init_declarator"],
    check(node, context) {
      if (!isNarrowed(node, context, LONG)) return;
      const type = node.parent!.childForFieldName("type")!;
      return {
        label: "Warning",
        shortReason: "Stores a 64-bit value in a 32-bit int, which can overflow.",
        explanation: {
          why: "A number that doesn't fit wraps around and turns into a wrong one, often a negative number. Small tests still pass, so it is easy to miss.",
          fix: "Use long long here too, so the whole value fits.",
        },
        suggestedReplacement: replaceOnLine(context, type, "long long"),
        confidence: 0.85,
      };
    },
  },
  {
    nodeTypes: ["condition_clause"],
    check(node, context) {
      const value = node.childForFieldName("value");
      if (value?.type !== "assignment_expression" || field(value, "operator") !== "=") return;
      if (node.parent?.type !== "if_statement") return;
      return {
        label: "Warning",
        shortReason: "This condition assigns a value. Use == to compare.",
        explanation: {
          why: "A single = stores the value in the variable. The if then only checks whether that value is 0, so it doesn't test what you wanted, and the variable has changed.",
          fix: "Use == to compare two values.",
        },
        suggestedReplacement: replaceOnLine(context, value.childForFieldName("operator")!, "=="),
        confidence: 0.85,
      };
    },
  },
  {
    nodeTypes: ["call_expression"],
    check(node) {
      const name = field(node, "function").replace("std::", "");
      const scans = ["count", "count_if", "find", "find_if", "accumulate", "max_element", "min_element"];
      if (!scans.includes(name) || !field(node, "arguments").includes(".begin()") || !isInLoop(node)) return;
      return {
        label: "Slow",
        shortReason: `${name} scans the container on every pass of the loop, which is slow for large inputs.`,
        explanation: {
          why: "A scan inside a loop costs items times passes. With 100,000 of each that is 10,000,000,000 steps.",
          fix: /^(count|find)$/.test(name) ? "Put the items in an unordered_set or unordered_map before the loop. Then every search takes one step." : "Work the result out once before the loop, or keep it up to date with each new item.",
        },
        confidence: 0.6,
        work: { at: [node], each: "size" },
      };
    },
  },
  {
    nodeTypes: ["function_definition"],
    check(node, { code, lines }) {
      const isMain = node.childForFieldName("declarator")?.childForFieldName("declarator")?.text === "main";
      const readsInLoop = node.descendantsOfType("identifier").some((n) => n.text === "cin" && isInLoop(n));
      if (!isMain || !readsInLoop || code.includes("sync_with_stdio")) return;

      const body = node.childForFieldName("body")!;
      const row = body.startPosition.row;
      // Skip main() { ... } on one line, where there is no room for a new line.
      if (body.endPosition.row === row) return;
      const newText = `${lines[row]}\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);`;
      return {
        label: "Slow",
        shortReason: "cin is slow on large inputs until it is untied from C's input functions.",
        explanation: {
          why: "By default, cin keeps itself in step with C's scanf and flushes the output before every read. With 100,000 numbers that can cost most of the time limit.",
          fix: "Put these two lines at the start of main: ios::sync_with_stdio(false); and cin.tie(nullptr); After that, don't mix cin with scanf.",
        },
        edits: [{ startLine: row + 1, endLine: row + 1, newText }],
        confidence: 0.7,
        work: { at: node.descendantsOfType("identifier").filter((n) => n !== null && n.text === "cin") as Node[], each: 10 },
      };
    },
  },
  {
    // while (x = 5), where the value is always the same
    nodeTypes: ["condition_clause"],
    check(node, context) {
      const value = node.childForFieldName("value");
      if (value?.type !== "assignment_expression" || operatorOf(value) !== "=" || node.parent?.type !== "while_statement") return;
      const right = value.childForFieldName("right")!;
      if (!/^(number_literal|true|false|char_literal)$/.test(right.type)) return;
      return {
        ...warning(`This condition stores ${right.text} instead of comparing, so it is always ${/^(0|false)$/.test(right.text) ? "false" : "true"}. Use ==.`, {
          why: `A single = stores the value. ${/^(0|false)$/.test(right.text) ? "The loop never runs." : "The loop never ends."}`,
          fix: "Use == to compare two values.",
        }, 0.95),
        suggestedReplacement: replaceOnLine(context, value.childForFieldName("operator")!, "=="),
      };
    },
  },
  {
    nodeTypes: ["call_expression"],
    check(node, context) {
      const { facts } = context;
      const call = callOf(node)!;
      if (call.name !== "scanf" && call.name !== "printf") return;
      const format = call.args[0];
      if (format?.type !== "string_literal") return;
      const marks = readMarks(format.text);
      const values = call.args.slice(1);
      if (!marks) return;
      if (marks.length !== values.length) {
        return warning(`The format has ${marks.length} ${marks.length === 1 ? "placeholder" : "placeholders"}, but there ${values.length === 1 ? "is 1 value" : `are ${values.length} values`}.`, {
          why: "printf and scanf match placeholders and values one by one. A missing value means a random one is used.",
          fix: `Write one placeholder such as %d for each value, in the same order. Here there are ${marks.length} and ${values.length}.`,
        }, 0.95);
      }
      for (const [i, value] of values.entries()) {
        const isPointer = value.type === "pointer_expression" && value.text.startsWith("&");
        const target = isPointer ? value.childForFieldName("argument") : value;
        if (call.name === "scanf" && !isPointer && value.type === "identifier" && facts.hasType(value.text, /^(int|long long|double|float|char|ll)$/, node)) {
          return bug(`scanf needs the address of ${value.text}. Write &${value.text}.`, {
            why: "Without &, scanf takes the number in the variable for a place in memory and writes there. That usually crashes.",
            fix: `Put & in front of the variable: &${value.text}`,
            edits: editNodes(context, [value, `&${value.text}`]),
          }, 0.95);
        }
        const problem = describeMismatch(marks[i]!, target, call.name === "scanf", facts);
        if (!problem) continue;
        return warning(problem.reason, {
          why: "The placeholder tells the function how to read the memory of the value. With the wrong one it uses the wrong bytes, and the result is nonsense.",
          fix: problem.fix,
          edits: problem.mark ? editNodes(context, [format, changeMark(format.text, i, problem.mark)]) : problem.value ? editNodes(context, [value, problem.value]) : undefined,
        }, 0.95);
      }
    },
  },
  {
    // cin >> a, b;
    nodeTypes: ["comma_expression"],
    check(node, context) {
      if (node.parent?.type !== "expression_statement" || !/^(std::)?(cin|cout)\s*(>>|<<)/.test(node.text)) return;
      const isInput = /^(std::)?cin/.test(node.text);
      const last = node.childForFieldName("right")!.text;
      const arrow = isInput ? ">>" : "<<";
      const isSimple = /^[\w\s:<>,]+$/.test(node.text);
      return warning(`The comma ends the ${isInput ? "input" : "output"}, so ${last} isn't ${isInput ? "read" : "printed"}. Use ${isInput ? ">>" : "<<"} between values.`, {
        why: `Everything after the comma is a separate step that does nothing. ${isInput ? `${last} keeps its old value.` : `${last} never appears on the screen.`}`,
        fix: `Write ${arrow} in front of every value.`,
        edits: isSimple ? editNodes(context, [node, node.text.replace(/\s*,\s*/g, ` ${arrow} `)]) : undefined,
      }, 0.95);
    },
  },
  {
    nodeTypes: ["binary_expression"],
    check(node, context) {
      const stream = field(node, "left").replace("std::", "");
      const operator = operatorOf(node);
      if ((stream === "cin" && operator === "<<") || (stream === "cout" && operator === ">>")) {
        const right = stream === "cin" ? ">>" : "<<";
        const operators: [Node | null, string][] = [];
        // In cin << a << b, each part contains the one before it.
        for (let part: Node | null = node; part?.type === "binary_expression" && operatorOf(part) === operator; part = part.parent) {
          operators.push([part.childForFieldName("operator"), right]);
        }
        return bug(`Doesn't compile. ${stream} needs ${stream === "cin" ? ">>" : "<<"}.`, {
          why: "The compiler refuses the whole file, so the program can't start at all.",
          fix: `The arrows show where the data goes: from cin into the variable (cin >> x), and from the value to cout (cout << x).`,
          edits: editNodes(context, ...operators),
        }, 0.95);
      }
    },
  },
  {
    nodeTypes: ["char_literal"],
    check(node, context) {
      const inner = node.text.slice(node.text.indexOf("'") + 1, -1);
      if (/^\\/.test(inner) || inner.length < 2 || !/^[\x20-\x7e]+$/.test(inner)) return;
      const isStoredAsChar = node.parent?.type === "init_declarator" && field(node.parent.parent!, "type") === "char";
      return warning(`Single quotes hold one character, so ${node.text} becomes a number. Use double quotes for text.`, {
        why: "C++ packs the letters into one big number, and that number is what gets printed or stored.",
        fix: isStoredAsChar ? "A char holds a single character. Use the type string and double quotes for more." : `Write the text in double quotes: "${inner}"`,
        edits: isStoredAsChar || inner.includes('"') ? undefined : editNodes(context, [node, `"${inner}"`]),
      }, 0.95);
    },
  },
  {
    nodeTypes: ["binary_expression"],
    check(node, context) {
      const { facts, codeHas } = context;
      const [left, right] = sidesOf(node) ?? [];
      if (!left || !right) return;
      const operator = operatorOf(node);
      if (operator === "+" && left.type === "string_literal" && facts.kindOf(right) === "int" && right.type === "identifier") {
        return warning(`In C++ this skips characters of the text and doesn't add ${right.text} to it. Use to_string(${right.text}).`, {
          why: "C++ moves the start of the text forward by that many characters, so part of the text is missing or random memory is printed.",
          fix: `Turn the number into text first: to_string(${right.text})`,
          edits: editNodes(context, [right, `${codeHas(/using\s+namespace\s+std\b/) ? "" : "std::"}to_string(${right.text})`]),
        }, 0.9);
      }
      const isChar = (side: Node) => side.type === "identifier" && facts.hasType(side.text, /^char$/, node);
      if (/^[=!]=$/.test(operator) && isChar(left) && right.type === "string_literal") {
        return bug(`Doesn't compile, because ${left.text} is one character and ${right.text} is text. Use single quotes.`, {
          why: "The compiler refuses the whole file, so the program can't start at all.",
          fix: right.text.length === 3 ? `Use single quotes for one character: '${right.text.slice(1, -1)}'` : `Compare with a single character in single quotes, or make ${left.text} a string.`,
          edits: /^"[^'\\]"$/.test(right.text) ? editNodes(context, [right, `'${right.text.slice(1, -1)}'`]) : undefined,
        }, 0.95);
      }
    },
  },
  {
    nodeTypes: ["call_expression"],
    check(node, { facts }) {
      const { name, args } = callOf(node)!;
      if (name !== "memset" || args.length !== 3 || !/^sizeof/.test(args[2]!.text)) return;
      const value = facts.evaluate(args[1])?.value;
      const isWide = args[0]!.type === "identifier" && facts.hasType(args[0]!.text, /^(int|long long|ll|double)\[\]$/, node);
      // Every byte is set, so only 0 and -1 come out as expected. 0x3f and similar make a big number on purpose.
      if (!isWide || value === undefined || value === 0 || value === -1 || /^0x/i.test(args[1]!.text) || value >= 60) return;
      return warning(`memset sets single bytes, so the items don't become ${value}. Use fill().`, {
        why: `An int has 4 bytes, and each of them becomes ${value}. Together they make a completely different number.`,
        fix: `Use fill, which sets whole items: fill(begin(${args[0]!.text}), end(${args[0]!.text}), ${value}); memset is only safe with 0 and -1.`,
      }, 0.95);
    },
  },
  {
    // cin >> n; getline(cin, s);
    nodeTypes: ["call_expression"],
    check(node, context) {
      const { name, args } = callOf(node)!;
      if (name !== "getline" || !/^(std::)?cin$/.test(args[0]?.text ?? "") || node.parent?.type !== "expression_statement") return;
      let before = previousStatement(node.parent);
      while (before && /^(declaration|expression_statement)$/.test(before.type) && !/\bcin\b/.test(before.text)) before = previousStatement(before);
      if (!before || !/^(std::)?cin\s*>>/.test(before.text) || /ws\s*;$/.test(before.text)) return;
      return warning("getline reads the rest of the line that cin >> left, which is usually empty. Call cin.ignore() first.", {
        why: "cin >> stops right before the end of the line. getline finds that end at once and returns empty text.",
        fix: "Skip the rest of the line with cin.ignore(); before getline.",
        edits: insertAbove(context, node.parent, `${field(node, "function").startsWith("std::") ? "std::" : ""}cin.ignore();`),
      }, 0.8);
    },
  },
  {
    nodeTypes: ["array_declarator"],
    check(node, { facts }) {
      if (!functionOf(node).parent || node.parent?.type === "array_declarator") return;
      let count = 1;
      let array: Node | null = node;
      for (; array?.type === "array_declarator"; array = array.childForFieldName("declarator")) {
        count *= facts.evaluate(array.childForFieldName("size"))?.value ?? 0;
      }
      let declaration = node.parent;
      while (declaration && declaration.type !== "declaration") declaration = declaration.parent;
      const bytes = count * (BYTES[declaration ? field(declaration, "type") : ""] ?? 0);
      if (bytes < 8 * 1024 * 1024 || /^static\b/.test(declaration?.text ?? "")) return;
      return warning(`This array takes ${Math.round(bytes / 1024 / 1024)} MB, too much for a local variable, so the program can crash. Use a vector or make it global.`, {
        why: "Local variables share a small part of the memory, often 1 to 8 MB. An array this large doesn't fit there.",
        fix: "Move the array above main, or use a vector, which keeps its items in the large part of the memory.",
      }, 0.9);
    },
  },
  {
    // Names from the standard library without the header or the namespace
    nodeTypes: ["identifier", "type_identifier"],
    check(node, context) {
      const { facts, codeHas } = context;
      const name = node.text;
      if (!STD_NAMES.has(name) || !codeHas(/\bmain\s*\(/) || codeHas(/^\s*#\s*include\s*"/m) || codeHas(/bits\/stdc\+\+/)) return;
      if (codeHas(/^\s*#\s*define/m) || facts.isDeclared(name, node) || isOwnName(name, node)) return;
      const isQualified = node.parent?.type === "qualified_identifier" || node.parent?.parent?.type === "qualified_identifier";
      const header = HEADERS[name];
      if (header && !codeHas(new RegExp(`#\\s*include\\s*<${header}>`)) && !(header === "iostream" && codeHas(/<(iomanip|fstream|sstream|istream|ostream)>/))) {
        // Other headers can bring containers along, so only a file that includes none of them is certain.
        if (header === "iostream" || !codeHas(/#\s*include\s*</)) {
          return bug(`Doesn't compile without #include <${header}> at the top.`, {
            why: `${name} comes from the standard library. The compiler only knows it after you include its header.`,
            fix: `Add #include <${header}> as the first line.`,
            edits: insertAtTop(context, `#include <${header}>`),
          }, 0.95);
        }
      }
      if (isQualified || codeHas(/using\s+namespace\s+std\b/) || codeHas(new RegExp(`using\\s+std::${name}\\b`))) return;
      if (/^(sort|swap|reverse|getline|to_string)$/.test(name)) return; // Found through its arguments.
      return bug(`Doesn't compile without std::. Add "using namespace std;" at the top, or write std::${name}.`, {
        why: `${name} lives in the namespace std. Without it, the compiler doesn't find the name.`,
        fix: "Add using namespace std; below the includes. In larger projects, write std:: before each name instead.",
        edits: useStd(context),
      }, 0.95);
    },
  },
  {
    // Calling a function that is only defined further down
    nodeTypes: ["call_expression"],
    check(node, { codeHas, nodes }) {
      const target = node.childForFieldName("function");
      if (codeHas(/^\s*#\s*include\s*"/m)) return;
      if (target?.type !== "identifier" || isInType(node)) return;
      const declarations = nodes("function_declarator").filter((d) => field(d, "declarator") === target.text);
      const first = declarations[0];
      if (!first || first.startIndex < node.startIndex || declarations.some(isInType)) return;
      return bug(`Doesn't compile, because ${target.text} is defined further down. Move it up, or declare it before this function.`, {
        why: "C++ reads the file from top to bottom, so it doesn't know the function yet at this point.",
        fix: `Move the whole function ${target.text} above this one. You can also write only its first line with a ; above this function.`,
      }, 0.9);
    },
  },
];

const isInType = (node: Node): boolean => {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (/^(class|struct|union)_specifier$|^template_declaration$/.test(parent.type)) return true;
  }
  return false;
};

/** True for a member such as point.set, or a name that the file defines itself. */
function isOwnName(name: string, node: Node): boolean {
  if (/^(field_expression|field_declaration|enumerator|namespace_identifier)$/.test(node.parent?.type ?? "")) return true;
  let root = node;
  while (root.parent) root = root.parent;
  return new RegExp(`\\b(struct|class|enum|using|typename)\\s+${name}\\b|\\b(int|void|bool|auto|double|long)\\s+${name}\\s*[(=;,[]`).test(root.text);
}

interface Mismatch {
  reason: string;
  fix: string;
  /** The right placeholder, or the right way to pass the value. */
  mark?: string;
  value?: string;
}

function describeMismatch(mark: string, value: Node | null, isInput: boolean, facts: Context["facts"]): Mismatch | undefined {
  if (value?.type !== "identifier") return;
  const name = value.text;
  const is = (type: RegExp) => facts.hasType(name, type, value);
  const use = (right: string, reason: string): Mismatch => ({ reason, mark: right, fix: `Use %${right} for ${name}.` });

  if (/^[diu]$/.test(mark) && is(/^(long long|ll|int64_t)$/)) return use("lld", `${name} is a long long, which needs %lld.`);
  if (/^(d|i|u|ld|lld)$/.test(mark) && is(/^(double|float)$/)) {
    const right = isInput && is(/^double$/) ? "lf" : "f";
    return use(right, `%${mark} is for whole numbers, but ${name} is a decimal. Use %${right}.`);
  }
  if (/^(f|lf|g|e)$/.test(mark) && is(/^(int|long long|ll)$/)) return use(is(/^int$/) ? "d" : "lld", `%${mark} is for decimals, but ${name} is a whole number.`);
  if (isInput && mark === "f" && is(/^double$/)) return use("lf", `scanf needs %lf to read a double. %f fills only half of ${name}.`);
  if (mark !== "s" || !is(/^string$/)) return;
  if (isInput) return { reason: `scanf can't fill a string. Use cin >> ${name}.`, fix: `Read it with cin >> ${name}; which makes room for the text by itself.` };
  return { reason: `%s can't print a string directly. Use ${name}.c_str().`, fix: `Pass the plain characters: ${name}.c_str(). Printing with cout << ${name} works too.`, value: `${name}.c_str()` };
}

/** Adds "using namespace std;" below the last #include. */
function useStd({ lines }: Context): LineEdit[] | undefined {
  const row = lines.map((line) => /^\s*#\s*include\b/.test(line)).lastIndexOf(true);
  return row < 0 ? undefined : [{ startLine: row + 1, endLine: row + 1, newText: `${lines[row]}\nusing namespace std;` }];
}
