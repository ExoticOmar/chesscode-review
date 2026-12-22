// Price Limits: a shop has n items and q customers.
// For each limit x, print how many items cost at most x,
// and the total cost of those items.
// n, q <= 200000, price <= 1e9
#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n, q;
    cin >> n >> q;
    vector<int> price(n);
    for (int &p : price) cin >> p;
    sort(price.begin(), price.end());

    vector<long long> prefix(n + 1);
    for (int i = 0; i < n; i++) prefix[i + 1] = prefix[i] + price[i];

    while (q--) {
        int x;
        cin >> x;
        int cnt = count_if(price.begin(), price.end(), [&](int p) { return p <= x; });
        int cost = prefix[cnt];
        cout << cnt << ' ' << cost << endl;
    }
}
