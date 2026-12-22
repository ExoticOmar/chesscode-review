import { describe, expect, it } from "vitest";
import type { Language } from "../shared/language";
import { applyEdits, getEdits } from "../shared/edits";
import { isFlagged } from "../shared/ratings";
import { check, fixture } from "./helpers";

/** Labels by line, such as { 3: "Slow" }. */
async function labels(code: string, language: Language) {
  const { lineEvaluations } = await check(code, language);
  return Object.fromEntries(lineEvaluations.map((l) => [l.lineNumber, l.label]));
}

/** The same, for problems only. */
async function problems(code: string, language: Language) {
  const { lineEvaluations } = await check(code, language);
  return Object.fromEntries(lineEvaluations.filter(isFlagged).map((l) => [l.lineNumber, l.label]));
}

describe("syntax errors", () => {
  it.each([
    ["cpp", "int main() {\n    int x = 1\n    return x;\n}", 2],
    ["cpp", "int main() {\n    int a[3;\n}", 2],
    ["java", "class Main {\n    void f() {\n        int x = 1\n    }\n}", 3],
    ["python", "def f(x):\n    return (x + 1\n\nprint(f(2))\n", 2],
  ] as const)("finds one in %s", async (language, code, line) => {
    const { lineEvaluations, evalBarValue } = await check(code, language);
    const bugs = lineEvaluations.filter((l) => l.label === "Bug");
    expect(bugs).toHaveLength(1);
    expect(bugs[0]!.lineNumber).toBe(line);
    expect(evalBarValue).toBe(-10);
  });
});

describe("common mistakes", () => {
  it.each([
    ["cpp", "void f() {\n  for (int i = 0; i < 9; i++)\n    cout << i << endl;\n}", { 3: "Slow" }],
    ["cpp", "int main() {\n  int x = 0;\n  if (x = 5) x++;\n}", { 3: "Warning" }],
    ["cpp", "void f() {\n  long long big = 1;\n  int x = big;\n}", { 3: "Warning" }],
    ["java", "class Main { void f(String s) {\n  if (s == \"a\") return;\n} }", { 2: "Warning" }],
    ["java", "class Main { void f(long[] p) {\n  long t = 1;\n  int x = t;\n} }", { 3: "Bug" }],
    ["python", "q = [1]\nwhile q:\n    q.pop(0)\n", { 3: "Slow" }],
    ["cpp", "void f(int a, int b) {\n  long long area = a * b;\n}", { 2: "Warning" }],
    ["cpp", "void f(set<int> s, int x) {\n  auto it = lower_bound(s.begin(), s.end(), x);\n}", { 2: "Slow" }],
    ["cpp", "int go(vector<int> a, int i) {\n  return i == a.size() ? 0 : a[i] + go(a, i + 1);\n}", { 1: "Slow" }],
    ["java", "class A { void f(int n) {\n  String s = \"\";\n  for (int i = 0; i < n; i++)\n    s += i;\n} }", { 4: "Slow" }],
    ["java", "class A { boolean f(Integer a, Integer b) {\n  return a == b;\n} }", { 2: "Warning" }],
    ["python", "seen = []\nfor x in range(9):\n    if x in seen:\n        print(x)\n", { 3: "Slow" }],
    ["python", "def f(a=[]):\n    return a\n", { 1: "Warning" }],
  ] as const)("flags one in %s", async (language, code, expected) => {
    expect(await problems(code, language)).toEqual(expected);
  });

  it("fixes slow cin with an edit that adds lines", async () => {
    const code = "#include <bits/stdc++.h>\nusing namespace std;\nint main() {\n    int x;\n    while (cin >> x) {\n        cin >> x;\n    }\n}";
    const [finding] = (await check(code, "cpp")).lineEvaluations;
    const fixed = applyEdits(code, getEdits(finding!));
    expect(fixed).toContain("int main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    int x;");
    expect(await problems(fixed, "cpp")).toEqual({});
  });
});

describe("good patterns", () => {
  it.each([
    ["cpp", "void f(vector<int> &a, int x) {\n  sort(a.begin(), a.end());\n  auto it = lower_bound(a.begin(), a.end(), x);\n}", { 2: "OK", 3: "Optimal" }],
    ["cpp", "void f(int n) {\n  for (int i = 0; i < n; i++)\n    p[i + 1] = p[i] + a[i];\n}", { 3: "Optimal" }],
    ["cpp", "int f(int lo, int hi) {\n  int mid = lo + (hi - lo) / 2;\n  return mid;\n}", { 2: "Clean" }],
    ["java", "class A { void f() {\n  StringBuilder s = new StringBuilder();\n  Map<String, Integer> m = new HashMap<>();\n} }", { 2: "Clean", 3: "OK" }],
    ["python", "from collections import deque\nq = deque()\nfor i, x in enumerate(\"abc\"):\n    q.append(x)\n", { 2: "Clean", 3: "Clean" }],
  ] as const)("praises them in %s", async (language, code, expected) => {
    expect(await labels(code, language)).toEqual(expected);
  });

  it("doesn't take a DP for prefix sums", async () => {
    const fibonacci = "void f(int n) {\n  for (int i = 2; i < n; i++)\n    d[i] = d[i - 1] + d[i - 2];\n}";
    expect(await labels(fibonacci, "cpp")).toEqual({});
  });
});

