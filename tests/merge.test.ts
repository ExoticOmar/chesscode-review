import { describe, expect, it } from "vitest";
import { applyEdits, getEdits, toHunk } from "../shared/edits";
import { carryOver, mergeReviews } from "../shared/mergeReviews";
import { LineEvaluationSchema, type LineEvaluation, type SubmissionReview } from "../shared/schema";
import { evalBarFor } from "../shared/scoring";
import { rated } from "./helpers";

const reviewOf = (lineEvaluations: LineEvaluation[], evalBarValue = 0): SubmissionReview => ({
  overallScore: 50,
  evalBarValue,
  summary: "Summary.",
  lineEvaluations,
});

describe("edits", () => {
  const edits = [
    { startLine: 3, endLine: 4, newText: "C" },
    { startLine: 1, endLine: 1, newText: "top\na" },
  ];

  it("applies several edits at once, in any order", () => {
    expect(applyEdits("a\nb\nc\nd\ne", edits)).toBe("top\na\nb\nC\ne");
    expect(applyEdits("a\nb", [{ startLine: 1, endLine: 1, newText: "" }])).toBe("b");
  });

  it("treats a suggestedReplacement as one edit", () => {
    expect(getEdits(rated(2, "Slow", { suggestedReplacement: "x" }))).toEqual([
      { startLine: 2, endLine: 2, newText: "x" },
    ]);
  });

  it("shows an inserted line without repeating its neighbor", () => {
    expect(toHunk(["a", "b"], edits[1]!)).toEqual({ startLine: 1, removed: [], added: ["top"] });
  });

  it.each([
    ["an edit that ends before it starts", { edits: [{ startLine: 3, endLine: 2, newText: "" }] }],
    ["overlapping edits", { edits: [{ startLine: 1, endLine: 3, newText: "" }, { startLine: 3, endLine: 4, newText: "" }] }],
    ["both kinds of suggestion", { edits, suggestedReplacement: "x" }],
  ])("rejects %s", (_name, extra) => {
    expect(LineEvaluationSchema.safeParse(rated(1, "Slow", extra)).success).toBe(false);
  });
});

describe("Eval Bar", () => {
  it("is set by the worst problem", () => {
    expect(evalBarFor([rated(1, "Bug"), rated(2, "Optimal")], "full")).toBe(-10);
    expect(evalBarFor([rated(1, "Warning"), rated(2, "Slow")], "full")).toBe(-5);
    expect(evalBarFor([rated(1, "Slow")], "full")).toBe(2);
  });

  it("reaches +10 only after a full AI review", () => {
    expect(evalBarFor([rated(1, "Optimal")], "full")).toBe(10);
    expect(evalBarFor([rated(1, "Optimal")], "edited")).toBe(6);
    expect(evalBarFor([rated(1, "Optimal")], "static")).toBe(5);
    expect(evalBarFor([], "static")).toBe(3);
  });
});

describe("mergeReviews", () => {
  const base = { local: reviewOf([rated(1, "Slow")]), compiler: [], ai: null, aiIsOutdated: false };
  const labels = (results: Parameters<typeof mergeReviews>[0]) => mergeReviews(results).lineEvaluations.map((l) => l.label);

  it("lets the AI overrule a local check, but never hide a Bug", () => {
    expect(labels({ ...base, ai: reviewOf([rated(1, "OK")]) })).toEqual(["OK"]);
    expect(labels({ ...base, local: reviewOf([rated(1, "Bug")]), ai: reviewOf([rated(1, "OK")]) })).toEqual(["Bug"]);
  });

  it("trusts the compiler over everything", () => {
    const merged = mergeReviews({ ...base, compiler: [rated(1, "Bug")], ai: reviewOf([rated(1, "Optimal")]) });
    expect(merged.lineEvaluations.map((l) => l.label)).toEqual(["Bug"]);
    expect(merged.evalBarValue).toBe(-10);
  });

  it("keeps our own explanation and fix when the compiler agrees that a line is wrong", () => {
    const own = rated(1, "Bug", { shortReason: "Ours.", suggestedReplacement: "x" });
    const merged = mergeReviews({ ...base, local: reviewOf([own]), compiler: [rated(1, "Bug"), rated(2, "Bug")] });
    expect(merged.lineEvaluations).toEqual([own, rated(2, "Bug")]);
  });
});

describe("carryOver", () => {
  const review = reviewOf([
    rated(1, "OK"),
    rated(2, "Slow", { edits: [{ startLine: 2, endLine: 3, newText: "x" }] }),
    rated(4, "Clean"),
  ]);

  it("moves ratings with their lines and drops changed lines", () => {
    const moved = carryOver(review, "a\nb\nc\nd", "new\na\nb\nc\nD");
    expect(moved.lineEvaluations.map((l) => [l.lineNumber, l.label])).toEqual([[2, "OK"], [3, "Slow"]]);
    expect(moved.lineEvaluations[1]!.edits).toEqual([{ startLine: 3, endLine: 4, newText: "x" }]);
  });

  it("drops a suggestion whose lines changed", () => {
    const moved = carryOver(review, "a\nb\nc\nd", "a\nb\nC\nd");
    expect(moved.lineEvaluations[1]!.edits).toBeUndefined();
    expect(LineEvaluationSchema.safeParse(moved.lineEvaluations[1]).success).toBe(true);
  });
});
