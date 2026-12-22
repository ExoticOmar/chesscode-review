import type { Node } from "../parser";
import { bug, type Rule } from "../rule";
import { all, callOf, field, functionOf, mentions, rootName, unwrap } from "../syntax";

/** Taking something out of an empty container, or something that a container doesn't have. */

const TAKES = /^(pop|top|front|back|pop_back|pop_front|popleft|getFirst|getLast|removeFirst|removeLast|element|heappop|max|min)$/;

export const containerRules: Rule[] = [
  {
    nodeTypes: ["call_expression", "method_invocation", "call"],
    check(node, { facts }) {
      const call = callOf(node)!;
      if (!TAKES.test(call.name)) return;
      // Python writes heappop(heap) and max(items).
      const isFunction = /^(heappop|max|min)$/.test(call.name);
      const container = isFunction && facts.language === "python" ? (call.args.length === 1 ? call.args[0] : undefined) : call.object;
      if (container?.type === "list" && container.namedChildCount === 0) return bug(`${call.name}() needs at least one item, so this crashes.`, {
        why: "There is nothing to take or compare, so the program stops here.",
        fix: "Give it at least one item, or check that there are items before you call it.",
      }, 0.95);
      if (container?.type !== "identifier" || !facts.isStillEmpty(container.text, node)) return;
      const effect = facts.language === "cpp" ? "which can crash" : "so this crashes";
      const check = { cpp: `if (!${container.text}.empty()) { ... }`, java: `if (!${container.text}.isEmpty()) { ... }`, python: `if ${container.text}:` }[facts.language];
      return bug(`${container.text} is still empty here, ${effect}. Check that it has items first.`, {
        why: "There is nothing to take out. This often happens when the items are added too late, or to another variable.",
        fix: `Add items before this line. If it can be empty, check first: ${check}`,
      }, 0.9);
    },
  },
  {
    // A Python dictionary without the key
    nodeTypes: ["subscript"],
    check(node, { facts }) {
      const [value, key] = [node.childForFieldName("value"), node.childForFieldName("subscript")];
      if (facts.language !== "python" || value?.type !== "identifier" || !/^(string|integer)$/.test(key?.type ?? "") || isTarget(node)) return;
      const stored = facts.lastValue(value.text, node);
      if (stored?.type !== "dictionary" || !facts.isUntouched(value.text, stored, node)) return;
      const keys = stored.namedChildren.map((pair) => (pair?.type === "pair" ? pair.childForFieldName("key") : null));
      if (/^\w/.test(key!.text) && key!.type === "string") return;
      if (keys.some((k) => k?.type !== "string" && k?.type !== "integer")) return;
      const plain = (text: string) => text.replace(/^['"]|['"]$/g, "");
      if (keys.some((k) => plain(k!.text) === plain(key!.text))) return;
      return bug(`${value.text} has no key ${key!.text}, so this crashes. Use ${value.text}.get(${key!.text}) if it can be missing.`, {
        why: "Python stops the program with a KeyError when it can't find the key.",
        fix: `Check the spelling of the key. If it can be missing, write ${value.text}.get(${key!.text}, 0), which gives 0 in that case.`,
      }, 0.95);
    },
  },
  {
    // Changing a tuple or a piece of text
    nodeTypes: ["subscript"],
    check(node, { facts }) {
      const name = field(node, "value");
      if (facts.language !== "python" || !isTarget(node) || node.childForFieldName("value")?.type !== "identifier") return;
      const stored = facts.lastValue(name, node);
      const isText = stored?.type === "string" || facts.kindOf(node.childForFieldName("value")) === "text";
      if (stored?.type !== "tuple" && !isText) return;
      return bug(`${name} is ${isText ? "text" : "a tuple"}, which can't be changed, so this crashes. Turn it into a list first: list(${name}).`, {
        why: `Python never changes ${isText ? "a piece of text" : "a tuple"} in place. It stops the program instead.`,
        fix: `Make a list, change that, and turn it back at the end: ${isText ? `letters = list(${name}), then "".join(letters)` : `items = list(${name}), then tuple(items)`}`,
      }, 0.95);
    },
  },
  {
    nodeTypes: ["subscript_expression", "subscript", "method_invocation"],
    check(node, { facts }) {
      const call = node.type === "method_invocation" ? callOf(node) : undefined;
      if (call && !/^(charAt|substring)$/.test(call.name)) return;
      const text = call ? call.object : (node.childForFieldName("argument") ?? node.childForFieldName("value"));
      const index = call ? call.args[0] : (node.childForFieldName("indices")?.namedChild(0) ?? node.childForFieldName("subscript"));
      const at = facts.evaluate(index)?.value;
      const stored = text?.type === "identifier" ? unwrap(facts.lastValue(text.text, node)) : undefined;
      if (at === undefined || !stored || !/^(string|string_literal)$/.test(stored.type) || /[\\{]|^\w/.test(stored.text)) return;
      const length = stored.text.length - 2;
      const isUntouched = !new RegExp(`(?<!\\w)${text!.text}\\s*(\\.(append|push_back|insert|resize)|\\+=)`).test(functionOf(node).text);
      if (!isUntouched || at < length + (facts.language === "cpp" || call?.name === "substring" ? 1 : 0)) return;
      return bug(`Goes past the end of ${text!.text}, which has ${length} characters. The last index is ${length - 1}.`, {
        why: facts.language === "cpp" ? "C++ doesn't check this. The program can crash, or quietly use a random character." : "The program stops here with an error.",
        fix: `Counting starts at 0, so use an index from 0 to ${length - 1}.`,
      }, 0.95);
    },
  },
  {
    // int* p = new int; delete p; *p
    nodeTypes: ["delete_expression"],
    check(node) {
      const name = rootName(node.namedChild(0));
      const statement = node.parent;
      if (node.namedChild(0)?.type !== "identifier" || statement?.type !== "expression_statement") return;
      for (let next = statement.nextNamedSibling; next; next = next.nextNamedSibling) {
        if (!mentions(next, name)) continue;
        const use = all(next, "identifier").find((n) => n.text === name);
        const isRead = use && (use.parent?.type === "pointer_expression" || use.parent?.type === "field_expression" || use.parent?.type === "subscript_expression");
        const isAgain = next.text.startsWith("delete") && use?.parent?.type === "delete_expression";
        if (!isRead && !isAgain) return;
        return bug(`Line ${next.startPosition.row + 1} uses ${name} after its memory is freed here.`, {
          why: "After delete, that memory can hold anything. The program can crash or show a random value.",
          fix: `Move the delete below the last line that uses ${name}, and delete it only once.`,
        }, 0.95);
      }
    },
  },
];

const isTarget = (node: Node) =>
  /^(assignment|augmented_assignment|delete_statement)$/.test(node.parent?.type ?? "") && (node.parent!.childForFieldName("left") ?? node).id === node.id;

