import * as vscode from "vscode";
import { z } from "zod";

/** Which rated line a command is about. VS Code passes command arguments around as plain data, so this is plain too. */
export type Target = [uri: string, lineNumber: number];

export const commandArgs = (document: vscode.TextDocument, lineNumber: number): Target => [document.uri.toString(), lineNumber];

const LineNumber = z.number().int().positive();
const TargetSchema = z.tuple([z.string().min(1), LineNumber]);
/** What VS Code passes after a right-click on a badge or line number. */
const GutterSchema = z.object({ uri: z.custom<vscode.Uri>((value) => value instanceof vscode.Uri), lineNumber: LineNumber });

/** Checks the arguments of a command, because any link or extension can start one. Only open files are accepted. */
export function readTarget(args: unknown[]): { document: vscode.TextDocument; lineNumber: number } | undefined {
  const gutter = GutterSchema.safeParse(args[0]);
  const target = TargetSchema.safeParse(gutter.success ? [gutter.data.uri.toString(), gutter.data.lineNumber] : args);
  if (!target.success) return;
  const [uri, lineNumber] = target.data;
  const document = vscode.workspace.textDocuments.find((d) => isSameFile(d, uri));
  return document && lineNumber <= document.lineCount ? { document, lineNumber } : undefined;
}

/**
 * VS Code decodes the arguments of a link in the card once more than those of other commands. So the "c%3A" in a
 * Windows path arrives as "c:", and a space as a space. Both forms mean the same file.
 */
function isSameFile(document: vscode.TextDocument, uri: string): boolean {
  const exact = document.uri.toString();
  return uri === exact || uri === decodeURIComponent(exact);
}
