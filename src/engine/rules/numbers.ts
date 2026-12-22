import type { Node } from "../parser";
import { bug, editNodes, replaceOnLine, warning, type Context, type Rule } from "../rule";
import { callOf, field, operatorOf, sidesOf, unwrap } from "../syntax";

/** Mistakes with numbers, in all three languages: division, rounding, overflow and floating point. */

const BINARY = ["binary_expression", "binary_operator"];
const FLOAT_FUNCTIONS = /^(sqrt|cbrt|pow|exp|log|log2|log10|sin|cos|tan)$/;
const ROUNDING = /^(ceil|round)$/;

export const numberRules: Rule[] = [
  {
    nodeTypes: [...BINARY, "assignment_expression", "augmented_assignment"],
    check(node, { facts }) {
      if (!/^(\/|%|\/\/)=?$/.test(operatorOf(node))) return;
      const [left, right] = sidesOf(node) ?? [];
      // In Python, "%d" % x fills in text.
      if (!left || facts.kindOf(left) === "text" || /^\(?[fbr]*["']/.test(left.text)) return;
      const divisor = facts.evaluate(right);
      const name = unwrap(right)?.text ?? "";
      if (divisor?.value === 0) {
        const what = /^-?[\d.]+f?$/i.test(name) ? "Divides by 0" : `Divides by ${name}, which is always 0 here`;
        return divideByZero(what, name, facts.language, divisor.isFloat || facts.kindOf(left) === "float");
      }
      // A loop variable that passes through 0, as in for (int i = 0; ...) sum += 10 / i.
      const amount = facts.amountOf(right);
      const range = amount?.base ? facts.rangeOf(amount.base, node) : undefined;
      const hitsZero = [range?.first, range?.last].some((end) => end?.base === "" && end.offset + amount!.offset === 0);
      if (!range || !hitsZero || facts.isGuarded(amount!.base, node, range.loop)) return;
      return divideByZero(`Divides by ${name}, which is 0 on one pass of the loop`, name, facts.language, facts.kindOf(left) === "float");
    },
  },
  {
    nodeTypes: BINARY,
    check(node, context) {
      const { facts } = context;
      const [left, right] = sidesOf(node) ?? [];
      if (facts.language === "python" || operatorOf(node) !== "/" || !left || !right) return;
      if (facts.kindOf(left) !== "int" || facts.kindOf(right) !== "int") return;
      const [a, b] = [facts.evaluate(left)?.value, facts.evaluate(right)?.value];
      if (b === 0 || (a !== undefined && b !== undefined && a % b === 0)) return;

      const parent = outsideBrackets(node);
      const call = parent?.type === "argument_list" ? callOf(parent.parent!) : undefined;
      const areLiterals = /^\d+$/.test(left.text) && /^\d+$/.test(right.text);
      const isUsedAsFloat =
        isStoredAsFloat(node, parent, context) ||
        (call && (ROUNDING.test(call.name) || (areLiterals && FLOAT_FUNCTIONS.test(call.name)))) ||
        (areLiterals && BINARY.includes(parent?.type ?? "") && facts.kindOf(parent) === "float");
      if (!isUsedAsFloat) return;
      const fixed = areLiterals ? `${left.text}.0 / ${right.text}` : `1.0 * ${node.text}`;
      return {
        ...warning("Divides two whole numbers, so the part after the decimal point is lost before it is stored or used.", {
          why: `With whole numbers on both sides, / drops the decimals: 5 / 2 gives 2 and not 2.5. Your answer comes out too small.`,
          fix: "Turn one side into a decimal number before the division. Multiplying by 1.0 or writing .0 after a number does that.",
        }),
        suggestedReplacement: replaceOnLine(context, node, fixed),
      };
    },
  },
  {
    // 5 / 9 * (f - 32) and similar, where the rounding happens inside a longer product
    nodeTypes: BINARY,
    check(node, context) {
      const { facts } = context;
      const [left, right] = sidesOf(node) ?? [];
      const inner = unwrap(left);
      if (facts.language === "python" || !/^[*/]$/.test(operatorOf(node)) || inner?.type !== "binary_expression" || !right) return;
      const [a, b] = sidesOf(inner) ?? [];
      if (operatorOf(inner) !== "/" || !/^\d+$/.test(a?.text ?? "") || !/^\d+$/.test(b?.text ?? "")) return;
      if (Number(b!.text) === 0 || Number(a!.text) % Number(b!.text) === 0) return;
      return {
        ...warning(`${inner.text} is a division of whole numbers, so it gives ${Math.trunc(Number(a!.text) / Number(b!.text))}.`, {
          why: `With whole numbers on both sides, / drops the decimals, and that happens before the rest of the formula. Here everything is multiplied by ${Math.trunc(Number(a!.text) / Number(b!.text))}.`,
          fix: `Write ${a!.text}.0 / ${b!.text}, so the division keeps its decimals.`,
        }),
        suggestedReplacement: replaceOnLine(context, inner, `${a!.text}.0 / ${b!.text}`),
      };
    },
  },
  {
    nodeTypes: ["init_declarator", "variable_declarator", "assignment_expression"],
    check(node, context) {
      const { facts } = context;
      if (facts.language === "python") return;
      const name = field(node, "declarator") || field(node, "name") || field(node, "left");
      const value = node.childForFieldName("value") ?? node.childForFieldName("right");
      if (!value || !facts.hasType(name, /^(const )?int$/, node) || !/^=?$/.test(operatorOf(node))) return;
      const known = facts.evaluate(value);
      if (known && Math.abs(known.value) >= 2 ** 31 && known.value !== -(2 ** 31)) {
        const long = facts.language === "java" ? "long" : "long long";
        const reason = `An int holds at most 2147483647, and this value is ${known.value}. Use ${long}.`;
        const type = node.parent!.childrenForFieldName("declarator").length === 1 ? node.parent!.childForFieldName("type") : null;
        // The calculation itself needs a wider type too, or it overflows before it is stored.
        const wider = widen(value, facts);
        const answer = {
          why: "A number that doesn't fit wraps around and turns into a wrong one, often a negative number.",
          fix: `Store it in a ${long}, which holds about 9 * 10^18.${facts.isInt32(value) ? ` Start the calculation with ${facts.language === "java" ? "1L" : "1LL"} * so it uses the wider type too.` : ""}`,
          edits: facts.isInt32(value)
            ? wider ? editNodes(context, [type, long], [value, wider]) : undefined
            : editNodes(context, [type, long], [value, facts.language === "java" && /^\d+$/.test(value.text) ? `${value.text}L` : value.text]),
        };
        return facts.language === "java" && !facts.isInt32(value) ? bug(`Doesn't compile. ${reason}`, answer) : warning(reason, answer, 0.95);
      }
      if (facts.language === "java" && facts.kindOf(value) === "float") {
        return bug("Doesn't compile, because an int can't hold a decimal number without a cast.", {
          why: "Java never drops decimals on its own, because you could lose part of the number without noticing.",
          fix: "To keep the decimals, declare the variable as double. To drop them on purpose, put (int) before the value.",
        });
      }
      if (known?.isFloat && !Number.isInteger(known.value)) {
        return warning(`An int drops the decimals, so this stores ${Math.trunc(known.value)} and not ${known.value}.`, {
          why: `Everything calculated from it later uses ${Math.trunc(known.value)} too, so the final answer is off.`,
          fix: "If you need the decimals, declare the variable as double. If you only want the whole part, store the whole number itself.",
        });
      }
    },
  },
  {
    // INT_MAX + 1 or 100000 * 100000, wherever it is used
    nodeTypes: ["binary_expression"],
    check(node, context) {
      const { facts } = context;
      const known = /^([-+*]|<<)$/.test(operatorOf(node)) && facts.isInt32(node) ? facts.evaluate(node) : undefined;
      if (!known || known.isFloat || (known.value < 2 ** 31 && known.value >= -(2 ** 31))) return;
      const wider = widen(node, facts);
      const left = sidesOf(node)![0].text;
      return warning(`Calculated as an int, which holds at most 2147483647. The real result is ${known.value}.`, {
        why: "The result wraps around and turns into a wrong number, often a negative one. A wider variable on the left doesn't help, because the calculation happens first.",
        fix: `Make the first number wider, so the whole calculation is: ${facts.language === "java" ? "1L" : "1LL"} * ${left}`,
        edits: wider ? editNodes(context, [node, wider]) : undefined,
      }, 0.95);
    },
  },
  {
    nodeTypes: ["assignment_expression"],
    check(node, { facts }) {
      if (facts.language === "python") return;
      const name = field(node, "left");
      if (!/^\w+$/.test(name)) return;
      const right = node.childForFieldName("right")!;
      const factor =
        operatorOf(node) === "*=" ? right.text : new RegExp(`^(?:${name} \\* (\\w+)|(\\w+) \\* ${name})$`).exec(right.text)?.slice(1).find(Boolean);
      const range = factor ? facts.rangeOf(factor, node) : undefined;
      if (!range || /%/.test(range.loop.text)) return;
      const isInt = facts.hasType(name, /^int$/, node);
      const max = isInt ? 12 : 20;
      if (!isInt && !facts.hasType(name, /^(long|long long|ll)$/, node)) return;
      const ends = [range.first, range.last];
      if (ends.some((end) => !end) || (ends.every((end) => end!.base === "") && ends.every((end) => end!.offset <= max))) return;
      return warning(`A factorial grows fast. ${max + 1}! no longer fits in ${isInt ? "an int" : "64 bits"}, so larger inputs give a wrong answer.`, {
        why: "A number that doesn't fit wraps around, so the program prints a wrong answer without any error.",
        fix: `${isInt ? `Use ${facts.language === "java" ? "long" : "long long"}, which works up to 20!. ` : ""}For larger inputs, take the remainder that the problem asks for after every multiplication, for example ${name} = ${name} * ${factor} % MOD.`,
      }, 0.65);
    },
  },
  {
    nodeTypes: ["binary_expression", "comparison_operator"],
    check(node, context) {
      const { facts, codeHas } = context;
      if (!/^[=!]=$/.test(operatorOf(node))) return;
      const isInexact = (side: Node) => {
        const number = /^-?\d*\.\d+$/.test(side.text) ? Number(side.text) : 0;
        // 0.5 and 0.25 are stored exactly. 0.1 is not.
        return !Number.isInteger(number * 1024);
      };
      const sides = sidesOf(node) ?? [];
      if (!sides.some(isInexact)) return;
      const abs = facts.language === "python" ? "abs" : facts.language === "java" ? "Math.abs" : "fabs";
      const isTiny = `${abs}(${sides.map((side) => side.text).join(" - ")}) ${operatorOf(node) === "==" ? "<" : ">="} 1e-9`;
      const canCall = facts.language !== "cpp" || codeHas(/<(cmath|bits\/stdc\+\+\.h)>/);
      const isSimple = canCall && sides.every((side) => /^[\w.]+$/.test(side.text));
      return warning("Decimals such as 0.1 aren't stored exactly, so == can fail. Check that the difference is tiny instead.", {
        why: "The computer keeps only the nearest value it can store. That is why 0.1 + 0.2 == 0.3 is false.",
        fix: `Check that the two numbers are almost the same: ${isTiny}${canCall ? "" : ". It needs #include <cmath>"}`,
        edits: isSimple ? editNodes(context, [node, isTiny]) : undefined,
      });
    },
  },
  {
    nodeTypes: BINARY,
    check(node, context) {
      const { facts } = context;
      const [left, right] = sidesOf(node) ?? [];
      if (operatorOf(node) !== "^" || !left || !right) return;
      if (!/^(2|10)$/.test(left.text) && !/^[23]$/.test(right.text)) return;
      // x ^ 2 is also a real way to flip a bit, so it needs a sign that a power was meant.
      if (!/^(2|10)$/.test(left.text) && /[&|~]|<<|>>/.test(node.parent?.text ?? "")) return;
      const power = facts.language === "python" ? "**" : facts.language === "java" ? "Math.pow()" : "pow() or multiplication";
      // x ^ 2 with a plain x. Anything longer could be split in the wrong place.
      const isSimple = /^\w+$/.test(left.text) && /^[23]$/.test(right.text);
      const product = facts.language === "python" ? `${left.text} ** ${right.text}` : Array(Number(right.text) || 1).fill(left.text).join(" * ");
      return warning(`^ means XOR here, not "to the power of". Use ${power}.`, {
        why: `XOR compares the bits of two numbers, so 3 ^ 2 is 1 and not 9.`,
        fix: facts.language === "python" ? `Write a power with **: ${left.text.slice(0, 40)} ** ${right.text.slice(0, 40)}` : isSimple ? `Multiply the number by itself: ${product}` : `Use ${power}. For a power of 2 with a whole number n, 1 << n also works.`,
        edits: isSimple ? editNodes(context, [node, product]) : undefined,
      }, 0.75);
    },
  },
  {
    nodeTypes: ["call_expression", "method_invocation", "call"],
    check(node, { facts }) {
      const call = callOf(node)!;
      const known = call.args.length === 1 ? facts.evaluate(call.args[0]) : undefined;
      if (!known) return;
      const isWrong = (call.name === "sqrt" && known.value < 0) || (/^log(2|10)?$/.test(call.name) && known.value <= 0);
      if (!isWrong) return;
      const reason = `${call.name} has no answer for ${known.value}`;
      return facts.language === "python" ? bug(`${reason}, so this crashes.`, {
        why: `${call.name === "sqrt" ? "Only 0 and positive numbers have" : "Only positive numbers have"} an answer here, so Python stops the program.`,
        fix: `Check the value before you call ${call.name}, or correct the number that goes in.`,
      }) : warning(`${reason}, so the result isn't a number.`, {
        why: "The program keeps running, but this result is useless, and so is everything calculated from it.",
        fix: `Check the value before you call ${call.name}, or correct the number that goes in.`,
      });
    },
  },
  {
    nodeTypes: ["binary_expression", "boolean_operator"],
    check(node, context) {
      const { facts } = context;
      const operator = operatorOf(node);
      const isAnd = /^(&&|and)$/.test(operator);
      if (!isAnd && !/^(\|\||or)$/.test(operator)) return;
      const [left, right] = (sidesOf(node) ?? []).map((side) => {
        const inner = unwrap(side)!;
        const sides = /^(binary_expression|comparison_operator)$/.test(inner.type) ? sidesOf(inner) : undefined;
        const isText = /^(char_literal|character_literal|string_literal|string)$/.test(sides?.[1].type ?? "");
        const limit = sides && sides[0].type === "identifier" ? (isText ? sides[1].text : facts.evaluate(sides[1])?.value) : undefined;
        return limit === undefined ? undefined : { name: sides![0].text, operator: operatorOf(inner), limit };
      });
      if (!left || !right || left.name !== right.name) return;
      const isPython = facts.language === "python";
      // Next to another "and" or "or", brackets would decide what the change means.
      const isAlone = !/^(binary_expression|boolean_operator)$/.test(node.parent?.type ?? "");
      const [and, or] = isPython ? ["and", "or"] : ["&&", "||"];
      const withOperator = (text: string) => (isAlone ? editNodes(context, [node.childForFieldName("operator"), text]) : undefined);

      if (!isAnd && left.operator === "!=" && right.operator === "!=" && left.limit !== right.limit) {
        return warning(`This is always true, because ${left.name} can't equal both values at once. Use ${facts.language === "python" ? "and" : "&&"}.`, {
          why: `Whatever ${left.name} is, it differs from at least one of the two values. The check never stops anything.`,
          fix: `Both parts must hold at the same time, so join them with ${and}.`,
          edits: withOperator(and!),
        }, 0.95);
      }
      if (isAnd && left.operator === "==" && right.operator === "==" && left.limit !== right.limit) {
        return warning(`This is never true, because ${left.name} can't equal both values at once. Use ${facts.language === "python" ? "or" : "||"}.`, {
          why: "The code behind this check never runs.",
          fix: `One match is enough here, so join the parts with ${or}.`,
          edits: withOperator(or!),
        }, 0.95);
      }
      if (typeof left.limit !== typeof right.limit) return;
      const above = [left, right].find((side) => /^>=?$/.test(side.operator));
      const below = [left, right].find((side) => /^<=?$/.test(side.operator));
      if (!isAnd || !above || !below) return;
      const canBoth = above.limit < below.limit || (above.limit === below.limit && above.operator === ">=" && below.operator === "<=");
      if (!canBoth) return warning(`This is never true, because no ${left.name} passes both parts.`, {
        why: "The code behind this check never runs.",
        fix: `To test for values outside a range, join the parts with ${or}. To test for values inside it, swap the two limits: ${left.name} ${above.operator} ${below.limit} ${and} ${left.name} ${below.operator} ${above.limit}`,
      }, 0.95);
    },
  },
];

function divideByZero(what: string, divisor: string, language: string, isFloat: boolean) {
  const check = language === "python" ? `if ${divisor} != 0:` : `if (${divisor} != 0) { ... }`;
  const fix = /^-?[\d.]+f?$/i.test(divisor)
    ? "Nothing can be divided by 0. Put the number you meant there."
    : /one pass of the loop/.test(what)
      ? `Start the loop one step later so that it skips 0, or divide only when it is safe: ${check}`
      : `${/^\w+$/.test(divisor) ? `Give ${divisor} the value you meant.` : `Find out why ${divisor} is 0.`} If it can really be 0, divide only when it isn't: ${check}`;
  if (isFloat && language !== "python") {
    const why = "The program keeps running, but this result is useless, and so is everything calculated from it.";
    return warning(`${what}. The result is infinity or "not a number".`, { why, fix }, 0.95);
  }
  return bug(`${what}, so the program crashes.`, { why: "No number is the answer to a division by 0, so the whole program stops at this line.", fix });
}

function outsideBrackets(node: Node): Node | null {
  let parent = node.parent;
  while (parent?.type === "parenthesized_expression") parent = parent.parent;
  return parent;
}

/** True for double x = a / b, x = a / b, and return a / b from a function that returns a decimal. */
function isStoredAsFloat(node: Node, parent: Node | null, context: Context): boolean {
  const { facts } = context;
  if (!parent) return false;
  // (double)(a / b), and a / b * 100 on the way into a double
  if (parent.type === "cast_expression") return /^(double|float)$/.test(field(parent, "type")) && node.parent?.type === "parenthesized_expression";
  if (parent.type === "binary_expression" && operatorOf(parent) === "*") return isStoredAsFloat(parent, outsideBrackets(parent), context);
  if (parent.type === "init_declarator" || parent.type === "variable_declarator") {
    return facts.hasType(field(parent, "declarator") || field(parent, "name"), /^(const )?(double|float|long double)$/, node);
  }
  if (parent.type === "assignment_expression") {
    return /^[-+]?=$/.test(operatorOf(parent)) && facts.kindOf(parent.childForFieldName("left")) === "float";
  }
  if (parent.type !== "return_statement") return false;
  let fn: Node | null = parent;
  while (fn && !/^(function_definition|method_declaration|lambda_expression)$/.test(fn.type)) fn = fn.parent;
  return /^(double|float|long double)$/.test(fn ? field(fn, "type") : "");
}


/** The same calculation in 64 bits, if putting 1LL * in front is enough. */
function widen(value: Node, facts: Context["facts"]): string | undefined {
  const isPlain = (side: Node) => /^-?\w+$/.test(side.text);
  if (value.type !== "binary_expression" || !/^[-+*]$/.test(operatorOf(value)) || !sidesOf(value)?.every(isPlain)) return;
  return `${facts.language === "java" ? "1L" : "1LL"} * ${value.text}`;
}
