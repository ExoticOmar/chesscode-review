#include <iostream>
#include <vector>
#include <string>
#include <algorithm>
#include <queue>
#include <climits>
using namespace std;

struct Edge { int to, weight; };
struct Item { int id; double score; };
bool byScore(const Item &a, const Item &b) { if (a.score != b.score) return a.score > b.score; return a.id < b.id; }
int n, m, answer = INT_MAX;
vector<vector<Edge>> graph;
vector<int> color_;
bool paint(int node, int c) {
    color_[node] = c;
    for (const Edge &e : graph[node]) {
        if (color_[e.to] == c) return false;
        if (color_[e.to] == 0 && !paint(e.to, 3 - c)) return false;
    }
    return true;
}
void choose(vector<int> &picked, int from, int left) {
    if (left == 0) { int s = 0; for (int p : picked) s += p; answer = min(answer, s); return; }
    for (int i = from; i <= n; i++) { picked.push_back(i); choose(picked, i + 1, left - 1); picked.pop_back(); }
}
int partition_(vector<int> &a, int lo, int hi) {
    int pivot = a[hi], i = lo - 1;
    for (int j = lo; j < hi; j++) if (a[j] < pivot) swap(a[++i], a[j]);
    swap(a[i + 1], a[hi]);
    return i + 1;
}
void quick(vector<int> &a, int lo, int hi) { if (lo >= hi) return; int p = partition_(a, lo, hi); quick(a, lo, p - 1); quick(a, p + 1, hi); }
void merge_(vector<int> &a, int l, int m2, int r) {
    vector<int> t;
    int i = l, j = m2;
    while (i < m2 && j < r) t.push_back(a[i] <= a[j] ? a[i++] : a[j++]);
    while (i < m2) t.push_back(a[i++]);
    while (j < r) t.push_back(a[j++]);
    for (int k = 0; k < (int)t.size(); k++) a[l + k] = t[k];
}
string toBinary(int v) { if (v == 0) return "0"; string s; while (v) { s += char('0' + v % 2); v /= 2; } reverse(s.begin(), s.end()); return s; }
int main() {
    cin >> n >> m;
    graph.resize(n + 1); color_.assign(n + 1, 0);
    for (int i = 0; i < m; i++) { int u, v, w; cin >> u >> v >> w; graph[u].push_back({v, w}); graph[v].push_back({u, w}); }
    cout << (paint(1, 1) ? "bipartite" : "odd") << '\n';
    vector<int> picked; choose(picked, 1, 2);
    vector<int> a{5, 3, 9, 1}; quick(a, 0, a.size() - 1);
    vector<int> h = {2, 7, 1, 8}; merge_(h, 0, 2, 4);
    vector<Item> items = {{1, 2.5}, {2, 3.5}}; sort(items.begin(), items.end(), byScore);
    int left = 0, right = (int)a.size() - 1, best = 0;
    while (left < right) { best = max(best, min(a[left], a[right]) * (right - left)); if (a[left] < a[right]) left++; else right--; }
    int start = 0, sum = 0, length = INT_MAX;
    for (int end = 0; end < (int)a.size(); end++) { sum += a[end]; while (sum >= 10) { length = min(length, end - start + 1); sum -= a[start++]; } }
    int current = a[0], most = a[0];
    for (size_t i = 1; i < a.size(); i++) { current = max(a[i], current + a[i]); most = max(most, current); }
    int lo = 1, hi = 100, found = -1;
    while (lo <= hi) { int mid = (lo + hi) / 2; if (mid * mid >= 50) { found = mid; hi = mid - 1; } else lo = mid + 1; }
    int gridRows = 3, gridCols = 4;
    int grid[gridRows][gridCols];
    for (int i = 0; i < gridRows; i++) for (int j = 0; j < gridCols; j++) grid[i][j] = i * j;
    vector<int> dp(11, 0); dp[0] = 1;
    for (int coin : {1, 2, 5}) for (int v = coin; v <= 10; v++) dp[v] += dp[v - coin];
    priority_queue<int, vector<int>, greater<int>> small; for (int v : a) { small.push(v); if (small.size() > 2) small.pop(); }
    int candidate = 0, votes = 0; for (int v : a) { if (votes == 0) candidate = v; votes += v == candidate ? 1 : -1; }
    double average = 1.0 * sum / a.size(); int percent = 100 * sum / 40; int score = 72; char grade;
    if (score >= 90) grade = 'A'; else if (score >= 70) grade = 'B'; else grade = 'C';
    int year = 2000; bool leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    string s = "level"; bool same = true; for (int i = 0; i < (int)s.size() / 2; i++) if (s[i] != s[s.size() - 1 - i]) same = false;
    int r = 0, t = 1234; while (t) { r = r * 10 + t % 10; t /= 10; }
    cout << answer << best << length << most << found << grid[2][3] << dp[10] << small.top() << candidate << average << percent << grade << leap << same << r << toBinary(10) << items[0].id << h[0] << '\n';
}
