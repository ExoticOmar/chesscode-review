import type { Facts } from "../facts";
import type { Node } from "../parser";
import { bug, editNodes, warning, type Rule } from "../rule";
import { all, BLOCKS, canLeave, field, functionOf, isEndless, mentions, operatorOf, sidesOf, statementsOf, unwrap } from "../syntax";

/** Loops that never end, never run, or run at most once, and recursion that never stops. */

/** Programs such as games and servers wait inside an endless loop on purpose. */
const WAITS = /\b(sleep|usleep|sleep_for|wait|await|accept|recv|poll|select|read|readline|input|next|take|getline|scanf)\b|cin\s*>>/;

export const loopRules: Rule[] = [
  {
    nodeTypes: ["while_statement", "for_statement", "do_statement"],
    check(loop, { facts }) {
      if (canLeave(loop) || WAITS.test(loop.text) || isInTry(loop)) return;
      if (isEndless(loop)) return bug("This loop never ends, because nothing inside it breaks or returns.", {
        why: "The program hangs in this loop and never reaches the code below it.",
        fix: "Add a way out: put a break inside an if, or give the loop a condition that becomes false at some point.",
      }, 0.85);
      const condition = unwrap(loop.childForFieldName("condition"));
      const wrongWay = condition && movesAway(condition, loop, facts);
      if (wrongWay) return bug(wrongWay, {
        why: "The number never gets closer to the limit, so the loop goes on until the number overflows, or forever.",
        fix: "Decide which way it should count. Swap ++ and -- (or += and -=), or turn the comparison around.",
      });
      if (!condition || !staysTheSame(condition, loop, facts)) return;
      return bug(`This loop never ends once it starts, because nothing in it changes "${shorten(condition.text)}".`, {
        why: "The condition stays true forever, so the program hangs here and never reaches the code below.",
        fix: `Change a variable from the condition inside the loop. For a counter, that is usually one more line at the end, such as ${facts.language === "python" ? "i += 1" : "i++;"}`,
      });
    },
  },
  {
    nodeTypes: ["for_statement"],
    check(loop, { facts }) {
      const condition = unwrap(loop.childForFieldName("condition"));
      const sides = condition?.type === "binary_expression" ? sidesOf(condition) : undefined;
      const update = field(loop, "update").replace(/\s/g, "");
      const name = sides?.[0].text ?? "";
      if (!/^\w+$/.test(name) || !new RegExp(`^(${name}(\\+\\+|--|[-+]=\\w+)|(\\+\\+|--)${name})$`).test(update)) return;
      const isUp = update.includes("+");
      const operator = operatorOf(condition!);
      const body = loop.childForFieldName("body");
      if (body && facts.isWritten(name, body)) return;

      if ((isUp && /^>=?$/.test(operator)) || (!isUp && /^<=?$/.test(operator))) {
        return bug(`${name} moves away from the limit, so this loop never runs, or runs far too long. Check ${update} and "${condition!.text}".`, {
          why: "The start, the condition and the step don't fit together, so the loop does nothing or doesn't stop where you want.",
          fix: `To count up, use < with ${name}++. To count down, start at the high end and use >= with ${name}--.`,
        });
      }
      const isUnsigned = facts.hasType(name, /^(size_t|unsigned.*|uint\w+)$/, loop);
      if (!isUp && operator === ">=" && sides![1].text === "0" && isUnsigned) {
        return bug(`${name} is unsigned, so it is never below 0 and this loop never ends.`, {
          why: `After 0, an unsigned number jumps to a huge one, so ${name} >= 0 is always true.`,
          fix: `Declare ${name} as int, which can go below 0.`,
        }, 0.95);
      }
    },
  },
  {
    nodeTypes: ["for_statement"],
    check(loop, context) {
      const { facts } = context;
      const name = field(loop, "left") || /^\w*\s*(\w+)\s*=/.exec(field(loop, "initializer") || field(loop, "init"))?.[1] || "";
      const body = loop.childForFieldName("body");
      const range = body && /^\w+$/.test(name) ? facts.rangeOf(name, body) : undefined;
      if (!range?.first || !range.last || range.first.base !== "" || range.last.base !== "" || range.loop.id !== loop.id) return;
      const isDown = facts.language === "python" ? /,\s*-1\s*\)$/.test(field(loop, "right")) : /--|-=/.test(field(loop, "update"));
      const count = isDown ? range.first.offset - range.last.offset + 1 : range.last.offset - range.first.offset + 1;
      if (count > 0) return;
      const right = loop.childForFieldName("right");
      const isPlainRange = !isDown && /^range\([^(),]+,[^(),]+\)$/.test(right?.text ?? "");
      const hint = facts.language === "python" && !isDown ? " To count down, add -1 as the third value of range()." : "";
      return warning(`This loop never runs, because its start is already past its end.${hint}`, {
        why: "The body is skipped completely, so nothing in it ever happens.",
        fix: facts.language === "python" ? "To count up, put the smaller number first. To count down, add -1 as the third value: range(10, 0, -1)." : "To count up, start below the limit and use < with ++. To count down, start at the high end and use > with --.",
        edits: isPlainRange ? editNodes(context, [right, `${right!.text.slice(0, -1)}, -1)`]) : undefined,
      }, 0.95);
    },
  },
  {
    // for x in items: if x == target: return True / else: return False
    nodeTypes: ["for_statement", "for_range_loop", "enhanced_for_statement", "while_statement"],
    check(loop) {
      const body = loop.childForFieldName("body");
      const last = body && BLOCKS.has(body.type) ? statementsOf(body).at(-1) : body;
      if (last?.type !== "if_statement" || isEndless(loop) || all(loop, "continue_statement").length > 0) return;
      const endsWithReturn = (branch: Node | null | undefined): boolean => {
        const end = branch && BLOCKS.has(branch.type) ? statementsOf(branch).at(-1) : branch;
        return end?.type === "return_statement";
      };
      const others = last.childrenForFieldName("alternative");
      const other = others[0]?.childForFieldName("body") ?? others[0]?.namedChild(0);
      if (others.length !== 1 || !endsWithReturn(last.childForFieldName("consequence")) || !endsWithReturn(other)) return;
      return warning("Both branches leave the loop, so it only ever looks at the first item. Move the second return after the loop.", {
        why: "If the first item isn't the one you want, the answer is given at once and the other items are never checked.",
        fix: "Keep only the return for a match inside the loop. Put the other return below the loop, where every item has been checked.",
      });
    },
  },
  {
    // for (i ...) { for (i ...) } with the same variable
    nodeTypes: ["for_statement"],
    check(loop, { facts }) {
      const start = loop.childForFieldName("initializer") ?? loop.childForFieldName("init");
      const name = start?.type === "assignment_expression" ? field(start, "left") : "";
      const outer = name && loop.parent ? facts.language !== "python" && findOuter(loop, name) : undefined;
      if (outer) return warning(`The outer loop also counts with ${name}, so this loop breaks its count.`, {
        why: "The inner loop changes the outer loop's number, so the outer loop skips passes, stops early or never ends.",
        fix: `Give the inner loop its own variable, for example j, and use it inside that loop.`,
      }, 0.9);
    },
  },
  {
    // Binary search that can stop shrinking
    nodeTypes: ["while_statement"],
    check(loop, { facts }) {
      const condition = unwrap(loop.childForFieldName("condition"));
      const [low, high] = (condition && sidesOf(condition)?.map((side) => side.text)) ?? [];
      if (!condition || !/^<=?$/.test(operatorOf(condition)) || !/^\w+$/.test(low ?? "") || !/^\w+$/.test(high ?? "")) return;
      const text = loop.text.replace(/\s+/g, "");
      const half = "(?:\\/\\/?2|>>1)";
      const middle = new RegExp(`(\\w+)=(?:\\(${low}\\+${high}\\)${half}|\\(${high}\\+${low}\\)${half}|${low}\\+\\(?\\(${high}-${low}\\)${half}\\)?)(?![\\d.+])`).exec(text)?.[1];
      if (!middle || (facts.language !== "python" && facts.kindOf(condition.childForFieldName("left")) !== "int")) return;
      const name = middle.replace(/^(int|long|auto|longlong)(?=\w)/, "");
      if (!/^\w+$/.test(name) || canLeaveEarly(text, name)) return;
      const staysLow = new RegExp(`(?<![\\w=<>!])${low}=${name}(?![\\w+*/-])`).test(text);
      const staysHigh = operatorOf(condition) === "<=" && new RegExp(`(?<![\\w=<>!])${high}=${name}(?![\\w+*/-])`).test(text);
      if (!staysLow && !staysHigh) return;
      return bug(`This search can run forever: when two values are left, ${name} equals ${staysLow ? low : high} and nothing changes. Move past ${name}, or round it up.`, {
        why: "The two ends stop moving closer to each other, so the program hangs.",
        fix: `Leave out the middle once you have checked it: ${low} = ${name} + 1 and ${high} = ${name} - 1. If ${name} itself can still be the answer, save it in another variable first.`,
      }, 0.85);
    },
  },
  {
    nodeTypes: ["function_definition", "method_declaration"],
    check(fn, { facts, lines }) {
      const name = field(fn, "name") || fn.childForFieldName("declarator")?.childForFieldName("declarator")?.text || "";
      const body = fn.childForFieldName("body");
      if (!/^\w+$/.test(name) || !body) return;
      // The call must be reached every time, so look only at plain statements before any choice or loop.
      // In a Python class, which is indented, only self.name() is the method itself.
      const isPythonMethod = facts.language === "python" && /^\s/.test(lines[fn.startPosition.row]!);
      if (facts.isDeclared(name, body)) return;
      const calls = new RegExp(`(?<![\\w.:>]|\\bnew )(this\\.|self\\.)${isPythonMethod ? "" : "?"}${name}\\s*\\(`);
      for (const statement of statementsOf(body)) {
        if (!/^(expression_statement|return_statement|declaration|local_variable_declaration)$/.test(statement.type)) return;
        if (calls.test(statement.text)) {
          if (/[?]|&&|\|\||\bif\b|\band\b|\bor\b|=>|->|\[.*\]\s*\(|lambda|"|'/.test(statement.text)) return;
          const call = all(statement, "call_expression", "method_invocation", "call").find((c) => calls.test(c.text));
          if (call && countArguments(call) !== countParameters(fn)) return;
          return bug(`${name} always calls itself, so it never stops. Add a case that returns first.`, {
            why: "Each call waits for the next one, until the memory for calls runs out and the program crashes.",
            fix: `Every call must get closer to a smallest case that returns without another call. Put that case first, for example: ${facts.language === "python" ? "if n <= 1: return 1" : "if (n <= 1) return 1;"}`,
          }, 0.95);
        }
        if (statement.type === "return_statement") return;
      }
    },
  },
];

/** An exception, such as popping from an empty list, can also end a loop. */
const isInTry = (loop: Node): boolean => {
  for (let parent = loop.parent; parent && !/^(function_definition|method_declaration)$/.test(parent.type); parent = parent.parent) {
    if (/^(try_statement|with_statement)$/.test(parent.type)) return true;
  }
  return false;
};

const countArguments = (call: Node) => statementsOf(call.childForFieldName("arguments") ?? call).length;

function countParameters(fn: Node): number {
  const list = fn.childForFieldName("parameters") ?? fn.childForFieldName("declarator")?.childForFieldName("parameters");
  const names = list ? statementsOf(list).filter((p) => !/^(self|cls)$/.test(p.text)) : [];
  return names.length;
}

/** The enclosing loop that counts with the same variable. */
function findOuter(loop: Node, name: string): Node | undefined {
  for (let outer = loop.parent; outer && functionOf(loop).id !== outer.id; outer = outer.parent) {
    if (outer.type === "for_statement" && mentions(outer.childForFieldName("update"), name)) return outer;
  }
}

const canLeaveEarly = (loop: string, middle: string) =>
  /break|return/.test(loop) && !new RegExp(`==\\w+\\)?:?\\{?return${middle}`).test(loop);

/** For while (n > 0) n++, where n only moves away from the limit. */
function movesAway(condition: Node, loop: Node, facts: Facts): string | undefined {
  const sides = /^(binary_expression|comparison_operator)$/.test(condition.type) ? sidesOf(condition) : undefined;
  const body = loop.childForFieldName("body");
  if (loop.type !== "while_statement" || sides?.[0].type !== "identifier" || !body || !/^[<>]=?$/.test(operatorOf(condition))) return;
  const name = sides[0].text;
  if (facts.evaluate(sides[1]) === undefined && facts.isWritten(sides[1].text, body)) return;
  const steps = all(body, "update_expression", "augmented_assignment", "assignment_expression", "assignment", "call_expression", "binary_expression", "pointer_expression")
    .filter((n) => facts.isWritten(name, n) && !all(n, "lambda_expression").length);
  const isUp = (step: Node) => new RegExp(`^(${name}\\s*(\\+\\+|\\+=\\s*[1-9]\\d*)|\\+\\+\\s*${name}|${name}\\s*=\\s*${name}\\s*\\+\\s*[1-9]\\d*)$`).test(step.text);
  const isDown = (step: Node) => new RegExp(`^(${name}\\s*(--|-=\\s*[1-9]\\d*)|--\\s*${name}|${name}\\s*=\\s*${name}\\s*-\\s*[1-9]\\d*)$`).test(step.text);
  const wantsUp = operatorOf(condition).startsWith("<");
  if (steps.length === 0 || !steps.every(wantsUp ? isDown : isUp)) return;
  return `${name} moves away from the limit, so this loop doesn't stop when it should. Check "${steps[0]!.text}".`;
}

/** True if no variable in the condition can change while the loop runs. */
function staysTheSame(condition: Node, loop: Node, facts: Facts): boolean {
  // Assignments, reads and most calls inside the condition can change something.
  if (/\+\+|--|[^=!<>]=[^=]|>>|<<|\*|&(?!&)|->|:=|::/.test(condition.text)) return false;
  const text = condition.text.replace(/\w+\.(size|length)\(\)|\w+\.length\b|\blen\(\w+\)/g, (size) => size.replace(/[.()]/g, " "));
  if (/[.([]/.test(text.replace(/\((?=[\s\w!(])/g, " ").replace(/\b\d+\.\d+/g, "0")) && /\w\s*[([]|\.\w/.test(text)) return false;
  const names = new Set(all(condition, "identifier").map((n) => n.text).filter((n) => !/^(len|size|length|true|false|True|False)$/.test(n)));
  if (names.size === 0) return false;

  const fn = functionOf(loop);
  return [...names].every((name) => {
    const repeats = ["condition", "update", "body"].map((f) => loop.childForFieldName(f)).filter((part) => part !== null);
    if (!facts.isDeclared(name, loop) || repeats.some((part) => facts.isWritten(name, part))) return false;
    // A function inside this one can change it too.
    if (all(fn, "function_definition", "lambda", "lambda_expression").some((inner) => inner.id !== fn.id && new RegExp(`\\b${name}\\b`).test(inner.text))) return false;
    // A method call can change a container, and a pointer or a captured variable can change anything.
    const isTouched = new RegExp(`(?<!\\w)(${name}\\s*(\\.(?!size\\b|length\\b|get\\b|at\\b|charAt\\b|empty\\b|isEmpty\\b)|->)|&\\s*${name}\\b)`);
    const isPassed = facts.language !== "cpp" && !facts.kindOf(all(condition, "identifier").find((n) => n.text === name)) &&
      new RegExp(`(?<!len)\\([^()]*(?<!\\w)${name}(?!\\w)[^()]*\\)`).test(field(loop, "body"));
    if (isTouched.test(loop.text) || new RegExp(`&\\s*${name}\\b|\\[&`).test(fn.text) || isPassed) return false;
    // Another function could change a global.
    return facts.isLocal(name, loop) || all(loop, "call_expression", "method_invocation", "call").every((call) => /^(print|printf|System\.out\.print(ln)?|cout)\(/.test(call.text));
  });
}

const shorten = (text: string) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);
