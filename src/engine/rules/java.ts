import type { Node } from "../parser";
import { bug, editNodes, insertAbove, insertAtTop, replaceOnLine, warning, type Context, type Rule } from "../rule";
import { all, callOf, field, functionOf, isInLoop, operatorOf, previousStatement, sidesOf, unwrap } from "../syntax";
import { changeMark, readMarks } from "./formats";
import { findIntProduct, isNarrowed, PRODUCT_REASON } from "./wide";

/** Mistakes that only Java has. */

const LONG = /^long(\[\])*$/;
const UTIL = /^(Scanner|ArrayList|List|LinkedList|Map|HashMap|TreeMap|LinkedHashMap|Set|HashSet|TreeSet|Queue|Deque|ArrayDeque|PriorityQueue|Stack|Arrays|Collections|StringTokenizer|Iterator|Random)$/;
const IO = /^(BufferedReader|InputStreamReader|PrintWriter|IOException|BufferedWriter|OutputStreamWriter|StreamTokenizer)$/;
const TEXT_METHODS = /^(toUpperCase|toLowerCase|trim|strip|replace|replaceAll|concat|substring)$/;

export const javaRules: Rule[] = [
  {
    nodeTypes: ["variable_declarator"],
    check(node, context) {
      const product = findIntProduct(node, context, LONG);
      if (!product) return;
      return {
        label: "Warning",
        shortReason: PRODUCT_REASON,
        explanation: {
          why: "A number that doesn't fit wraps around and turns into a wrong one, often a negative number. Small tests still pass, so it is easy to miss.",
          fix: "Make the first number wider, so the whole multiplication happens in 64 bits: put 1L * in front of it.",
        },
        suggestedReplacement: replaceOnLine(context, product, `1L * ${product.text}`),
        confidence: 0.65,
      };
    },
  },
  {
    nodeTypes: ["assignment_expression"],
    check(node, { facts }) {
      const isAppend = field(node, "operator") === "+=" && facts.hasType(field(node, "left"), /^String$/, node);
      if (!isAppend || !isInLoop(node)) return;
      return {
        label: "Slow",
        shortReason: "Copies the whole string on every pass of the loop. StringBuilder.append() doesn't.",
        explanation: {
          why: "A String can't grow, so every += builds a new one and copies all the old letters. Twice the length takes four times as long.",
          fix: `Create a StringBuilder before the loop, call append(...) on it inside the loop, and store builder.toString() in ${field(node, "left")} after the loop.`,
        },
        complexityImpact: "O(n²) → O(n) in total",
        confidence: 0.85,
        work: { at: [node], each: "size" },
      };
    },
  },
  {
    nodeTypes: ["binary_expression"],
    check(node, context) {
      const operator = field(node, "operator");
      const [left, right] = [field(node, "left"), field(node, "right")];
      const isBoxed = (name: string) => context.facts.hasType(name, /^(Integer|Long)$/, node);
      if (!["==", "!="].includes(operator) || !isBoxed(left) || !isBoxed(right)) return;
      return {
        label: "Warning",
        shortReason: "Compares two boxed numbers as objects, which fails for values above 127. Use equals().",
        explanation: {
          why: "An Integer is an object, and == asks whether both are the same object. Java reuses objects only from -128 to 127, so small tests pass and larger numbers fail.",
          fix: `Compare the values: ${left}.equals(${right})`,
        },
        suggestedReplacement: replaceOnLine(context, node, `${operator === "!=" ? "!" : ""}${left}.equals(${right})`),
        confidence: 0.95,
      };
    },
  },
  {
    nodeTypes: ["object_creation_expression"],
    check(node, { root }) {
      if (field(node, "type") !== "Scanner") return;
      return {
        label: "Slow",
        shortReason: "Scanner is slow on large inputs. BufferedReader or StreamTokenizer is much faster.",
        explanation: {
          why: "Scanner checks every piece of text with patterns. With 100,000 numbers that can cost most of the time limit.",
          fix: "Create new BufferedReader(new InputStreamReader(System.in)), read a line with readLine(), and split it with a StringTokenizer. For small inputs, Scanner is fine.",
        },
        confidence: 0.7,
        work: { at: all(root, "method_invocation").filter((call) => /^next/.test(field(call, "name"))), each: 50 },
      };
    },
  },
  {
    nodeTypes: ["variable_declarator"],
    check(node, context) {
      if (!isNarrowed(node, context, LONG)) return;
      const type = node.parent!.childForFieldName("type")!;
      return {
        label: "Bug",
        shortReason: "Does not compile, because a long can't be stored in an int without a cast.",
        explanation: {
          why: "An int is too small for every long, so Java doesn't do this on its own.",
          fix: "Use long here too, so the whole value fits.",
        },
        suggestedReplacement: replaceOnLine(context, type, "long"),
        confidence: 0.9,
      };
    },
  },
  {
    nodeTypes: ["binary_expression"],
    check(node, context) {
      const operator = field(node, "operator");
      const left = node.childForFieldName("left")!;
      const right = node.childForFieldName("right")!;
      if (!["==", "!="].includes(operator) || right.type !== "string_literal") return;
      const isSimple = left.type === "identifier" && !node.text.includes("\n");
      const equals = `${operator === "!=" ? "!" : ""}${left.text}.equals(${right.text})`;
      return {
        label: "Warning",
        shortReason: "This compares String objects, not their text. Use equals().",
        explanation: {
          why: "== asks whether both are the same object in memory. Two Strings with the same letters are often different objects, so the check fails for text that a person typed in.",
          fix: `Compare the letters: ${isSimple ? equals : "first.equals(second)"}`,
        },
        ...(isSimple && { suggestedReplacement: replaceOnLine(context, node, equals) }),
        confidence: 0.95,
      };
    },
  },
  {
    nodeTypes: ["method_invocation"],
    check(node) {
      if (!isInLoop(node)) return;
      const call = `${field(node, "object")}.${field(node, "name")}`;
      if (call === "System.out.println") {
        return {
          label: "Slow",
          shortReason: "System.out.println is slow in a loop. Collect the output and print it once.",
          explanation: {
            why: "Every call sends its line away separately, which takes much longer than building the text. With 100,000 lines it can cost most of the time limit.",
            fix: "Create a StringBuilder before the loop, append each line and a '\\n' to it, and print it once after the loop. For a few lines, println is fine.",
          },
          confidence: 0.7,
          work: { at: [node], each: 500 },
        };
      }
      if (call === "Arrays.stream") {
        return {
          label: "Slow",
          shortReason: "Scans the array on every pass of the loop, which is slow for large inputs.",
          explanation: {
            why: "A scan inside a loop costs items times passes. With 100,000 of each that is 10,000,000,000 steps.",
            fix: "Work the result out once before the loop and store it in a variable.",
          },
          confidence: 0.6,
          work: { at: [node], each: "size" },
        };
      }
    },
  },
  {
    nodeTypes: ["binary_expression"],
    check(node, context) {
      const [left, right] = sidesOf(node) ?? [];
      const operator = operatorOf(node);
      const isText = (side: Node | undefined) => side?.type === "identifier" && context.facts.hasType(side.text, /^String$/, node);
      if (!/^[=!]=$/.test(operator) || !isText(left) || !isText(right)) return;
      const equals = `${operator === "!=" ? "!" : ""}${left!.text}.equals(${right!.text})`;
      return warning("This compares String objects, not their text. Use equals().", {
        why: "== asks whether both are the same object in memory. Two Strings with the same letters are often different objects, so the check fails.",
        fix: `Compare the letters: ${equals}`,
        edits: editNodes(context, [node, equals]),
      }, 0.95);
    },
  },
  {
    nodeTypes: ["expression_statement"],
    check(node, context) {
      const { facts } = context;
      const call = callOf(node.namedChild(0)!);
      if (!call || call.object?.type !== "identifier" || !TEXT_METHODS.test(call.name)) return;
      const name = call.object.text;
      if (!facts.hasType(name, /^String$/, node)) return;
      return warning(`${call.name}() doesn't change ${name}. It returns a new String, so store it: ${name} = ${node.text}`, {
        why: `A String never changes. The new text is thrown away here, and ${name} stays as it was.`,
        fix: `Store the result in the variable: ${name} = ${node.text}`,
        edits: editNodes(context, [node, `${name} = ${node.text}`]),
      }, 0.95);
    },
  },
  {
    nodeTypes: ["if_statement", "while_statement"],
    check(node, context) {
      const condition = unwrap(node.childForFieldName("condition"));
      if (condition?.type !== "assignment_expression" || operatorOf(condition) !== "=") return;
      const isBoolean = context.facts.hasType(field(condition, "left"), /^boolean$/, node);
      const operator = condition.children.find((child) => child?.type === "=");
      const answer = {
        why: isBoolean ? "A single = stores the value in the variable. The check then always goes the same way, and the variable has changed." : "A single = stores a value. The result isn't true or false, which is what a condition needs.",
        fix: "Use == to compare two values.",
      };
      const reason = isBoolean ? "This condition assigns a value. Use == to compare." : "Doesn't compile, because = stores a value. Use == to compare.";
      return {
        ...(isBoolean ? warning(reason, answer) : bug(reason, answer, 0.95)),
        ...(operator && { suggestedReplacement: replaceOnLine(context, operator, "==") }),
      };
    },
  },
  {
    nodeTypes: ["decimal_integer_literal"],
    check(node, context) {
      const value = Number(node.text.replace(/_/g, ""));
      if (/l$/i.test(node.text) || value < 2 ** 31 || (value === 2 ** 31 && node.parent?.type === "unary_expression")) return;
      return bug(`Doesn't compile, because the number is too large for an int. Write ${node.text}L.`, {
        why: "The compiler refuses the whole file, so the program can't start at all.",
        fix: `Write an L after the number, which makes it a long, and store it in a long: ${node.text}L`,
        edits: editNodes(context, [node, `${node.text}L`]),
      }, 0.95);
    },
  },
  {
    nodeTypes: ["local_variable_declaration", "field_declaration"],
    check(node, context) {
      const value = node.childForFieldName("declarator")?.childForFieldName("value");
      if (field(node, "type") !== "float" || value?.type !== "decimal_floating_point_literal" || /f$/i.test(value.text)) return;
      return bug(`Doesn't compile, because ${value.text} is a double. Write ${value.text.replace(/d$/i, "")}f, or use double.`, {
        why: "A double is more exact than a float, so Java doesn't make it smaller on its own.",
        fix: "Write f after the number. Using double for the variable is usually better, because it is more exact.",
        edits: editNodes(context, [value, `${value.text.replace(/d$/i, "")}f`]),
      }, 0.95);
    },
  },
  {
    nodeTypes: ["type_identifier"],
    check(node, context) {
      const { codeHas } = context;
      if (node.text === "string" && !codeHas(/\b(class|enum|interface|record)\s+string\b|<string\b/)) {
        return bug("Doesn't compile. Java writes this type with a capital letter: String.", {
          why: "The compiler refuses the whole file, so the program can't start at all.",
          fix: "Write String with a capital S.",
          edits: editNodes(context, [node, "String"]),
        }, 0.95);
      }
      const library = UTIL.test(node.text) ? "java.util" : IO.test(node.text) ? "java.io" : "";
      if (library) return checkImport(node, node.text, library, context);
    },
  },
  {
    nodeTypes: ["method_invocation"],
    check(node, context) {
      const { facts } = context;
      const call = callOf(node)!;
      if (call.object?.type === "identifier" && /^(Arrays|Collections)$/.test(call.object.text)) {
        return checkImport(node, call.object.text, "java.util", context);
      }
      // int[] a; a.length()
      if (call.name === "length" && call.object?.type === "identifier" && facts.hasType(call.object.text, /\[\]$/, node)) {
        return bug(`Doesn't compile. An array has no brackets here: ${call.object.text}.length.`, {
          why: "The compiler refuses the whole file, so the program can't start at all.",
          fix: "An array knows its length as a value, so leave out the brackets. Only a String uses length().",
          edits: editNodes(context, [node, `${call.object.text}.length`]),
        }, 0.95);
      }
    },
  },
  {
    nodeTypes: ["field_access"],
    check(node, context) {
      const { facts } = context;
      const object = node.childForFieldName("object");
      if (field(node, "field") !== "length" || object?.type !== "identifier") return;
      if (facts.hasType(object.text, /^String$/, node)) return bug(`Doesn't compile. A String needs brackets: ${object.text}.length().`, {
        why: "The compiler refuses the whole file, so the program can't start at all.",
        fix: "For a String, length() is a method, so add the brackets. Only an array uses length without them.",
        edits: editNodes(context, [node, `${object.text}.length()`]),
      }, 0.95);
      if (facts.hasType(object.text, /^(Array|Linked)?List<|^List</, node)) return bug(`Doesn't compile. A list uses ${object.text}.size().`, {
        why: "The compiler refuses the whole file, so the program can't start at all.",
        fix: "A list tells you how many items it has with size().",
        edits: editNodes(context, [node, `${object.text}.size()`]),
      }, 0.95);
    },
  },
  {
    // main() using something that belongs to an object
    nodeTypes: ["method_invocation", "identifier"],
    check(node, context) {
      const { facts } = context;
      const isCall = node.type === "method_invocation";
      if (isCall ? node.childForFieldName("object") : isNameOnly(node) || facts.isLocal(node.text, node)) return;
      const name = isCall ? field(node, "name") : node.text;
      const method = functionOf(node);
      if (method.type !== "method_declaration" || !isStatic(method)) return;
      const members = method.parent!.namedChildren.filter((member) =>
        isCall
          ? member?.type === "method_declaration" && field(member, "name") === name
          : member?.type === "field_declaration" && member.childrenForFieldName("declarator").some((d) => field(d!, "name") === name),
      );
      if (members.length === 0 || members.some((member) => isStatic(member!)) || method.parent!.type !== "class_body") return;
      const type = members.length === 1 ? members[0]!.childForFieldName("type") : undefined;
      return bug(`Doesn't compile, because ${field(method, "name")} is static and ${name} isn't. Add static to ${name}.`, {
        why: `A static method belongs to the class, not to an object. It can't use something that every object has for itself.`,
        fix: `Write static before the type of ${name}. If each object should have its own ${name}, create an object first and use it through that.`,
        edits: type ? editNodes(context, [type, `static ${type.text}`]) : undefined,
      }, 0.9);
    },
  },
  {
    // nextInt() and then nextLine()
    nodeTypes: ["method_invocation"],
    check(node, context) {
      const call = callOf(node)!;
      if (call.name !== "nextLine" || !call.object || !/^(variable_declarator|assignment_expression)$/.test(node.parent?.type ?? "")) return;
      let statement: Node | null = node.parent;
      while (statement && !/(_declaration|_statement)$/.test(statement.type)) statement = statement.parent;
      let before = statement && previousStatement(statement);
      while (before && /^(local_variable_declaration|expression_statement)$/.test(before.type) && !before.text.includes(`${call.object.text}.next`)) before = previousStatement(before);
      if (!before || !/^(local_variable_declaration|expression_statement)$/.test(before.type)) return;
      if (!new RegExp(`${call.object.text}\\.next(Int|Long|Double|Float|Boolean)?\\(\\);$`).test(before.text)) return;
      const reader = `${call.object.text}.nextLine();`;
      return warning(`This reads the rest of the previous line, which is usually empty. Call ${call.object.text}.nextLine() once before it.`, {
        why: `${/next\w*/.exec(before.text)?.[0]}() stops right before the end of the line. nextLine() finds that end at once and returns empty text.`,
        fix: `Skip the rest of the line first with an extra ${reader}`,
        edits: insertAbove(context, statement, reader),
      }, 0.8);
    },
  },
  {
    nodeTypes: ["method_invocation"],
    check(node, context) {
      const { facts } = context;
      const call = callOf(node)!;
      const format = call.args[0];
      if (!/^(printf|format)$/.test(call.name) || format?.type !== "string_literal") return;
      const marks = readMarks(format.text.replace(/%n/g, "%%")) ?? [];
      const values = call.args.slice(1);
      if (/%\d+\$/.test(format.text)) return;
      if (values.length > 0 && values.length < marks.length) return bug(`Crashes, because the format needs ${marks.length} values and gets ${values.length}.`, {
        why: "Java stops the program when a placeholder has no value to show.",
        fix: "Pass one value for each placeholder such as %d, in the same order, or remove the extra placeholders.",
      }, 0.95);
      for (const [i, value] of values.entries()) {
        const kind = facts.kindOf(value);
        const mark = marks[i];
        if (mark === "d" && kind === "float") return bug(`Crashes, because %d is for whole numbers and ${value.text} is a decimal. Use %f.`, {
          why: "Java checks that the placeholder fits the value, and stops the program if it doesn't.",
          fix: "Use %f for a decimal, or %.2f to show two decimals.",
          edits: editNodes(context, [format, changeMark(format.text, i, "f")]),
        }, 0.9);
        if (mark === "f" && kind === "int") return bug(`Crashes, because %f is for decimals and ${value.text} is a whole number. Use %d.`, {
          why: "Java checks that the placeholder fits the value, and stops the program if it doesn't.",
          fix: "Use %d for a whole number.",
          edits: editNodes(context, [format, changeMark(format.text, i, "d")]),
        }, 0.9);
      }
    },
  },
];

