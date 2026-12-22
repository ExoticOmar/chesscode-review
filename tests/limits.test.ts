import { describe, expect, it } from "vitest";
import type { Language } from "../shared/language";
import { check } from "./helpers";

const LOOPS = "  for (int i = 0; i < n; i++)\n    for (int j = i + 1; j < n; j++)\n      s += a[i] ^ a[j];";
const PAIR = "  for (int i = 0; i < n; i++)\n    for (int j = i + 1; j < n; j++)\n      if (a[i] + a[j] == 5) return 0;";
const cpp = (limits: string, body = LOOPS) =>
  `${limits}\n#include <bits/stdc++.h>\nusing namespace std;\nint main() {\n  cin.tie(0)->sync_with_stdio(0);\n  int n; cin >> n;\n  vector<int> a(n);\n  long long s = 0;\n${body}\n}`;

/** The label of the first line that is a loop, or none. */
async function rate(code: string, language: Language = "cpp") {
  const loops = code.split("\n").flatMap((line, i) => (/^\s*for\b/.test(line) ? [i + 1] : []));
  return (await check(code, language)).lineEvaluations.find((l) => loops.includes(l.lineNumber));
}
const label = async (code: string, language?: Language) => (await rate(code, language))?.label ?? "none";

describe("reads limits from comments", () => {
  it.each([
    ["// n <= 200000, 1s", "n ≤ 200,000, 1 second."],
    ["// 1 <= n, m <= 2*10^5, time limit: 2 seconds", "n ≤ 200,000, m ≤ 200,000, 2 seconds."],
    ["// Constraints: 1 ≤ n ≤ 10⁵; 500ms", "n ≤ 100,000, 0.5 seconds."],
    ["/*\n * 1 <= n <= 200,000\n * 0 <= a[i] <= 1e9\n * 256 MB\n */", "n ≤ 200,000, 1 second."],
    ["// t <= 1e4, n < 1001, sum of n over all test cases <= 2e5", "t ≤ 10,000, n ≤ 1,000, sum of n ≤ 200,000, 1 second."],
    ["// 1 <= nums.length <= 10^4", "nums has up to 10,000 items, 1 second."],
  ])("%s", async (comment, expected) => {
    expect((await check(cpp(comment), "cpp")).summary).toContain(`Checked against your limits: ${expected}`);
  });

  it.each(["// if n <= 10 we are done", "// n is at most 10", "// i < n", "// O(n) <= fast", "// 1s"])("ignores %s", async (comment) => {
    expect((await check(cpp(comment), "cpp")).summary).not.toContain("limits");
  });

  it("ignores a remark inside a function, unless it names a time", async () => {
    expect((await check(cpp("", `  // n <= 10\n${LOOPS}`), "cpp")).summary).not.toContain("limits");
    expect((await check(cpp("", `  // n <= 10, 1s\n${LOOPS}`), "cpp")).summary).toContain("n ≤ 10, 1 second");
  });
});

