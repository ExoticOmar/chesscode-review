import type { Language } from "../../shared/language";
import type { Node } from "./parser";
import {
  all,
  BLOCKS,
  callOf,
  field,
  FUNCTIONS,
  functionOf,
  LOOPS,
  mentions,
  operatorOf,
  previousStatement,
  rootName,
  sidesOf,
  statementsOf,
  unwrap,
} from "./syntax";
import { DeclaredTypes } from "./types";

/**
 * What can be known about the code without running it: types, fixed values and loop ranges.
 * Every method answers "unknown" (undefined) unless it is sure, so rules built on it stay quiet.
 */

export interface Value {
  value: number;
  isFloat: boolean;
}

/** An amount such as n - 1, as { base: "n", offset: -1 }. A plain number has an empty base. */
export interface Amount {
  base: string;
  offset: number;
}

/** The values a loop variable takes. */
export interface Range {
  loop: Node;
  first?: Amount;
  last?: Amount;
}

const INT = /^(const |unsigned |signed )*(int|long|long long|long int|long long int|short|byte|ll|int64_t|int32_t|size_t|unsigned|uint64_t|uint32_t)$/;
const INT_32 = /^(const |signed )*(int|int32_t)$/;
const FLOAT = /^(const )*(float|double|long double|ld)$/;
const TEXT = /^(string|String|str|input)$/;

/** Functions that can't change the variables passed to them. */
const READ_ONLY = /^(max|min|abs|fabs|sqrt|cbrt|pow|log|log2|log10|exp|floor|ceil|round|printf|to_string|gcd|__gcd|lcm|sizeof|puts|putchar|sin|cos|tan|isdigit|isalpha|tolower|toupper)$/;

const WRITES = [
  "assignment_expression",
  "assignment",
  "augmented_assignment",
  "update_expression",
  "binary_expression",
  "pointer_expression",
  "init_declarator",
  "variable_declarator",
  "call_expression",
  "for_statement",
  "for_range_loop",
  "enhanced_for_statement",
  "for_in_clause",
  "named_expression",
  "as_pattern_target",
  "global_statement",
  "nonlocal_statement",
  "delete_statement",
  "lambda_capture_specifier",
];

export class Facts {
  private types: DeclaredTypes;

  constructor(
    private root: Node,
    readonly language: Language,
  ) {
    this.types = new DeclaredTypes(root, language);
  }

  // --- Types ---

  /** True if the variable is declared, and always with a type that matches. */
  hasType(name: string, type: RegExp, at: Node): boolean {
    const types = this.types.of(name, at);
    return !!types && [...types].every((t) => type.test(t));
  }

  /** True if the name means the same variable in both places, and not one from another block. */
  isSameVariable(name: string, a: Node, b: Node): boolean {
    return this.types.of(name, a) === this.types.of(name, b);
  }

  isDeclared(name: string, at: Node): boolean {
    return !!this.types.of(name, at);
  }

  /** True if the variable belongs to a function, so other functions can't change it. */
  isLocal(name: string, at: Node): boolean {
    return this.types.isLocal(name, at);
  }

  /** The kind of value an expression has. */
  kindOf(node: Node | null | undefined): "int" | "float" | "text" | undefined {
    const inner = unwrap(node);
    if (!inner) return;
    const { type, text } = inner;
    if (isName(inner)) {
      if (this.hasType(text, INT, inner)) return "int";
      if (this.hasType(text, FLOAT, inner)) return "float";
      return this.hasType(text, TEXT, inner) ? "text" : undefined;
    }
    if (isNumber(inner)) return parseNumber(text)?.isFloat ? "float" : "int";
    if (type === "string_literal" || type === "string") return "text";
    if (type === "cast_expression") return kindOfType(field(inner, "type"));
    if (type === "unary_expression" || type === "unary_operator") {
      return /^[-+]/.test(text) ? this.kindOf(inner.childForFieldName("argument") ?? inner.childForFieldName("operand")) : undefined;
    }
    if (type === "binary_expression" || type === "binary_operator") {
      const [left, right] = (sidesOf(inner) ?? []).map((side) => this.kindOf(side));
      if (!/^[-+*/%]$/.test(operatorOf(inner))) return;
      if (left === "float" || right === "float") return "float";
      if (this.language === "python" && operatorOf(inner) === "/") return left && right ? "float" : undefined;
      return left === "int" && right === "int" ? "int" : undefined;
    }
    if (type === "subscript_expression" || type === "array_access") {
      const name = inner.childForFieldName("argument") ?? inner.childForFieldName("array");
      if (name?.type !== "identifier") return;
      if (this.hasType(name.text, /^(vector ?< ?)?(int|long|long long|ll)( ?>|\[\])$/, inner)) return "int";
      return this.hasType(name.text, /^(vector ?< ?)?(double|float)( ?>|\[\])$/, inner) ? "float" : undefined;
    }
    if (type === "field_access" && field(inner, "field") === "length") return "int";
    const call = callOf(inner);
    if (!call) return;
    if (/^(size|length|len|nextInt|nextLong|parseInt)$/.test(call.name)) return "int";
    if (/^(sqrt|pow|nextDouble|parseDouble|cbrt|log|exp|sin|cos)$/.test(call.name)) return "float";
    if (call.name === "int" || call.name === "float") return call.name;
    return call.name === "str" ? "text" : undefined;
  }

