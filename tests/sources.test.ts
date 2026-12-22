import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

// Tests run outside VS Code, so this stands in for the parts that copilot.ts uses.
const { lm } = vi.hoisted(() => ({ lm: { selectChatModels: vi.fn() } }));
vi.mock("vscode", () => {
  class LanguageModelError extends Error {
    constructor(message: string, readonly code: string) {
      super(message);
    }
  }
  return { lm, LanguageModelError, LanguageModelChatMessage: { User: (content: string) => ({ content }) } };
});

import * as vscode from "vscode";
import { parseAnswer } from "../src/ai/answer";
import { createAskCopilot } from "../src/ai/copilot";
import { createAskOllama } from "../src/ai/ollama";

const REQUEST = { code: "int x = 1 / 0;", language: "cpp" as const };
const LINE = { lineNumber: 1, label: "Bug", shortReason: "Divides by 0.", evidence: "Any input.", correctAnswer: "Divide by 1.", complexityImpact: null, edits: [], confidence: 0.9 };
const ANSWER = JSON.stringify({ summary: "Crashes.", lines: [LINE] });

describe("parseAnswer", () => {
  it("reads JSON with Markdown around it", () => {
    expect(parseAnswer("Here you go:\n```json\n" + ANSWER + "\n```").lines).toEqual([LINE]);
  });

  it("fills in missing fields and drops broken lines", () => {
    const { lines } = parseAnswer('{"lines":[{"lineNumber":2,"label":"OK","shortReason":"Fine."},{"label":"Great"},null]}');
    expect(lines).toEqual([{ lineNumber: 2, label: "OK", shortReason: "Fine.", evidence: null, correctAnswer: null, complexityImpact: null, edits: [], confidence: 0.7 }]);
  });

  it.each(["", "Sorry, I can't.", "{", '{"summary":"x"}'])("rejects %j", (text) => {
    expect(() => parseAnswer(text)).toThrow(/Try again/);
  });
});

describe("Copilot", () => {
  const token = { isCancellationRequested: false } as vscode.CancellationToken;
  const model = (id: string, sendRequest: () => unknown) => ({ id, family: id, name: id, sendRequest: vi.fn(sendRequest) });
  const answers = () => ({ text: (async function* () { yield ANSWER.slice(0, 20); yield ANSWER.slice(20); })() });
  const fails = (message: string, code = "") => () => {
    throw new (vscode.LanguageModelError as unknown as new (m: string, c: string) => Error)(message, code);
  };

  it("uses automatic selection first", async () => {
    const [big, auto] = [model("gpt-big", answers), model("auto", answers)];
    lm.selectChatModels.mockResolvedValue([big, auto]);
    expect((await createAskCopilot(token)(REQUEST)).lines).toHaveLength(1);
    expect(auto.sendRequest).toHaveBeenCalledOnce();
    expect(big.sendRequest).not.toHaveBeenCalled();
  });

  it("tries the next model when the plan doesn't include one", async () => {
    const works = model("b", answers);
    lm.selectChatModels.mockResolvedValue([model("a", fails("model_not_supported", "NotFound")), works]);
    expect((await createAskCopilot(token)(REQUEST)).summary).toBe("Crashes.");
  });

  it.each([
    ["permission", fails("no", "NoPermissions"), /choose Allow/],
    ["quota", fails("You have exceeded your quota", "Blocked"), /no AI credits/],
  ])("explains a %s problem without trying other models", async (_name, fail, message) => {
    const second = model("b", answers);
    lm.selectChatModels.mockResolvedValue([model("a", fail), second]);
    await expect(createAskCopilot(token)(REQUEST)).rejects.toThrow(message);
    expect(second.sendRequest).not.toHaveBeenCalled();
  });

  it("says how to set up Copilot when there is no model", async () => {
    lm.selectChatModels.mockResolvedValue([]);
    await expect(createAskCopilot(token)(REQUEST)).rejects.toThrow(/Install GitHub Copilot Chat/);
  });
});

describe("Ollama", () => {
  let server: Server | undefined;
  afterEach(() => void server?.close());

  /** A small stand-in for Ollama. */
  async function start(options: { models?: string[]; refusesThink?: boolean; status?: number } = {}) {
    const bodies: Record<string, unknown>[] = [];
    server = createServer(async (request, response) => {
      if (request.url === "/api/tags") return void response.end(JSON.stringify({ models: (options.models ?? ["a:1"]).map((name) => ({ name })) }));
      let text = "";
      for await (const part of request) text += part;
      const body = JSON.parse(text);
      bodies.push(body);
      if (options.status) return void response.writeHead(options.status).end('{"error":"no such model"}');
      if (options.refusesThink && "think" in body) return void response.writeHead(400).end('{"error":"does not support thinking"}');
      const half = ANSWER.length / 2;
      response.write(`${JSON.stringify({ message: { content: ANSWER.slice(0, half) } })}\n`);
      response.end(`${JSON.stringify({ message: { content: ANSWER.slice(half) } })}\n{"done":true,"done_reason":"stop"}\n`);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, bodies };
  }
  const signal = new AbortController().signal;

  it("picks an installed coding model and asks for JSON", async () => {
    const { url, bodies } = await start({ models: ["nomic-embed-text", "llama3:8b", "qwen3-coder:30b"] });
    expect((await createAskOllama("", signal, url)(REQUEST)).lines).toEqual([LINE]);
    expect(bodies[0]).toMatchObject({ model: "qwen3-coder:30b", think: false, format: { type: "object" }, options: { num_ctx: 8192 } });
  });

  it("asks again without think when the model refuses it", async () => {
    const { url, bodies } = await start({ refusesThink: true });
    expect((await createAskOllama("a:1", signal, url)(REQUEST)).summary).toBe("Crashes.");
    expect(bodies).toHaveLength(2);
  });

  it("says what to do about a missing model, no models and no server", async () => {
    const missing = await start({ status: 404 });
    await expect(createAskOllama("b", signal, missing.url)(REQUEST)).rejects.toThrow(/ollama pull b/);
    server!.close();
    const empty = await start({ models: [] });
    await expect(createAskOllama("", signal, empty.url)(REQUEST)).rejects.toThrow(/no model yet/);
    await expect(createAskOllama("", signal, "http://127.0.0.1:9")(REQUEST)).rejects.toThrow(/Install it from ollama.com/);
  });
});