describe("compares loops with the limits", () => {
  it("explains a loop that is too slow", async () => {
    expect(await rate(cpp("// n <= 200000, 1s"))).toMatchObject({
      label: "Slow",
      shortReason: "Needs about 20 billion steps when n is 200,000. That is too many for 1 second.",
      complexityImpact: "O(n²) → O(n log n)",
    });
  });

  it("says when loops fit", async () => {
    expect(await rate(cpp("// n <= 1000, 1s"))).toMatchObject({ label: "OK", shortReason: expect.stringContaining("at most about 500,000 steps") });
  });

  it("takes back Slow when the limits are small, and keeps it when they are large", async () => {
    expect(await label(cpp("", PAIR))).toBe("Slow");
    expect(await label(cpp("// n <= 1000", PAIR))).toBe("OK");
    expect(await rate(cpp("// n <= 200000", PAIR))).toMatchObject({ label: "Slow", explanation: { why: expect.stringContaining("20 billion steps") } });
  });

  it.each<[string, string, string]>([
    ["no limits", "", LOOPS],
    ["a size between fast and slow", "// n <= 20000", LOOPS],
    ["a loop that can stop early", "// n <= 200000", LOOPS.replace("s +=", "if (a[j] > a[i]) break; else s +=")],
    ["a slow way that only runs for small input", "// n <= 200000", `  if (n <= 1000) {\n${LOOPS}\n  }`],
    ["a fast way for large input before it", "// n <= 200000", `  if (n > 1000) return 0;\n${LOOPS}`],
    ["a sieve", "// n <= 1000000", "  for (int i = 2; i < n; i++)\n    for (int j = 2 * i; j < n; j += i) a[j] = 1;"],
    ["an n that changes", "// n <= 200000", `  n = 100;\n  n /= 2;\n${LOOPS}`],
    ["a call that may hide a loop", "// n <= 1000", "  for (int i = 0; i < n; i++)\n    for (int j = 0; j < n; j++) s += slow(j);"],
  ])("says nothing about %s", async (_name, limits, body) => {
    expect(await label(cpp(limits, body))).toBe("none");
  });

  it("counts test cases by the sum of n", async () => {
    const code = (limits: string) =>
      `${limits}\n#include <bits/stdc++.h>\nusing namespace std;\nvoid solve() {\n  int n; cin >> n;\n  vector<int> a(n);\n  long long s = 0;\n${LOOPS}\n}\nint main() {\n  int t; cin >> t;\n  while (t--) solve();\n}`;
    expect(await label(code("// t <= 10000, n <= 1000"))).toBe("none");
    expect(await label(code("// t <= 10000, n <= 1000, sum of n <= 2000"))).toBe("OK");
    expect(await label(code("// t <= 10, n <= 200000, sum of n <= 200000"))).toBe("Slow");
  });

  it("doesn't confuse a helper's n with the problem's n", async () => {
    const helper = "int f(int n) {\n  int s = 0;\n  for (int i = 0; i < n; i++)\n    for (int j = 0; j < n; j++) s += j;\n  return s;\n}\nint main() {";
    const code = (call: string) => cpp("// n <= 200000", `  cout << ${call};`).replace("int main() {", helper);
    expect(await label(code("f(10)"))).toBe("none");
    expect(await label(code("f(n)"))).toBe("Slow");
  });

  it("works for Java and Python", async () => {
    const java = (limits: string) =>
      `${limits}\nclass Solution {\n  int f(int[] nums) {\n    int s = 0;\n    for (int i = 0; i < nums.length; i++)\n      for (int j = 0; j < i; j++) s = Math.max(s, nums[i] - nums[j]);\n    return s;\n  }\n}`;
    const python = (limits: string) =>
      `${limits}\nn = int(input())\na = list(map(int, input().split()))\ns = 0\nfor i in range(n):\n    for j in range(i + 1, n):\n        s += a[i] * a[j]\nprint(s)`;
    expect(await label(java("// 1 <= nums.length <= 10^5"), "java")).toBe("Slow");
    expect(await label(java("// 1 <= nums.length <= 10^3"), "java")).toBe("OK");
    expect(await label(python("# n <= 10^5"), "python")).toBe("Slow");
    expect(await label(python("# n <= 1000"), "python")).toBe("OK");
  });

  it("drops slow input and output marks for small limits", async () => {
    const lines = async (limits: string) => (await check(cpp(limits, "  for (int i = 0; i < n; i++) cout << a[i] << endl;"), "cpp")).lineEvaluations.map((l) => l.label);
    expect(await lines("// n <= 100")).not.toContain("Slow");
    expect(await lines("// n <= 200000")).toContain("Slow");
  });

  it("stays quick when many functions call each other", async () => {
    const names = Array.from({ length: 24 }, (_, i) => `f${i}`);
    const functions = names.map((name, i) => `def ${name}(n):\n    for i in range(n):\n        pass\n${names.slice(i + 1).map((other) => `    ${other}(n)\n    ${other}(n)`).join("\n")}`);
    await check(`# n <= 1000\n${functions.join("\n")}`, "python");
  }, 3000);
});