  /** True for a 32-bit whole number, such as an int or a plain literal. */
  isInt32(node: Node | null | undefined): boolean {
    const inner = unwrap(node);
    if (!inner || this.language === "python") return false;
    if (inner.type === "identifier") return LIMITS.has(inner.text) || this.hasType(inner.text, INT_32, inner);
    if (LIMITS.has(inner.text)) return true;
    if (isNumber(inner)) {
      const number = parseNumber(inner.text);
      return !!number && !number.isFloat && number.value < 2 ** 31 && !/^\d+\w*[lu]/i.test(inner.text);
    }
    if (inner.type === "unary_expression") return this.isInt32(inner.childForFieldName("argument") ?? inner.childForFieldName("operand"));
    const sides = inner.type === "binary_expression" && sidesOf(inner);
    return !!sides && /^([-+*/%]|<<)$/.test(operatorOf(inner)) && sides.every((side) => this.isInt32(side));
  }

  // --- Values ---

  /** True if the variable can change somewhere inside the node. */
  isWritten(name: string, within: Node): boolean {
    if (!mentions(within, name)) return false;
    return all(within, ...WRITES).some((node) => mentions(node, name) && isWriteTo(node, name));
  }

  /**
   * The expression that was last stored in a variable, if every path to this point stores the same one.
   * Null means that it was declared without a value.
   */
  lastValue(name: string, at: Node): Node | null | undefined {
    for (let node = at; node.parent; node = node.parent) {
      const { parent } = node;
      if (BLOCKS.has(parent.type)) {
        for (let before = previousStatement(node); before; before = previousStatement(before)) {
          if (!mentions(before, name)) continue;
          // After "if (y == 0) return;" the value is no longer simply the last one stored.
          if (before.type === "if_statement") return;
          if (this.isWritten(name, before) || declares(before, name)) return storedValue(before, name);
        }
      }
      if (LOOPS.has(parent.type) && this.isWritten(name, parent)) return;
      if (isConditionedOn(parent, node, name)) return;
      if (FUNCTIONS.has(parent.type)) return this.globalValue(name, parent);
    }
  }

  /** A global counts only if the whole file stores a value in it once. */
  private globalValue(name: string, fn: Node): Node | undefined {
    if (fn.type.startsWith("lambda") || this.types.of(name, fn) !== this.types.of(name, this.root)) return;
    const stores = statementsOf(this.root).filter((statement) => this.isWritten(name, statement) || declares(statement, name));
    return stores.length === 1 ? (storedValue(stores[0]!, name) ?? undefined) : undefined;
  }

