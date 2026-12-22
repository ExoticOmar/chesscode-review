import { UserError } from "../../shared/userError";
import { ANSWER_JSON_SCHEMA, parseAnswer, type AskAi } from "./answer";
import { buildUserMessage, SYSTEM_PROMPT } from "./prompt";

/** Asks a model that runs on this computer with Ollama. The code never leaves the computer. */

export const OLLAMA_URL = "http://127.0.0.1:11434";

const ANSWER_TOKENS = 4096;

export function createAskOllama(chosenModel: string, signal: AbortSignal, url = OLLAMA_URL): AskAi {
  return async (request) => {
    try {
      const model = chosenModel || (await findModel(url, signal));
      const messages = [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: buildUserMessage(request) },
      ];
      const body = {
        model,
        messages,
        format: ANSWER_JSON_SCHEMA,
        options: { temperature: 0, num_predict: ANSWER_TOKENS, num_ctx: contextSize(messages) },
      };
      // Long thinking makes a local model very slow. Some models refuse this field.
      let response = await post(`${url}/api/chat`, { ...body, think: false }, signal);
      if (response.status === 400) response = await post(`${url}/api/chat`, body, signal);
      if (response.status === 404) throw new UserError(`Ollama doesn't have the model ${model}. Run "ollama pull ${model}" in a terminal first.`);
      if (!response.ok) throw new UserError(`Ollama returned an error: ${await readError(response)}`);
      return parseAnswer(await readText(response));
    } catch (error) {
      if (error instanceof UserError) throw error;
      if (signal.aborted) throw new UserError("The AI review was cancelled.");
      throw new UserError("Can't reach Ollama on this computer. Install it from ollama.com and start it.");
    }
  };
}

const post = (url: string, body: object, signal: AbortSignal) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });

/** Picks an installed model, a coding one if there is any. */
async function findModel(url: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(`${url}/api/tags`, { signal });
  const { models = [] } = (await response.json()) as { models?: { name: string }[] };
  const names = models.map((model) => model.name).filter((name) => !/embed/i.test(name));
  const best = names.find((name) => /code|devstral/i.test(name)) ?? names[0];
  if (!best) throw new UserError('Ollama has no model yet. Run "ollama pull qwen3:8b" in a terminal. It is a 5 GB download.');
  return best;
}

/** Ollama cuts off text that doesn't fit its default size without saying so, so ask for enough room. */
function contextSize(messages: { content: string }[]): number {
  const characters = messages.reduce((sum, message) => sum + message.content.length, 0);
  const needed = Math.ceil(characters / 3) + ANSWER_TOKENS;
  if (needed > 32_768) throw new UserError("This file is too long for a local model.");
  return Math.max(8192, Math.ceil(needed / 2048) * 2048);
}

interface Chunk {
  message?: { content?: string };
  done_reason?: string;
  error?: string;
}

/** The answer comes in pieces, one JSON object per line. */
async function readText(response: Response): Promise<string> {
  let text = "";
  let rest = "";
  const decoder = new TextDecoder();
  const read = (line: string) => {
    if (!line.trim()) return;
    const chunk = JSON.parse(line) as Chunk;
    if (chunk.error) throw new UserError(`Ollama returned an error: ${chunk.error}`);
    if (chunk.done_reason === "length") throw new UserError("The local model's answer was too long. Try again, or choose another model.");
    text += chunk.message?.content ?? "";
  };
  for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n");
    rest = lines.pop()!;
    lines.forEach(read);
  }
  read(rest);
  return text;
}

async function readError(response: Response): Promise<string> {
  const text = await response.text();
  try {
    return (JSON.parse(text) as Chunk).error ?? text;
  } catch {
    return text.slice(0, 200) || `status ${response.status}`;
  }
}
