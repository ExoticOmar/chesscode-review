import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyEdits, getEdits } from "../shared/edits";
import type { Language } from "../shared/language";
import { isFlagged } from "../shared/ratings";
import { explainCompilerMessage } from "../src/compilerMessages";
import { check } from "./helpers";

/** The code after applying the suggested fix of a line, or null if it has only an explanation. */
async function fixLine(language: Language, code: string, line: number) {
  const evaluation = (await check(code, language)).lineEvaluations.find((l) => l.lineNumber === line);
  if (!evaluation || !isFlagged(evaluation)) return `line ${line} has no problem`;
  const edits = getEdits(evaluation);
  return edits.length > 0 ? applyEdits(code, edits) : null;
}

const inMain = (code: string) => `#include <bits/stdc++.h>\nusing namespace std;\nint main() {\n${code}\n}`;

describe("fixes syntax errors", () => {
  it.each<[string, Language, number, string, string]>([
    ["semicolon before the next line", "cpp", 4, inMain("  int a = 5\n  cout << a;"), inMain("  int a = 5;\n  cout << a;")],
    ["semicolon before a closing brace", "cpp", 5, inMain("  int a = 5;\n  cout << a"), inMain("  int a = 5;\n  cout << a;")],
    ["semicolon after return", "cpp", 4, inMain("  return 0"), inMain("  return 0;")],
    ["semicolon after a struct", "cpp", 1, "struct P { int x; }\nint main() {}", "struct P { int x; };\nint main() {}"],
    ["bracket in an if", "cpp", 4, inMain("  if (1 > 3 {\n    return 1;\n  }"), inMain("  if (1 > 3) {\n    return 1;\n  }")],
    ["bracket in a call", "cpp", 4, inMain("  max(1, 2;"), inMain("  max(1, 2);")],
    ["quote", "cpp", 4, inMain('  cout << "hi;\n  return 0;'), inMain('  cout << "hi";\n  return 0;')],
    ["block that never closes", "cpp", 2, "int main() {\n  if (1) {\n    f();\n  return 0;\n}", "int main() {\n  if (1) {\n    f();\n  }\n  return 0;\n}"],
    ["last block that never closes", "cpp", 1, "int main() {\n  return 0;", "int main() {\n  return 0;\n}"],
    ["semicolon", "java", 2, "class A { void f() {\n  int a = 5\n  g(a);\n} }", "class A { void f() {\n  int a = 5;\n  g(a);\n} }"],
    ["block that never closes", "java", 3, "class A {\n  void f() {\n    if (true) {\n      g();\n  }\n}", "class A {\n  void f() {\n    if (true) {\n      g();\n    }\n  }\n}"],
    ["colon after if", "python", 1, "if 1 > 3\n    print(1)", "if 1 > 3:\n    print(1)"],
    ["colon after for", "python", 1, "for i in range(3)\n    print(i)", "for i in range(3):\n    print(i)"],
    ["colon after def", "python", 2, "x = 1\ndef f(a)\n    return a", "x = 1\ndef f(a):\n    return a"],
    ["colon after else", "python", 3, "if 1:\n    y = 1\nelse\n    y = 2", "if 1:\n    y = 1\nelse:\n    y = 2"],
    ["= in a condition", "python", 2, "x = 1\nif x = 3:\n    print(x)", "x = 1\nif x == 3:\n    print(x)"],
    ["bracket", "python", 1, 'print("a"\nx = 3', 'print("a")\nx = 3'],
    ["square bracket", "python", 1, "x = [1, 2\ny = 3", "x = [1, 2]\ny = 3"],
    ["quote", "python", 1, 'print("abc)', 'print("abc")'],
  ])("missing %s in %s", async (_name, language, line, code, fixed) => {
    expect(await fixLine(language, code, line)).toBe(fixed);
  });

  it("fixes the first of two errors and then the second", async () => {
    const code = inMain("  int a = 5\n  a++;\n  cout << a\n  ;\n  int b = 6\n  b++;");
    const once = (await fixLine("cpp", code, 4))!;
    expect(once).toContain("int a = 5;\n");
    expect(await fixLine("cpp", once, 8)).toContain("int b = 6;\n");
  });

  it("only explains a brace too many", async () => {
    expect(await fixLine("cpp", "int main() {\n  return 0;\n}\n}", 4)).toBeNull();
  });
});

