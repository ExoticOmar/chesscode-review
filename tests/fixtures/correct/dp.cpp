#include <bits/stdc++.h>
#define rep(i, a, b) for (int i = (a); i < (b); i++)
#define all(x) (x).begin(), (x).end()
using namespace std;
using ll = long long;
const int MAXN = 1005;
int dp[MAXN][MAXN], tree_[4 * MAXN], bit_[MAXN];
void update(int i, int d) { for (; i < MAXN; i += i & -i) bit_[i] += d; }
int query(int i) { int s = 0; for (; i > 0; i -= i & -i) s += bit_[i]; return s; }
void build(int v, int l, int r) {
    if (l == r) { tree_[v] = l; return; }
    int m = (l + r) / 2;
    build(2 * v, l, m), build(2 * v + 1, m + 1, r);
    tree_[v] = tree_[2 * v] + tree_[2 * v + 1];
}
void solve() {
    string a, b;
    cin >> a >> b;
    int n = a.size(), m = b.size();
    rep(i, 1, n + 1) rep(j, 1, m + 1) {
        if (a[i - 1] == b[j - 1]) dp[i][j] = dp[i - 1][j - 1] + 1;
        else dp[i][j] = max(dp[i - 1][j], dp[i][j - 1]);
    }
    int W = 50;
    vector<int> w = {3, 4, 5}, value = {30, 50, 60}, best(W + 1);
    for (int i = 0; i < 3; i++) for (int c = W; c >= w[i]; c--) best[c] = max(best[c], best[c - w[i]] + value[i]);
    ll ans = 0;
    for (int mask = 0; mask < (1 << 3); mask++) for (int i = 0; i < 3; i++) if (mask >> i & 1) ans += w[i];
    int i = 0, j = m - 1;
    while (i < j) { if (b[i] != b[j]) break; i++, j--; }
    char last = a[n - 1];
    sort(all(w)); w.erase(unique(all(w)), w.end());
    cout << dp[n][m] << ' ' << best[W] << ' ' << ans << ' ' << last << ' ' << (i >= j ? "YES" : "NO") << "\n";
}
int main() {
    int t = 1;
    cin >> t;
    build(1, 0, MAXN - 1);
    update(3, 4);
    while (t--) solve();
    int counts[26] = {0};
    for (char c : string("banana")) counts[c - 'a']++;
    cout << query(5) << counts[0] << endl;
}
