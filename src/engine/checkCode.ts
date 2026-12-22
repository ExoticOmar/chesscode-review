import type { Language } from "../../shared/language";
import {
  RATING_SYMBOLS,
  SubmissionReviewSchema,
  type LineEvaluation,
  type SubmissionReview,
} from "../../shared/schema";
import { isFlagged } from "../../shared/ratings";
import { shorten } from "../../shared/shorten";
import { evalBarFor, scoreFor } from "../../shared/scoring";
import type { Node, Parse } from "./parser";
import { Facts } from "./facts";
import { createContext, type Finding, type Rule } from "./rule";
import { readLimits } from "./limits";
import { RULES } from "./rules";
import { describeLimits, judgeSlow } from "./rules/limits";
import { all, functionOf } from "./syntax";
import { explainSyntaxError, findSyntaxError } from "./syntaxErrors";
import { Workload } from "./workload";

/** From worst to best. */
const LABELS = Object.keys(RATING_SYMBOLS);

/** The local checks. They run on this computer, without a compiler, and take milliseconds. */
export async function checkCode(parse: Parse, code: string, language: Language): Promise<SubmissionReview> {
  const { byLine, syntaxError, limits } = await parse(code, language, (root) => runRules(root, code, language));
  if (syntaxError) {
    const { row, finding } = await explainSyntaxError(parse, code, language, syntaxError);
    byLine.set(row + 1, toEvaluation(finding, row + 1));
  }
  const lineEvaluations = [...byLine.values()].sort((a, b) => a.lineNumber - b.lineNumber);
  const evalBarValue = evalBarFor(lineEvaluations, "static");
  return SubmissionReviewSchema.parse({
    overallScore: scoreFor(evalBarValue),
    evalBarValue,
    summary: shorten([summarize(lineEvaluations), limits && describeLimits(limits)].filter(Boolean).join(" "), 400),
    lineEvaluations,
  });
}

function runRules(root: Node, code: string, language: Language) {
  const byLine = new Map<number, LineEvaluation>();
  const facts = new Facts(root, language);
  const limits = readLimits(root);
  // Around a syntax error the loops are a guess, so nothing is estimated.
  const workload = limits && !root.hasError ? new Workload(root, facts, limits) : undefined;
  const context = createContext(code, root, facts, workload);
  const rulesByType = groupByType(RULES[language]);
  for (const node of all(root, ...rulesByType.keys())) {
    if (root.hasError && isUnreadable(node)) continue;
    for (const rule of rulesByType.get(node.type) ?? []) {
      const finding = useLimits(rule.check(node, context), workload);
      const lineNumber = node.startPosition.row + 1;
      // Each line shows its worst finding. Between equals, the first one stays.
      const current = byLine.get(lineNumber);
      if (!finding || (current && LABELS.indexOf(current.label) <= LABELS.indexOf(finding.label))) continue;
      byLine.set(lineNumber, toEvaluation(finding, lineNumber));
    }
  }
  return { byLine, syntaxError: findSyntaxError(root, code, language), limits: workload?.limits };
}

/** With known limits, a slow line that is fast enough for this problem is no problem. */
function useLimits(finding: Finding | undefined, workload: Workload | undefined): Finding | undefined {
  if (!finding?.work || !workload || !finding.explanation) return finding;
  const { isFine, note } = judgeSlow(finding.work, workload);
  if (isFine) return;
  return note ? { ...finding, explanation: { ...finding.explanation, why: note } } : finding;
}

/** Reasons can quote the code, so they are cut to the length that the format allows. */
function toEvaluation(finding: Finding, lineNumber: number): LineEvaluation {
  const { work: _, ...evaluation } = finding;
  const { label, shortReason, explanation } = finding;
  return {
    ...evaluation,
    lineNumber,
    symbol: RATING_SYMBOLS[label],
    shortReason: shorten(shortReason, 200),
    ...(explanation && { explanation: { why: shorten(explanation.why, 400), fix: shorten(explanation.fix, 400) } }),
  } as LineEvaluation;
}

/** Rules by the type of node they look at, so that one pass through the code is enough. */
function groupByType(rules: Rule[]): Map<string, Rule[]> {
  const groups = new Map<string, Rule[]>();
  for (const rule of rules) {
    for (const type of rule.nodeTypes) groups.set(type, [...(groups.get(type) ?? []), rule]);
  }
  return groups;
}

/** True near a syntax error, where the tree is a guess and rules would report nonsense. */
function isUnreadable(node: Node): boolean {
  if (node.hasError) return true;
  const fn = functionOf(node);
  return fn.parent !== null && fn.hasError;
}

function summarize(lines: LineEvaluation[]): string {
  const problems = lines.filter(isFlagged).length;
  if (problems === 0) return "The local checks found no problems.";
  return `The local checks flagged ${problems} ${problems === 1 ? "line" : "lines"}.`;
}
