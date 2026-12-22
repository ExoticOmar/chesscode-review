import * as vscode from "vscode";
import { RATING_ICONS } from "../shared/ratingIcons";
import { isFlagged, RATING_LABELS } from "../shared/ratings";
import { settings } from "./config";
import type { Reviews } from "./reviews";

/** Draws the round badges beside the line numbers, and tints the lines to fix. */
export function createDecorations(context: vscode.ExtensionContext, reviews: Reviews): vscode.Disposable {
  const types = RATING_LABELS.map((label) => {
    const { color } = RATING_ICONS[label];
    const type = vscode.window.createTextEditorDecorationType({
      gutterIconPath: vscode.Uri.joinPath(context.extensionUri, "dist", "icons", `${label.toLowerCase()}.svg`),
      gutterIconSize: "85%",
      ...(isFlagged({ label }) && {
        isWholeLine: true,
        backgroundColor: `${color}1c`,
        overviewRulerColor: color,
        overviewRulerLane: vscode.OverviewRulerLane.Left,
      }),
    });
    return { label, type };
  });

  function draw(editor: vscode.TextEditor) {
    const file = reviews.latest(editor.document);
    // While typing, VS Code moves the old badges along until the next check is done.
    if (file && !reviews.fresh(editor.document)) return;

    for (const { label, type } of types) {
      const isShown = isFlagged({ label }) || settings().goodBadges;
      const lines = isShown ? (file?.review.lineEvaluations.filter((l) => l.label === label) ?? []) : [];
      editor.setDecorations(
        type,
        lines.map(({ lineNumber }) => new vscode.Range(lineNumber - 1, 0, lineNumber - 1, 0)),
      );
    }
  }

  const drawAll = (editors: readonly vscode.TextEditor[]) => editors.forEach(draw);
  drawAll(vscode.window.visibleTextEditors);
  return vscode.Disposable.from(
    ...types.map(({ type }) => type),
    vscode.window.onDidChangeVisibleTextEditors(drawAll),
    reviews.onDidChange((document) =>
      drawAll(vscode.window.visibleTextEditors.filter((editor) => editor.document === document)),
    ),
  );
}
