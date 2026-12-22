import type { Language } from "../../shared/language";
import type { Node } from "./parser";
import { all, BLOCKS, functionOf, LOOPS } from "./syntax";

/** Finds the declared type of each variable, separately for each function and block. */

const DECLARATIONS = [
  "declaration",
  "field_declaration",
  "parameter_declaration",
  "optional_parameter_declaration",
  "for_range_loop",
  "local_variable_declaration",
  "formal_parameter",
  "enhanced_for_statement",
];

/** One variable: the part of the file where it exists, and its types there. */
interface Variable {
  start: number;
  end: number;
  types: Set<string>;
}

type Types = Map<string, Variable[]>;

export class DeclaredTypes {
  private byFunction = new Map<number, Types>();

  constructor(
    root: Node,
    private language: Language,
  ) {
    if (language === "python") this.readPython(root);
    else this.readDeclarations(root);
  }

  /** All types the name has where the node stands. More than one means the name was declared twice. */
  of(name: string, at: Node): Set<string> | undefined {
    for (let scope: Node = at; ; scope = functionOf(scope)) {
      const variables = this.byFunction.get(scope.id)?.get(name);
      if (variables) return pick(variables, at).types;
      if (!scope.parent) return;
    }
  }

  /** True if the name belongs to a function and not to the whole file or class. */
  isLocal(name: string, at: Node): boolean {
    for (let scope = functionOf(at); scope.parent; scope = functionOf(scope)) {
      if (this.byFunction.get(scope.id)?.has(name)) return true;
    }
    return false;
  }

  private add(name: string | undefined, type: string, at: Node) {
    if (!name) return;
    const { id } = functionOf(at);
    const types: Types = this.byFunction.get(id) ?? new Map();
    this.byFunction.set(id, types);
    const variables = types.get(name) ?? [];
    types.set(name, variables);

    const { startIndex: start, endIndex: end } = this.language === "python" ? functionOf(at) : blockOf(at);
    const known = variables.find((v) => v.start === start && v.end === end);
    if (known) known.types.add(type);
    else variables.push({ start, end, types: new Set([type]) });
  }

  private readDeclarations(root: Node) {
    for (const node of all(root, ...DECLARATIONS)) {
      const type = (node.childForFieldName("type")?.text ?? "").replace(/\bstd::/g, "").replace(/\s+/g, " ");
      const declarators = node.childrenForFieldName("declarator");
      // Java names parameters and loop variables directly.
      if (declarators.length === 0) this.add(node.childForFieldName("name")?.text, type, node);
      for (const declarator of declarators) {
        const inner = declarator?.childForFieldName("declarator") ?? declarator;
        const isA = (kind: string) => inner?.type === kind || declarator?.type === kind;
        const suffix = isA("array_declarator") ? "[]" : isA("pointer_declarator") ? "*" : "";
        this.add(nameOf(declarator), type + suffix, node);
      }
    }
  }

  /** Python has no declarations, so this only tells growing lists, text and numbers apart. */
  private readPython(root: Node) {
    for (const node of all(root, "typed_parameter", "typed_default_parameter")) {
      const type = node.childForFieldName("type")?.text ?? "";
      const name = node.childForFieldName("name") ?? node.namedChild(0);
      this.add(name?.text, /^(typing\.)?list\b/i.test(type) ? "list" : /^(int|float|str)$/.test(type) ? type : "other", node);
    }
    for (const node of all(root, "parameters", "lambda_parameters", "default_parameter")) {
      const names = node.type === "default_parameter" ? [node.childForFieldName("name")] : node.namedChildren;
      for (const name of names) if (name?.type === "identifier") this.add(name.text, "other", name);
    }
    for (const node of all(root, "assignment", "for_statement", "for_in_clause", "named_expression", "as_pattern_target")) {
      const left = node.childForFieldName("left") ?? node.childForFieldName("name") ?? node;
      if (left.type === "identifier" && node.type === "assignment") {
        if (node.childForFieldName("right")) this.add(left.text, pythonType(node.childForFieldName("right")!), node);
        continue;
      }
      const isRange = /^range\(/.test(node.childForFieldName("right")?.text ?? "");
      for (const name of all(left, "identifier")) this.add(name.text, isRange ? "int" : "other", node);
    }
    for (const node of all(root, "augmented_assignment")) {
      const left = node.childForFieldName("left");
      // x += 1.5 can change the type, so only whole numbers keep it.
      if (left?.type === "identifier" && !/^\d+$/.test(node.childForFieldName("right")?.text ?? "")) {
        this.add(left.text, "other", node);
      }
    }
  }
}

/** The block that a declaration belongs to. A loop's header belongs to the loop. */
function blockOf(node: Node): Node {
  let block = node;
  while (block.parent && !BLOCKS.has(block.type) && !LOOPS.has(block.type) && !/^(class_body|field_declaration_list)$/.test(block.type)) {
    block = block.parent;
  }
  return block;
}

/** The variable that the name means at this place: the one from the innermost block. */
function pick(variables: Variable[], at: Node): Variable {
  const visible = variables.filter((v) => v.start <= at.startIndex && at.endIndex <= v.end);
  const [first, ...others] = visible.length > 0 ? visible : variables;
  return others.reduce((inner, v) => (v.end - v.start < inner.end - inner.start ? v : inner), first!);
}

/** The name is the first identifier in prefix, prefix(n + 1) or prefix[100]. */
export function nameOf(declarator: Node | null): string | undefined {
  const isName = declarator?.type === "identifier" || declarator?.type === "field_identifier";
  return (isName ? declarator : declarator && all(declarator, "identifier", "field_identifier")[0])?.text;
}

function pythonType(value: Node): string {
  if (value.type === "integer" || /^(int|len)\([^()]*(\([^()]*\))?\)$/.test(value.text)) return "int";
  if (value.type === "float" || /^float\([^()]*(\([^()]*\))?\)$/.test(value.text)) return "float";
  if (/^input\([^()]*\)(\.strip\(\))?$/.test(value.text)) return "input";
  if (value.type === "string") return "str";
  // A list written out in full, such as ["a", "b"], is small, so scanning it is fine.
  const grows = value.text === "[]" || value.type === "list_comprehension" || /^list\(/.test(value.text);
  return grows ? "list" : "other";
}