const isStatic = (member: Node) => /^[^({=]*\bstatic\b/.test(member.text.replace(/@\w+(\([^)]*\))?/g, ""));

/** True for identifiers that name something, instead of using a variable. */
function isNameOnly(node: Node): boolean {
  const parent = node.parent;
  if (!parent) return true;
  if (parent.childForFieldName("name")?.id === node.id || /^(labeled_statement|break_statement|continue_statement|scoped_identifier|lambda_expression|inferred_parameters|element_value_pair)$/.test(parent.type)) return true;
  if (/^(field_access|method_invocation)$/.test(parent.type)) return parent.childForFieldName("object")?.id !== node.id && parent.type === "field_access";
  return false;
}

function checkImport(node: Node, name: string, library: string, context: Context) {
  const { codeHas } = context;
  if (!codeHas(/\bstatic\s+(public\s+)?void\s+main\b|\bvoid\s+main\s*\(/) || codeHas(/^\s*package\s/m)) return;
  if (codeHas(new RegExp(`import\\s+${library.replace(".", "\\.")}\\.(\\*|${name})\\s*;|\\b(class|interface|enum|record)\\s+${name}\\b`))) return;
  if (codeHas(new RegExp(`import\\s+[\\w.]+\\.${name}\\s*;`)) || node.parent?.type === "scoped_type_identifier") return;
  return bug(`Doesn't compile without "import ${library}.${name};" at the top.`, {
    why: `${name} belongs to the package ${library}. Java only finds it after you import it.`,
    fix: `Add import ${library}.${name}; as the first line.`,
    edits: insertAtTop(context, `import ${library}.${name};`),
  }, 0.95);
}
