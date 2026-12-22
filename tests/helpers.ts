import { readFileSync } from "node:fs";
import { checkCode } from "../src/engine/checkCode";
import { createParser } from "../src/engine/parser";
import type { Language } from "../shared/language";
import { RATING_SYMBOLS, type LineEvaluation, type RatingLabel } from "../shared/schema";

const parse = createParser({
  grammar: (language) => readFileSync(`node_modules/tree-sitter-${language}/tree-sitter-${language}.wasm`),
});

export const check = (code: string, language: Language) => checkCode(parse, code, language);

export function rated(lineNumber: number, label: RatingLabel, extra = {}): LineEvaluation {
  const symbol = RATING_SYMBOLS[label];
  return { lineNumber, label, symbol, shortReason: "Because.", explanation: { why: "It breaks.", fix: "Do this." }, confidence: 0.9, ...extra } as LineEvaluation;
}

export const fixture = (name: string) => readFileSync(`tests/fixtures/${name}`, "utf8");