describe("replaces slow loops", () => {
  const java = (body: string) => `import java.util.*;\nclass A { int[] f(int[] a, int t) {\n${body}\n} }`;
  it.each<[string, Language, number, string, string]>([
    [
      "a pair with a sum",
      "cpp",
      4,
      "#include <bits/stdc++.h>\nusing namespace std;\nvector<int> f(vector<int>& a, int t) {\n  for (int i = 0; i < a.size(); i++) {\n    for (int j = i + 1; j < a.size(); j++) {\n      if (a[i] + a[j] == t) return {i, j};\n    }\n  }\n  return {};\n}",
      "#include <bits/stdc++.h>\nusing namespace std;\nvector<int> f(vector<int>& a, int t) {\n  unordered_map<int, int> seen;\n  for (int i = 0; i < a.size(); i++) {\n      int needed = t - a[i];\n      if (seen.count(needed)) return {seen[needed], i};\n      seen[a[i]] = i;\n  }\n  return {};\n}",
    ],
    [
      "a pair with a sum",
      "java",
      3,
      java("  for (int i = 0; i < a.length; i++)\n    for (int j = i + 1; j < a.length; j++)\n      if (a[i] + a[j] == t) return new int[]{i, j};\n  return null;"),
      java("  Map<Integer, Integer> seen = new HashMap<>();\n  for (int i = 0; i < a.length; i++) {\n      int needed = t - a[i];\n      if (seen.containsKey(needed)) return new int[]{seen.get(needed), i};\n      seen.put(a[i], i);\n  }\n  return null;"),
    ],
    [
      "duplicates",
      "python",
      2,
      "def f(a):\n    for i in range(len(a)):\n        for j in range(i + 1, len(a)):\n            if a[i] == a[j]:\n                return True\n    return False",
      "def f(a):\n    seen = set()\n    for i in range(len(a)):\n        needed = a[i]\n        if needed in seen:\n            return True\n        seen.add(a[i])\n    return False",
    ],
    ["a search in a list", "python", 3, "a = list(range(9))\nfor i in range(5):\n    if i in a:\n        print(i)", "a = list(range(9))\na_set = set(a)\nfor i in range(5):\n    if i in a_set:\n        print(i)"],
    ["pop(0)", "python", 3, "q = [1]\nwhile q:\n    x = q.pop(0)\n    if x < 9:\n        q.append(x + 1)", "from collections import deque\nq = deque([1])\nwhile q:\n    x = q.popleft()\n    if x < 9:\n        q.append(x + 1)"],
  ])("%s in %s", async (_name, language, line, code, fixed) => {
    expect(await fixLine(language, code, line)).toBe(fixed);
  });
});

describe("only explains when more than one fix is possible", () => {
  it.each<[string, Language, number, string]>([
    ["an array that may be one too short", "cpp", 6, inMain("  int n = 3; cin >> n;\n  vector<int> dp(n);\n  for (int i = 0; i <= n; i++) dp[i] = i;")],
    ["a division by zero", "cpp", 5, inMain("  int a = 5, b = 0;\n  cout << a / b;")],
    ["a pair that is used for more than a return", "python", 3, "def f(a):\n    n = 0\n    for i in range(len(a)):\n        for j in range(i + 1, len(a)):\n            if a[i] == a[j]:\n                n += i\n    return n"],
    ["a list that grows in the loop", "python", 3, "a = []\nfor i in range(5):\n    if i in a:\n        a.append(i)"],
    ["a queue that is also read by position", "python", 3, "q = [1, 2]\nwhile q:\n    q.pop(0)\n    print(q[:1])"],
  ])("%s", async (_name, language, line, code) => {
    expect(await fixLine(language, code, line)).toBeNull();
  });
});

describe("every suggested fix", () => {
  const read = (name: string) => readFileSync(new URL(`./fixtures/mistakes/${name}.txt`, import.meta.url), "utf8");
  const long = (["cpp", "java", "python"] as const).flatMap((language) =>
    read(language).split("\n=== ").slice(1).map((part) => {
      const [head, ...code] = part.split("\n");
      return { language: language as Language, name: head!, code: code.join("\n") };
    }),
  );
  const short = read("short").trim().split("\n").map((line) => {
    const [, language, name, code] = /^@(\w+)\|([^|]*)\|(.*)$/.exec(line)!;
    const start = language === "cpp" ? "#include <bits/stdc++.h>\nusing namespace std;\n" : "";
    return { language: language as Language, name: name!, code: start + code!.replace(/\\n/g, "\n") };
  });

  it.each([...long, ...short])("removes its problem and causes no syntax error: $language $name", async ({ language, code }) => {
    for (const evaluation of (await check(code, language)).lineEvaluations.filter(isFlagged)) {
      const edits = getEdits(evaluation);
      if (edits.length === 0) continue;
      const after = (await check(applyEdits(code, edits), language)).lineEvaluations.map((l) => l.shortReason);
      expect(after).not.toContain(evaluation.shortReason);
      expect(after.filter((reason) => reason.startsWith("Syntax error:"))).toEqual([]);
    }
  });
});

describe("never guesses a syntax fix", () => {
  const folder = new URL("./fixtures/correct/", import.meta.url);
  const languages: Record<string, Language> = { cpp: "cpp", java: "java", py: "python" };
  const plain = (code: string) => code.split("\n").map((line) => line.trimEnd()).filter(Boolean).join("\n");
  // Takes one character out of a correct program. A fix must bring back exactly that program.
  it.each(readdirSync(folder))("for one missing character in %s", async (file) => {
    const code = readFileSync(new URL(file, folder), "utf8");
    const language = languages[file.split(".")[1]!]!;
    for (const char of language === "python" ? ':)]"' : ';)]}"') {
      const places = [...code].flatMap((c, i) => (c === char ? [i] : []));
      const step = Math.ceil(places.length / 12);
      for (const at of places.filter((_, i) => i % step === 0)) {
        const broken = code.slice(0, at) + code.slice(at + 1);
        const error = (await check(broken, language)).lineEvaluations.find((l) => l.shortReason.startsWith("Syntax error:"));
        if (error && getEdits(error).length > 0) expect(plain(applyEdits(broken, getEdits(error)))).toBe(plain(code));
      }
    }
  }, 30_000);
});

describe("messages from a compiler", () => {
  it.each([
    ["expected a ';'", /missing ;/],
    ['Syntax error, insert ";" to complete Statement', /missing ;/],
    ['"(" was not closed', /Close the bracket/],
    ['identifier "x" is undefined', /spelling/],
    ["Type mismatch: cannot convert from double to int", /different types/],
    ["something new", /Read the message/],
  ])("explains %s", (message, fix) => {
    expect(explainCompilerMessage(message).fix).toMatch(fix);
  });
});
