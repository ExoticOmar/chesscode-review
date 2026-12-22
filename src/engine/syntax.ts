import type { Node } from "./parser";

/** Small questions about the syntax tree, the same for all three languages. */

export const LOOPS = new Set([
  "for_statement",
  "for_range_loop",
  "enhanced_for_statement",
  "while_statement",
  "do_statement",
]);

export const FUNCTIONS = new Set([
  "function_definition",
  "method_declaration",
  "constructor_declaration",
  "lambda_expression",
  "lambda",
]);

/** Nodes that hold a list of statements. */
export const BLOCKS = new Set([
  "compound_statement",
  "block",
  "constructor_body",
  "case_statement",
  "switch_block_statement_group",
  "translation_unit",
  "program",
  "module",
]);

export function field(node: Node, name: string): string {
  return node.childForFieldName(name)?.text ?? "";
}

export function all(node: Node, ...types: string[]): Node[] {
  return node.descendantsOfType(types).filter((n) => n !== null);
}

/** The operator of an expression. Python's comparisons don't name theirs, so it is the middle child. */
export function operatorOf(node: Node): string {
  return node.childForFieldName("operator")?.text ?? node.childForFieldName("operators")?.text ?? "";
}

/** The two sides of an expression. */
export function sidesOf(node: Node): [Node, Node] | undefined {
  const left = node.childForFieldName("left") ?? node.namedChild(0);
  const right = node.childForFieldName("right") ?? node.namedChild(1);
  return left && right && node.namedChildCount === 2 ? [left, right] : undefined;
}

/** Removes brackets, and the wrapper around an if or while condition. */
export function unwrap(node: Node): Node;
export function unwrap(node: Node | null | undefined): Node | undefined;
export function unwrap(node: Node | null | undefined): Node | undefined {
  let inner = node ?? undefined;
  while (inner && (inner.type === "parenthesized_expression" || inner.type === "condition_clause") && inner.namedChildCount === 1) {
    inner = inner.namedChild(0)!;
  }
  return inner;
}

/** True if the name appears in the node as a whole word. */
export function mentions(node: Node | null | undefined, name: string): boolean {
  return !!node && new RegExp(`(?<![\\w.])${name}(?!\\w)`).test(node.text);
}

/** True if the node runs on every pass of a loop, not just once in its header. */
export function isInLoop(node: Node): boolean {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (LOOPS.has(parent.type) && parent.childForFieldName("body")?.id === child.id) return true;
  }
  return false;
}

/** The function around a node, or the whole file. */
export function functionOf(node: Node): Node {
  let current = node;
  while (current.parent) {
    current = current.parent;
    if (FUNCTIONS.has(current.type)) return current;
  }
  return current;
}

/** The statements of a block, without comments. */
export function statementsOf(block: Node): Node[] {
  return block.namedChildren.filter((n) => n !== null && !n.type.includes("comment"));
}

export function nextStatement(node: Node): Node | null {
  let next = node.nextNamedSibling;
  while (next?.type.includes("comment")) next = next.nextNamedSibling;
  return next;
}

export function previousStatement(node: Node): Node | null {
  let previous = node.previousNamedSibling;
  while (previous?.type.includes("comment")) previous = previous.previousNamedSibling;
  return previous;
}

/** The name in a, a[i], a.b or *a. */
export function rootName(node: Node | null | undefined): string {
  let current = unwrap(node);
  while (current && !["identifier", "this", "self"].includes(current.type)) {
    current = unwrap(
      ["argument", "array", "value", "object"].map((f) => current!.childForFieldName(f)).find((n) => n) ?? undefined,
    );
  }
  return current?.text ?? "";
}

/** The function name and arguments of a call. For a.b(c), the name is "b" and the object is a. */
export function callOf(node: Node): { name: string; object: Node | null; args: Node[] } | undefined {
  if (!["call_expression", "method_invocation", "call"].includes(node.type)) return;
  const target = node.childForFieldName("function");
  const isMember = target?.type === "field_expression" || target?.type === "attribute";
  const args = node.childForFieldName("arguments");
  return {
    name: isMember
      ? field(target, "field") || field(target, "attribute")
      : (target?.text ?? field(node, "name")).replace(/^std::/, ""),
    object: isMember
      ? (target.childForFieldName("argument") ?? target.childForFieldName("object"))
      : node.childForFieldName("object"),
    args: args ? statementsOf(args) : [],
  };
}

const JUMPS = ["return_statement", "throw_statement", "raise_statement", "goto_statement", "co_return_statement"];
const EXITS = /\b(exit|_exit|quick_exit|abort|terminate|_Exit|longjmp|quit)\s*\(/;

/** True if the loop can be left other than by its condition. */
export function canLeave(loop: Node): boolean {
  if (EXITS.test(loop.text) || all(loop, "yield", "yield_statement", "co_yield_statement", ...JUMPS).length > 0) return true;
  return all(loop, "break_statement").some((node) => {
    // A labeled break can leave any loop.
    if (node.namedChildCount > 0) return true;
    let parent = node.parent;
    while (parent && !LOOPS.has(parent.type) && !/^switch_(statement|expression)$/.test(parent.type)) parent = parent.parent;
    return parent?.id === loop.id;
  });
}

/** True if the loop has no condition, or one that is always true. */
export function isEndless(loop: Node): boolean {
  if (loop.type !== "while_statement" && loop.type !== "for_statement" && loop.type !== "do_statement") return false;
  if (loop.childForFieldName("right")) return false; // Python's for
  const condition = unwrap(loop.childForFieldName("condition"));
  return condition ? /^(true|True|1)$/.test(condition.text) : loop.type === "for_statement";
}

/** True if the program can go on after this statement. Unclear cases count as no, so that rules stay quiet. */
export function completes(node: Node | null): boolean {
  if (!node) return true;
  if (JUMPS.includes(node.type) || ["break_statement", "continue_statement", "yield_statement"].includes(node.type)) return false;
  if (/^(switch|try|labeled|synchronized|match|with|preproc)/.test(node.type)) return false;
  if (BLOCKS.has(node.type)) return statementsOf(node).every(completes);
  if (node.type === "if_statement") {
    const other = node.childrenForFieldName("alternative");
    const last = other.at(-1);
    if (!last || last.type === "elif_clause") return true;
    return [node.childForFieldName("consequence"), ...other].some((branch) => completes(branch));
  }
  if (node.type === "else_clause" || node.type === "elif_clause") {
    return completes(node.childForFieldName("body") ?? node.childForFieldName("consequence") ?? node.namedChild(0));
  }
  if (isEndless(node)) return canLeave(node) && all(node, "break_statement").length > 0;
  return !(node.type === "expression_statement" && (EXITS.test(node.text) || /^[A-Z_]{4,}\(/.test(node.text)));
}
