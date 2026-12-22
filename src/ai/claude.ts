import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { UserError } from "../../shared/userError";
import { AiAnswerSchema, type AskAi } from "./answer";
import { buildUserMessage, SYSTEM_PROMPT } from "./prompt";

/** Asks Claude with the person's own API key, which is billed for each review. */

export function createAskClaude(apiKey: string, model: string, signal: AbortSignal): AskAi {
  // If the model declines by mistake, another model answers instead. Haiku doesn't offer this.
  const fallback = model.includes("haiku")
    ? {}
    : { betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const };

  return async (request) => {
    try {
      // No authToken, so another Claude sign-in on this computer is never used by accident.
      const client = new Anthropic({ apiKey, authToken: null, timeout: 120_000, maxRetries: 1 });
      const response = await client.beta.messages.parse(
        {
          model,
          max_tokens: 16_000,
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: buildUserMessage(request) }],
          output_config: { effort: "medium", format: betaZodOutputFormat(AiAnswerSchema) },
          ...fallback,
        },
        { signal },
      );
      if (response.stop_reason !== "end_turn" || !response.parsed_output) {
        throw new UserError("The AI review didn't finish. Try again.");
      }
      return response.parsed_output;
    } catch (error) {
      throw explain(error);
    }
  };
}

/** Turns an error into a message that says what to do. */
function explain(error: unknown): UserError {
  if (error instanceof UserError) return error;
  if (error instanceof Anthropic.APIUserAbortError) return new UserError("The AI review was cancelled.");
  if (error instanceof Anthropic.AuthenticationError) return new UserError("Claude rejected your API key. Set it again.");
  if (error instanceof Anthropic.RateLimitError) return new UserError("Your Claude account is at its rate limit. Try again in a minute.");
  if (error instanceof Anthropic.APIConnectionError) return new UserError("Can't reach the Claude API. Check your connection.");
  if (error instanceof Anthropic.NotFoundError) return new UserError("That Claude model doesn't exist. Check the chesscode.ai.model setting.");
  // Includes messages such as "Your credit balance is too low".
  if (error instanceof Anthropic.APIError) return new UserError(`The Claude API returned an error: ${error.message}`);
  return new UserError("The AI review gave an unreadable answer. Try again.");
}
