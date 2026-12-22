import { join } from "node:path";
import * as vscode from "vscode";
import { DeepReview } from "./ai/deepReview";
import { languageOf, settings } from "./config";
import { createDecorations } from "./decorations";
import { createDiagnostics } from "./diagnostics";
import { createParser } from "./engine/parser";
import { createFixes } from "./fixes";
import { createHovers } from "./hovers";
import { Reviews } from "./reviews";
import { Panel } from "./webview/panel";

/** Starts when a C++, Java or Python file opens, and connects all the parts. */
export function activate(context: vscode.ExtensionContext): void {
  const parsers = join(context.extensionPath, "dist", "parsers");
  const reviews = new Reviews(
    createParser({
      runtimeUrl: join(parsers, "web-tree-sitter.wasm"),
      grammar: (language) => join(parsers, `${language}.wasm`),
    }),
  );
  const deepReview = new DeepReview(context.secrets, reviews);
  const panel = new Panel(context.extensionUri, reviews, deepReview);

  const checkVisible = () => {
    for (const { document } of vscode.window.visibleTextEditors) {
      if (languageOf(document) && !reviews.fresh(document)) reviews.check(document);
    }
  };

  context.subscriptions.push(
    reviews,
    deepReview,
    createDecorations(context, reviews),
    createDiagnostics(reviews),
    createFixes(reviews),
    createHovers(reviews),
    vscode.window.registerWebviewViewProvider("chesscode.panel", panel),

    // When to check
    vscode.window.onDidChangeVisibleTextEditors(checkVisible),
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (settings().checkOn === "type") reviews.schedule(document);
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (languageOf(document)) reviews.check(document);
    }),
    // Changing a file's language closes and reopens it, so this also covers that.
    vscode.workspace.onDidCloseTextDocument((document) => reviews.clear(document)),
    vscode.languages.onDidChangeDiagnostics(({ uris }) => {
      const changed = new Set(uris.map(String));
      for (const document of vscode.workspace.textDocuments) {
        if (changed.has(document.uri.toString())) reviews.updateCompilerErrors(document);
      }
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration("chesscode")) return;
      vscode.window.visibleTextEditors.forEach(({ document }) => languageOf(document) && reviews.check(document));
      panel.update();
    }),

    // What the sidebar shows
    vscode.window.onDidChangeActiveTextEditor((editor) => panel.follow(editor)),
    vscode.window.tabGroups.onDidChangeTabs(() => panel.follow(vscode.window.activeTextEditor)),
    reviews.onDidChange(() => panel.update()),
    deepReview.onDidChange(() => panel.update()),

    vscode.commands.registerCommand("chesscode.checkFile", async () => {
      const document = vscode.window.activeTextEditor?.document;
      if (!document || !languageOf(document)) return;
      await reviews.check(document);
      await vscode.commands.executeCommand("chesscode.panel.focus");
    }),
    vscode.commands.registerCommand("chesscode.deepReview", () => deepReview.run(panel.currentDocument)),
    vscode.commands.registerCommand("chesscode.chooseAiSource", () => deepReview.chooseSource()),
    vscode.commands.registerCommand("chesscode.setApiKey", () => deepReview.askForKey()),
    vscode.commands.registerCommand("chesscode.removeApiKey", () => deepReview.removeKey()),
  );
  checkVisible();
}
