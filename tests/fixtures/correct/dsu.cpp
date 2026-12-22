#include <bits/stdc++.h>
using namespace std;
typedef long long ll;
const int N = 200005;
const ll INF = 1e18;
int parent_[N], sz[N];
vector<pair<int, int>> adj[N];
ll dist_[N];
int find(int x) { return parent_[x] == x ? x : parent_[x] = find(parent_[x]); }
bool unite(int a, int b) {
    a = find(a), b = find(b);
    if (a == b) return false;
    if (sz[a] < sz[b]) swap(a, b);
    parent_[b] = a;
    sz[a] += sz[b];
    return true;
}
void dijkstra(int s, int n) {
    fill(dist_, dist_ + n + 1, INF);
    priority_queue<pair<ll, int>, vector<pair<ll, int>>, greater<>> pq;
    pq.push({dist_[s] = 0, s});
    while (!pq.empty()) {
        auto [d, u] = pq.top();
        pq.pop();
        if (d != dist_[u]) continue;
        for (auto [v, w] : adj[u])
            if (dist_[v] > d + w) pq.push({dist_[v] = d + w, v});
    }
}
int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, m;
    cin >> n >> m;
    for (int i = 1; i <= n; i++) parent_[i] = i, sz[i] = 1;
    int components = n;
    while (m--) {
        int u, v, w;
        cin >> u >> v >> w;
        adj[u].emplace_back(v, w);
        adj[v].push_back({u, w});
        components -= unite(u, v);
    }
    dijkstra(1, n);
    for (int i = 1; i <= n; i++) cout << (dist_[i] == INF ? -1 : dist_[i]) << " \n"[i == n];
    cout << components << '\n';
}