  /** The number an expression always has, if it can be known. */
  evaluate(node: Node | null | undefined, depth = 0): Value | undefined {
    const inner = unwrap(node);
    if (!inner || depth > 8) return;
    if (isNumber(inner)) return parseNumber(inner.text);
    const container = sizeOwner(inner);
    if (container && this.isStillEmpty(container, inner)) return { value: 0, isFloat: false };
    const limit = LIMITS.get(inner.text);
    if (limit !== undefined) return { value: limit, isFloat: false };

    if (isName(inner)) {
      const stored = this.lastValue(inner.text, inner);
      const value = stored && this.evaluate(stored, depth + 1);
      if (!value) return;
      // Storing changes the kind: double y = 0 is 0.0, and int y = 0.5 is 0.
      const kind = this.kindOf(inner);
      if (kind === "int" && this.language !== "python") return { value: Math.trunc(value.value), isFloat: false };
      return kind === "float" ? { value: value.value, isFloat: true } : value;
    }
    if (inner.type === "unary_expression" || inner.type === "unary_operator") {
      const value = this.evaluate(inner.childForFieldName("argument") ?? inner.childForFieldName("operand"), depth + 1);
      const sign = inner.text[0];
      return value && (sign === "-" || sign === "+") ? { ...value, value: sign === "-" ? -value.value : value.value } : undefined;
    }
    if (inner.type !== "binary_expression" && inner.type !== "binary_operator") return;
    const sides = sidesOf(inner);
    // n - n is 0 for every n.
    const isSame = operatorOf(inner) === "-" && sides?.[0].type === "identifier" && sides[0].text === sides[1].text;
    if (isSame) return { value: 0, isFloat: this.kindOf(sides[0]) === "float" };
    const [left, right] = (sides ?? []).map((side) => this.evaluate(side, depth + 1));
    if (!left || !right) return;
    const isFloat = left.isFloat || right.isFloat;
    const [a, b] = [left.value, right.value];
    switch (operatorOf(inner)) {
      case "+": return { value: a + b, isFloat };
      case "-": return { value: a - b, isFloat };
      case "*": return { value: a * b, isFloat };
      case "<<": return { value: a * 2 ** b, isFloat };
      case "/": {
        if (b === 0) return;
        return isFloat || this.language === "python" ? { value: a / b, isFloat: true } : { value: Math.trunc(a / b), isFloat };
      }
    }
  }

  /** Splits an expression such as n - 1 or v.size() + 2 into a base and an offset. */
  amountOf(node: Node | null | undefined): Amount | undefined {
    const inner = unwrap(node);
    if (!inner) return;
    const known = this.evaluate(inner);
    if (known) return known.isFloat ? undefined : { base: "", offset: known.value };

    const size = sizeOwner(inner);
    if (size) return { base: `size of ${size}`, offset: 0 };
    if (isName(inner)) return { base: inner.text, offset: 0 };
    if (inner.type === "cast_expression") return this.amountOf(inner.childForFieldName("value"));
    if (inner.type !== "binary_expression" && inner.type !== "binary_operator") return;
    const operator = operatorOf(inner);
    const [left, right] = sidesOf(inner) ?? [];
    const step = this.evaluate(right);
    const amount = this.amountOf(left);
    if (!step || step.isFloat || !amount || !/^[-+]$/.test(operator)) return;
    return { ...amount, offset: amount.offset + (operator === "+" ? step.value : -step.value) };
  }

  /** True if code between two places only looks at the variable's items or size. */
  isUntouched(name: string, from: Node, to: Node): boolean {
    const text = this.root.text;
    const reads = new RegExp(`\\b(len|sum|print|sorted|max|min|str|set|tuple|enumerate)\\(${name}\\)`, "g");
    const between = text.slice(from.endIndex, to.startIndex).replace(reads, "");
    return !new RegExp(`(?<![\\w.])${name}\\b(?!\\s*(\\[|\\.(size|length|empty|isEmpty|get|keys|values|items)\\b))|\\[[&=]\\]`).test(between);
  }

  /** True if a container was created empty in this function and nothing has used it since. */
  isStillEmpty(name: string, at: Node): boolean {
    const stored = this.lastValue(name, at);
    if (stored === undefined || !this.isLocal(name, at)) {
      if (stored === undefined || this.language !== "python") return false;
    }
    const isNew =
      stored === null
        ? this.hasType(name, /^(vector|stack|queue|priority_queue|deque|set|map|multiset|unordered_map|unordered_set|string)\b(?!.*[&*]$)/, at)
        : /^(\[\]|\{\}|""|''|list\(\)|deque\(\)|new \w+(<.*>)?\(\))$/.test(stored!.text) && !/\bnew (?!(Array|Linked)|Stack|Priority|Hash|Tree)/.test(stored!.text);
    if (!isNew) return false;
    // In a loop, a later line may have filled it on an earlier pass.
    for (let parent = at.parent; parent && !FUNCTIONS.has(parent.type); parent = parent.parent) {
      if (LOOPS.has(parent.type) && !(stored && parent.startIndex < stored.startIndex)) return false;
    }
    const start = stored ?? this.declarationOf(name, at);
    return !!start && this.isUntouched(name, start, at);
  }

