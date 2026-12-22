import * as vscode from "vscode";
import { applyEdits, getEdits, hasFix } from "../shared/edits";
import { isFlagged } from "../shared/ratings";
import type { LineEvaluation } from "../shared/schema";
import { SELECTOR, settings } from "./config";
import type { Reviews } from "./reviews";
import { commandArgs, readTarget } from "./target";

/** Everything that shows or applies a suggested fix in the editor: Quick Fix, CodeLens and the diff preview. */

const PREVIEW_SCHEME = "chesscode-fix";

export function createFixes(reviews: Reviews): vscode.Disposable {
  /** What each open preview shows, and where it came from. */
  const previews = new Map<string, { target: unknown[]; before: string; after: string }>();

  /** The fix a command asks for, if its arguments are valid and the code is still the same. */
  function find(args: unknown[]) {
    const target = readTarget(args);
    const file = target && reviews.fresh(target.document);
    const line = file?.review.lineEvaluations.find((l) => l.lineNumber === target?.lineNumber);
    if (target && file && line && hasFix(line)) return { document: target.document, file, line };
    vscode.window.showInformationMessage("The code changed since this suggestion. Try again in a moment.");
  }

  /** Every way to apply a fix ends here: the card, Quick Fix, CodeLens, the sidebar and the preview. */
  async function applyFix(...args: unknown[]) {
    const found = find(args);
    if (!found) return;
    const { document, line } = found;
    if (!(await vscode.workspace.applyEdit(toWorkspaceEdit(document, line)))) {
      vscode.window.showWarningMessage("VS Code could not change this file.");
      return;
    }
    // The card describes the old code now, and VS Code keeps it open under the mouse. Old versions can't close it.
    vscode.commands.executeCommand("editor.action.hideHover").then(undefined, () => {});
    // Checks at once instead of after the usual pause, so the badges and the card are up to date.
    await reviews.check(document);
  }

  async function previewFix(...args: unknown[]) {
    const found = find(args);
    if (!found) return;
    const { document, file, line } = found;
    // The same path keeps the syntax colors. The query makes each preview's address unique.
    const preview = document.uri.with({ scheme: PREVIEW_SCHEME, query: `${Date.now()}` });
    previews.set(preview.toString(), { target: commandArgs(document, line.lineNumber), before: file.code, after: applyEdits(file.code, getEdits(line)) });
    const name = document.uri.path.split("/").at(-1);
    await vscode.commands.executeCommand(
      "vscode.diff",
      document.uri,
      preview,
      `${name}: fix for ${line.label}, line ${line.lineNumber}`,
      { preview: true },
    );
  }

  /** Opens the card of a line, which explains the rating and the fix. */
  async function showCard(...args: unknown[]) {
    const target = readTarget(args);
    if (!target) return;
    const { document, lineNumber } = target;
    if (!reviews.fresh(document)?.review.lineEvaluations.some((l) => l.lineNumber === lineNumber)) {
      vscode.window.showInformationMessage(`Line ${lineNumber} has no rating.`);
      return;
    }
    const start = new vscode.Position(lineNumber - 1, document.lineAt(lineNumber - 1).firstNonWhitespaceCharacterIndex);
    await vscode.window.showTextDocument(document, { selection: new vscode.Range(start, start) });
    await vscode.commands.executeCommand("editor.action.showHover");
  }

  async function applyPreview(uri: unknown) {
    const preview = previews.get(String(uri));
    const found = preview && find(preview.target);
    if (!found) return;
    if (found.file.code !== preview.before) {
      vscode.window.showInformationMessage("The code changed since this preview. Open the preview again.");
      return;
    }
    await applyFix(...preview.target);
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
    await vscode.window.showTextDocument(found.document);
  }

  const lenses = new vscode.EventEmitter<void>();
  return vscode.Disposable.from(
    lenses,
    reviews.onDidChange(() => lenses.fire()),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration("chesscode") && lenses.fire()),
    vscode.commands.registerCommand("chesscode.showFix", showCard),
    vscode.commands.registerCommand("chesscode.applyFix", applyFix),
    vscode.commands.registerCommand("chesscode.previewFix", previewFix),
    vscode.commands.registerCommand("chesscode.applyPreview", applyPreview),
    vscode.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, {
      provideTextDocumentContent: (uri) => previews.get(uri.toString())?.after ?? "",
    }),
    vscode.workspace.onDidCloseTextDocument((document) => previews.delete(document.uri.toString())),

    vscode.languages.registerCodeActionsProvider(
      SELECTOR,
      {
        provideCodeActions(document, range, { diagnostics }) {
          const lines = reviews.fresh(document)?.review.lineEvaluations.filter(hasFix) ?? [];
          return lines
            .filter(({ lineNumber }) => range.start.line < lineNumber && lineNumber <= range.end.line + 1)
            .flatMap((line) => quickFixes(document, line, diagnostics));
        },
      },
      { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] },
    ),

    vscode.languages.registerCodeLensProvider(SELECTOR, {
      onDidChangeCodeLenses: lenses.event,
      provideCodeLenses(document) {
        if (!settings().codeLens) return [];
        const lines = reviews.fresh(document)?.review.lineEvaluations.filter(isFlagged) ?? [];
        return lines.flatMap((line) => {
          const { label, symbol, lineNumber } = line;
          const range = document.lineAt(lineNumber - 1).range;
          const args = commandArgs(document, lineNumber);
          return [
            new vscode.CodeLens(range, { title: `${symbol} ${label}: Show Fix`, command: "chesscode.showFix", arguments: args }),
            ...(hasFix(line)
              ? [
                  new vscode.CodeLens(range, { title: "Preview Fix", command: "chesscode.previewFix", arguments: args }),
                  new vscode.CodeLens(range, { title: "Apply Suggested Fix", command: "chesscode.applyFix", arguments: args }),
                ]
              : []),
          ];
        });
      },
    }),
  );
}

function quickFixes(
  document: vscode.TextDocument,
  line: LineEvaluation,
  diagnostics: readonly vscode.Diagnostic[],
): vscode.CodeAction[] {
  const { label, lineNumber } = line;
  const fix = new vscode.CodeAction(`Apply Suggested Fix (${label}, line ${lineNumber})`, vscode.CodeActionKind.QuickFix);
  fix.command = { title: "Apply Suggested Fix", command: "chesscode.applyFix", arguments: commandArgs(document, lineNumber) };
  fix.diagnostics = diagnostics.filter((d) => d.source === "ChessCode" && d.range.start.line === lineNumber - 1);
  fix.isPreferred = true;

  const preview = new vscode.CodeAction(`Preview Fix (${label}, line ${lineNumber})`, vscode.CodeActionKind.QuickFix);
  preview.command = { title: "Preview Fix", command: "chesscode.previewFix", arguments: commandArgs(document, lineNumber) };
  return [fix, preview];
}

/** All the edits of one suggestion as a single step for Undo. */
function toWorkspaceEdit(document: vscode.TextDocument, line: LineEvaluation): vscode.WorkspaceEdit {
  const edit = new vscode.WorkspaceEdit();
  for (const { startLine, endLine, newText } of getEdits(line)) {
    const lastLine = document.lineAt(endLine - 1);
    // An empty text deletes the lines, including their line breaks.
    const end = newText === "" ? lastLine.rangeIncludingLineBreak.end : lastLine.range.end;
    edit.replace(document.uri, new vscode.Range(new vscode.Position(startLine - 1, 0), end), newText);
  }
  return edit;
}
