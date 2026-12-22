import { describe, expect, it } from "vitest";
import { LineEvaluationSchema, SubmissionReviewSchema } from "../shared/schema";

const line = {
  lineNumber: 3,
  label: "Warning",
  symbol: "?",
  shortReason: "The sum overflows.",
  explanation: { why: "The answer is wrong.", fix: "Use long long." },
  confidence: 0.9,
};
const review = { overallScore: 40, evalBarValue: -2, summary: "Close.", lineEvaluations: [line] };

describe("LineEvaluation", () => {
  it("accepts a valid line without the optional fields", () => {
    expect(LineEvaluationSchema.safeParse(line).success).toBe(true);
  });

  it("accepts a good line without an explanation", () => {
    expect(LineEvaluationSchema.safeParse({ ...line, label: "OK", symbol: "Good", explanation: undefined }).success).toBe(true);
  });

  it.each([
    ["an unknown label", { label: "Blunder" }],
    ["a symbol from another rating", { symbol: "!!" }],
    ["line number 0", { lineNumber: 0 }],
    ["confidence above 1", { confidence: 1.1 }],
    ["an empty reason", { shortReason: " " }],
    ["an unknown field", { severity: 3 }],
    ["a problem without an explanation", { explanation: undefined }],
  ])("rejects %s", (_name, change) => {
    expect(LineEvaluationSchema.safeParse({ ...line, ...change }).success).toBe(false);
  });
});

describe("SubmissionReview", () => {
  it("accepts a valid review", () => {
    expect(SubmissionReviewSchema.safeParse(review).success).toBe(true);
  });

  it.each([
    ["an Eval Bar value past 10", { evalBarValue: 10.5 }],
    ["a score past 100", { overallScore: 101 }],
    ["two evaluations for one line", { lineEvaluations: [line, line] }],
  ])("rejects %s", (_name, change) => {
    expect(SubmissionReviewSchema.safeParse({ ...review, ...change }).success).toBe(false);
  });

});
