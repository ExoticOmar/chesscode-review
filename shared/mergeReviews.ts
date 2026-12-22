import type { LineEvaluation, SubmissionReview } from "./schema";
import { evalBarFor, scoreFor } from "./scoring";

export interface Results {
  local: SubmissionReview;
  /** Real errors from the C++, Java or Python extension. */
  compiler: LineEvaluation[];
  ai: SubmissionReview | null;
  /** True when lines changed after the AI review. */
  aiIsOutdated: boolean;
}

/** Combines all sources into the one review the interface shows. */
export function mergeReviews({ local, compiler, ai, aiIsOutdated }: Results): SubmissionReview {
  const byLine = new Map<number, LineEvaluation>();
  // Later sources know more, so they replace earlier ones. A Bug always stays.
  for (const line of [...local.lineEvaluations, ...(ai?.lineEvaluations ?? [])]) {
    if (byLine.get(line.lineNumber)?.label !== "Bug") byLine.set(line.lineNumber, line);
  }
  for (const line of compiler) {
    // The compiler proves that the line is wrong. Our own check of the same line explains it better.
    const own = local.lineEvaluations.find((l) => l.lineNumber === line.lineNumber && l.label === "Bug");
    byLine.set(line.lineNumber, own ?? line);
  }
  const lineEvaluations = [...byLine.values()].sort((a, b) => a.lineNumber - b.lineNumber);

  const evalBarValue = evalBarFor(lineEvaluations, !ai ? "static" : aiIsOutdated ? "edited" : "full");
  const summary = [
    compiler.length > 0 && "The code doesn't compile yet.",
    ai ? ai.summary : local.summary,
    ai && aiIsOutdated && "Some lines changed since this AI review.",
  ];
  return {
    overallScore: scoreFor(evalBarValue),
    evalBarValue,
    summary: summary.filter(Boolean).join(" "),
    lineEvaluations,
  };
}

/** Moves a review onto edited code, dropping the ratings of lines that changed. */
export function carryOver(review: SubmissionReview, before: string, after: string): SubmissionReview {
  if (before === after) return review;
  const newLine = matchLines(before.split("\n"), after.split("\n"));
  const move = (line: number) => newLine.get(line);

  const lineEvaluations = review.lineEvaluations.flatMap((evaluation) => {
    const lineNumber = move(evaluation.lineNumber);
    if (!lineNumber) return [];

    // An edit is still valid only if its lines are unchanged and still together.
    const edits = evaluation.edits?.map((edit) => ({
      ...edit,
      startLine: move(edit.startLine) ?? 0,
      endLine: move(edit.endLine) ?? 0,
    }));
    const stillValid = edits?.every((edit, i) => {
      const { startLine, endLine } = evaluation.edits![i]!;
      return edit.startLine > 0 && edit.endLine - edit.startLine === endLine - startLine;
    });
    const { edits: _, ...rest } = evaluation;
    return [{ ...rest, lineNumber, ...(stillValid && { edits }) } as LineEvaluation];
  });
  return { ...review, lineEvaluations };
}

/** Pairs unchanged lines by their longest common subsequence. Line numbers are 1-based. */
function matchLines(before: string[], after: string[]): Map<number, number> {
  const pairs = new Map<number, number>();
  const width = after.length + 1;
  // common[i * width + j] is the best match length for before[i..] and after[j..].
  const common = new Uint32Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i * width + j] =
        before[i] === after[j]
          ? common[(i + 1) * width + j + 1]! + 1
          : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
    }
  }
  for (let i = 0, j = 0; i < before.length && j < after.length; ) {
    if (before[i] === after[j]) pairs.set(++i, ++j);
    else if (common[(i + 1) * width + j]! >= common[i * width + j + 1]!) i++;
    else j++;
  }
  return pairs;
}
