import type { Node } from "../parser";
import { bug, editNodes, replaceOnLine, warning, type Finding, type Rule } from "../rule";
import {
  all,
  BLOCKS,
  callOf,
  completes,
  field,
  FUNCTIONS,
  functionOf,
  isEndless,
  LOOPS,
  mentions,
  nextStatement,
  operatorOf,
  rootName,
  sidesOf,
  statementsOf,
  unwrap,
} from "../syntax";

/** Mistakes in the order of steps: unset variables, missing returns, dead code, and conditions that always or never hold. */

const LITERAL = /^(number_literal|decimal_integer_literal|integer|string_literal|string|char_literal|character_literal)$/;
const COMPARISON = /^(<|>|<=|>=|==|!=)$/;

export const flowRules: Rule[] = [
  {
    nodeTypes: ["declaration", "local_variable_declaration"],
    check(node, context) {
      const { facts } = context;
      const fn = functionOf(node);
      if (!fn.parent || /^(static|extern|thread_local)\b/.test(node.text)) return;
      if (facts.language === "cpp" && !/^(int|long|long long|double|float|char|bool|short|ll|size_t|unsigned.*)$/.test(field(node, "type"))) return;
      for (const declarator of node.childrenForFieldName("declarator")) {
        const isBare = /^(identifier|array_declarator)$/.test(declarator!.type) || (declarator!.type === "variable_declarator" && !declarator!.childForFieldName("value"));
        const name = field(declarator!, "name") || /^\w+/.exec(declarator!.text)?.[0] || "";
        const read = isBare && name ? firstRead(name, node) : undefined;
        if (!read) continue;
        const line = read.startPosition.row + 1;
        const start = startingValue(read);
        const isPlain = declarator!.type === "identifier" || declarator!.type === "variable_declarator";
        const answer = {
          why:
            facts.language === "java"
              ? "Java refuses to run a program that could read a variable before it has a value."
              : "Until you store something, the variable holds whatever was left in that memory. The answer can change from run to run.",
          fix: start
            ? `Start it at ${start}, because line ${line} ${start === "0" ? "adds to it" : "multiplies it"}.`
            : `Give ${name} its first value on this line. Use 0 for a sum or a counter, 1 for a product, and the first item when you look for the largest or smallest.`,
          edits: start && isPlain ? editNodes(context, [declarator, `${name} = ${start}`]) : undefined,
        };
        return facts.language === "java"
          ? bug(`Doesn't compile: ${name} has no value when line ${line} uses it.`, answer, 0.95)
          : warning(`${name} has no starting value, but line ${line} uses it, so the result is random. Set it first, for example to 0.`, answer, 0.9);
      }
    },
  },
  {
    nodeTypes: ["function_definition", "method_declaration"],
    check(fn, { facts }) {
      const body = fn.childForFieldName("body");
      if (!body || !BLOCKS.has(body.type)) return;
      const returns = all(body, "return_statement", "co_return_statement").filter((r) => functionOf(r).id === fn.id);
      const name = field(fn, "name") || field(fn.childForFieldName("declarator") ?? fn, "declarator");

      if (facts.language === "python") {
        const type = field(fn, "return_type");
        if (!type || /None|NoReturn|Never|Iterator|Generator|Iterable/.test(type) || returns.length > 0) return;
        const isStub = statementsOf(body).every((s) => /^(pass_statement|raise_statement)$/.test(s.type) || /^("""|'''|"|\.\.\.)/.test(s.text));
        if (isStub || all(body, "yield", "raise_statement", "assert_statement").length > 0) return;
        return warning(`${name} should return ${type}, but it never returns anything, so it gives None.`, {
          why: `Whoever calls ${name} gets None, and calculating with None crashes.`,
          fix: "Add a return with the result as the last line of the function.",
        }, 0.9);
      }
      const type = field(fn, "type");
      const isPlain = facts.language === "java" || fn.childForFieldName("declarator")?.type === "function_declarator";
      if (!type || type === "void" || type === "auto" || name === "main" || !isPlain) return;
      if (all(body, "throw_statement", "asm_statement", "gnu_asm_expression").length > 0 && returns.length === 0) return;
      if (!completes(body)) return;
      if (returns.length === 0) {
        if (/\b[A-Z_]{4,}\s*\(/.test(body.text)) return;
        return bug(`${name} should return ${type}, but it never returns anything.`, {
          why: "The function works out its result and then throws it away. The caller gets a random value, or the program doesn't compile.",
          fix: "Add a return with the result as the last line of the function.",
        }, 0.95);
      }
      if (facts.language === "java") return bug(`Doesn't compile, because ${name} can reach its end without returning ${type}.`, {
        why: "The compiler refuses the whole file, so the program can't start at all.",
        fix: "Some path through the function skips every return. Add one after the last if or loop, with the answer for that case.",
      });
      return warning(`${name} can reach its end without returning anything, and then it gives a random value. Add a return at the end.`, {
        why: "It works for some inputs and gives nonsense for the ones that skip every return.",
        fix: "Add a return after the last if or loop, with the answer for the inputs that none of the other returns cover.",
      }, 0.85);
    },
  },
  {
    nodeTypes: ["return_statement", "break_statement", "continue_statement", "throw_statement", "raise_statement"],
    check(node, { facts }) {
      const next = nextStatement(node);
      if (!next || !BLOCKS.has(node.parent?.type ?? "") || /^(preproc|labeled|case|switch|function_def|class|decorated)/.test(next.type)) return;
      if (/^\s*(yield|break)\b/.test(next.text) && facts.language !== "java") return;
      const line = next.startPosition.row + 1;
      const word = node.type.replace("_statement", "");
      const answer = {
        why: facts.language === "java" ? "Java refuses to run a program with a line that can never be reached." : `The program leaves at this ${word}, so whatever the line below should do doesn't happen.`,
        fix: `If line ${line} matters, move it above this ${word}. If the ${word} should only happen sometimes, put it inside an if. Otherwise delete line ${line}.`,
      };
      return facts.language === "java"
        ? bug(`Doesn't compile, because line ${line} can never run after this ${word}.`, answer)
        : warning(`Line ${line} never runs, because this ${word} comes first.`, answer, 0.9);
    },
  },
  {
    nodeTypes: ["if_statement", "for_statement", "while_statement"],
    check(node, context) {
      const { facts } = context;
      if (facts.language === "python") return;
      const field = node.type === "if_statement" ? "consequence" : "body";
      const target = node.childForFieldName(field) ?? node.children.find((c) => c?.type === ";" && c.startIndex > node.childForFieldName("condition")!.endIndex);
      if (target?.text !== ";") return;
      if (node.type === "if_statement") {
        if (node.childForFieldName("alternative")) return;
        return warning("The semicolon ends this if right away, so the code below it always runs. Remove the semicolon.", {
          why: "The if controls only that semicolon. The block below it runs whether the condition is true or false.",
          fix: "Take the semicolon away, so the if controls the block below it.",
          edits: editNodes(context, [target, ""]),
        }, 0.95);
      }
      // Loops such as while (*a++ = *b++); do their work in the header.
      if (!BLOCKS.has(nextStatement(node)?.type ?? "") || target.startPosition.row !== node.startPosition.row) return;
      return warning("The semicolon ends this loop right away, so the block below it runs only once. Remove the semicolon.", {
        why: "The loop repeats nothing at all. Then the block below it runs a single time.",
        fix: "Take the semicolon away, so the loop repeats the block below it.",
        edits: editNodes(context, [target, ""]),
      }, 0.95);
    },
  },
  {
    nodeTypes: ["binary_expression", "boolean_operator"],
    check(node, context) {
      if (!/^(\|\||&&|or|and)$/.test(operatorOf(node))) return;
      const [left, right] = (sidesOf(node) ?? []).map((side) => unwrap(side)!);
      // Python code uses "x or 5" for a default value, so the left side must be a comparison.
      const isComparison = left && /^(==|!=|<|>|<=|>=|in)$/.test(operatorOf(left));
      if (!right || !isComparison || !LITERAL.test(right.type) || right.text === "0") return;
      // Old Python code writes "x and 1 or 2" for a choice.
      if (/^(boolean_operator|parenthesized_expression)$/.test(node.parent?.type ?? "") && operatorOf(node) === "and") return;
      const name = sidesOf(left)?.[0].text ?? "x";
      return warning(`"${operatorOf(node)} ${right.text}" doesn't compare anything. Write the full comparison: ${name} ${operatorOf(left)} ${right.text}.`, {
        why: `The computer reads the two sides separately. ${right.text} on its own always counts as true, so it doesn't test ${name} at all.`,
        fix: `Say what you compare on both sides: ${left.text} ${operatorOf(node)} ${name} ${operatorOf(left)} ${right.text}`,
        edits: operatorOf(left) === "in" ? undefined : editNodes(context, [right, `${name} ${operatorOf(left)} ${right.text}`]),
      }, 0.95);
    },
  },
  {
    nodeTypes: ["binary_expression"],
    check(node, context) {
      const { facts } = context;
      const [left, right] = sidesOf(node) ?? [];
      if (facts.language !== "cpp" || !/^[<>]=?$/.test(operatorOf(node)) || left?.type !== "binary_expression") return;
      if (!/^[<>]=?$/.test(operatorOf(left))) return;
      const middle = sidesOf(left)?.[1].text;
      const full = `${left.text} && ${middle} ${operatorOf(node)} ${right!.text}`;
      // Around another operator, or with a call that would run twice, it needs a closer look.
      const isSimple = !full.includes("(") && (node.parent?.type !== "binary_expression" || /^(&&|\|\|)$/.test(operatorOf(node.parent)));
      return warning(`This compares true or false with ${right!.text}. Write it in two parts: ${left.text} && ${middle} ${operatorOf(node)} ${right!.text}.`, {
        why: `C++ works from left to right. ${left.text} gives true or false, which counts as 1 or 0, and only that is compared with ${right!.text}.`,
        fix: "Compare twice and join the two parts with &&.",
        edits: isSimple ? editNodes(context, [node, full]) : undefined,
      }, 0.9);
    },
  },
  {
    nodeTypes: ["binary_expression", "comparison_operator"],
    check(node, { facts }) {
      const [left, right] = sidesOf(node) ?? [];
      const operator = operatorOf(node);
      if (!left || left.type !== "identifier" || left.text !== right?.text || !COMPARISON.test(operator)) return;
      // x != x is a known test for "not a number".
      if (facts.kindOf(left) !== "int" && facts.kindOf(left) !== "text") return;
      return warning(`This compares ${left.text} with itself, so the answer is always the same.`, {
        why: "The check can't tell anything apart, so the code always goes the same way.",
        fix: `One side should be something else. Look for the variable that you wanted to compare ${left.text} with.`,
      }, 0.9);
    },
  },
  {
    nodeTypes: ["expression_statement"],
    check(node, context) {
      const { facts } = context;
      const inner = node.namedChild(0);
      if (!inner || !/^(binary_expression|comparison_operator|binary_operator)$/.test(inner.type)) return;
      // Bit shifts are also how C++ prints. Python uses | and >> to connect steps.
      if (!/^([-+*/%]|==|!=|<|>|<=|>=)$/.test(operatorOf(inner)) || inner.namedChildren.some((c) => /<<|>>/.test(c!.text))) return;
      if (node.nextNamedSibling === null && node.parent?.type === "module" && facts.language === "python") return;
      const hint = operatorOf(inner) === "==" ? " Use = to store a value." : " Its result isn't stored.";
      const isStore = operatorOf(inner) === "==" && /^\w+$/.test(sidesOf(inner)?.[0].text ?? "");
      const answer = {
        why: "The computer works out a result and then forgets it. No variable changes.",
        fix: isStore ? "== only compares. Use a single = to put the value into the variable." : `Store the result in a variable, for example result = ${inner.text}`,
        edits: isStore ? editNodes(context, [inner.childForFieldName("operator") ?? inner.child(1), "="]) : undefined,
      };
      return facts.language === "java" ? bug(`Doesn't compile, because this line does nothing.${hint}`, answer) : warning(`This line does nothing.${hint}`, answer, 0.85);
    },
  },
  {
    nodeTypes: ["assignment_expression", "assignment"],
    check(node, context) {
      const [left, right] = [node.childForFieldName("left"), node.childForFieldName("right")];
      if (!left || !right) return;
      // At the top of a Python file or class, x = x copies an outer name on purpose.
      const isCopy = context.facts.language === "python" && (functionOf(node).type === "module" || node.parent?.parent?.parent?.type === "class_definition");
      if (left.text === right.text && operatorOf(node) !== "+=" && left.type === "identifier" && !isCopy) {
        const ownField = context.facts.language === "java" ? `this.${left.text}` : `this->${left.text}`;
        const hasField = context.nodes("field_declaration").some((d) => new RegExp(`\\b${left.text}\\b`).test(d.text));
        const isSetter = context.facts.language === "java" ? ` To set the object's own field, write this.${left.text} = ${left.text}.` : "";
        return warning(`This stores ${left.text} in itself, so nothing changes.${isSetter}`, {
          why: hasField && context.facts.language !== "python" ? "Both names mean the parameter here, because it hides the field with the same name. The object never gets the value." : "The line looks as if it does something, but every variable stays as it was.",
          fix: hasField && context.facts.language !== "python" ? `Write ${ownField} for the field of the object: ${ownField} = ${left.text}` : "One of the two names should be a different variable. In a class, the object's own value is usually on the left.",
          edits: hasField && context.facts.language !== "python" ? editNodes(context, [left, ownField]) : undefined,
        }, 0.9);
      }
      const between = context.code.slice(left.endIndex, right.startIndex + 2);
      const sign = /^\s*=([-+]) $/.exec(between)?.[1] ?? /^\s+=([-+])\s$/.exec(between)?.[1];
      if (!sign || !/^[-+]/.test(right.text)) return;
      return {
        ...warning(`"=${sign}" stores the value ${sign === "+" ? "" : "with a minus sign "}instead of ${sign === "+" ? "adding" : "subtracting"} it. Use ${sign}=.`, {
          why: `The old value of ${left.text} is lost, so a sum or a counter only keeps the last step.`,
          fix: `The sign goes before the =: ${left.text} ${sign}= ${right.text.slice(1).trim()}`,
        }, 0.95),
        suggestedReplacement: replaceOnLine(context, node, `${left.text} ${sign}= ${right.text.slice(1).trim()}`),
      };
    },
  },
  {
    // a = b; b = a;
    nodeTypes: ["expression_statement"],
    check(node, context) {
      const { language } = context.facts;
      const read = (statement: Node | null) => /^(\w+(?:\[\w+\])?) = (\w+(?:\[\w+\])?);?$/.exec(statement?.text ?? "");
      const [first, second] = [read(node), read(nextStatement(node))];
      if (!first || !second || first[1] !== second[2] || first[2] !== second[1] || first[1] === first[2] || /^\d/.test(first[2]!)) return;
      const swap = language === "cpp" ? `std::swap(${first[1]}, ${first[2]});` : `${first[1]}, ${first[2]} = ${first[2]}, ${first[1]}`;
      const next = nextStatement(node)!;
      // It replaces both lines, so each statement needs a line of its own.
      const isAlone = next.startPosition.row === node.startPosition.row + 1 && [node, next].every((s) => context.lines[s.startPosition.row]!.trim() === s.text);
      const indent = context.lines[node.startPosition.row]!.slice(0, node.startPosition.column);
      return warning(`This doesn't swap: ${first[1]} is already overwritten when the next line reads it. Keep the old value in a third variable.`, {
        why: `After this line both variables hold the same value, and the old ${first[1]} is gone. The next line copies that same value back.`,
        fix: language === "java" ? `Save one value first: int old = ${first[1]}; then ${first[1]} = ${first[2]}; and then ${first[2]} = old;` : `Swap both at once: ${swap}`,
        edits: isAlone && language !== "java" ? [{ startLine: node.startPosition.row + 1, endLine: node.startPosition.row + 2, newText: `${indent}${swap}` }] : undefined,
      }, 0.95);
    },
  },
  {
    nodeTypes: ["if_statement"],
    check(node): Finding | undefined {
      const seen = new Map<string, number>();
      for (let current: Node | null = node; current; ) {
        const condition = unwrap(current.childForFieldName("condition"));
        if (condition && !/[(]|\+\+|--/.test(condition.text)) {
          const earlier = seen.get(condition.text);
          if (earlier) return warning(`Line ${condition.startPosition.row + 1} repeats the condition "${condition.text.slice(0, 40)}", so that branch never runs.`, {
            why: "Only the first branch that fits runs, so the later one can never be reached.",
            fix: "Change the repeated condition to the case that you meant, or delete that branch.",
          }, 0.95);
          seen.set(condition.text, condition.startPosition.row + 1);
        }
        const others: Node[] = current.childrenForFieldName("alternative").filter((n) => n !== null);
        if (others.length > 1) {
          for (const { text, startPosition } of others.map((o) => o.childForFieldName("condition")).filter((n) => n !== null)) {
            if (seen.has(text)) return warning(`Line ${startPosition.row + 1} repeats the condition "${text.slice(0, 40)}", so that branch never runs.`, {
              why: "Only the first branch that fits runs, so the later one can never be reached.",
              fix: "Change the repeated condition to the case that you meant, or delete that branch.",
            }, 0.95);
            seen.set(text, startPosition.row + 1);
          }
          return;
        }
        const next: Node | undefined = others[0];
        current = next?.type === "else_clause" ? next.namedChild(0) : (next ?? null);
        if (current?.type !== "if_statement" && current?.type !== "elif_clause") return;
      }
    },
  },
  {
    // if (score > 50) ... else if (score > 90)
    nodeTypes: ["if_statement"],
    check(node, { facts }) {
      const limits: { name: string; operator: string; value: number }[] = [];
      for (const condition of conditionsOf(node)) {
        const sides = /^(binary_expression|comparison_operator)$/.test(condition.type) ? sidesOf(condition) : undefined;
        const value = sides?.[0].type === "identifier" ? facts.evaluate(sides[1])?.value : undefined;
        if (value === undefined) continue;
        const [name, operator] = [sides![0].text, operatorOf(condition)];
        const earlier = limits.find((limit) => limit.name === name && covers(limit, operator, value));
        const line = condition.startPosition.row + 1;
        if (earlier) return warning(`Line ${line} never runs its branch, because ${name} ${earlier.operator} ${earlier.value} already catches those values. Check the stricter condition first.`, {
          why: "The branches are tried from top to bottom, and only the first one that fits runs.",
          fix: `Put the branch on line ${line} above the one with ${name} ${earlier.operator} ${earlier.value}. Go from the strictest condition to the loosest.`,
        }, 0.95);
        limits.push({ name, operator, value });
      }
    },
  },
  {
    // void swap(int a, int b), which only changes its own copies
    nodeTypes: ["function_definition", "method_declaration"],
    check(fn, context) {
      const { facts } = context;
      if (facts.language === "python" || field(fn, "type") !== "void") return;
      const list = fn.childForFieldName("parameters") ?? fn.childForFieldName("declarator")?.childForFieldName("parameters");
      const body = fn.childForFieldName("body");
      const parameters = list ? statementsOf(list) : [];
      const names = parameters.map((p) => p.childForFieldName("declarator") ?? p.childForFieldName("name"));
      if (!body || names.length < 2 || names.some((n) => n?.type !== "identifier")) return;
      if (parameters.some((p) => !/^(int|long|long long|double|float|char|bool|boolean|string|String)$/.test(field(p, "type")))) return;
      const steps = statementsOf(body);
      const known = new Set(names.map((n) => n!.text));
      for (const step of steps) if (/declaration$/.test(step.type)) for (const id of all(step, "identifier")) known.add(id.text);
      const isOwnStep = (step: Node) => /declaration$/.test(step.type) || (step.namedChild(0)?.type === "assignment_expression" && known.has(field(step.namedChild(0)!, "left")));
      const changes = steps.some((step) => names.some((n) => field(step.namedChild(0)!, "left") === n!.text));
      if (steps.length < 2 || !steps.every(isOwnStep) || !changes || /\(/.test(body.text)) return;
      const isOneLine = context.facts.language === "cpp" && list!.startPosition.row === fn.startPosition.row;
      return warning(`This only changes its own copies of ${[...names].map((n) => n!.text).join(" and ")}, so the caller sees no difference.${facts.language === "cpp" ? " Add & to the parameters." : ""}`, {
        why: "The function gets copies of the values. The variables of the caller stay as they were.",
        fix: facts.language === "cpp" ? "Put & before the parameter names, so the function works on the caller's own variables." : "Java always passes copies of numbers and text. Return the new value and store it, or keep the values in an array or an object.",
        edits: isOneLine ? editNodes(context, ...names.map((n): [Node, string] => [n!, `&${n!.text}`])) : undefined,
      }, 0.95);
    },
  },
  {
    // return 1 from void, or return; from a function with a result
    nodeTypes: ["return_statement"],
    check(node, { facts }) {
      if (facts.language === "python") return;
      const fn = functionOf(node);
      if (!/^(function_definition|method_declaration)$/.test(fn.type)) return;
      const type = field(fn, "type");
      const name = field(fn, "name") || field(fn.childForFieldName("declarator") ?? fn, "declarator");
      const value = node.namedChild(0);
      if (type === "void" && value && !/call_expression|method_invocation|assignment|cast/.test(value.type) && fn.childForFieldName("declarator")?.type !== "pointer_declarator") {
        return bug(`Doesn't compile, because ${name} is void and can't return a value.`, {
          why: "The compiler refuses the whole file, so the program can't start at all.",
          fix: `void means "gives nothing back". Write the type of the result in place of void, or use a plain return; without a value.`,
        }, 0.95);
      }
      if (!value && /^(int|long|double|bool|boolean|string|String|long long|float|char)$/.test(type)) return bug(`Doesn't compile, because ${name} must return ${type}.`, {
        why: "The compiler refuses the whole file, so the program can't start at all.",
        fix: `Put the result after return. If ${name} has no result, change ${type} to void.`,
      }, 0.95);
      // return &x, where x ends with the function
      const target = value?.type === "pointer_expression" && value.text.startsWith("&") ? value.childForFieldName("argument") : null;
      if (target?.type === "identifier" && facts.isLocal(target.text, node) && !facts.hasType(target.text, /&|static/, node) && !new RegExp(`static[^;]*\\b${target.text}\\b|&\\s*${target.text}\\s*[=,)]`).test(fn.text.slice(0, node.startIndex - fn.startIndex))) {
        return bug(`${target.text} stops existing when ${name} returns, so the caller gets a broken pointer.`, {
          why: "The memory of a local variable is reused right after the function ends. Reading it can crash or give a random value.",
          fix: `Return the value itself, without & and with a normal type instead of a pointer.`,
        }, 0.9);
      }
    },
  },
  {
    // Changing a const or final variable
    nodeTypes: ["assignment_expression", "update_expression"],
    check(node, { codeHas, facts, nodes }) {
      const target = node.type === "update_expression" ? (node.childForFieldName("argument") ?? node.namedChild(0)) : node.childForFieldName("left");
      if (facts.language === "python" || target?.type !== "identifier") return;
      if (!codeHas(new RegExp(`\\b(const|constexpr|final)\\b[^;{}()]*\\b${target.text}\\b`))) return;
      const fn = functionOf(node);
      const declarations = nodes("declaration", "local_variable_declaration").filter(
        (d) => functionOf(d).id === fn.id && facts.isSameVariable(target.text, d, node) && d.childrenForFieldName("declarator").some((x) => /^\w+/.exec(x!.text)?.[0] === target.text),
      );
      const [fixed] = declarations;
      if (declarations.length !== 1 || !/^(const|constexpr|final)\b/.test(fixed!.text) || !/=|\{/.test(fixed!.text)) return;
      return bug(`Doesn't compile, because ${target.text} is ${facts.language === "java" ? "final" : "const"} and can't change.`, {
        why: "The compiler refuses the whole file, so the program can't start at all.",
        fix: `If the value has to change, remove ${facts.language === "java" ? "final" : "const"} where ${target.text} is declared. Otherwise store the new value in another variable.`,
      }, 0.95);
    },
  },
  {
    // int n = "5" and String s = 5
    nodeTypes: ["init_declarator", "variable_declarator"],
    check(node, context) {
      const { facts } = context;
      if (facts.language === "python") return;
      const type = field(node.parent!, "type").replace("std::", "");
      const value = node.childForFieldName("value");
      const name = node.childForFieldName("declarator") ?? node.childForFieldName("name");
      if (!value || name?.type !== "identifier") return;
      const number = /^"(-?\d+(\.\d+)?)"$/.exec(value.text)?.[1];
      const isNumber = number && (/^(double|float)$/.test(type) ? type === "double" || /cpp/.test(facts.language) : !number.includes("."));
      if (/^(int|long|double|float|long long|boolean)$/.test(type) && value.type === "string_literal") return bug(`Doesn't compile, because ${name.text} holds a ${type} and ${value.text.slice(0, 20)} is text.`, {
        why: "The compiler refuses the whole file, so the program can't start at all.",
        fix: isNumber ? "Quotes turn a number into text. Leave them out." : `Give ${name.text} a value of type ${type}, or change its type to ${facts.language === "java" ? "String" : "string"}.`,
        edits: isNumber ? editNodes(context, [value, number]) : undefined,
      }, 0.95);
      if (/^(string|String)$/.test(type) && /^(number_literal|decimal_\w+_literal)$/.test(value.type) && value.text !== "0") return bug(`Doesn't compile, because ${name.text} holds text. Write "${value.text}".`, {
        why: "The compiler refuses the whole file, so the program can't start at all.",
        fix: `Put the value in quotes to make it text. If you want to calculate with it, change the type of ${name.text} to int.`,
        edits: editNodes(context, [value, `"${value.text}"`]),
      }, 0.95);
    },
  },
  {
    // A case that runs on into the next one
    nodeTypes: ["case_statement", "switch_block_statement_group"],
    check(node, { lines }) {
      const next = nextStatement(node);
      const steps = statementsOf(node).filter((s) => s.type !== "switch_label" && s.id !== node.childForFieldName("value")?.id);
      const last = steps.at(-1);
      if (!last || next?.type !== node.type || !completes(last)) return;
      const between = lines.slice(last.startPosition.row, next.startPosition.row + 1).join("\n");
      if (/fall|\[\[/i.test(between) || statementsOf(next).every((s) => s.type === "switch_label")) return;
      const { row, column } = last.startPosition;
      const end = last.endPosition.row;
      // On its own line below, or right after a case that is one line long
      const text = lines[row]!.slice(0, column).trim() === "" ? `${lines[end]}\n${lines[row]!.slice(0, column)}break;` : `${lines[end]} break;`;
      const isLastOnLine = lines[end]!.length === last.endPosition.column;
      return warning(`This case has no break, so line ${next.startPosition.row + 1} runs too.`, {
        why: "A switch doesn't stop at the next case by itself. It keeps going until it meets a break.",
        fix: "End the case with break;",
        edits: isLastOnLine ? [{ startLine: end + 1, endLine: end + 1, newText: text }] : undefined,
      }, 0.8);
    },
  },
  {
    // if (x)
    //     a();
    //     b();   <- looks as if it belongs to the if
    nodeTypes: ["if_statement", "for_statement", "while_statement"],
    check(node, { facts, lines }) {
      const body = node.childForFieldName(node.type === "if_statement" ? "consequence" : "body");
      const next = nextStatement(node);
      if (facts.language === "python" || !body || !next || BLOCKS.has(body.type) || body.text === ";") return;
      if (node.childForFieldName("alternative") || /^(if|for|while|switch|do|try)_/.test(body.type)) return;
      const column = (n: Node) => lines[n.startPosition.row]!.search(/\S/);
      const isOwnLine = (n: Node) => column(n) === n.startPosition.column;
      if (body.startPosition.row === node.startPosition.row || next.startPosition.row !== body.endPosition.row + 1) return;
      if (!isOwnLine(body) || !isOwnLine(next) || column(next) !== column(body) || column(next) <= column(node)) return;
      const word = node.type.replace("_statement", "");
      let last = next;
      for (let s = nextStatement(last); s && isOwnLine(s) && column(s) === column(body); s = nextStatement(s)) last = s;
      const header = body.startPosition.row;
      const isPlainHeader = header === node.startPosition.row + 1 && !lines[header - 1]!.includes("//");
      const [first, end] = [header, last.endPosition.row + 1];
      return warning(`Line ${next.startPosition.row + 1} is indented like part of this ${word}, but it isn't. Put both lines in { }.`, {
        why: `Without { }, only the first line belongs to the ${word}. ${word === "if" ? "The next line always runs" : "The next line runs once, after the loop"}, however it is indented.`,
        fix: `Open { after the condition of the ${word} and close } after the last line that belongs to it.`,
        edits: isPlainHeader
            ? [
                { startLine: first, endLine: first, newText: `${lines[first - 1]} {` },
                { startLine: end, endLine: end, newText: `${lines[end - 1]}\n${" ".repeat(column(node))}}` },
              ]
            : undefined,
      }, 0.9);
    },
  },
  {
    // Using an object that is still null
    nodeTypes: ["method_invocation", "field_access", "field_expression", "pointer_expression", "attribute", "subscript"],
    check(node, { facts }) {
      if (node.type === "pointer_expression" && !node.text.startsWith("*")) return;
      if (node.type === "field_expression" && !node.text.includes("->")) return;
      const object = node.childForFieldName("object") ?? node.childForFieldName("argument") ?? node.childForFieldName("value");
      if (object?.type !== "identifier" || rootName(object) !== object.text) return;
      const stored = facts.lastValue(object.text, node);
      if (!stored || !/^(null_literal|null|none)$/.test(stored.type)) return;
      if (functionOf(node).id !== functionOf(stored).id) return;
      return bug(`${object.text} is still ${stored.text} here, so this crashes.`, {
        why: `${stored.text} means "nothing". There is no object whose value or function could be used.`,
        fix: `Store a real object in ${object.text} first. If it can be empty, check before you use it: ${facts.language === "python" ? `if ${object.text} is not None:` : facts.language === "java" ? `if (${object.text} != null) { ... }` : `if (${object.text}) { ... }`}`,
      }, 0.95);
    },
  },
  {
    // Adding or removing items while a loop goes through them
    nodeTypes: ["for_range_loop", "enhanced_for_statement", "for_statement"],
    check(loop, context) {
      const { facts } = context;
      const list = loop.childForFieldName("right") ?? loop.childForFieldName("value");
      const body = loop.childForFieldName("body");
      if (list?.type !== "identifier" || !body || (loop.type === "for_statement" && facts.language !== "python")) return;
      const change = all(body, "call_expression", "method_invocation", "call").find((node) => {
        const call = callOf(node)!;
        return call.object?.text === list.text && /^(remove|erase|insert|push_back|emplace_back|pop_back|clear|add|pop|append|discard|popitem)$/.test(call.name);
      });
      // Adding to a set or map while looping is also unsafe, but adding to a Python list can be on purpose.
      if (!change || (facts.language === "python" && callOf(change)!.name === "append")) return;
      const statement = change.parent!;
      const next = nextStatement(statement);
      if ((next && !completes(next)) || !completes(body)) return;
      const reason = `Changes ${list.text} while the loop is going through it`;
      return facts.language === "python"
        ? warning(`${reason}, so items get skipped or it crashes. Loop over a copy.`, {
            why: "The loop counts its position in the list. After an item is removed, the others move up and the next one is missed. A set or dictionary stops the program.",
            fix: `Go through a copy and change the original: for ... in list(${list.text}):`,
            edits: editNodes(context, [list, `list(${list.text})`]),
          }, 0.85)
        : bug(`${reason}, which breaks the loop. Collect the changes and apply them after it.`, {
            why: facts.language === "java" ? "Java notices the change and stops the program with a ConcurrentModificationException." : "The loop keeps using the old memory of the container, so the program can crash.",
            fix: facts.language === "java"
              ? `To remove items, use ${list.text}.removeIf(x -> condition) in place of the loop. To add items, collect them in a second list and call addAll after the loop.`
              : "Collect the items in a second vector and add or remove them after the loop.",
          }, 0.85);
    },
  },
];

/** 0 for total += x or count++, and 1 for product *= x. Nothing if the first use says less. */
function startingValue(read: Node): "0" | "1" | undefined {
  const { parent } = read;
  if (parent?.type === "update_expression") return "0";
  if (parent?.type !== "assignment_expression" || parent.childForFieldName("left")?.id !== read.id) return;
  return ({ "+=": "0", "-=": "0", "*=": "1" } as const)[operatorOf(parent)];
}

/** All conditions of an if, else if, else if chain. */
function conditionsOf(node: Node): Node[] {
  // An else if inside a longer chain was already checked with it.
  if (node.parent?.type === "else_clause" || (node.parent?.type === "if_statement" && node.parent.childForFieldName("alternative")?.id === node.id)) return [];
  const conditions: Node[] = [];
  for (let current: Node | null | undefined = node; current; ) {
    const condition = unwrap(current.childForFieldName("condition"));
    if (condition) conditions.push(condition);
    const others: (Node | null)[] = current.childrenForFieldName("alternative");
    if (others.some((o) => o?.type === "elif_clause")) return [...conditions, ...others.map((o) => o?.childForFieldName("condition")).filter((c) => !!c)];
    const next: Node | null | undefined = others[0]?.type === "else_clause" ? others[0].namedChild(0) : others[0];
    current = next?.type === "if_statement" ? next : undefined;
  }
  return conditions;
}

/** True if every value that passes the second comparison already passed the first. */
function covers(first: { operator: string; value: number }, operator: string, value: number): boolean {
  const [a, b] = [first.value, value];
  if (/^>=?$/.test(first.operator) && /^(>=?|==)$/.test(operator)) return b > a || (b === a && (first.operator === ">=" || operator === ">"));
  if (/^<=?$/.test(first.operator) && /^(<=?|==)$/.test(operator)) return b < a || (b === a && (first.operator === "<=" || operator === "<"));
  return first.operator === "==" && operator === "==" && a === b;
}

/** The first use of a variable after its declaration, if that use reads it. */
function firstRead(name: string, declaration: Node): Node | undefined {
  for (let next = nextStatement(declaration); next; next = nextStatement(next)) {
    if (!mentions(next, name)) continue;
    const use = all(next, "identifier", "type_identifier").find((n) => n.text === name);
    if (!use || functionOf(use).id !== functionOf(declaration).id) return;
    return isRead(use, name, next) ? use : undefined;
  }
}

function isRead(use: Node, name: string, statement: Node): boolean {
  let child = use;
  // Reading a[i] reads a.
  while (child.parent?.type === "subscript_expression" && child.parent.childForFieldName("argument")?.id === child.id) child = child.parent;
  const target = child;
  for (let parent = child.parent; parent; child = parent, parent = parent.parent) {
    const { type } = parent;
    if (type === "assignment_expression" && parent.childForFieldName("left")?.id === child.id && child.id === target.id) {
      return operatorOf(parent) !== "=" || mentions(parent.childForFieldName("right"), name);
    }
    if (type === "update_expression" && target.id !== use.id) return true;
    if (operatorOf(parent) === ">>" && parent.childForFieldName("right")?.id === child.id) return false;
    // These can store a value without looking like it.
    if (type === "pointer_expression" && parent.text.startsWith("&")) return false;
    if (type === "argument_list" && child.id === target.id && parent.parent?.type === "call_expression") return false;
    if (/^(sizeof_expression|decltype|lambda_capture_specifier|comma_expression)$/.test(type)) return false;
    if (type === "init_declarator" && /reference|pointer/.test(parent.childForFieldName("declarator")?.type ?? "")) return false;
    // A use that depends on a condition may be safe on the first pass.
    const condition = parent.childForFieldName("condition");
    if (condition && condition.id !== child.id && !LOOPS.has(type)) return false;
    if (/^(&&|\|\|)$/.test(operatorOf(parent)) && parent.childForFieldName("left")?.id !== child.id) return false;
    if (/^(case_statement|switch_|try_|catch_|do_statement|labeled)/.test(type) || FUNCTIONS.has(type)) return false;
    if (LOOPS.has(type) && isEndless(parent)) return false;
    if (parent.id === statement.id) return true;
  }
  return true;
}

