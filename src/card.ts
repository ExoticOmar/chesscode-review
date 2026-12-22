import * as vscode from "vscode";
import { getEdits, hasFix, toHunk } from "../shared/edits";
import { ratingIconUrl } from "../shared/ratingIcons";
import { isFlagged } from "../shared/ratings";
import type { LineEvaluation, RatingLabel } from "../shared/schema";
import { shorten } from "../shared/shorten";
import type { Target } from "./target";

/** The card that opens on a rated line: the badge, why the rating matters, and the fix with its links. */

const MAX_LINES = 8;
const MAX_WIDTH = 90;

const PRAISE: Partial<Record<RatingLabel, string>> = { OK: "Good choice", Clean: "Well written", Optimal: "Best approach" };

export function createCard(line: LineEvaluation, code: string, target: Target): vscode.MarkdownString {
  const { label, lineNumber, shortReason, explanation, complexityImpact } = line;
  const card = new vscode.MarkdownString();
  // Only these two commands can be started from the card. HTML stays off, which is the default.
  card.isTrusted = { enabledCommands: ["chesscode.applyFix", "chesscode.previewFix"] };

  const args = encodeURIComponent(JSON.stringify(target));
  // The links come first, because VS Code cuts tall cards and the end would need scrolling.
  const links = hasFix(line) ? ` · [Apply Fix](command:chesscode.applyFix?${args}) | [Preview Diff](command:chesscode.previewFix?${args})` : "";
  card.appendMarkdown(`![${label}](${ratingIconUrl(label)}|width=18,height=18) **${label}** · Line ${lineNumber}${links}`);

  // One reason and one consequence keep the card short. The sidebar has the full explanation.
  const impact = complexityImpact ? `${label === "Slow" ? "Time limit risk" : "Complexity"}: ${complexityImpact}` : explanation?.why;
  const heading = isFlagged(line) ? "Why it matters" : PRAISE[label];
  card.appendMarkdown(`\n\n**${heading}:** ${plain([shortReason, impact].filter(Boolean).join(" "))}`);

  if (hasFix(line)) card.appendCodeblock(previewOf(line, code), "diff");
  else if (isFlagged(line) && explanation) card.appendMarkdown(`\n\n**Suggested Fix:** ${plain(explanation.fix)}`);
  return card;
}

/** The changed lines only, cut to a size that fits a card. Preview Diff shows all of it. */
function previewOf(line: LineEvaluation, code: string): string {
  const lines = code.split("\n");
  const diff = getEdits(line).flatMap((edit) => {
    const { startLine, removed, added } = toHunk(lines, edit);
    return [
      ...(startLine === line.lineNumber ? [] : [`@@ line ${startLine} @@`]),
      ...removed.map((text) => `- ${text}`),
      ...added.map((text) => `+ ${text}`),
    ];
  });
  const shown = diff.length > MAX_LINES ? [...diff.slice(0, MAX_LINES - 1), `@@ ${diff.length - MAX_LINES + 1} more lines @@`] : diff;
  // Each line starts with a mark, so code can't close the block early. A stray \r would start an unmarked line.
  return shown.map((text) => shorten(text.replace(/\r/g, ""), MAX_WIDTH)).join("\n");
}

/** Shows text as it is, so nothing in it is read as Markdown. appendText() does this too, but its lines never wrap. */
const plain = (text: string) => text.replace(/\s+/g, " ").replace(/[!-/:-@[-`{-~]/g, "\\$&");
