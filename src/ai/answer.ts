import { z } from "zod";
import { RATING_SYMBOLS, type RatingLabel } from "../../shared/schema";
import { UserError } from "../../shared/userError";
import type { ReviewRequest } from "./prompt";

const LineSchema = z.object({
  lineNumber: z.int(),
  label: z.enum(Object.keys(RATING_SYMBOLS) as [RatingLabel, ...RatingLabel[]]),
  shortReason: z.string(),
  evidence: z.string().nullable(),
  correctAnswer: z.string().nullable(),
  complexityImpact: z.string().nullable(),
  edits: z.array(z.object({ startLine: z.int(), endLine: z.int(), newText: z.string() })),
  confidence: z.number(),
});

/** What the AI fills in. toReview() checks the values. */
export const AiAnswerSchema = z.object({ summary: z.string(), lines: z.array(LineSchema) });
export type AiAnswer = z.infer<typeof AiAnswerSchema>;

/** Asks an AI for an answer. Each source has its own version, and tests pass in a fake. */
export type AskAi = (request: ReviewRequest) => Promise<AiAnswer>;

export const ANSWER_JSON_SCHEMA = z.toJSONSchema(AiAnswerSchema);

/** For sources that can't enforce the shape of the answer. */
export const JSON_INSTRUCTIONS = `# Answer format
Answer with one JSON object and nothing else: no Markdown and no text around it. It must match this JSON schema:
${JSON.stringify(ANSWER_JSON_SCHEMA)}`;

/** Reads an answer that came as text. Smaller models leave out fields, so gaps are filled and broken lines are dropped. */
export function parseAnswer(text: string): AiAnswer {
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  let answer: { summary?: unknown; lines?: unknown };
  try {
    answer = JSON.parse(json);
  } catch {
    throw new UserError("The AI gave an unreadable answer. Try again.");
  }
  if (!Array.isArray(answer.lines)) throw new UserError("The AI gave an incomplete answer. Try again.");
  const defaults = { evidence: null, correctAnswer: null, complexityImpact: null, edits: [], confidence: 0.7 };
  const lines = answer.lines.flatMap((line) => {
    const read = LineSchema.safeParse({ ...defaults, ...line });
    return read.success ? [read.data] : [];
  });
  return { summary: typeof answer.summary === "string" ? answer.summary : "", lines };
}
