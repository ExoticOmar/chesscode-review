import * as vscode from "vscode";
import { UserError } from "../../shared/userError";
import { JSON_INSTRUCTIONS, parseAnswer, type AskAi } from "./answer";
import { buildUserMessage, SYSTEM_PROMPT } from "./prompt";

/** Asks a model from the GitHub Copilot that is signed in to VS Code. VS Code asks for permission the first time. */

const MAX_TRIES = 3;

export function createAskCopilot(token: vscode.CancellationToken): AskAi {
  return async (request) => {
    const models = await findModels();
    if (models.length === 0) {
      throw new UserError("VS Code offers no Copilot model. Install GitHub Copilot Chat, sign in with your GitHub account, and send it one message to check that it answers.");
    }
    // The API has no system messages, so the instructions go first.
    const messages = [vscode.LanguageModelChatMessage.User(`${SYSTEM_PROMPT}\n\n${JSON_INSTRUCTIONS}\n\n${buildUserMessage(request)}`)];

    let failure: unknown;
    for (const model of models.slice(0, MAX_TRIES)) {
      let text = "";
      try {
        const response = await model.sendRequest(messages, { justification: "ChessCode Review sends the open file for an AI review." }, token);
        for await (const part of response.text) text += part;
      } catch (error) {
        if (token.isCancellationRequested) throw new UserError("The AI review was cancelled.");
        if (isFinal(error)) throw explain(error);
        // Some plans list models that they can't use, so try the next one.
        failure = error;
        continue;
      }
      return parseAnswer(text);
    }
    throw explain(failure);
  };
}

/** Automatic selection comes first, because the free and student plans only include that. */
async function findModels(): Promise<vscode.LanguageModelChat[]> {
  const models = await vscode.lm.selectChatModels({ vendor: "copilot" });
  const isAuto = (model: vscode.LanguageModelChat) => /\bauto\b/i.test(`${model.id} ${model.family} ${model.name}`);
  return [...models].sort((a, b) => Number(isAuto(b)) - Number(isAuto(a)));
}

const codeOf = (error: unknown) => (error instanceof vscode.LanguageModelError ? error.code : "");
const isQuota = (error: unknown) => /quota|rate.?limit|credit|exceeded/i.test(String(error));

/** Another model can't help when permission or credits are missing. */
const isFinal = (error: unknown) => codeOf(error) === "NoPermissions" || isQuota(error);

function explain(error: unknown): UserError {
  if (codeOf(error) === "NoPermissions") {
    return new UserError("VS Code didn't let ChessCode use Copilot. Run the review again and choose Allow.");
  }
  if (isQuota(error)) return new UserError("Your Copilot plan has no AI credits left for now, or is at its rate limit. Try later, or choose another AI source.");
  return new UserError(`Copilot couldn't answer: ${error instanceof Error ? error.message : error}`);
}
