import type { Node } from "../parser";
import type { LineEdit } from "../../../shared/schema";
import { bug, editNodes, insertAbove, insertAtTop, warning, type Context, type Rule } from "../rule";
import { all, callOf, field, functionOf, isInLoop, mentions, nextStatement, operatorOf, sidesOf, statementsOf, unwrap } from "../syntax";

/** Mistakes that only Python has. */

const LIST_CHANGES = /^(append|extend|insert|remove|reverse|clear)$/;

export const pythonRules: Rule[] = [
  {
    nodeTypes: ["comparison_operator"],
    check(node, context) {
      const { facts } = context;
      const list = /^[^=<>]+ in (\w+)$/.exec(node.text)?.[1];
      if (!list || !facts.hasType(list, /^list$/, node) || !isInLoop(node)) return;
      // Text and numbers can go into a set. For anything else it isn't certain.
      const isHashable = facts.kindOf(sidesOf(node)?.[0]) !== undefined;
      const loop = outermostLoop(node);
      const isFixed = isHashable && context.countWord(`${list}_set`) === 0 && !new RegExp(`(?<!\\w)${list}(\\.|\\[[^\\]]*\\]\\s*=[^=]|\\s*[-+*]?=[^=])`).test(loop.text);
      const above = isFixed ? insertAbove(context, loop, `${list}_set = set(${list})`) : undefined;
      const search = editNodes(context, [sidesOf(node)?.[1], `${list}_set`]);
      return {
        label: "Slow",
        shortReason: `Searches the list ${list} from the start on every pass of the loop. A set finds it at once.`,
        explanation: {
          why: "A search inside a loop costs items times passes. With 100,000 of each that is 10,000,000,000 steps, far more than Python can do in time.",
          fix: `Make a set before the loop, seen = set(${list}), and search in that. If the list grows in the loop, add each item to the set too.`,
        },
        ...(above && search && node.startPosition.row !== loop.startPosition.row && { edits: [...above, ...search] }),
        complexityImpact: "O(n) → O(1) per search",
        confidence: 0.75,
        work: { at: [node], each: "size" },
      };
    },
  },
  {
    nodeTypes: ["call"],
    check(node, context) {
      const { lines, codeHas } = context;
      if (!isInLoop(node)) return;
      const name = field(node, "function");
      const args = field(node, "arguments");

      if (/\.pop$/.test(name) && args === "(0)") {
        const queue = useDeque(node, name.slice(0, -4), context);
        return {
          label: "Slow",
          shortReason: "pop(0) shifts the whole list each time. deque.popleft() doesn't.",
          explanation: {
            why: "Every item behind the first one has to move one place forward. With 100,000 items that is 100,000 moves for each pop.",
            fix: `Use a queue: from collections import deque, then q = deque(${name.slice(0, -4)}) and q.popleft().`,
          },
          ...(queue && { edits: queue }),
          complexityImpact: "O(n) → O(1) per pop",
          confidence: 0.85,
          work: { at: [node], each: "size" },
        };
      }
      if (/\.insert$/.test(name) && /^\(0\s*,/.test(args)) {
        return {
          label: "Slow",
          shortReason: "insert(0, ...) shifts the whole list each time. deque.appendleft() doesn't.",
          explanation: {
            why: "Every item has to move one place back to make room. With 100,000 items that is 100,000 moves for each insert.",
            fix: `Use a queue: from collections import deque, then q = deque(${name.slice(0, -7)}) and q.appendleft(...). You can also append and reverse the list once at the end.`,
          },
          complexityImpact: "O(n) → O(1) per insert",
          confidence: 0.85,
          work: { at: [node], each: "size" },
        };
      }
      if (["sum", "max", "min"].includes(name) && node.childForFieldName("arguments")?.type === "generator_expression") {
        return {
          label: "Slow",
          shortReason: `${name}() goes through the whole sequence on every pass of the loop.`,
          explanation: {
            why: "A scan inside a loop costs items times passes. With 10,000 of each that is 100,000,000 steps, which takes Python many seconds.",
            fix: "Keep the result up to date with each new item, or work it out once before the loop. For sums of ranges, prepare running totals first.",
          },
          confidence: 0.55,
          work: { at: [node], each: "size" },
        };
      }
      if (name === "input" && !codeHas(/^input\s*=/m)) {
        const fastInput = 'import sys\ninput = lambda: sys.stdin.readline().rstrip("\\n")';
        return {
          label: "Slow",
          shortReason: "The built-in input() is slow when it is called many times.",
          explanation: {
            why: "input() does extra work for the keyboard on every call. With 100,000 lines that can cost seconds.",
            fix: "Read lines with sys.stdin.readline() instead. These two lines at the top do that and let you keep writing input().",
          },
          edits: [{ startLine: 1, endLine: 1, newText: `${fastInput}\n${lines[0]}` }],
          confidence: 0.65,
          work: { at: [node], each: 10 },
        };
      }
    },
  },
  {
    nodeTypes: ["default_parameter"],
    check(node, context) {
      const value = node.childForFieldName("value");
      if (!value || !["list", "dictionary", "set"].includes(value.type)) return;
      // It is a problem only if the function changes the value or hands it out.
      const name = field(node, "name");
      const isShared = new RegExp(`(?<![\\w.])${name}(\\.(append|extend|insert|pop|remove|clear|add|update|setdefault)\\(|\\[[^\\]]*\\]\\s*[-+*/|&]*=[^=]|\\s*[-+*/|&]=)|return ${name}\\s*$`, "m");
      if (!isShared.test(functionOf(node).text)) return;
      const fn = functionOf(node);
      const first = statementsOf(fn.childForFieldName("body") ?? fn)[0];
      const above = first && first.startPosition.row > node.startPosition.row && !/^["']/.test(first.text) ? insertAbove(context, first, `if ${name} is None: ${name} = ${value.text}`) : undefined;
      const inHeader = editNodes(context, [value, "None"]);
      return warning("This default value is shared between calls, so changes to it carry over.", {
        why: `Python creates the default once, when it reads the function. The second call starts with whatever the first call left in ${name}.`,
        fix: `Use ${name}=None, and start the function with: if ${name} is None: ${name} = ${value.text}`,
        edits: above && inHeader ? [...inHeader, ...above] : undefined,
      }, 0.85);
    },
  },
  {
    // Text and numbers in one calculation or comparison
    nodeTypes: ["binary_operator", "comparison_operator", "augmented_assignment"],
    check(node, context) {
      const { facts } = context;
      const sides = sidesOf(node);
      if (!sides) return;
      const [left, right] = sides.map((side) => ({ text: side.text, kind: facts.kindOf(side), isInput: isInput(side, facts) }));
      const text = [left!, right!].find((side) => side.kind === "text" || side.isInput);
      const number = [left!, right!].find((side) => side !== text && (side.kind === "int" || side.kind === "float") && !side.isInput);
      if (!text || !number) return;
      const operator = operatorOf(node).replace(/=$/, node.type === "augmented_assignment" ? "" : "=");
      const name = /^\w+$/.test(text.text) ? text.text : "n";
      const convert = `Turn the text into a number where you read it: ${name} = int(input()). Use float(input()) for decimals.`;
      const [textSide, numberSide] = text === left ? sides : [sides[1], sides[0]];
      const fix = text.isInput ? `input() gives text, so convert it first: int(${text.text}).` : operator === "+" ? `Use str(${number.text}).` : `Use int(${text.text}).`;

      if (operator === "+") return bug(`Crashes, because it adds text and a number. ${fix}`, {
        why: "Python can add two numbers or join two texts, but not mix them. It stops the program with a TypeError.",
        fix: text.isInput ? convert : `To join them as text, turn the number into text: str(${number.text})`,
        edits: text.isInput ? undefined : editNodes(context, [numberSide, `str(${number.text})`]),
      }, 0.95);
      if (/^(<|>|<=|>=)$/.test(operator)) return bug(`Crashes, because it compares text with a number. ${fix}`, {
        why: "Python can't say whether a word is larger than a number. It stops the program with a TypeError.",
        fix: text.isInput ? convert : `Turn the text into a number first: int(${textSide.text})`,
      }, 0.95);
      if (!text.isInput) return;
      if (/^[=!]=$/.test(operator)) return warning(`${text.text} is text, so it never equals the number ${number.text}. ${fix}`, {
        why: `"5" and 5 are different things for Python, so this check fails even when the person types the right number.`,
        fix: convert,
      }, 0.95);
      if (operator === "*") return warning(`This repeats the text ${number.text} times. ${fix}`, {
        why: `"4" * 3 gives "444" and not 12.`,
        fix: convert,
      }, 0.9);
      if (/^(-|\/|\/\/|\*\*)$/.test(operator)) return bug(`Crashes, because it calculates with text. ${fix}`, {
        why: "Python can't subtract, divide or raise text to a power. It stops the program with a TypeError.",
        fix: convert,
      }, 0.95);
    },
  },
  {
    // numbers + 1, and [0] * (n / 2)
    nodeTypes: ["binary_operator"],
    check(node, context) {
      const { facts } = context;
      const [left, right] = (sidesOf(node) ?? []).map((side) => unwrap(side)!);
      if (!left || !right) return;
      const isList = left.type === "list" || (left.type === "identifier" && (facts.hasType(left.text, /^list$/, node) || facts.lastValue(left.text, node)?.type === "list"));
      const kind = facts.kindOf(right);
      if (isList && operatorOf(node) === "+" && kind) return bug(`Crashes, because it adds ${kind === "text" ? "text" : "a number"} to a list. Use append().`, {
        why: "Only another list can be added to a list. Python stops the program with a TypeError.",
        fix: `Put the new item in brackets, which makes it a list too. To change the list itself, use ${left.type === "identifier" ? left.text : "items"}.append(...) on its own line.`,
        edits: editNodes(context, [right, `[${right.text}]`]),
      }, 0.95);
      const isDecimal = kind === "float" || (right.type === "binary_operator" && operatorOf(right) === "/");
      if (operatorOf(node) === "*" && (left.type === "list" || left.type === "string") && isDecimal) {
        return bug("Crashes, because a list can only be repeated a whole number of times. Use // instead of /.", {
          why: "In Python, / always gives a decimal, even for 10 / 2. A list can't be repeated 5.0 times.",
          fix: "Divide with //, which gives a whole number.",
          edits: right.type === "binary_operator" && operatorOf(right) === "/" ? editNodes(context, [right.childForFieldName("operator"), "//"]) : undefined,
        }, 0.95);
      }
      // a = input(), b = input(), a + b
      if (operatorOf(node) === "+" && isInput(left, facts) && isInput(right, facts) && [left, right].every((s) => /^([a-z]\d?|num\w*|number\w*|int\w*|val\w*)$/.test(s.text))) {
        return warning(`input() gives text, so this puts the two texts together: "2" + "3" is "23". Use int(${left.text}) + int(${right.text}) to add numbers.`, {
          why: "The answer looks like a number, but it is wrong: the digits are only written next to each other.",
          fix: `Turn each text into a number where you read it: ${left.type === "identifier" ? left.text : "n"} = int(input())`,
        }, 0.75);
      }
    },
  },
  {
    // Using the result of a function that returns nothing
    nodeTypes: ["call"],
    check(node, { root, nodes }) {
      const name = field(node, "function");
      const isUsed = /^(assignment|binary_operator|comparison_operator|return_statement)$/.test(node.parent?.type ?? "") || (node.parent?.type === "argument_list" && field(node.parent.parent!, "function") === "print");
      if (!isUsed || !/^\w+$/.test(name) || node.parent?.type === "return_statement") return;
      const functions = nodes("function_definition").filter((fn) => field(fn, "name") === name);
      const [fn] = functions;
      if (functions.length !== 1 || fn!.parent?.type !== "module" || new RegExp(`(?<![\\w.])${name}\\s*=[^=]`).test(root.text)) return;
      const body = fn!.childForFieldName("body")!;
      const own = all(body, "return_statement", "yield", "raise_statement").filter((n) => functionOf(n).id === fn!.id);
      if (own.some((n) => n.type !== "return_statement" || n.namedChildCount > 0) || /^(\s*(pass|\.\.\.)\s*)$/.test(body.text) || /^async\b/.test(fn!.text)) return;
      return warning(`${name} has no return with a value, so its result here is None.`, {
        why: "Printing it shows None, and calculating with it crashes. A function that only prints its answer doesn't give it back.",
        fix: `End ${name} with return and the result. If it should only print, call it on its own line without using a result.`,
      }, 0.9);
    },
  },
  {
    // n = 5 and then n()
    nodeTypes: ["call"],
    check(node, { facts }) {
      const target = node.childForFieldName("function");
      const kind = target?.type === "identifier" ? facts.kindOf(target) : undefined;
      if (target?.type === "identifier" && kind) return bug(`Crashes, because ${target.text} is ${kind === "text" ? "text" : "a number"} and not a function.`, {
        why: `Brackets after a name mean "run this function". ${target.text} is a value, so Python stops the program.`,
        fix: `Leave out the brackets to use the value. If a function has the same name, rename the variable. To multiply, write ${target.text} * (...).`,
      }, 0.95);
      const arg = callOf(node)!.args[0];
      if (target?.text === "int" && arg?.type === "string" && /^["'][^"'\\]*["']$/.test(arg.text) && !/^["']\s*[-+]?\d[\d_]*\s*["']$/.test(arg.text) && callOf(node)!.args.length === 1) {
        return bug(`Crashes, because ${arg.text} isn't a whole number.`, {
          why: "int() only reads digits, with an optional sign. Python stops the program with a ValueError.",
          fix: /^["']\s*[-+]?\d*\.\d+/.test(arg.text) ? `Use float(${arg.text}) for a decimal.` : "Pass text that contains only digits, such as \"42\".",
        }, 0.95);
      }
    },
  },
  {
    // Return outside a function
    nodeTypes: ["return_statement"],
    check: (node) => (functionOf(node).type === "module" ? bug("Syntax error: return only works inside a function.", {
        why: "Python can't read the file, so nothing runs, not even the lines above.",
        fix: "Indent this line so that it belongs to a function. To show a result here, use print(...).",
      }, 0.95) : undefined),
  },
  {
    // d = {"a": 1}, and then d.a
    nodeTypes: ["attribute"],
    check(node, context) {
      const { facts } = context;
      const name = field(node, "attribute");
      const object = node.childForFieldName("object");
      if (object?.type !== "identifier" || /^(get|keys|values|items|pop|popitem|update|setdefault|clear|copy|fromkeys|__\w+__)$/.test(name)) return;
      if (facts.lastValue(object.text, node)?.type !== "dictionary") return;
      return bug(`Crashes, because a dictionary is read with brackets: ${object.text}["${name}"].`, {
        why: "The dot looks for a part of the dictionary itself, such as keys or items, and not for your key. Python stops the program.",
        fix: `Write the key in square brackets and quotes: ${object.text}["${name}"]`,
        edits: editNodes(context, [node, `${object.text}["${name}"]`]),
      }, 0.9);
    },
  },
  {
    // ",".join([1, 2])
    nodeTypes: ["call"],
    check(node, context) {
      const { facts } = context;
      const { name, object, args } = callOf(node)!;
      if (name !== "join" || object?.type !== "string" || args.length !== 1) return;
      const list = args[0]!.type === "identifier" ? facts.lastValue(args[0]!.text, node) : args[0];
      if (list?.type !== "list" || !list.namedChildren.some((item) => item?.type === "integer")) return;
      return bug("Crashes, because join() only takes text. Convert the numbers first: map(str, ...).", {
        why: "join() puts texts together, and it stops the program at the first number.",
        fix: "Turn every item into text first with map(str, ...).",
        edits: editNodes(context, [args[0], `map(str, ${args[0]!.text})`]),
      }, 0.95);
    },
  },
  {
    // for i in range(len(a)): a.pop(i)
    nodeTypes: ["call", "delete_statement"],
    check(node) {
      const call = callOf(node);
      const name = call ? (call.name === "pop" && call.args.length === 1 ? call.object?.text : undefined) : /^del (\w+)\[\w+\]$/.exec(node.text)?.[1];
      const index = call ? call.args[0]?.text : /\[(\w+)\]$/.exec(node.text)?.[1];
      if (!name || !index) return;
      for (let loop = node.parent; loop && loop.type !== "function_definition"; loop = loop.parent) {
        if (loop.type !== "for_statement" || field(loop, "left") !== index || field(loop, "right") !== `range(len(${name}))`) continue;
        const next = nextStatement(node.type === "call" ? node.parent! : node);
        if (next && /^(break|return)/.test(next.type)) return;
        return bug(`${name} gets shorter inside the loop, so ${index} goes past its end. Build a new list, or go through it backwards.`, {
          why: "The loop decided how far to count before anything was removed. Near the end it asks for items that are gone, and it also skips the one after each removal.",
          fix: `Build a new list with only the items you want to keep: ${name} = [x for x in ${name} if ...], with your condition for keeping x.`,
        }, 0.85);
      }
    },
  },
  {
    // self.x, when no method ever sets it
    nodeTypes: ["attribute"],
    check(node, { nodes, root }) {
      const name = field(node, "attribute");
      if (field(node, "object") !== "self" || /^__/.test(name) || root.hasError) return;
      let type = node.parent;
      while (type && type.type !== "class_definition") type = type.parent;
      if (!type || type.childForFieldName("superclasses") || type.parent?.type !== "module") return;
      // A subclass can set what its base class uses.
      const isBase = nodes("class_definition").some((other) => mentions(other.childForFieldName("superclasses"), field(type!, "name")));
      if (isBase) return;
      const { text } = type;
      if (/setattr|__dict__|__getattr|__slots__|__class__|vars\(/.test(text) || new RegExp(`\\.${name}\\s*[:=][^=]`).test(root.text)) return;
      if (new RegExp(`\\.${name}\\s*(,|\\)|\\s+in\\b)[^\\n]*=`).test(root.text) || new RegExp(`\\bdef\\s+${name}\\b|^\\s+${name}\\b|\\bclass\\s+${name}\\b|\\bas\\s+self\\.${name}\\b|\\b${name}\\s*=`, "m").test(text.replace(/\bself\.\w+/g, "self"))) {
        const isLocalOnly = new RegExp(`^\\s+${name}\\s*=`, "m").test(text) && !new RegExp(`^( {4}|\\t)${name}\\b|\\bdef\\s+${name}\\b|\\.${name}\\s*[,)]`, "m").test(text);
        if (!isLocalOnly) return;
      }
      return bug(`Nothing sets self.${name}, so this crashes. Write self.${name} = ... in __init__.`, {
        why: "Python stops the program with an AttributeError when an object doesn't have the value you ask for.",
        fix: `Set it when the object is created: in __init__, write self.${name} = and its first value. Without self. it is only a local variable that disappears.`,
      }, 0.85);
    },
  },
  {
    // Lines with the wrong indentation, which the parser forgives and Python doesn't
    nodeTypes: ["block"],
    check: (block) => (statementsOf(block).length === 0 ? bug("Syntax error: the line below needs to be indented.", {
        why: "Python uses the spaces at the start of a line to see what belongs together. Without them it can't read the file, so nothing runs.",
        fix: "Put 4 spaces in front of every line that belongs to this part. If nothing should happen yet, write pass there.",
      }, 0.95) : undefined),
  },
  {
    nodeTypes: ["expression_statement", "if_statement", "for_statement", "while_statement", "return_statement"],
    check(node, { lines }) {
      const first = node.parent && /^(module|block)$/.test(node.parent.type) ? statementsOf(node.parent)[0] : undefined;
      const column = node.startPosition.column;
      if (!first || first.id === node.id || lines[node.startPosition.row]!.slice(0, column).trim() !== "") return;
      if (first.startPosition.row === node.parent!.parent?.startPosition.row || /\t/.test(lines[node.startPosition.row]!.slice(0, column))) return;
      if (column !== first.startPosition.column) return bug("Syntax error: this line is indented differently from the lines around it.", {
        why: "Python uses the spaces at the start of a line to see what belongs together. It can't read the file, so nothing runs.",
        fix: `Start this line with ${first.startPosition.column} spaces, like line ${first.startPosition.row + 1}. If it belongs to an if or a loop above, give it 4 more.`,
      }, 0.95);
    },
  },
  {
    nodeTypes: ["call"],
    check(node, context) {
      const { facts } = context;
      const call = callOf(node)!;
      if (call.name !== "range" || call.object) return;
      for (const arg of call.args) {
        const inner = unwrap(arg);
        if (isInput(inner!, facts)) return bug(`Crashes, because input() gives text. Use int(${inner!.text}).`, {
          why: "range() counts, so it needs a whole number and not text. Python stops the program with a TypeError.",
          fix: `Turn the text into a number: int(${inner!.text})`,
          edits: editNodes(context, [inner, `int(${inner!.text})`]),
        }, 0.95);
        const isDecimal = facts.kindOf(inner) === "float" || (inner?.type === "binary_operator" && operatorOf(inner) === "/");
        if (isDecimal) return bug(`Crashes, because range() needs whole numbers and ${inner!.text} is a decimal. Use // or int().`, {
          why: "In Python, / always gives a decimal, even for 10 / 2, and range() can't count to 5.0.",
          fix: "Divide with //, which gives a whole number, or put int(...) around the value.",
          edits: inner?.type === "binary_operator" && operatorOf(inner) === "/" ? editNodes(context, [inner.childForFieldName("operator"), "//"]) : undefined,
        }, 0.95);
      }
    },
  },
  {
    nodeTypes: ["subscript"],
    check(node, context) {
      const { facts } = context;
      const index = unwrap(node.childForFieldName("subscript"));
      if (index?.type !== "binary_operator" || operatorOf(index) !== "/" || index.childForFieldName("right")?.type !== "integer") return;
      if (!/len\(/.test(index.text) && !facts.hasType(field(node, "value"), /^list$/, node)) return;
      return bug(`Crashes, because / gives a decimal and an index must be a whole number. Use //.`, {
        why: "Even 10 / 2 gives 5.0, and there is no item number 5.0. Python stops the program with a TypeError.",
        fix: "Divide with //, which gives a whole number.",
        edits: editNodes(context, [index.childForFieldName("operator"), "//"]),
      }, 0.95);
    },
  },
  {
    nodeTypes: ["for_statement"],
    check(node, context) {
      const { facts } = context;
      const over = node.childForFieldName("right");
      if (!over || facts.kindOf(over) !== "int") return;
      return bug(`Crashes, because a loop can't go through a number. Use range(${over.text}).`, {
        why: "for takes the items of a list or a range one by one. A single number has no items.",
        fix: `range(${over.text}) gives the numbers from 0 up to, but not including, ${over.text}.`,
        edits: editNodes(context, [over, `range(${over.text})`]),
      }, 0.95);
    },
  },
  {
    // numbers = numbers.sort()
    nodeTypes: ["assignment", "return_statement"],
    check(node, context) {
      const { facts } = context;
      const value = node.childForFieldName("right") ?? node.namedChild(0);
      const call = value && callOf(value);
      if (!value || !call?.object || call.object.type !== "identifier") return;
      // numbers = numbers.append(3) is wrong for every list.
      const isOwn = node.type === "assignment" && field(node, "left") === call.object.text && /^(append|extend|insert|remove)$/.test(call.name);
      const isList = isOwn || facts.hasType(call.object.text, /^list$/, node);
      if (!(call.name === "sort" && (isList || call.args.length === 0)) && !(isList && LIST_CHANGES.test(call.name))) return;
      if (!facts.isDeclared(call.object.text, node)) return;
      const target = node.type === "assignment" ? `${field(node, "left")} becomes None` : "this returns None";
      const list = call.object.text;
      const isSame = node.type === "assignment" && field(node, "left") === list;
      const isPlainSort = call.name === "sort" && call.args.length === 0;
      return bug(`${call.name}() changes the list and returns nothing, so ${target}. Call it on its own line.`, {
        why: `The list is lost here: only None is left, and the next line that uses it crashes.`,
        fix: isSame ? `Leave out "${list} =" and only call ${value.text}` : isPlainSort ? `Use sorted(${list}), which gives back a new list.` : `Call ${value.text} on its own line first, and then use ${list}.`,
        edits: isSame ? editNodes(context, [node, value.text]) : isPlainSort ? editNodes(context, [value, `sorted(${list})`]) : undefined,
      }, 0.9);
    },
  },
  {
    // grid = [[0] * m] * n, and then grid[i][j] = ...
    nodeTypes: ["assignment"],
    check(node, context) {
      const { code } = context;
      const name = field(node, "left");
      const value = node.childForFieldName("right");
      if (!/^\w+$/.test(name) || value?.type !== "binary_operator" || operatorOf(value) !== "*") return;
      const list = value.childForFieldName("left");
      if (list?.type !== "list" || list.namedChildCount !== 1 || !/^\[/.test(list.namedChild(0)!.text)) return;
      const changesRow = new RegExp(`(?<!\\w)${name}\\[[^\\]]+\\](\\[[^\\]]+\\]\\s*[-+*/|&]*=[^=]|\\.(append|extend|insert|pop)\\()`);
      if (!changesRow.test(code)) return;
      const count = unwrap(value.childForFieldName("right"))!.text;
      const rows = `[${list.namedChild(0)!.text} for _ in range(${count})]`;
      return warning(`Every row is the same list, so changing one row changes all of them. Use [${list.namedChild(0)!.text} for _ in range(${count})].`, {
        why: "* copies only the reference to the row. There is a single row in memory, and it shows up several times.",
        fix: `Create a new row for each line: ${rows}`,
        edits: editNodes(context, [value, rows]),
      }, 0.95);
    },
  },
  {
    nodeTypes: ["comparison_operator"],
    check(node, context) {
      const match = /\s(is|is not)\s+(-?\d+(\.\d+)?|"[^"]*"|'[^']*')$/.exec(node.text);
      if (!match) return;
      return warning(`"${match[1]}" checks for the same object, not the same value. Use ${match[1] === "is" ? "==" : "!="}.`, {
        why: "It can work for small numbers by luck and fail for larger ones, because Python stores them as separate objects.",
        fix: `Use ${match[1] === "is" ? "==" : "!="} to compare values. Keep is for None.`,
        edits: editNodes(context, [node, node.text.replace(/\s(is|is not)\s+(-?\d+(\.\d+)?|"[^"]*"|'[^']*')$/, (_, word, __, ___) => ` ${word === "is" ? "==" : "!="} ${match[2]}`)]),
      }, 0.95);
    },
  },
  {
    nodeTypes: ["unary_operator"],
    check(node, context) {
      const inner = node.childForFieldName("argument");
      const sign = node.text[0];
      if (!/^(\+\+|--)\w/.test(node.text) || inner?.type !== "unary_operator") return;
      return warning(`Python has no ${sign}${sign}, so this changes nothing. Use ${field(inner, "argument")} ${sign}= 1.`, {
        why: `Python reads it as two signs in front of a number: ${sign}(${sign}${field(inner, "argument")}). The value is worked out and forgotten.`,
        fix: `Write ${field(inner, "argument")} ${sign}= 1.`,
        edits: node.parent?.type === "expression_statement" ? editNodes(context, [node, `${field(inner, "argument")} ${sign}= 1`]) : undefined,
      }, 0.95);
    },
  },
  {
    nodeTypes: ["print_statement", "exec_statement"],
    check(node, context) {
      const word = node.type === "print_statement" ? "print" : "exec";
      const values = node.text.slice(word.length).trim();
      const isPlain = word === "print" && /^print\s/.test(node.text) && !/^>>|,$/.test(values);
      return bug(`Doesn't run in Python 3. Write ${word}(...) with brackets.`, {
        why: "This is how Python 2 did it. Python 3 can't read the file, so nothing runs.",
        fix: `${word} is a normal function now, so its values go in brackets.`,
        edits: isPlain ? editNodes(context, [node, `print(${values})`]) : undefined,
      }, 0.95);
    },
  },
  {
    nodeTypes: ["function_definition"],
    check(node, context) {
      const { codeHas } = context;
      const block = node.parent;
      if (block?.type !== "block" || block.parent?.type !== "class_definition") return; // Also leaves out decorated methods.
      const parameters = node.childForFieldName("parameters");
      const name = field(node, "name");
      if (!parameters || parameters.namedChildCount > 0 || /^__(new|init_subclass|class_getitem)__$/.test(name)) return;
      // Some classes only group functions, which are then called on the class itself.
      const usesSelf = statementsOf(block).some((member) => member.id !== node.id && /^\(self\b/.test(field(member, "parameters")));
      if (!usesSelf && !codeHas(new RegExp(`\\)\\.${name}\\(`))) return;
      return bug(`${name} is part of a class, so it needs self as its first parameter.`, {
        why: "Python always passes the object itself as the first value. Without a parameter for it, every call crashes.",
        fix: `Write self as the first parameter: def ${name}(self):`,
        edits: editNodes(context, [parameters, "(self)"]),
      }, 0.9);
    },
  },
  {
    // A function named without calling it
    nodeTypes: ["expression_statement"],
    check(node, context) {
      const { nodes } = context;
      const inner = node.namedChild(0);
      if (!inner || node.namedChildCount !== 1) return;
      const isMethod = inner.type === "attribute" && /^(sort|append|reverse|clear|pop|close|upper|lower|strip|popleft)$/.test(field(inner, "attribute"));
      const isFunction = inner.type === "identifier" && nodes("function_definition").some((fn) => field(fn, "name") === inner.text);
      const needsNothing = isMethod ? !inner.text.endsWith(".append") : nodes("function_definition").some((fn) => field(fn, "name") === inner.text && field(fn, "parameters") === "()");
      if (isMethod || isFunction) return warning(`This names ${inner.text} but doesn't call it. Add brackets: ${inner.text}().`, {
        why: "Without brackets, Python only looks at the function and moves on. Nothing inside it runs.",
        fix: needsNothing ? `Add brackets to run it: ${inner.text}()` : `Add brackets with the values it needs: ${inner.text}(...)`,
        edits: needsNothing ? editNodes(context, [inner, `${inner.text}()`]) : undefined,
      }, 0.95);
    },
  },
  {
    // name.upper() or sorted(items) on its own line
    nodeTypes: ["expression_statement"],
    check(node, context) {
      const { facts } = context;
      const call = node.namedChildCount === 1 ? callOf(node.namedChild(0)!) : undefined;
      if (!call) return;
      const isText = call.object?.type === "identifier" && facts.hasType(call.object.text, /^(str|input)$/, node);
      if (isText && /^(upper|lower|strip|replace|title|capitalize|lstrip|rstrip)$/.test(call.name)) {
        return warning(`${call.name}() doesn't change ${call.object!.text}. It returns new text, so store it: ${call.object!.text} = ${node.text}`, {
          why: `Text never changes in Python. The new text is thrown away here, and ${call.object!.text} stays as it was.`,
          fix: `Store the result in the variable: ${call.object!.text} = ${node.text}`,
          edits: editNodes(context, [node, `${call.object!.text} = ${node.text}`]),
        }, 0.95);
      }
      const [list] = call.args;
      const canStore = call.args.length === 1 && list?.type === "identifier";
      if (!call.object && call.name === "sorted") return warning("sorted() returns a new list, and nothing stores it. Use .sort() to sort in place.", {
        why: "The sorted list is thrown away, and the original stays in its old order.",
        fix: canStore ? `Store the result: ${list.text} = ${node.text}` : "Store the result in a variable, or call .sort() on the list itself.",
        edits: canStore ? editNodes(context, [node, `${list.text} = ${node.text}`]) : undefined,
      }, 0.95);
    },
  },
  {
    // print("Total: {total}")
    nodeTypes: ["string"],
    check(node, context) {
      const { facts } = context;
      const isPrinted = node.parent?.type === "argument_list" && field(node.parent.parent!, "function") === "print";
      const name = isPrinted && /^["'][^{]*\{(\w+)\}/.exec(node.text)?.[1];
      if (!name || !facts.isDeclared(name, node)) return;
      return warning(`This prints {${name}} as it is written. Put an f before the text to insert the value.`, {
        why: "Without the f, the brackets and the name are just letters to Python.",
        fix: `Write f right before the first quote. Then Python puts the value of ${name} there.`,
        edits: editNodes(context, [node, `f${node.text}`]),
      }, 0.9);
    },
  },
];

/** The loop around the node that contains all the others. */
function outermostLoop(node: Node): Node {
  let loop = node;
  for (let parent = node.parent; parent && !/^(function_definition|lambda)$/.test(parent.type); parent = parent.parent) {
    if (/^(for|while)_statement$/.test(parent.type)) loop = parent;
  }
  return loop;
}

/** Turns q = [start] and q.pop(0) into a deque. Only if q is used in no other way than a queue. */
function useDeque(pop: Node, list: string, context: Context): LineEdit[] | undefined {
  const text = functionOf(pop).text;
  const uses = [...text.matchAll(new RegExp(`(?<![\\w.])${list}(\\.\\w+\\((?:0\\))?|\\[)`, "g"))].map((use) => use[1]!);
  const stores = context.nodes("assignment").filter((a) => functionOf(a).id === functionOf(pop).id && field(a, "left") === list);
  const value = stores[0]?.childForFieldName("right");
  const isQueue = uses.filter((use) => use === ".pop(0)").length === 1 && uses.every((use) => /^\.(append\(|extend\(|pop\(0\))$/.test(use));
  const isPassed = new RegExp(`return ${list}\\b|[(,] *${list} *[,)]`).test(text.replace(new RegExp(`len\\(${list}\\)`, "g"), ""));
  if (!/^\w+$/.test(list) || !isQueue || isPassed || stores.length !== 1 || value?.type !== "list") return;
  const changes = editNodes(context, [value, `deque(${value.text})`], [pop, `${list}.popleft()`]);
  if (!changes || context.codeHas(/^(from __future__|["'#])/)) return;
  if (context.codeHas(/from collections import [^\n]*\bdeque\b/)) return changes;
  return insertAtTop(context, "from collections import deque", changes);
}

/** True for text that came from input() and was never converted. */
function isInput(node: Node, facts: { hasType(name: string, type: RegExp, at: Node): boolean }): boolean {
  if (node.type === "identifier") return facts.hasType(node.text, /^input$/, node);
  return /^input\([^()]*\)$/.test(node.text);
}
