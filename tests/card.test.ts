import { beforeEach, describe, expect, it, vi } from "vitest";

// Tests run outside VS Code, so this stands in for the parts that the card and its commands use.
const { textDocuments } = vi.hoisted(() => ({ textDocuments: [] as unknown[] }));
vi.mock("vscode", () => {
  class MarkdownString {
    value = "";
    isTrusted?: unknown;
    supportHtml?: boolean;
    appendMarkdown(text: string) {
      this.value += text;
    }
    appendCodeblock(code: string, language: string) {
      this.value += `\n\`\`\`${language}\n${code}\n\`\`\`\n`;
    }
  }
  class Uri {
    constructor(private text: string) {}
    toString() {
      return this.text;
    }
  }
  return { MarkdownString, Uri, workspace: { textDocuments } };
});

import * as vscode from "vscode";
import type { LineEvaluation } from "../shared/schema";
import { createCard } from "../src/card";
import { readTarget, type Target } from "../src/target";

const TARGET: Target = ["file:///a.cpp", 2];
const CODE = "int a = 5;\ncout << a\nreturn 0;";
const BUG = {
  lineNumber: 2,
  label: "Bug",
  symbol: "??",
  shortReason: "A semicolon is missing.",
  explanation: { why: "The program does not compile.", fix: "End the line with ;" },
  complexityImpact: "O(n²) → O(n)",
  suggestedReplacement: "cout << a;",
  confidence: 1,
} satisfies LineEvaluation;
const { suggestedReplacement: _, ...WITHOUT_FIX } = BUG;
const textOf = (line: LineEvaluation, code = CODE) => createCard(line, code, TARGET).value;
/** The card as a person reads it, without the escapes. */
const read = (line: LineEvaluation) => textOf(line).replace(/\\(.)/g, "$1");

describe("the card", () => {
  it("shows the badge, the line, why it matters, the fix and both links", () => {
    const text = read(BUG);
    expect(text).toMatch(/^!\[Bug\]\(data:image\/svg\+xml,[^)]*\|width=18,height=18\) \*\*Bug\*\* · Line 2 · \[Apply Fix\]/);
    expect(text).toContain("**Why it matters:** A semicolon is missing. Complexity: O(n²) → O(n)\n");
    expect(text).toContain("```diff\n- cout << a\n+ cout << a;\n```");
    const args = encodeURIComponent(JSON.stringify(TARGET));
    expect(text).toContain(` · [Apply Fix](command:chesscode.applyFix?${args}) | [Preview Diff](command:chesscode.previewFix?${args})`);
  });

  it("names the time limit for slow lines, and the reason when there is no complexity", () => {
    const { complexityImpact: _none, ...withoutComplexity } = BUG;
    expect(read({ ...BUG, label: "Slow", symbol: "?!" })).toContain("Time limit risk: O(n²) → O(n)");
    expect(read(withoutComplexity)).toContain("A semicolon is missing. The program does not compile.");
  });

  it("shows the advice but no links when there is no certain fix", () => {
    const text = read(WITHOUT_FIX);
    expect(text).toContain("**Suggested Fix:** End the line with ;");
    expect(text).not.toContain("command:");
    expect(text).not.toContain("```");
  });

  it.each([["OK", "Good choice"], ["Clean", "Well written"], ["Optimal", "Best approach"]] as const)("praises %s lines without links", (label, praise) => {
    const text = read({ ...BUG, label, shortReason: "Binary search." } as unknown as LineEvaluation);
    expect(text).toContain(`**${praise}:** Binary search.`);
    expect(text).toContain("Complexity: O(n²) → O(n)");
    expect(text).not.toMatch(/command:|Why it matters|Suggested Fix|```/);
  });

  it("keeps Markdown, HTML and links in the text from working", () => {
    const evil = "[x](command:evil) <img src=x> **b** `c` ![i](http://e.vil)";
    const text = textOf({ ...WITHOUT_FIX, shortReason: evil, explanation: { why: evil, fix: evil } });
    expect(text).not.toMatch(/\]\(command:evil|(?<!\\)[<`]/);
    expect(createCard(BUG, CODE, TARGET)).toMatchObject({ isTrusted: { enabledCommands: ["chesscode.applyFix", "chesscode.previewFix"] } });
    expect(createCard(BUG, CODE, TARGET).supportHtml).toBeFalsy();
  });

  it("keeps code from closing the code block", () => {
    const text = textOf({ ...BUG, suggestedReplacement: "a\n```\n[x](command:evil)\r```\rb" });
    expect(text.split(/[\r\n]+/).filter((line) => line.startsWith("```"))).toEqual(["```diff", "```"]);
  });

  it("cuts a long fix", () => {
    const newText = Array.from({ length: 40 }, (_, i) => `${i} ${"x".repeat(200)}`).join("\n");
    const diff = textOf({ ...BUG, suggestedReplacement: newText }).split("```diff\n")[1]!.split("\n```")[0]!.split("\n");
    expect(diff).toHaveLength(8);
    expect(diff.at(-1)).toBe("@@ 34 more lines @@");
    expect(Math.max(...diff.map((line) => line.length))).toBeLessThanOrEqual(90);
  });
});

describe("command arguments", () => {
  const uri = new (vscode.Uri as unknown as new (text: string) => vscode.Uri)("file:///a.cpp");
  const document = { uri, lineCount: 3 };
  beforeEach(() => void textDocuments.splice(0, Infinity, document));

  it("accepts a link and a right-click in the gutter", () => {
    expect(readTarget(TARGET)).toEqual({ document, lineNumber: 2 });
    expect(readTarget([{ uri, lineNumber: 2 }])).toEqual({ document, lineNumber: 2 });
  });

  it.each([
    ["a Windows path", "file:///c%3A/Users/omar/test.py"],
    ["special characters", "file:///home/C%23%20code%20100%25/%D8%B9.py"],
  ])("finds the file from the card's link with %s", (_name, path) => {
    const special = { uri: new (vscode.Uri as unknown as new (text: string) => vscode.Uri)(path), lineCount: 3 };
    textDocuments.push(special);
    const link = createCard(BUG, CODE, [path, 2]).value.match(/command:chesscode\.applyFix\?([^)]*)/)![1]!;
    // VS Code decodes the link twice before it reads the arguments.
    const args = JSON.parse(decodeURIComponent(decodeURIComponent(link))) as unknown[];
    expect(readTarget(args)).toEqual({ document: special, lineNumber: 2 });
    expect(readTarget([path, 2])).toEqual({ document: special, lineNumber: 2 });
  });

  it.each<[string, unknown[]]>([
    ["nothing", []],
    ["a file that isn't open", ["file:///etc/passwd", 1]],
    ["a line past the end", ["file:///a.cpp", 4]],
    ["line 0", ["file:///a.cpp", 0]],
    ["half a line", ["file:///a.cpp", 1.5]],
    ["a line as text", ["file:///a.cpp", "2"]],
    ["too many arguments", ["file:///a.cpp", 2, "x"]],
    ["a made-up object", [{ uri: "file:///a.cpp", lineNumber: 2 }]],
    ["null", [null, null]],
  ])("rejects %s", (_name, args) => {
    expect(readTarget(args)).toBeUndefined();
  });
});
