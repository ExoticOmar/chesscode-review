import type { Explanation } from "../shared/schema";

/** Explains the most common messages of the C++, Java and Python extensions. */

const FIXES: [message: RegExp, fix: string][] = [
  [/expected (a )?['"]?;|insert ";"/i, "Look for a missing ; at the end of this line or the line above it."],
  [/expected (a )?['"]?[)\]}]|was not closed|never closed|insert "[)\]}]/i, "Close the bracket. Every ( [ and { needs its own ) ] or }, in the opposite order."],
  [/expected ['"]?:/i, "Put a : at the end of the line. Lines such as if, for, while and def need one."],
  [/indent/i, "Correct the spaces at the start of the line. Lines that belong together start at the same place."],
  [/undefined|undeclared|not declared|cannot be resolved|cannot find symbol|not defined/i, "Check the spelling of the name, including capital letters. If it is right, declare it above this line, or add the include or import that it comes from."],
  [/type mismatch|cannot convert|incompatible|cannot be assigned|cannot be used to initialize|no suitable conversion/i, "The value and the variable have different types. Change the type of the variable, or convert the value to it."],
  [/too (few|many) arguments|not applicable for the arguments|no matching function|no instance of|missing for parameter/i, "Compare the call with the definition of the function. It needs one value of the right type for each parameter, in the same order."],
  [/must return|missing return|does not return/i, "Add a return with the result at the end of the function, so that every path reaches one."],
  [/not (have )?been initialized|possibly unbound/i, "Give the variable a first value where you declare it."],
  [/unreachable/i, "This line can never run. Move it above the return, break or continue before it, or delete it."],
];

export function explainCompilerMessage(message: string): Explanation {
  return {
    why: "The program can't run correctly until this is solved. The first error in a file often causes the ones after it, so start at the top.",
    fix: FIXES.find(([pattern]) => pattern.test(message))?.[1] ?? "Read the message above, and compare this line with one that works. The mistake can also be at the end of the line before it.",
  };
}
