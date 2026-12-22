import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Language } from "../shared/language";
import { check } from "./helpers";

/** Real mistakes from fixtures/mistakes. Each was run with a real compiler or Python to confirm what it does. */

function readCases(language: Language) {
  const file = readFileSync(new URL(`./fixtures/mistakes/${language}.txt`, import.meta.url), "utf8");
  return file.split("\n=== ").slice(1).map((part) => {
    const [head, ...code] = part.split("\n");
    const [, line, label, name] = /^(\d+) (\w+) .* \| (.*)$/.exec(head!)!;
    return { name: name!, line: Number(line), label, code: code.join("\n") };
  });
}

describe.each(["cpp", "java", "python"] as const)("finds this mistake in %s:", (language) => {
  it.each(readCases(language))("$name", async ({ line, label, code }) => {
    const { lineEvaluations } = await check(code, language);
    const problems = lineEvaluations.filter((l) => l.label === "Bug" || l.label === "Warning");
    expect(problems.map((l) => `${l.lineNumber} ${l.label}`), problems.map((l) => l.shortReason).join("\n")).toContain(`${line} ${label}`);
  });
});

describe("finds these short mistakes:", () => {
  const cases = readFileSync(new URL("./fixtures/mistakes/short.txt", import.meta.url), "utf8").trim().split("\n");
  it.each(cases)("%s", async (line) => {
    const [, language, code] = /^@(\w+)\|[^|]*\|(.*)$/.exec(line)!;
    const text = code!.replace(/\\n/g, "\n");
    const start = language === "cpp" ? "#include <bits/stdc++.h>\nusing namespace std;\n" : "";
    const { lineEvaluations } = await check(start + text, language as Language);
    expect(lineEvaluations.filter((l) => l.label === "Bug" || l.label === "Warning")).not.toEqual([]);
  });
});

describe("stays quiet on correct programs:", () => {
  const folder = new URL("./fixtures/correct/", import.meta.url);
  const languages: Record<string, Language> = { cpp: "cpp", java: "java", py: "python" };
  it.each(readdirSync(folder))("%s", async (file) => {
    const { lineEvaluations } = await check(readFileSync(new URL(file, folder), "utf8"), languages[file.split(".")[1]!]!);
    expect(lineEvaluations.filter((l) => l.label === "Bug" || l.label === "Warning")).toEqual([]);
  });
});

describe("tells apart variables with the same name in different blocks", () => {
  it.each([
    ["cpp", "void f(int k) {\n  if (k == 1) { int a = 5; k = a; }\n  if (k == 2) {\n    int a[5] = {1, 2, 3, 4, 5};\n    for (int i = 0; i <= 5; i++) k += a[i];\n  }\n}", ["5 Bug"]],
    ["cpp", "void f() {\n  double x = 1;\n  { int x = 7; int n = 2; double h = x / n; }\n  double g = x / 2;\n}", ["3 Warning"]],
    ["java", "class A { void f(int k) {\n  if (k == 1) { int a = 5; k = a; }\n  if (k == 2) {\n    int[] a = {1, 2};\n    k = a[2];\n  }\n} }", ["5 Bug"]],
    ["java", "class A { void f(java.util.List<Integer> l) {\n  for (Integer x : l) l.size();\n  double x = 1.5;\n  System.out.printf(\"%d\", x);\n} }", ["4 Bug"]],
    ["java", "class A { void f(String s) {\n  { int n = 3; s += n; }\n  { double n = 3; double h = n / 2; }\n} }", []],
  ] as const)("in %s: %s", async (language, code, expected) => {
    const { lineEvaluations } = await check(code, language);
    const problems = lineEvaluations.filter((l) => l.label === "Bug" || l.label === "Warning");
    expect(problems.map((l) => `${l.lineNumber} ${l.label}`)).toEqual(expected);
  });
});
