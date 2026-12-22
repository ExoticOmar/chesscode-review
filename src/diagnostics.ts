import * as vscode from "vscode";
import { isFlagged } from "../shared/ratings";
import { RATING_SYMBOLS, type LineEvaluation } from "../shared/schema";
import { shorten } from "../shared/shorten";
import { explainCompilerMessage } from "./compilerMessages";
import type { FileReview, Reviews } from "./reviews";

const SOURCE = "ChessCode";

/** The C++, Java and Python extensions. Style checkers also report "errors", so they are left out. */
const COMPILERS = /^(c\/c\+\+|clang|gcc|java|python|pylance|pyright|basedpyright)$/i;

/** The C++ extension's messages for a header it can't find, such as bits/stdc++.h with a non-GNU compiler. */
const MISSING_HEADER = /cannot open source file|#include errors detected|file not found/i;

/** Real compiler errors from other installed extensions, as Bug ratings. One per line. */
export function compilerErrors(document: vscode.TextDocument): LineEvaluation[] {
  const errors = vscode.languages
    .getDiagnostics(document.uri)
    .filter((d) => d.severity === vscode.DiagnosticSeverity.Error && COMPILERS.test(d.source ?? ""));
  // Without its headers, a compiler reports correct code as wrong, so none of its errors can be trusted.
  if (errors.some((d) => MISSING_HEADER.test(d.message))) return [];

  const byLine = new Map<number, LineEvaluation>();
  for (const { range, message } of errors) {
    const lineNumber = range.start.line + 1;
    if (byLine.has(lineNumber)) continue;
    const reason = message.split("\n")[0]!.trim() || "This doesn't compile.";
    byLine.set(lineNumber, {
      lineNumber,
      label: "Bug",
      symbol: RATING_SYMBOLS.Bug,
      shortReason: shorten(reason, 200),
      explanation: explainCompilerMessage(message),
      confidence: 1,
    });
  }
  return [...byLine.values()].sort((a, b) => a.lineNumber - b.lineNumber);
}

const SEVERITY = {
  Bug: vscode.DiagnosticSeverity.Error,
  Warning: vscode.DiagnosticSeverity.Warning,
  Slow: vscode.DiagnosticSeverity.Information,
};

/** Adds our problems to the Problems list and underlines them. */
export function createDiagnostics(reviews: Reviews): vscode.Disposable {
  const collection = vscode.languages.createDiagnosticCollection("chesscode");
  const update = reviews.onDidChange((document) => {
    const file = reviews.fresh(document);
    collection.set(document.uri, file ? toDiagnostics(document, file) : []);
  });
  return vscode.Disposable.from(collection, update);
}

function toDiagnostics(document: vscode.TextDocument, { review }: FileReview): vscode.Diagnostic[] {
  const fromCompiler = new Set(compilerErrors(document).map((e) => e.lineNumber));
  return review.lineEvaluations.flatMap(({ label, lineNumber, shortReason }) => {
    // The compiler's own extension already lists its errors.
    if (!isFlagged({ label }) || fromCompiler.has(lineNumber)) return [];
    const diagnostic = new vscode.Diagnostic(
      textRange(document, lineNumber),
      `${label}: ${shortReason}`,
      SEVERITY[label as keyof typeof SEVERITY],
    );
    diagnostic.source = SOURCE;
    return [diagnostic];
  });
}

/** The line without its indentation. */
function textRange(document: vscode.TextDocument, lineNumber: number): vscode.Range {
  const line = document.lineAt(lineNumber - 1);
  return new vscode.Range(line.lineNumber, line.firstNonWhitespaceCharacterIndex, line.lineNumber, line.text.trimEnd().length);
}
