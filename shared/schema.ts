import { z } from "zod";

/**
 * The one contract every source of ratings must follow: the local checks,
 * compiler errors and the AI review. The TypeScript types below come from it.
 */

/** Each rating and its chess-style symbol, ordered from worst to best. */
export const RATING_SYMBOLS = {
  Bug: "??",
  Warning: "?",
  Slow: "?!",
  OK: "Good",
  Clean: "!",
  Optimal: "!!",
} as const;

export type RatingLabel = keyof typeof RATING_SYMBOLS;

/** Replaces whole lines, from startLine to endLine inclusive. */
export const LineEditSchema = z
  .strictObject({
    startLine: z.int().min(1).describe("First line to replace, 1-based."),
    endLine: z.int().min(1).describe("Last line to replace. The same as startLine for one line."),
    newText: z.string()
      .describe("New text, with indentation and no final newline. Empty deletes the lines."),
  })
  .refine((edit) => edit.endLine >= edit.startLine, "endLine must not come before startLine.");

export type LineEdit = z.infer<typeof LineEditSchema>;

/** What a problem means and what to do about it, in words a beginner can follow. */
export const ExplanationSchema = z.strictObject({
  why: z.string().trim().min(1).max(400).describe("What happens if the line stays as it is."),
  fix: z.string().trim().min(1).max(400).describe("What the correct code does instead."),
});

export type Explanation = z.infer<typeof ExplanationSchema>;

/** Fields that are the same for every rating. */
const sharedFields = {
  lineNumber: z.int().min(1).describe("1-based line number in the editor."),
  shortReason: z.string().trim().min(1).max(200)
    .describe("One sentence on why the line got this rating."),
  suggestedReplacement: z.string().min(1).optional()
    .describe("Improved line or lines, with indentation, that replace this whole line."),
  edits: z.array(LineEditSchema).min(1).max(10).optional()
    .refine((edits) => !edits || !overlaps(edits), "Edits must not overlap.")
    .describe("Use in place of suggestedReplacement when a fix changes more than one place."),
  complexityImpact: z.string().trim().min(1).max(80).optional()
    .describe("Time or space change, such as O(n²) → O(n log n)."),
  confidence: z.number().min(0).max(1)
    .describe("How certain the engine is, from 0 to 1."),
};

function overlaps(edits: LineEdit[]): boolean {
  const sorted = [...edits].sort((a, b) => a.startLine - b.startLine);
  return sorted.some((edit, i) => i > 0 && edit.startLine <= sorted[i - 1]!.endLine);
}

/** Problems need an explanation, and good lines don't. Also ties a label to its own symbol, so { label: "Bug", symbol: "!!" } is invalid. */
function ratedLine<L extends RatingLabel, E extends z.ZodType>(label: L, explanation: E) {
  return z
    .strictObject({
      ...sharedFields,
      explanation,
      label: z.literal(label),
      symbol: z.literal(RATING_SYMBOLS[label]),
    })
    .refine((line) => !(line.suggestedReplacement && line.edits), {
      message: "Use suggestedReplacement or edits, not both.",
    });
}

export const LineEvaluationSchema = z.discriminatedUnion("label", [
  ratedLine("Bug", ExplanationSchema),
  ratedLine("Warning", ExplanationSchema),
  ratedLine("Slow", ExplanationSchema),
  ratedLine("OK", ExplanationSchema.optional()),
  ratedLine("Clean", ExplanationSchema.optional()),
  ratedLine("Optimal", ExplanationSchema.optional()),
]);

export const SubmissionReviewSchema = z.strictObject({
  overallScore: z.number().min(0).max(100)
    .describe("Score for the whole submission, from 0 to 100."),
  evalBarValue: z.number().min(-10).max(10)
    .describe("-10 is Bug/TLE and +10 is Optimal/AC."),
  summary: z.string().trim().min(1).max(600)
    .describe("Short Post-Mortem of strengths and weaknesses."),
  lineEvaluations: z.array(LineEvaluationSchema)
    // JSON Schema can't express this rule, so only the TypeScript side checks it.
    .refine((lines) => new Set(lines.map((l) => l.lineNumber)).size === lines.length, {
      message: "Each line can have only one evaluation.",
    })
    .describe("At most one evaluation per line."),
});

export type LineEvaluation = z.infer<typeof LineEvaluationSchema>;
export type SubmissionReview = z.infer<typeof SubmissionReviewSchema>;
