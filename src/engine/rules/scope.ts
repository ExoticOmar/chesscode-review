import type { Node } from "../parser";
import { bug, editNodes, type Context, type Rule } from "../rule";
import { BLOCKS, functionOf } from "../syntax";
import { isClose } from "./names";

/** C++ and Java: variables that nothing declares, or that ended with an earlier block. */

/** Names that a C++ standard header brings along and that people use like variables. */
const STANDARD = new Set(
  ("cout cin cerr clog endl ends ws fixed hex dec oct left right internal boolalpha noboolalpha showpoint showpos showbase noshowpos scientific uppercase " +
    "defaultfloat hexfloat skipws noskipws unitbuf flush nullptr this stdin stdout stderr errno environ nothrow ignore less greater plus minus multiplies " +
    "true false assert defer_lock adopt_lock in_place nullopt monostate execution").split(" "),
);

const DECLARES = /^(init_declarator|declaration|parameter_declaration|optional_parameter_declaration|variadic_parameter_declaration|reference_declarator|pointer_declarator|array_declarator|function_declarator|structured_binding_declarator|field_declaration|for_range_loop|enumerator|variable_declarator|formal_parameter|spread_parameter|catch_formal_parameter|resource|enhanced_for_statement|instanceof_expression|inferred_parameters|lambda_expression|type_pattern|record_pattern_component|enum_constant|lambda_capture_initializer|variadic_declarator|labeled_statement|type_parameter_declaration|optional_type_parameter_declaration|namespace_definition)$/;
const NOT_A_VARIABLE = /^(qualified_identifier|scoped_identifier|template_function|template_type|template_argument_list|using_declaration|annotation|marker_annotation|element_value_pair|attribute|goto_statement|break_statement|continue_statement|field_designator|initializer_pair|concatenated_string|preproc_\w+|switch_label|import_declaration|package_declaration|method_reference|field_initializer|sizeof_expression|alignof_expression|decltype)$/;

export const scopeRules: Rule[] = [
  {
    nodeTypes: ["identifier"],
    check(node, context) {
      const name = node.text;
      const { parent } = node;
      if (!parent || !/^[a-z]\w*$/.test(name) || STANDARD.has(name) || !isUse(node, parent) || hasHiddenNames(context)) return;
      const places = namesIn(context).get(name) ?? [];
      if (!functionOf(node).parent || places.some((p) => p.start <= node.startIndex && node.startIndex < p.end)) return;

      const earlier = places.filter((p) => functionOf(p.node).id === functionOf(node).id && p.start < node.startIndex).at(-1);
      if (earlier) {
        return bug(`Doesn't compile. ${name} only exists inside the block on line ${earlier.node.startPosition.row + 1}. Declare it before that block.`, {
          why: "A variable disappears at the closing } of the block that declares it. The compiler doesn't know the name here.",
          fix: `Declare ${name} above the block on line ${earlier.node.startPosition.row + 1}, and only store a value in it inside the block.`,
        }, 0.9);
      }
      const visible = [...namesIn(context)].filter(([, reaches]) => reaches.some((r) => r.start <= node.startIndex && node.startIndex < r.end));
      const meant = [...visible.map(([known]) => known), ...(context.facts.language === "cpp" ? ["cout", "cin", "endl"] : ["System"])].find((other) => isClose(name, other));
      return bug(`Doesn't compile, because nothing declares ${name}.${meant ? ` Did you mean ${meant}?` : ""}`, {
        why: "The compiler doesn't know this name, so it refuses the whole file.",
        fix: meant ? `Write ${meant}. The spelling must be exactly the same everywhere, including capital letters.` : `Declare ${name} before you use it, with a type and a first value, for example int ${name} = 0;`,
        edits: meant ? editNodes(context, [node, meant]) : undefined,
      }, 0.9);
    },
  },
];

