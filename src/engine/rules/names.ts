import type { Node } from "../parser";
import { bug, editNodes, insertAbove, type Context, type Rule } from "../rule";
import { all, field, FUNCTIONS, functionOf, statementsOf } from "../syntax";
import { PYTHON_BUILTINS } from "./pythonBuiltins";

/** Misspelled or missing names, and calls with the wrong number of values. */

const LIBRARY = ["cout", "cin", "endl", "string", "vector", "printf", "scanf", "push_back", "System", "String", "return", "true", "false"];

/** Library names that look like names people pick themselves. */
const COMMON = new Set(
  ("find fill fill_n count sort swap sqrt cbrt ceil floor round trunc fabs llabs exit puts gets getline stoi stol stoll stod move copy iota " +
    "reverse unique rotate merge next prev begin end size make_pair make_tuple tolower toupper isdigit isalpha rand srand time clock " +
    "cerr clog stdin stdout stderr NULL assert printf scanf main fmax fmin modf fmod hypot atan acos asin cosh sinh tanh left right fixed hex dec").split(" "),
);

/** C++ and Java: a name that nothing declares, one letter away from a name that something does. */
const misspelled: Rule = {
  nodeTypes: ["identifier"],
  check(node, context) {
    const { facts, codeHas, countWord, nodes } = context;
    const name = node.text;
    if (name.length < 3 || facts.isDeclared(name, node) || codeHas(/^\s*#\s*(define|include\s*")/m)) return;
    if (/^(field_access|scoped_identifier|qualified_identifier|labeled_statement|annotation|marker_annotation|preproc_\w+)$/.test(node.parent?.type ?? "")) {
      if (node.parent!.childForFieldName("object")?.id !== node.id) return;
    }
    // Anything that appears twice is more likely a real name from a library.
    if (countWord(name) > 1 || LIBRARY.includes(name) || COMMON.has(name)) return;
    const isCall = node.parent?.type === "call_expression" || (node.parent?.type === "method_invocation" && node.parent.childForFieldName("name")?.id === node.id);
    if (node.parent?.type === "method_invocation" && isCall && node.parent.childForFieldName("object")) return;
    if (isDefinition(node)) return;
    const known = isCall ? functionNames(nodes) : variableNames(node);
    const meant = [...known, ...(isCall ? [] : LIBRARY.slice(0, 3)), ...(facts.language === "java" ? ["System"] : [])].find((other) => isClose(name, other));
    if (!meant) return;
    return bug(`Nothing here is called ${name}. Did you mean ${meant}?`, {
      why: "The compiler doesn't know this name, so it refuses the whole file.",
      fix: `Write ${meant}. The spelling must be exactly the same everywhere, including capital letters.`,
      edits: editNodes(context, [node, meant]),
    }, 0.9);
  },
};

/** Python: a name that nothing in reach defines. */
const undefinedName: Rule = {
  nodeTypes: ["identifier"],
  check(node, context) {
    const { codeHas, nodes, root } = context;
    if (root.hasError || !(isPythonUse(node) || isInAugmentedAssignment(node)) || PYTHON_BUILTINS.has(node.text)) return;
    if (codeHas(/import \*|__future__ import annotations|\bexec\(|\bglobals\(\)|\blocals\(\)|\b__getattr__\b|\b_convert_\b/)) return;
    const name = node.text;
    const scopes = scopesOf(node);
    const bound = scopes.map((scope) => bindingsOf(scope, context).get(name));
    if (bound.every((bindings) => !bindings)) {
      if (isDeclaredGlobal(nodes, name)) return;
      const known = [...scopes.flatMap((scope) => [...bindingsOf(scope, context).keys()]), ...PYTHON_BUILTINS];
      const meant = known.find((other) => isClose(name, other));
      return bug(`${name} isn't defined, so this crashes.${meant ? ` Did you mean ${meant}?` : ""}`, {
        why: "Python stops the program with a NameError when it doesn't know a name.",
        fix: meant ? `Write ${meant}. The spelling must be exactly the same everywhere, including capital letters.` : `Give ${name} a value above this line, or import it if it comes from a module. If it should be text, put it in quotes.`,
        edits: meant ? editNodes(context, [node, meant]) : undefined,
      }, 0.95);
    }
    const local = bound[0];
    const [scope] = scopes;
    if (!local || !scope) return;
    // count += 1 inside a function, where count belongs to the whole file
    if (scope.type === "function_definition" && isInAugmentedAssignment(node) && bindingsOf(root, context).has(name)) {
      const isOnlyChanged = local.every((binding) => binding.parent?.type === "augmented_assignment");
      const first = statementsOf(scope.childForFieldName("body")!)[0];
      const isOnOwnLine = first && first.startPosition.row > scope.startPosition.row && !/^["']/.test(first.text);
      if (isOnlyChanged) return bug(`${name} belongs to the whole file, so this crashes. Add "global ${name}" at the start of the function.`, {
        why: `Changing ${name} makes Python treat it as a new variable of this function, and that one has no value yet.`,
        fix: `Tell Python that you mean the outer variable: write global ${name} as the first line of the function. Returning the new value is even cleaner.`,
        edits: isOnOwnLine ? insertAbove(context, first, `global ${name}`) : undefined,
      }, 0.95);
    }
    // total += 1, when total never got a first value
    const isAlwaysChanged = isInAugmentedAssignment(node) && local.every((binding) => binding.parent?.type === "augmented_assignment");
    if (isAlwaysChanged && !bound.slice(1).some(Boolean) && !isDeclaredGlobal(nodes, name)) {
      return bug(`${name} has no value before this line, so this crashes. Set it first, for example ${name} = 0.`, {
        why: `Adding to ${name} needs an old value, and there is none yet.`,
        fix: `Set ${name} once before the loop or the first use: ${name} = 0 for a sum or a counter, ${name} = 1 for a product, or ${name} = "" for text.`,
      }, 0.95);
    }
    // The first use comes before the first value, with no loop that could explain it.
    const isEarlier = !isInType(node) && local.every((binding) => binding.startIndex > node.endIndex) && functionOf(node).id === scopeId(scope);
    if (isEarlier && !bound.slice(1).some(Boolean) && !isInAnyLoop(node, scope) && !isInAugmentedAssignment(node)) {
      const first = local[0]!;
      if (statementAt(first, scope)?.id === statementAt(node, scope)?.id && first.parent?.type !== "assignment") return;
      return bug(`${name} has no value yet here. It gets one on line ${first.startPosition.row + 1}.`, {
        why: "Python runs the lines from top to bottom and stops the program at a name without a value.",
        fix: `Move line ${first.startPosition.row + 1} above this one, or give ${name} a first value before it is used.`,
      }, 0.9);
    }
  },
};

const wrongCount: Rule = {
  nodeTypes: ["call_expression", "method_invocation", "call"],
  check(node, { root, facts, codeHas, nodes }) {
    const target = node.childForFieldName("function");
    const name = target ? (target.type === "identifier" ? target.text : "") : node.childForFieldName("object") ? "" : field(node, "name");
    const args = node.childForFieldName("arguments");
    if (!name || args?.type !== "argument_list" || codeHas(/^\s*#\s*define/m) || root.hasError) return;
    if (facts.isDeclared(name, node)) return;
    const given = statementsOf(args);
    if (given.some((arg) => /^(list_splat|dictionary_splat|keyword_argument|parameter_pack_expansion)$/.test(arg.type))) return;

    const functions = nodes("function_definition", "method_declaration").filter((fn) => nameOf(fn) === name);
    const [fn] = functions;
    if (!fn || functions.length !== 1) return;
    // The same name can be inherited, imported or overloaded, so accept only plain functions.
    if (facts.language === "python" && (fn.parent?.type !== "module" || nodes("identifier").filter((n) => n.text === name && !isPythonUse(n)).length > 1)) return;
    if (facts.language === "java" && (!isSameClass(fn, node) || codeHas(/\bextends\b/))) return;
    if (facts.language === "cpp" && (fn.parent?.type !== "translation_unit" || nodes("function_declarator").filter((d) => field(d, "declarator") === name).length > 1)) return;
    const range = parameterCount(fn);
    if (!range || (given.length >= range[0] && given.length <= range[1])) return;
    const needs = range[0] === range[1] ? `${range[0]}` : `${range[0]} to ${range[1]}`;
    const effect = facts.language === "python" ? "Crashes" : "Doesn't compile";
    return bug(`${effect}, because ${name} takes ${needs} ${needs === "1" ? "value" : "values"} and gets ${given.length}.`, {
      why: facts.language === "python" ? "Python stops the program with a TypeError at this call." : "The compiler refuses the whole file, so the program can't start at all.",
      fix: `Compare this call with the definition of ${name} on line ${fn.startPosition.row + 1}, and pass one value for each of its parameters in the same order.`,
    }, 0.95);
  },
};

export const nameRules = { cpp: [misspelled, wrongCount], java: [misspelled, wrongCount], python: [undefinedName, wrongCount] };

function nameOf(fn: Node): string {
  return field(fn, "name") || (fn.childForFieldName("declarator")?.childForFieldName("declarator")?.text ?? "");
}

function isSameClass(fn: Node, node: Node): boolean {
  let type = node.parent;
  while (type && type.type !== "class_body") type = type.parent;
  return type?.id === fn.parent?.id;
}

/** The fewest and most values that a function takes. */
function parameterCount(fn: Node): [number, number] | undefined {
  const list = fn.childForFieldName("parameters") ?? fn.childForFieldName("declarator")?.childForFieldName("parameters");
  if (!list) return;
  const parameters = statementsOf(list).filter((p) => p.text !== "void");
  if (parameters.some((p) => /splat|variadic|spread|separator|receiver/.test(p.type)) || /\.\.\.|\*\s*\w+\s*:/.test(list.text)) return;
  const optional = parameters.filter((p) => /default_parameter|optional_parameter/.test(p.type)).length;
  return [parameters.length - optional, parameters.length];
}

function functionNames(nodes: Context["nodes"]): string[] {
  return nodes("function_definition", "method_declaration").map(nameOf).filter((name) => /^\w{4,}$/.test(name) && name !== "main");
}

/** Variables declared in the function around the node. */
function variableNames(node: Node): string[] {
  let fn = functionOf(node);
  while (fn.type.startsWith("lambda") && fn.parent) fn = functionOf(fn);
  const names = all(fn, "declaration", "init_declarator", "parameter_declaration", "variable_declarator", "formal_parameter", "for_range_loop").map(
    (d) => field(d, "name") || field(d, "declarator"),
  );
  return names.filter((name) => /^\w{3,}$/.test(name));
}

function isDefinition(node: Node): boolean {
  const { parent } = node;
  if (!parent) return true;
  if (parent.childForFieldName("name")?.id === node.id && parent.type !== "method_invocation") return true;
  return /declarat|parameter|enumerator|catch|resource|lambda|capture|template|attribute|initializer_pair|designator|import|module/.test(parent.type) && parent.childForFieldName("value")?.id !== node.id;
}

/** True if one letter was changed, added, removed or swapped, or only the case differs. */
export function isClose(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1 || Math.max(a.length, b.length) < 4) return false;
  if (a.toLowerCase() === b.toLowerCase()) return true;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const [restA, restB] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  // Names such as sum1 and sum2 differ on purpose.
  if (/\d/.test(restA + restB)) return false;
  const isSwap = restA.length === 2 && restB === restA[1]! + restA[0]!;
  return isSwap || (restA.length <= 1 && restB.length <= 1 && !(restA + restB === "s" && end === 0));
}

// --- Python scopes ---

const COMPREHENSION = /^(list_comprehension|set_comprehension|dictionary_comprehension|generator_expression)$/;
const isScope = (node: Node) => FUNCTIONS.has(node.type) || node.type === "class_definition" || COMPREHENSION.test(node.type);

/** The node's own scope and everything around it, from the inside out. */
function scopesOf(node: Node): Node[] {
  const scopes: Node[] = [];
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    // Default values, decorators and base classes belong to the code around the function.
    const isInside = COMPREHENSION.test(parent.type) || child.id === parent.childForFieldName("body")?.id;
    if (!parent.parent || (isScope(parent) && isInside)) scopes.push(parent);
  }
  return scopes;
}

const scopeId = (scope: Node) => scope.id;
const saved = new WeakMap<Context, Map<number, Map<string, Node[]>>>();

/** Every place where the scope gives a name a value. */
function bindingsOf(scope: Node, context: Context): Map<string, Node[]> {
  const known = saved.get(context) ?? new Map<number, Map<string, Node[]>>();
  saved.set(context, known);
  if (known.has(scope.id)) return known.get(scope.id)!;
  const bindings = new Map<string, Node[]>();
  const add = (node: Node | null) => {
    if (node) bindings.set(node.text, [...(bindings.get(node.text) ?? []), node]);
  };
  const visit = (node: Node) => {
    const isOwn = node.id === scope.id;
    if (node.type === "function_definition" || node.type === "class_definition") {
      if (!isOwn) {
        add(node.childForFieldName("name"));
        return;
      }
    } else if (isScope(node) && !isOwn) {
      // Only x := ... leaves a comprehension.
      for (const named of all(node, "named_expression")) add(named.childForFieldName("name"));
      return;
    }
    if (node.type === "identifier" && !isPythonUse(node)) add(node);
    for (const child of node.namedChildren) if (child) visit(child);
  };
  visit(scope);
  known.set(scope.id, bindings);
  return bindings;
}

/** True if the identifier reads a variable, and doesn't create or only name one. */
function isPythonUse(node: Node): boolean {
  const parent = node.parent;
  if (!parent) return false;
  const { type } = parent;
  if (type === "attribute") return parent.childForFieldName("object")?.id === node.id;
  if (type === "keyword_argument") return parent.childForFieldName("value")?.id === node.id;
  if (/^(default_parameter|typed_default_parameter)$/.test(type)) return parent.childForFieldName("value")?.id === node.id;
  if (/^(parameters|lambda_parameters|typed_parameter|global_statement|nonlocal_statement|function_definition|class_definition|dotted_name|aliased_import|as_pattern_target|relative_import|type_parameter)$/.test(type)) return false;
  if (type === "type_alias_statement") return false;
  if (type === "type" && parent.parent?.type === "type_alias_statement") return parent.parent.childForFieldName("left")?.id !== parent.id;
  if (type === "as_pattern" && /^case_/.test(parent.parent?.type ?? "")) return false;
  if (type === "named_expression") return parent.childForFieldName("name")?.id !== node.id;
  if (/match|case|pattern$/.test(type) && !/^(as_pattern|pattern_list|tuple_pattern|list_pattern)$/.test(type) && type !== "match_statement") return false;
  // Anything left of = in an assignment or a for loop, also inside (a, b)
  let child: Node = node;
  for (let outer: Node | null = parent; outer; child = outer, outer = outer.parent) {
    if (/^(parameters|lambda_parameters|as_pattern_target)$/.test(outer.type)) return false;
    if (/^(assignment|augmented_assignment|for_statement|for_in_clause)$/.test(outer.type)) return outer.childForFieldName("left")?.id !== child.id;
    if (!/^(pattern_list|tuple_pattern|list_pattern|list_splat_pattern|dictionary_splat_pattern|tuple|list|parenthesized_expression)$/.test(outer.type)) return true;
  }
  return true;
}

function isInAugmentedAssignment(node: Node): boolean {
  return node.parent?.type === "augmented_assignment";
}

const isInType = (node: Node): boolean => {
  for (let parent = node.parent; parent; parent = parent.parent) if (parent.type === "type") return true;
  return false;
};

const isDeclaredGlobal = (nodes: Context["nodes"], name: string) => nodes("global_statement").some((s) => s.namedChildren.some((n) => n?.text === name));

function isInAnyLoop(node: Node, scope: Node): boolean {
  for (let parent = node.parent; parent && parent.id !== scope.id; parent = parent.parent) {
    if (/^(for_statement|while_statement|try_statement)$/.test(parent.type)) return true;
  }
  return false;
}

function statementAt(node: Node, scope: Node): Node | undefined {
  const block = scope.type === "module" ? scope : scope.childForFieldName("body");
  let current = node;
  while (current.parent && current.parent.id !== block?.id) current = current.parent;
  return current;
}

