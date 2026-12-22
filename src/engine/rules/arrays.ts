import type { Amount, Facts, Range } from "../facts";
import type { Node } from "../parser";
import { bug, editNodes, type Context, type Rule } from "../rule";
import { all, callOf, field, functionOf, isInLoop, unwrap } from "../syntax";

/** Reading or writing outside an array, vector, string or list. */

const OUTSIDE = {
  cpp: "Counting starts at 0, so the last item is one before the size. C++ doesn't check this: the program can crash, or quietly use a random value.",
  java: "Counting starts at 0, so the last item is one before the size. Java stops the program with an IndexOutOfBoundsException.",
  python: "Counting starts at 0, so the last item is one before the length. Python stops the program with an IndexError.",
};

/** Calls that change how many items there are. */
const RESIZES = "(push_back|emplace_back|pop_back|resize|assign|insert|erase|clear|swap|emplace|append|extend|pop|remove|add)";
const INDEXED = /^(const )?(vector ?<.*>|deque ?<.*>|array ?<.*>|.*\[\]|String|string|StringBuilder|(Array)?List ?<.*>)&?$/;

export const arrayRules: Rule[] = [
  {
    nodeTypes: ["subscript_expression", "array_access", "subscript", "method_invocation"],
    check(node, context) {
      const { facts } = context;
      const access = readAccess(node);
      if (!access?.array) return;
      const { index } = access;
      // For grid[i][j], the array is grid and the depth is 1.
      const { array, depth } = findRoot(access.array);
      if (array?.type !== "identifier") return;
      const name = array.text;
      const isPython = facts.language === "python";
      if (!isPython && !facts.hasType(name, INDEXED, node)) return;
      const amount = facts.amountOf(index);
      // In a Python dictionary, d[len(d)] = x is a normal way to add an item.
      if (!amount || (isPython && node.parent?.childForFieldName("left")?.id === node.id && !facts.hasType(name, /^list$/, node))) return;

      const range = amount.base && !amount.base.startsWith("size of") ? facts.rangeOf(amount.base, node) : undefined;
      if (range && facts.isGuarded(amount.base, node, range.loop)) return;
      const shift = (end: Amount | undefined) => end && { ...end, offset: end.offset + amount.offset };
      // A loop goes through both of its ends. A plain index is its own first and last value.
      const lowest = range ? shift(range.first) : amount;
      const highest = range ? shift(range.last) : amount;

      if (!isPython && [lowest, highest].some((end) => end?.base === "" && end.offset < 0)) {
        return bug(`Uses ${name}[${index.text}] with an index below 0, which is outside ${name}.`, {
          why: facts.language === "java" ? "Java stops the program with an ArrayIndexOutOfBoundsException." : "This reads memory that belongs to something else. The program can crash or quietly use a random value.",
          fix: `The first item is ${name}[0]. ${range ? "Start the loop later" : "Use an index of 0 or more"}, or check first that the index isn't below 0.`,
        });
      }
      // A C++ string has a readable end mark at s[s.size()].
      const spare = facts.language === "cpp" && facts.hasType(name, /string/, node) ? 1 : 0;
      for (const size of sizesOf(name, depth, node, range?.loop, facts)) {
        for (const end of [lowest, highest]) {
          if (!end || end.base !== size.base || end.offset < size.offset + spare) continue;
          if (size.base === "" && size.offset === 0) {
            return bug(`${name} is still empty here, so ${name}[${index.text}] doesn't exist. Give it a size or add items first.`, {
              why: OUTSIDE[facts.language],
              fix: facts.language === "cpp" ? `Give it a size when you create it, for example ${name}(n), or add items with ${name}.push_back(value).` : `Add items first, for example with ${name}.${isPython ? "append" : "add"}(value).`,
            });
          }
          const last = size.base ? "" : ` The last index is ${size.offset - 1}.`;
          const when = range ? " on the last pass of the loop" : "";
          return bug(`Goes past the end of ${name}${when}.${last}`, { why: OUTSIDE[facts.language], ...stopEarlier(name, index, range, size, context) });
        }
      }
    },
  },
];

function findRoot(array: Node): { array: Node | null; depth: number } {
  let depth = 0;
  let current: Node | null = array;
  while (current && /^(subscript_expression|array_access|subscript)$/.test(current.type)) {
    current = readAccess(current)?.array ?? null;
    depth++;
  }
  return { array: current, depth };
}

