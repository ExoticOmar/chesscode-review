import { LineEvaluationSchema, RATING_SYMBOLS, SubmissionReviewSchema, type LineEvaluation, type SubmissionReview } from "../../shared/schema";
import { shorten } from "../../shared/shorten";
import { evalBarFor, scoreFor } from "../../shared/scoring";
import type { AiAnswer, AskAi } from "./answer";
import type { ReviewRequest } from "./prompt";

/** Reviews logic and complexity, and returns the shared review shape. */
export async function reviewCode(request: ReviewRequest, askAi: AskAi): Promise<SubmissionReview> {
  return toReview(await askAi(request), request.code);
}

const MIN_FLAG_CONFIDENCE = 0.6;
const MIN_BUG_CONFIDENCE = 0.85;

/** For smaller models that leave out the explanation of their fix. */
const SEE_CODE = "Change the code as shown here.";
const NO_FIX = "The AI found the problem but gave no fix. Use its reason to look at this line again.";

/** Guards against false alarms, and drops anything that doesn't fit the code or the contract. */
export function toReview(answer: AiAnswer, code: string): SubmissionReview {
  const lineCount = code.split("\n").length;
  const byLine = new Map<number, LineEvaluation>();

  for (const { evidence, correctAnswer, edits, complexityImpact, ...line } of answer.lines) {
    const flagged = ["Bug", "Warning", "Slow"].includes(line.label);
    if (flagged && (!evidence?.trim() || line.confidence < MIN_FLAG_CONFIDENCE)) continue;

    // A Bug drops the Eval Bar to the bottom, so an unsure one is shown as a Warning.
    const label = line.label === "Bug" && line.confidence < MIN_BUG_CONFIDENCE ? "Warning" : line.label;
    const fits = edits.every((e) => e.startLine >= 1 && e.endLine <= lineCount);

    const checked = LineEvaluationSchema.safeParse({
      ...line,
      label,
      symbol: RATING_SYMBOLS[label],
      shortReason: shorten(line.shortReason, 200),
      ...(flagged && {
        explanation: { why: shorten(evidence!, 400), fix: shorten(correctAnswer || (fits && edits.length > 0 ? SEE_CODE : NO_FIX), 400) },
      }),
      ...(complexityImpact && { complexityImpact: shorten(complexityImpact, 80) }),
      ...(flagged && fits && edits.length > 0 && { edits }),
    });
    if (checked.success && line.lineNumber <= lineCount && !byLine.has(line.lineNumber)) {
      byLine.set(line.lineNumber, checked.data);
    }
  }

  const lineEvaluations = [...byLine.values()].sort((a, b) => a.lineNumber - b.lineNumber);
  const evalBarValue = evalBarFor(lineEvaluations, "full");
  return SubmissionReviewSchema.parse({
    overallScore: scoreFor(evalBarValue),
    evalBarValue,
    summary: shorten(answer.summary, 600) || "The review has no summary.",
    lineEvaluations,
  });
}
