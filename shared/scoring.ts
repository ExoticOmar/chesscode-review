import type { LineEvaluation, RatingLabel } from "./schema";

/**
 * How much of the code has been judged:
 * - "static": only the local checks ran. They can't prove a solution, so the bar stops at +5.
 * - "edited": the AI reviewed it, but some lines changed since.
 * - "full": the AI reviewed exactly this code.
 */
export type Coverage = "static" | "edited" | "full";

/** The worst problem sets the highest value the bar can still reach. */
const CEILING: Partial<Record<RatingLabel, number>> = { Bug: -10, Warning: -4, Slow: 2 };

export function evalBarFor(lines: LineEvaluation[], coverage: Coverage): number {
  const problems = lines.flatMap(({ label }) => CEILING[label] ?? []);
  // Each further problem takes one more point.
  if (problems.length > 0) return Math.max(-10, Math.min(...problems) - (problems.length - 1));

  const best = lines.some((l) => l.label === "Optimal") ? 2 : lines.some((l) => l.label === "Clean") ? 1 : 0;
  if (coverage === "static") return 3 + best;
  if (coverage === "edited") return 6;
  return 6 + 2 * best;
}

/** Maps the bar's -10 to +10 onto 0 to 100. */
export function scoreFor(evalBarValue: number): number {
  return (evalBarValue + 10) * 5;
}
