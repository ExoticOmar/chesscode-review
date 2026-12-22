import * as vscode from "vscode";
import { createCard } from "./card";
import { SELECTOR } from "./config";
import type { Reviews } from "./reviews";
import { commandArgs } from "./target";

/** Opens the card when the mouse is anywhere on the code of a rated line. */
export function createHovers(reviews: Reviews): vscode.Disposable {
  return vscode.languages.registerHoverProvider(SELECTOR, {
    provideHover(document, { line }) {
      const file = reviews.fresh(document);
      const evaluation = file?.review.lineEvaluations.find((l) => l.lineNumber === line + 1);
      if (!file || !evaluation) return;
      return new vscode.Hover(createCard(evaluation, file.code, commandArgs(document, line + 1)), document.lineAt(line).range);
    },
  });
}