  private declarationOf(name: string, at: Node): Node | undefined {
    return all(functionOf(at), "declaration").filter((d) => d.endIndex <= at.startIndex && declares(d, name)).at(-1);
  }

  // --- Loops ---

  /** The range of a loop variable where the node stands, for loops that count by one. */
  rangeOf(name: string, at: Node): Range | undefined {
    for (let loop: Node | null = at; loop; loop = loop.parent) {
      if (FUNCTIONS.has(loop.type)) return;
      if (loop.type !== "for_statement") continue;
      const range = this.language === "python" ? this.pythonRange(loop, name) : this.countingRange(loop, name);
      const body = loop.childForFieldName("body");
      if (!range) continue;
      return body && this.isWritten(name, body) ? undefined : range;
    }
  }

  private countingRange(loop: Node, name: string): Range | undefined {
    const start = loop.childForFieldName("initializer") ?? loop.childForFieldName("init");
    const condition = unwrap(loop.childForFieldName("condition"));
    const update = (loop.childForFieldName("update")?.text ?? "").replace(/\s/g, "");
    const sides = condition?.type === "binary_expression" ? sidesOf(condition) : undefined;
    if (!start || !sides || sides[0].text !== name) return;
    const goesUp = [`${name}++`, `++${name}`, `${name}+=1`].includes(update);
    const goesDown = [`${name}--`, `--${name}`, `${name}-=1`].includes(update);
    const operator = operatorOf(condition!);
    if (!(goesUp && /^<=?$/.test(operator)) && !(goesDown && /^>=?$/.test(operator))) return;

    const first = this.amountOf(storedValue(start, name) ?? undefined);
    const limit = this.amountOf(sides[1]);
    const step = operator.endsWith("=") ? 0 : goesUp ? -1 : 1;
    return { loop, first, last: limit && { ...limit, offset: limit.offset + step } };
  }

  private pythonRange(loop: Node, name: string): Range | undefined {
    const call = callOf(loop.childForFieldName("right")!);
    if (field(loop, "left") !== name || call?.name !== "range" || call.args.length === 0) return;
    const [start, end, step] = call.args.length === 1 ? [undefined, call.args[0]] : call.args;
    const by = step ? this.evaluate(step)?.value : 1;
    if (by !== 1 && by !== -1) return;
    const limit = this.amountOf(end);
    return {
      loop,
      first: start ? this.amountOf(start) : { base: "", offset: 0 },
      last: limit && { ...limit, offset: limit.offset - by },
    };
  }

  /** True if a condition between the node and the outer node looks at the name, as in "if (i > 0)". */
  isGuarded(name: string, at: Node, outer: Node): boolean {
    for (let node = at; node.parent && node.id !== outer.id; node = node.parent) {
      if (isConditionedOn(node.parent, node, name) && node.parent.id !== outer.id) return true;
      if (!BLOCKS.has(node.parent.type)) continue;
      for (let before = previousStatement(node); before; before = previousStatement(before)) {
        if (before.type === "if_statement" && mentions(before.childForFieldName("condition"), name)) return true;
      }
    }
    return false;
  }
}

const LIMITS = new Map([
  ["INT_MAX", 2147483647],
  ["INT_MIN", -2147483648],
  ["Integer.MAX_VALUE", 2147483647],
  ["Integer.MIN_VALUE", -2147483648],
]);

/** In vector<int> a(n), the parser takes n for a type. */
const isName = (node: Node) => node.type === "identifier" || node.type === "type_identifier";

const isNumber = (node: Node) => /^(number_literal|integer|float|decimal_\w+_literal|hex_integer_literal)$/.test(node.type);

