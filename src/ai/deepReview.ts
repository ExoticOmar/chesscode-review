import * as vscode from "vscode";
import { UserError } from "../../shared/userError";
import { codeOf, languageOf, settings } from "../config";
import type { Reviews } from "../reviews";
import type { AskAi } from "./answer";
import { createAskClaude } from "./claude";
import { createAskCopilot } from "./copilot";
import { createAskOllama } from "./ollama";
import { reviewCode } from "./reviewCode";
import { AI_SOURCES, type AiSource } from "./sources";

const KEY_NAME = "anthropicApiKey";

/** The optional AI review. Nothing here runs until the person turns it on and asks for a review. */
export class DeepReview implements vscode.Disposable {
  isRunning = false;
  private changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(
    private secrets: vscode.SecretStorage,
    private reviews: Reviews,
  ) {}

  async run(document: vscode.TextDocument | undefined): Promise<void> {
    const language = document && languageOf(document);
    if (!language) {
      vscode.window.showInformationMessage("Open a C++, Java or Python file first.");
      return;
    }
    const code = codeOf(document);
    if (this.isRunning || !code.trim() || !(await this.isAllowed())) return;
    const { aiSource } = settings();
    // Only Claude needs a key.
    const apiKey = aiSource === "claude" ? ((await this.secrets.get(KEY_NAME)) ?? (await this.askForKey())) : "";
    if (apiKey === undefined) return;

    this.setRunning(true);
    try {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `${AI_SOURCES[aiSource].name} is reviewing your code`, cancellable: true },
        async (_progress, token) => {
          const review = await reviewCode({ code, language }, createAsk(aiSource, apiKey, token));
          await this.reviews.setAiReview(document, code, review);
        },
      );
    } catch (error) {
      this.showError(error instanceof UserError ? error.message : `The AI review failed: ${error}`);
    } finally {
      this.setRunning(false);
    }
  }

  /** Lets the person pick who does the AI review. */
  async chooseSource(): Promise<void> {
    const { aiSource } = settings();
    const items = Object.entries(AI_SOURCES).map(([id, { name, cost, detail }]) => ({
      id,
      label: name,
      description: id === aiSource ? `${cost} (in use)` : cost,
      detail,
    }));
    const picked = await vscode.window.showQuickPick(items, { title: "Who should do the AI review?" });
    if (!picked) return;
    const all = vscode.workspace.getConfiguration("chesscode");
    await all.update("ai.source", picked.id, vscode.ConfigurationTarget.Global);
    // The dialog told them what this source sends and costs, so ask again for the new one.
    if (picked.id !== aiSource) await all.update("ai.enabled", false, vscode.ConfigurationTarget.Global);
  }

  async askForKey(): Promise<string | undefined> {
    const key = await vscode.window.showInputBox({
      title: "Claude API key",
      prompt: "From platform.claude.com. It is kept in VS Code's secret storage. Reviews are billed to this key.",
      password: true,
      ignoreFocusOut: true,
      validateInput: (text) => (/^\S+$/.test(text.trim()) ? undefined : "Paste the whole key, without spaces."),
    });
    if (!key) return;
    await this.secrets.store(KEY_NAME, key.trim());
    return key.trim();
  }

  async removeKey(): Promise<void> {
    await this.secrets.delete(KEY_NAME);
    vscode.window.showInformationMessage("The Claude API key was removed.");
  }

  dispose(): void {
    this.changed.dispose();
  }

  private async isAllowed(): Promise<boolean> {
    if (settings().aiEnabled) return true;
    const { name, cost, detail } = AI_SOURCES[settings().aiSource];
    const turnOn = "Turn On";
    const choose = "Choose Another";
    const answer = await vscode.window.showInformationMessage(
      `Turn on AI reviews with ${name}?`,
      { modal: true, detail: `${cost}. ${detail} It runs only when you ask for it.` },
      turnOn,
      choose,
    );
    if (answer === choose) {
      await this.chooseSource();
      return this.isAllowed();
    }
    if (answer !== turnOn) return false;
    await vscode.workspace.getConfiguration("chesscode").update("ai.enabled", true, vscode.ConfigurationTarget.Global);
    return true;
  }

  private async showError(message: string): Promise<void> {
    const choose = "Choose AI Source";
    if ((await vscode.window.showErrorMessage(message, choose)) === choose) await this.chooseSource();
  }

  private setRunning(isRunning: boolean): void {
    this.isRunning = isRunning;
    this.changed.fire();
  }
}

function createAsk(source: AiSource, apiKey: string, token: vscode.CancellationToken): AskAi {
  if (source === "copilot") return createAskCopilot(token);
  const request = new AbortController();
  token.onCancellationRequested(() => request.abort());
  const { aiModel, ollamaModel } = settings();
  return source === "ollama" ? createAskOllama(ollamaModel, request.signal) : createAskClaude(apiKey, aiModel, request.signal);
}
