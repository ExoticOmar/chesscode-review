import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { DeepReview } from "../ai/deepReview";
import { languageOf, settings } from "../config";
import { commandArgs } from "../target";
import type { Reviews } from "../reviews";
import type { FromPanel, PanelState } from "./messages";

/** The sidebar. It draws nothing itself: it sends the state to the web page in ui/. */
export class Panel implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  /** The file the sidebar describes. It stays while the sidebar or a diff has the focus. */
  private document?: vscode.TextDocument;

  constructor(
    private extensionUri: vscode.Uri,
    private reviews: Reviews,
    private deepReview: DeepReview,
  ) {
    this.follow(vscode.window.activeTextEditor);
  }

  get currentDocument(): vscode.TextDocument | undefined {
    return this.document;
  }

  follow(editor: vscode.TextEditor | undefined): void {
    if (editor && ["file", "untitled", "vscode-vfs"].includes(editor.document.uri.scheme)) this.document = editor.document;
    if (this.document && !isInTab(this.document)) this.document = undefined;
    this.update();
  }

  update(): void {
    this.view?.webview.postMessage(this.state());
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const dist = vscode.Uri.joinPath(this.extensionUri, "dist");
    view.webview.options = { enableScripts: true, localResourceRoots: [dist] };
    view.webview.onDidReceiveMessage((message: FromPanel) => this.receive(message));
    view.onDidDispose(() => (this.view = undefined));

    const asset = (name: string) => view.webview.asWebviewUri(vscode.Uri.joinPath(dist, name));
    const nonce = randomBytes(16).toString("base64");
    view.webview.html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}'" />
    <link rel="stylesheet" href="${asset("panel.css")}" />
  </head>
  <body>
    <div id="root"></div>
    <script nonce="${nonce}" src="${asset("panel.js")}"></script>
  </body>
</html>`;
  }

  private state(): PanelState {
    const { enable } = settings();
    const file = this.document && languageOf(this.document) ? this.reviews.latest(this.document) : undefined;
    return {
      file: file
        ? { name: this.document!.uri.path.split("/").at(-1)!, code: file.code, review: file.review, hasAi: file.hasAi }
        : null,
      isOff: !enable,
      isReviewing: this.deepReview.isRunning,
    };
  }

  private async receive(message: FromPanel): Promise<void> {
    if (message.type === "ready") return this.update();
    if (message.type === "deepReview") return this.deepReview.run(this.document);
    if (message.type === "settings") {
      await vscode.commands.executeCommand("workbench.action.openSettings", "chesscode");
      return;
    }
    if (!this.document) return;
    if (message.type === "reveal") {
      const position = new vscode.Position(message.line - 1, 0);
      if (position.line >= this.document.lineCount) return;
      const range = new vscode.Range(position, position);
      const editor = await vscode.window.showTextDocument(this.document, { selection: range, preserveFocus: true });
      editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      return;
    }
    const command = message.type === "preview" ? "chesscode.previewFix" : "chesscode.applyFix";
    await vscode.commands.executeCommand(command, ...commandArgs(this.document, message.line));
  }
}

/** True while the file has its own tab or is one side of a diff. */
function isInTab(document: vscode.TextDocument): boolean {
  const uri = document.uri.toString();
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .some(({ input }) => {
      if (input instanceof vscode.TabInputText) return input.uri.toString() === uri;
      return input instanceof vscode.TabInputTextDiff && [input.original, input.modified].some((u) => u.toString() === uri);
    });
}