function parseNumber(text: string): Value | undefined {
  const digits = text.replace(/['_]/g, "");
  const isHex = /^-?0x/i.test(digits);
  const number = isHex ? digits.replace(/[ul]+$/i, "") : digits.replace(/[ulfd]+$/i, "");
  // Leave out octal numbers such as 010.
  if (/^0\d/.test(number) || number === "" || Number.isNaN(Number(number))) return;
  return { value: Number(number), isFloat: !isHex && (/[.e]/i.test(number) || /[fd]$/i.test(digits)) };
}

function kindOfType(type: string) {
  return INT.test(type) ? "int" : FLOAT.test(type) ? "float" : undefined;
}

/** For v.size(), s.length(), a.length and len(a), the name of the container. */
export function sizeOwner(node: Node): string | undefined {
  return /^(?:(\w+)\.(?:size\(\)|length\(\)|length)|len\((\w+)\))$/.exec(node.text)?.slice(1).find(Boolean);
}

/** True for a node that changes the variable, or that might, such as passing it to a C++ function. */
function isWriteTo(node: Node, name: string): boolean {
  const isTarget = (n: Node | null | undefined) => rootName(n) === name;
  const isInside = (n: Node | null) => !!n && all(n, "identifier").some((i) => i.text === name);
  switch (node.type) {
    case "assignment_expression":
    case "assignment":
    case "augmented_assignment": {
      const left = node.childForFieldName("left");
      return isTarget(left) || (/pattern|list|tuple/.test(left?.type ?? "") && isInside(left));
    }
    case "update_expression":
      return isTarget(node.childForFieldName("argument") ?? node.namedChild(0));
    case "binary_expression":
      return operatorOf(node) === ">>" && isTarget(node.childForFieldName("right"));
    case "pointer_expression":
      return node.text.startsWith("&") && isTarget(node.childForFieldName("argument"));
    case "init_declarator": {
      const declarator = node.childForFieldName("declarator");
      return isInside(declarator) || (declarator?.type === "reference_declarator" && isTarget(node.childForFieldName("value")));
    }
    case "variable_declarator":
      return field(node, "name") === name;
    case "call_expression": {
      const call = callOf(node)!;
      return !READ_ONLY.test(call.name) && call.args.some((a) => a.type === "identifier" && a.text === name);
    }
    case "for_statement":
    case "for_in_clause":
      return isInside(node.childForFieldName("left"));
    case "for_range_loop":
      return isInside(node.childForFieldName("declarator"));
    case "enhanced_for_statement":
    case "named_expression":
      return field(node, "name") === name;
    default:
      return isInside(node);
  }
}

/** True for "int y;" and other declarations that give no value. */
function declares(statement: Node, name: string): boolean {
  return (
    /declaration$/.test(statement.type) &&
    statement.childrenForFieldName("declarator").some((declarator) => all(declarator!, "identifier")[0]?.text === name)
  );
}

/** What a simple statement stores in the variable. Undefined if the statement does more than that. */
function storedValue(statement: Node, name: string): Node | null | undefined {
  for (const declarator of statement.childrenForFieldName("declarator")) {
    let target = declarator!.childForFieldName("declarator") ?? declarator!.childForFieldName("name") ?? declarator!;
    if (target.type === "pointer_declarator") target = target.childForFieldName("declarator") ?? target;
    if (target.type !== "identifier" || target.text !== name) continue;
    const isStatic = /^(static|extern|thread_local)\b/.test(statement.text);
    const value = declarator!.childForFieldName("value");
    if (!value) return isStatic ? undefined : null;
    if (isStatic) return;
    // int y{0} and int y(0)
    return /^(initializer_list|argument_list)$/.test(value.type) && value.namedChildCount === 1 ? value.namedChild(0)! : value;
  }
  let assignment = statement.type === "expression_statement" ? statement.namedChild(0) : statement;
  if (assignment?.type !== "assignment_expression" && assignment?.type !== "assignment") return;
  if (assignment.type === "assignment_expression" && operatorOf(assignment) !== "=") return;
  if (field(assignment, "left") !== name) return;
  // a = b = 0
  let value = assignment.childForFieldName("right");
  while (value && /^assignment/.test(value.type)) value = (assignment = value).childForFieldName("right");
  return value ?? undefined;
}

/** True if the parent runs this child only depending on a condition that mentions the name. */
function isConditionedOn(parent: Node, child: Node, name: string): boolean {
  const condition = parent.childForFieldName("condition");
  if (condition) return condition.id !== child.id && mentions(condition, name);
  // Python writes a if b else c.
  if (parent.type === "conditional_expression") return parent.namedChild(1)?.id !== child.id && mentions(parent.namedChild(1), name);
  const isShortCircuit = /^(&&|\|\||and|or)$/.test(operatorOf(parent));
  const left = parent.childForFieldName("left");
  if (isShortCircuit) return left?.id !== child.id && mentions(left, name);
  return /comprehension|generator/.test(parent.type) && all(parent, "if_clause").some((clause) => mentions(clause, name));
}