function readAccess(node: Node): { array: Node | null; index: Node } | undefined {
  if (node.type === "method_invocation") {
    const call = callOf(node)!;
    return /^(charAt|get)$/.test(call.name) && call.args.length === 1 ? { array: call.object, index: call.args[0]! } : undefined;
  }
  const array = node.childForFieldName("argument") ?? node.childForFieldName("array") ?? node.childForFieldName("value");
  const indices = node.childForFieldName("indices");
  const index = indices ? indices.namedChild(0) : (node.childForFieldName("index") ?? node.childForFieldName("subscript"));
  return index ? { array, index } : undefined;
}

/** The sizes that are sure to be right where the array is used. */
function sizesOf(name: string, depth: number, at: Node, loop: Node | undefined, facts: Facts): Amount[] {
  const fn = functionOf(at);
  const resizes = new RegExp(`(?<!\\w)${name}\\s*(\\.${RESIZES}\\s*\\(|\\+=)`);
  if (depth > 0) {
    const inner = resizes.test(fn.text) ? undefined : declaredSize(name, depth, at, fn, facts);
    return inner ? [inner] : [];
  }
  const own = { base: `size of ${name}`, offset: 0 };
  // Its own size counts unless this loop also adds or removes items.
  const sizes = resizes.test((loop ?? at).text) ? [] : [own];
  if (resizes.test(fn.text)) return sizes;

  const declared = declaredSize(name, 0, at, fn, facts);
  return declared ? [...sizes, declared] : sizes;
}

function declaredSize(name: string, depth: number, at: Node, fn: Node, facts: Facts): Amount | undefined {
  const isStore = (node: Node) => [field(node, "name"), field(node, "left"), nameIn(node)].includes(name);
  const find = (scope: Node) =>
    all(scope, "declaration", "init_declarator", "array_declarator", "function_declarator", "variable_declarator", "assignment", "assignment_expression").filter(isStore);
  const local = find(fn).filter((node) => functionOf(node).id === fn.id && facts.isSameVariable(name, node, at));
  // The nodes of one declaration contain each other, so keep the outermost.
  const stores = local.filter((node) => !local.some((other) => other.id !== node.id && contains(other, node)));
  const store = stores[0];
  if (stores.length !== 1 || !store || store.startIndex > at.startIndex) return;
  // Code in a loop may see an array that was filled or replaced on an earlier pass.
  const size = depth > 0 ? readInnerSize(store, depth, facts) : readSize(store, name, facts);
  if (!size) return;
  if (size.offset === 0 && size.base === "") {
    // Any other use of the name in between could fill it.
    const isPassed = new RegExp(`(?<!\\w)${name}\\b(?!\\s*(\\[|\\.size\\())|\\[[&=]\\]`).test(fn.text.slice(store.endIndex - fn.startIndex, at.startIndex - fn.startIndex));
    return isPassed || (isInLoop(at) && facts.language === "python") ? undefined : size;
  }
  // int a[n] keeps its size even if n changes later, so n must not change.
  if (size.base && !size.base.startsWith("size of")) {
    const after = all(fn, "expression_statement", "declaration", "for_statement", "update_expression").filter((n) => n.startIndex > store.endIndex);
    if (after.some((statement) => statement.type !== "for_statement" && facts.isWritten(size.base, statement))) return;
  }
  return size;
}

/** The second size in int g[3][4] and new int[3][4]. */
function readInnerSize(store: Node, depth: number, facts: Facts): Amount | undefined {
  let array = store.type === "array_declarator" ? store : store.childForFieldName("declarator");
  const sizes: (Node | null)[] = [];
  for (; array?.type === "array_declarator"; array = array.childForFieldName("declarator")) sizes.unshift(array.childForFieldName("size"));
  const created = store.childForFieldName("value");
  if (created?.type === "array_creation_expression") {
    sizes.push(...created.childrenForFieldName("dimensions").map((d) => (d?.type === "dimensions_expr" ? d.namedChild(0) : null)));
  }
  return facts.amountOf(sizes[depth]);
}

const contains = (outer: Node, inner: Node) => outer.startIndex <= inner.startIndex && outer.endIndex >= inner.endIndex;

function nameIn(node: Node): string {
  if (node.type === "declaration") {
    const declarators = node.childrenForFieldName("declarator");
    return declarators.length === 1 && declarators[0]?.type === "identifier" ? declarators[0].text : "";
  }
  const inner = node.childForFieldName("declarator");
  const isArray = inner?.type === "array_declarator" || inner?.type === "identifier";
  return isArray ? (/^\w+/.exec(inner.text)?.[0] ?? "") : (inner?.childForFieldName("declarator")?.text ?? "");
}

