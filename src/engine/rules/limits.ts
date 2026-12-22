import type { Language } from "../../../shared/language";
import { shorten } from "../../../shared/shorten";
import type { Limits } from "../limits";
import type { Node } from "../parser";
import type { Rule, Work } from "../rule";
import { all, callOf, LOOPS } from "../syntax";
import type { Base, Workload } from "../workload";

/** Compares loops with the limits that a comment gives. Without such a comment, this rule stays quiet. */

const LANGUAGE_NAMES: Record<Language, string> = { cpp: "C++", java: "Java", python: "Python" };

/** Calls that take a few steps at most, so they don't change the estimate. */
const QUICK = /^(max|min|abs|swap|size|length|len|push|push_back|pop_back|append|add|offer|poll|peek|get|put|charAt|front|back|top|empty|isEmpty|range|print|printf|scanf|int|ord|chr|nextInt|nextLong|parseInt|contains_key|containsKey|getOrDefault|tie|sync_with_stdio)$/;

export const limitRules: Rule[] = [
  {
    nodeTypes: [...LOOPS],
    check(loop, { facts, workload }) {
      const steps = workload?.ofLoop(loop);
      if (!workload || !steps) return;
      const time = formatSeconds(workload.limits.seconds);
      if (workload.isTooMuch(steps.low)) {
        const inputs = describeInputs(steps.bases);
        const { goal, idea } = adviceFor(workload, steps.bases);
        return {
          label: "Slow",
          shortReason: `Needs about ${formatCount(steps.low)} steps${inputs && ` when ${inputs}`}. That is too many for ${time}.`,
          explanation: {
            why: `Even a very simple loop in ${LANGUAGE_NAMES[facts.language]} can't do that many steps in ${time}, so the largest tests will probably get TLE.`,
            fix: idea,
          },
          complexityImpact: goal ? `${formatComplexity(steps.bases)} → ${goal}` : formatComplexity(steps.bases),
          confidence: 0.75,
        };
      }
      // Only for loops in loops. A badge on every simple or fixed loop would say nothing new.
      if (steps.loops < 2 || steps.bases.length === 0 || !workload.fits(steps.high) || hasUnknownWork(loop, facts.language)) return;
      return {
        label: "OK",
        shortReason: `Fits your limits: at most about ${formatCount(steps.high)} steps, which is fine for ${time}.`,
        complexityImpact: formatComplexity(steps.bases),
        confidence: 0.75,
      };
    },
  },
];

/** The better complexity to aim for, and how to get there. */
function adviceFor(workload: Workload, bases: Base[]): { goal?: string; idea: string } {
  const n = Math.max(0, ...bases.map(({ max }) => max));
  const goals: [string, number][] = [
    ["O(n²)", n ** 2],
    ["O(n log n)", n * Math.log2(n)],
    ["O(n)", n],
    ["O(√n)", Math.sqrt(n)],
  ];
  const goal = goals.find(([, steps]) => workload.fits(steps))?.[0] ?? "O(log n)";
  const idea =
    goal === "O(√n)" || goal === "O(log n)"
      ? `The limits leave room for about ${goal}. Look for a formula, a binary search, or a loop that stops at the square root.`
      : `The limits leave room for about ${goal}. Replace the inner loop with something that remembers earlier work, such as a hash map, sorting, prefix sums or two pointers.`;
  // With two different inputs, O(n) wouldn't say which one it means.
  const names = namesOf(bases);
  return names.size === 1 ? { goal: goal.replace(/\bn\b/g, [...names][0]!), idea } : { idea };
}

function describeInputs(bases: Base[]): string {
  const parts = bases.map(({ name, max, isSize }) => (isSize ? `${name} has ${formatCount(max)} items` : `${name} is ${formatCount(max)}`));
  return [...new Set(parts)].join(" and ");
}

/** O(n² · m) from the inputs behind each loop. */
function formatComplexity(bases: Base[]): string {
  const parts = [...namesOf(bases)].map((name) => {
    const count = bases.filter((base) => nameIn(bases, base) === name).length;
    return count === 1 ? name : `${name}${"⁰¹²³⁴⁵⁶⁷⁸⁹"[count] ?? `^${count}`}`;
  });
  return shorten(`O(${parts.join(" · ") || "1"})`, 40);
}

const namesOf = (bases: Base[]) => new Set(bases.map((base) => nameIn(bases, base)));

/** The length of the only list is simply n. */
const nameIn = (bases: Base[], { name, isSize }: Base) => (isSize && bases.every((base) => base.name === name) ? "n" : name);

export function formatCount(count: number): string {
  if (count >= 1e15) return `10^${Math.floor(Math.log10(count))}`;
  const rounded = count < 1000 ? Math.round(count) : Number(count.toPrecision(2));
  const units: [number, string][] = [[1e12, "trillion"], [1e9, "billion"], [1e6, "million"]];
  const unit = units.find(([size]) => rounded >= size);
  return unit ? `${rounded / unit[0]} ${unit[1]}` : rounded.toLocaleString("en-US");
}

/** Confirms in the sidebar which limits were read. */
export function describeLimits({ values, sizes, sums, seconds }: Limits): string {
  const parts = [
    ...[...values].map(([name, max]) => `${name} ≤ ${formatCount(max)}`),
    ...[...sizes].map(([name, max]) => `${name} has up to ${formatCount(max)} items`),
    ...[...sums].map(([name, max]) => `sum of ${name} ≤ ${formatCount(max)}`),
  ];
  return `Checked against your limits: ${parts.join(", ")}, ${formatSeconds(seconds)}.`;
}

const formatSeconds = (seconds: number) => (seconds === 1 ? "1 second" : `${seconds} seconds`);

/** True if a loop calls something, or uses a Python shortcut, that can hide another loop. */
function hasUnknownWork(loop: Node, language: Language): boolean {
  if (all(loop, "call_expression", "method_invocation", "call").some((call) => !QUICK.test(callOf(call)!.name))) return true;
  if (language !== "python") return false;
  return all(loop, "slice", "list_comprehension", "generator_expression", "set_comprehension", "dictionary_comprehension").length > 0 || / in (?!range\()/.test(loop.text);
}

/** What the limits say about a slow line that another rule found: that it is no problem, or how large it is. */
export function judgeSlow({ at, each }: Work, workload: Workload): { isFine: boolean; note?: string } {
  const cost = each === "size" ? workload.largestSize : each;
  const steps = at.map((node) => workload.of(node)!);
  const high = Math.max(0, ...steps.map((s) => s.high)) * cost;
  const low = Math.max(0, ...steps.map((s) => s.low)) * cost;
  if (workload.fits(high)) return { isFine: true };
  if (each !== 1 || !workload.isTooMuch(low)) return { isFine: false };
  return { isFine: false, note: `With your limits this needs about ${formatCount(low)} steps, too many for ${formatSeconds(workload.limits.seconds)}.` };
}