// Correct contest code that looks unusual. A flag on any of these is a false alarm.
const CORRECT: [string, Language, string][] = [
  ["macros", "cpp", `#include <bits/stdc++.h>
using namespace std;
#define rep(i, n) for (int i = 0; i < (n); i++)
#define all(x) (x).begin(), (x).end()
int main() {
    ios::sync_with_stdio(0); cin.tie(0);
    int n; cin >> n;
    vector<int> a(n);
    rep(i, n) cin >> a[i];
    sort(all(a));
    cout << a[n / 2] << endl;
}`],
  ["bit tricks and assignment in a while condition", "cpp", `#include <bits/stdc++.h>
using namespace std;
using ll = long long;
int main() {
    int x, c = 0;
    cin >> x;
    for (; x; x &= x - 1) c++;
    int b = x & -x;
    while ((b = b >> 1)) c ^= b;
    cout << (c & 1 ? "odd" : "even") << endl;
}`],
  ["a compact Fenwick tree with a global array", "cpp", `#include <bits/stdc++.h>
using namespace std;
long long t[200005];
void add(int i, long long v) { for (; i < 200005; i += i & -i) t[i] += v; }
long long sum(int i) { long long s = 0; for (; i; i -= i & -i) s += t[i]; return s; }
int main() {
    int n, x;
    scanf("%d", &n);
    long long inversions = 0;
    for (int i = 0; i < n; i++) { scanf("%d", &x); inversions += i - sum(x); add(x, 1); }
    printf("%lld", inversions);
}`],
  ["lambda recursion, structured bindings and a comparator", "cpp", `#include <bits/stdc++.h>
using namespace std;
int main() {
    map<int, vector<int>> g;
    function<int(int, int)> dfs = [&](int u, int p) -> int {
        int best = 0;
        for (int v : g[u]) if (v != p) best = max(best, 1 + dfs(v, u));
        return best;
    };
    priority_queue<pair<int, int>, vector<pair<int, int>>, greater<>> pq;
    for (auto &[k, v] : g) sort(v.begin(), v.end());
    cout << dfs(1, 0) << "\\n";
}`],
  ["a long cast to int on purpose", "java", `import java.util.*;
public class Main {
    static final int MOD = 1_000_000_007;
    public static void main(String[] args) {
        long p = 1;
        for (int i = 0; i < 50; i++) p = p * 31 % MOD;
        int r = (int) p;
        int[][] d = {{0, 1}, {1, 0}};
        Arrays.sort(d, (a, b) -> a[0] != b[0] ? a[0] - b[0] : a[1] - b[1]);
        System.out.println(r + d[0][0]);
    }
}`],
  ["backtracking on a copied vector, and a name used with two types", "cpp", `#include <bits/stdc++.h>
using namespace std;
void go(vector<int> path, int i) {
    if (i == 3) return;
    path.push_back(i);
    go(path, i + 1);
}
long long square(long long v) { long long r = v * v; return r; }
int main() { int v = 3; long long r = square(v); vector<int> small; go(small, 0); cout << r; }`],
  ["a class with a small constant list", "python", `class Solution:
    def isValid(self, s: str) -> bool:
        stack = []
        opening = ["(", "[", "{"]
        for c in s:
            if c in opening:
                stack.append(c)
            elif not stack or stack.pop() + c not in ("()", "[]", "{}"):
                return False
        return not stack
`],
  ["one-liners and a walrus", "python", `import sys
from functools import lru_cache
input = sys.stdin.readline
n, *a = map(int, sys.stdin.read().split())
@lru_cache(None)
def f(i): return 0 if i >= n else max(f(i + 1), a[i] + f(i + 2))
while (m := n & (n - 1)): n = m
print(f(0), *sorted({x ^ 1 for x in a})[::-1], sep="\\n")
`],
];

describe("false alarms", () => {
  it.each(CORRECT)("stays quiet on %s", async (_name, language, code) => {
    expect(await problems(code, language)).toEqual({});
  });
});

describe("sample files", () => {
  it.each([
    ["PriceLimits.cpp", "cpp", { 9: "OK", 15: "OK", 18: "Optimal", 23: "Slow", 24: "Warning", 25: "Slow" }],
    ["Main.java", "java", { 10: "OK", 24: "OK", 27: "Optimal", 32: "Slow", 33: "Bug" }],
    ["price_limits.py", "python", { 10: "OK", 14: "OK", 15: "Optimal", 20: "Slow" }],
  ] as const)("rates %s", async (name, language, expected) => {
    expect(await labels(fixture(name), language)).toEqual(expected);
  });

  it("checks 1,000 dense lines without a long pause", async () => {
    const code = "int main() {\n" + "    for (int i = 0; i < 9; i++) x[i] += i * 2;\n".repeat(1000) + "}";
    await check(code, "cpp");
    const start = performance.now();
    await check(code, "cpp");
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
