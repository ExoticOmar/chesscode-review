import type { Node } from "../parser";
import type { Context } from "../rule";
import { field } from "../syntax";

/** Mistakes with 64-bit numbers that C++ and Java share. */

/** For int x = total or int x = totals[i], where the right side is 64-bit. */
export function isNarrowed(node: Node, { facts }: Context, long: RegExp): boolean {
  const value = node.childForFieldName("value");
  const type = node.parent?.childForFieldName("type")?.text;
  if (type !== "int" || !value) return false;
  const source = value.childForFieldName("argument") ?? value.childForFieldName("array") ?? value;
  return source.type === "identifier" && facts.hasType(source.text, long, node);
}

/** For long x = a * b, where a and b are 32-bit. Returns the product, or nothing. */
export function findIntProduct(node: Node, { facts }: Context, long: RegExp): Node | undefined {
  const value = node.childForFieldName("value");
  if (!long.test(node.parent?.childForFieldName("type")?.text ?? "") || !value) return;
  if (value.type !== "binary_expression" || field(value, "operator") !== "*") return;
  const isInt = (side: string) => {
    const factor = value.childForFieldName(side)!;
    // Two known small numbers can't overflow.
    return factor.type === "identifier" && facts.hasType(factor.text, /^int$/, node) && !facts.evaluate(factor);
  };
  return isInt("left") && isInt("right") ? value : undefined;
}

export const PRODUCT_REASON = "Multiplies as 32-bit numbers and widens only the result, so a large product overflows first.";