/** Macros, own headers, base classes and methods outside their class can bring names that this file doesn't show. */
function hasHiddenNames({ code, codeHas, facts, root }: Context): boolean {
  if (root.hasError) return true;
  return facts.language === "java"
    ? /\b(extends|implements)\b|import\s+static\b|^\s*package\s/m.test(code.replace(/<[^<>]*\bextends\b[^<>]*>/g, ""))
    : codeHas(/^\s*#\s*(define|include\s*")|^\s*#\s*include\s*<(?!bits\/|std\w+\.h|(math|string|ctype|limits|time)\.h)[^>]*(\/|\.h>)|\b(class|struct)\s+\w+\s*(final\s*)?:[^:]|\w\s*(<[^<>]*>)?::~?\w+\s*\([^;{}]*\)\s*(const\s*)?[:{]|\brequires\b|\busing\s+enum\b/m) ||
        !codeHas(/^\s*#\s*include\s*</m);
}

function isUse(node: Node, parent: Node): boolean {
  if (NOT_A_VARIABLE.test(parent.type) || isDeclaration(node)) return false;
  if (parent.type !== "method_invocation" && parent.childForFieldName("name")?.id === node.id) return false;
  if (parent.type === "method_invocation") return parent.childForFieldName("object")?.id === node.id;
  if (parent.type === "field_access") return parent.childForFieldName("object")?.id === node.id;
  // A call to a function that isn't shown may come from a library.
  return !(parent.type === "call_expression" && parent.childForFieldName("function")?.id === node.id);
}

/** True where the identifier is the name that is being declared, and not part of a value or size. */
function isDeclaration(node: Node): boolean {
  const { parent } = node;
  if (!parent || !DECLARES.test(parent.type)) return false;
  if (parent.type === "lambda_expression") return parent.childForFieldName("parameters")?.id === node.id;
  if (parent.type === "lambda_capture_initializer") return parent.namedChild(0)?.id === node.id;
  const isOther = ["value", "right", "size", "body", "left"].some((f) => parent.childForFieldName(f)?.id === node.id);
  return !isOther;
}

/** Where one declared name can be used, as positions in the file. */
interface Reach {
  node: Node;
  start: number;
  end: number;
}

/** Shows its names everywhere inside, also above the declaration. */
const SHOWS_ALL = /^(class_body|enum_body|interface_body|field_declaration_list|translation_unit|program|declaration_list)$/;

/** Shows the names from its header, such as a loop variable or a parameter. */
const HAS_HEADER = /^(for_statement|for_range_loop|enhanced_for_statement|while_statement|if_statement|switch_statement|catch_clause|try_with_resources_statement|function_definition|method_declaration|constructor_declaration|record_declaration|lambda_expression|template_declaration)$/;

const saved = new WeakMap<Context, Map<string, Reach[]>>();

/** Every declared name in the file with its reach. Built once for each check. */
function namesIn(context: Context): Map<string, Reach[]> {
  const known = saved.get(context);
  if (known) return known;
  const names = new Map<string, Reach[]>();
  for (const node of context.nodes("identifier", "field_identifier")) {
    if (isDeclaration(node)) names.set(node.text, [...(names.get(node.text) ?? []), reachOf(node)]);
  }
  saved.set(context, names);
  return names;
}

function reachOf(node: Node): Reach {
  const isFunction = node.parent?.type === "function_declarator";
  const isPattern = node.parent?.type === "instanceof_expression";
  if (node.parent?.type === "enumerator") return { node, start: 0, end: Infinity };
  for (let scope = node.parent; scope; scope = scope.parent) {
    if (SHOWS_ALL.test(scope.type)) return { node, start: scope.startIndex, end: scope.endIndex };
    if (isFunction) continue;
    // Java can use a matched name after the if that matched it.
    if (HAS_HEADER.test(scope.type) && !isPattern) return { node, start: scope.startIndex, end: scope.endIndex };
    // The cases of one switch share their names.
    const isCase = /^(case_statement|switch_block_statement_group)$/.test(scope.type);
    if (BLOCKS.has(scope.type) && !isCase) return { node, start: node.startIndex, end: scope.endIndex };
  }
  return { node, start: 0, end: Infinity };
}