function readSize(store: Node, name: string, facts: Facts): Amount | undefined {
  const isVector = facts.hasType(name, /^vector ?</, store);
  const value = store.childForFieldName("value") ?? store.childForFieldName("right");
  if (store.type === "declaration") {
    return isVector && !/^(static|extern)/.test(store.text) ? { base: "", offset: 0 } : undefined;
  }
  // int a[n] and int a[n] = {...}
  const array = store.type === "array_declarator" ? store : store.childForFieldName("declarator");
  if (array?.type === "array_declarator") {
    // The parser nests g[3][4] from the last size to the first.
    let first = array;
    while (first.childForFieldName("declarator")?.type === "array_declarator") first = first.childForFieldName("declarator")!;
    const size = first.childForFieldName("size");
    if (size) return facts.amountOf(size);
    return value?.type === "initializer_list" ? { base: "", offset: value.namedChildCount } : undefined;
  }
  // vector<int> a(n), which the parser may take for a function
  if (store.type === "function_declarator" && isVector) {
    const first = store.childForFieldName("parameters")?.namedChild(0);
    return facts.amountOf(first?.childForFieldName("type"));
  }
  if (!value) return;
  if (isVector && value.type === "argument_list") {
    return value.namedChildCount <= 2 && !/begin\(|^\(\w+\)$/.test(value.text.replace(/^\((\w+)\)$/, (all, n) => (facts.kindOf(value.namedChild(0)) === "int" ? n : all)))
      ? facts.amountOf(value.namedChild(0))
      : undefined;
  }
  if (value.type === "initializer_list" || value.type === "array_initializer") return { base: "", offset: value.namedChildCount };
  if (value.type === "array_creation_expression") {
    const dimensions = value.childForFieldName("dimensions");
    return dimensions?.type === "dimensions_expr" ? facts.amountOf(dimensions.namedChild(0)) : undefined;
  }
  // Python: [1, 2, 3], [0] * n and [0 for _ in range(n)]
  if (value.type === "list") return /\*/.test(value.text) ? undefined : { base: "", offset: value.namedChildCount };
  if (value.type === "binary_operator" && /^\[[^\],]*\] \* /.test(value.text)) return facts.amountOf(unwrap(value.childForFieldName("right")));
  if (value.type === "list_comprehension") {
    const count = /\bfor \w+ in range\((\w+)\)\]$/.exec(value.text)?.[1];
    return count ? (/^\d+$/.test(count) ? { base: "", offset: Number(count) } : { base: count, offset: 0 }) : undefined;
  }
}

/** How to stay inside the array. It changes the loop only if that is sure to be what was meant. */
function stopEarlier(name: string, index: Node, range: Range | undefined, size: Amount, context: Context) {
  const { language } = context.facts;
  const count = size.base === `size of ${name}` ? { cpp: `${name}.size()`, java: `the size of ${name}`, python: `len(${name})` }[language] : `${size.base || size.offset}`;
  const last = size.base ? `${count} - 1` : size.offset - 1;
  if (!range) return { fix: `Use an index from 0 up to ${last}.` };
  const item = index.text;
  if (!/^\w+$/.test(item)) return { fix: `${item} must stay below ${count}, so let the loop stop earlier.` };
  if (language === "python") {
    const end = range.loop.childForFieldName("right");
    const shorter = end && /^range\((.+) \+ 1\)$/.exec(end.text)?.[1];
    return { fix: `Let ${item} stop at the last item: range(${count}) goes from 0 to ${last}.`, edits: shorter && isOwnSize(size, name) ? editNodes(context, [end, `range(${shorter})`]) : undefined };
  }
  const condition = range.loop.childForFieldName("condition");
  const operator = (condition?.type === "condition_clause" ? condition.childForFieldName("value") : condition)?.childForFieldName("operator");
  if (operator?.text !== "<=") return { fix: `${item} must stay between 0 and ${last}. Check where the loop starts and where it stops.` };
  // With int a[n], the array itself may be one too short, as in many dp tables.
  const startsAtZero = range.first?.base === "" && range.first.offset === 0;
  const isSure = startsAtZero && (isOwnSize(size, name) || size.base === "");
  const other = isSure ? "" : ` If you want to count from 1 to ${count}, make ${name} one longer instead.`;
  return { fix: `Use < and not <=: count from 0 and go on while ${item} < ${count}.${other}`, edits: isSure ? editNodes(context, [operator, "<"]) : undefined };
}

const isOwnSize = (size: Amount, name: string) => size.base === `size of ${name}`;
