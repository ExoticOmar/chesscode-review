import * as vscode from "vscode";
import type { Language } from "../shared/language";
import { AI_SOURCES, type AiSource } from "./ai/sources";

/** Reads the settings that package.json defines. */
export function settings() {
  const all = vscode.workspace.getConfiguration("chesscode");
  return {
    enable: all.get("enable", true),
    checkOn: all.get<"type" | "save">("checkOn", "type"),
    goodBadges: all.get("goodBadges", true),
    codeLens: all.get("codeLens", true),
    aiEnabled: all.get("ai.enabled", false),
    aiSource: readSource(all.get("ai.source")),
    ollamaModel: all.get("ai.ollamaModel", "").trim(),
    aiModel: all.get("ai.model", "claude-sonnet-5-6").trim(),
  };
}

/** The setting is plain text, so it can hold a source that doesn't exist. */
const readSource = (source: string | undefined): AiSource => (source && source in AI_SOURCES ? (source as AiSource) : "copilot");

const LANGUAGES: Language[] = ["cpp", "java", "python"];

/** Files we rate. This leaves out read-only copies, such as the diff preview and Git history. */
export const SELECTOR = LANGUAGES.flatMap((language) => [
  { language, scheme: "file" },
  { language, scheme: "untitled" },
  { language, scheme: "vscode-vfs" },
]);

export function languageOf(document: vscode.TextDocument): Language | null {
  return vscode.languages.match(SELECTOR, document) ? (document.languageId as Language) : null;
}

/** The code with \n line ends, which all the engines expect. */
export function codeOf(document: vscode.TextDocument): string {
  return document.getText().replace(/\r\n/g, "\n");
}
