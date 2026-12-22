import * as vscode from "vscode";
import { carryOver, mergeReviews } from "../shared/mergeReviews";
import type { Language } from "../shared/language";
import type { LineEvaluation, SubmissionReview } from "../shared/schema";
import { codeOf, languageOf, settings } from "./config";
import { compilerErrors } from "./diagnostics";
import { checkCode } from "./engine/checkCode";
import type { Parse } from "./engine/parser";
import { SYNTAX_ERROR } from "./engine/syntaxErrors";

const PAUSE_MS = 250;
/** Far beyond any contest solution. Larger files are usually generated. */
const MAX_LENGTH = 200_000;

/** The current review of one file, with the exact code it describes. */
export interface FileReview {
  code: string;
  language: Language;
  review: SubmissionReview;
  hasAi: boolean;
}

interface Entry {
  timer?: NodeJS.Timeout;
  local?: { code: string; language: Language; review: SubmissionReview };
  ai?: { code: string; review: SubmissionReview };
  compiler: LineEvaluation[];
  merged?: FileReview;
}

/** Checks open files and keeps their reviews. Everything on screen is drawn from here. */
export class Reviews implements vscode.Disposable {
  private entries = new Map<string, Entry>();
  private changed = new vscode.EventEmitter<vscode.TextDocument>();
  readonly onDidChange = this.changed.event;

  constructor(private parse: Parse) {}

  /** The review, or nothing if the code changed since. */
  fresh(document: vscode.TextDocument): FileReview | undefined {
    const merged = this.latest(document);
    return merged?.code === codeOf(document) ? merged : undefined;
  }

  /** The newest review, which can be a moment older than the code. */
  latest(document: vscode.TextDocument): FileReview | undefined {
    return this.entries.get(document.uri.toString())?.merged;
  }

  /** Checks after a short pause, so fast typing causes only one check. */
  schedule(document: vscode.TextDocument): void {
    if (!languageOf(document)) return;
    const entry = this.entryOf(document);
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => this.check(document), PAUSE_MS);
  }

  async check(document: vscode.TextDocument): Promise<void> {
    const language = languageOf(document);
    const code = codeOf(document);
    const entry = this.entryOf(document);
    clearTimeout(entry.timer);
    if (!language || !settings().enable || code.length > MAX_LENGTH || !code.trim()) return this.clear(document);

    const review = await checkCode(this.parse, code, language);
    // The file may have changed or closed while this ran.
    if (document.isClosed || codeOf(document) !== code || this.entries.get(document.uri.toString()) !== entry) return;
    entry.local = { code, language, review };
    entry.compiler = compilerErrors(document);
    this.merge(document, entry);
  }

  /** Other extensions report compiler errors a little later than our own checks. */
  updateCompilerErrors(document: vscode.TextDocument): void {
    const entry = this.entries.get(document.uri.toString());
    if (!entry?.local || entry.local.code !== codeOf(document)) return;
    const errors = compilerErrors(document);
    // Our own diagnostics also trigger this, so stop when nothing is new.
    if (JSON.stringify(errors) === JSON.stringify(entry.compiler)) return;
    entry.compiler = errors;
    this.merge(document, entry);
  }

  setAiReview(document: vscode.TextDocument, code: string, review: SubmissionReview): Promise<void> {
    this.entryOf(document).ai = { code, review };
    return this.check(document);
  }

  clear(document: vscode.TextDocument): void {
    clearTimeout(this.entries.get(document.uri.toString())?.timer);
    this.entries.delete(document.uri.toString());
    this.changed.fire(document);
  }

  dispose(): void {
    for (const { timer } of this.entries.values()) clearTimeout(timer);
    this.entries.clear();
    this.changed.dispose();
  }

  private entryOf(document: vscode.TextDocument): Entry {
    const key = document.uri.toString();
    const entry = this.entries.get(key) ?? { compiler: [] };
    this.entries.set(key, entry);
    return entry;
  }

  private merge(document: vscode.TextDocument, entry: Entry): void {
    const { local, ai, compiler } = entry;
    if (!local) return;
    // A real compiler knows best where a syntax error is. Ours stays if it has a fix, or if both agree on the line.
    const lineEvaluations = local.review.lineEvaluations.filter(
      (line) => compiler.length === 0 || !line.shortReason.startsWith(SYNTAX_ERROR) || line.edits || compiler.some((c) => c.lineNumber === line.lineNumber),
    );
    entry.merged = {
      code: local.code,
      language: local.language,
      hasAi: !!ai,
      review: mergeReviews({
        local: { ...local.review, lineEvaluations },
        compiler,
        ai: ai ? carryOver(ai.review, ai.code, local.code) : null,
        aiIsOutdated: !!ai && ai.code !== local.code,
      }),
    };
    this.changed.fire(document);
  }
}
