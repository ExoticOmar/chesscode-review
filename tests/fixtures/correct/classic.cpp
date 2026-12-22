#include <iostream>
#include <vector>
#include <string>
#include <algorithm>
#include <numeric>
#include <stack>
#include <functional>
#include <sstream>
using namespace std;
struct Point { int x, y; bool operator<(const Point &o) const { return x < o.x || (x == o.x && y < o.y); } };
struct Node { int value; Node *left = nullptr, *right = nullptr; Node(int v) : value(v) {} };
Node *insert(Node *root, int v) {
    if (!root) return new Node(v);
    if (v < root->value) root->left = insert(root->left, v);
    else root->right = insert(root->right, v);
    return root;
}
int height(Node *n) { return n ? 1 + max(height(n->left), height(n->right)) : 0; }
bool isEven(int n);
bool isOdd(int n) { return n == 0 ? false : isEven(n - 1); }
bool isEven(int n) { if (n == 0) return true; return isOdd(n - 1); }
int sign(int x) {
    if (x > 0) return 1;
    else if (x < 0) return -1;
    else return 0;
}
int daysIn(int month) {
    switch (month) {
        case 2: return 28;
        case 4: case 6: case 9: case 11: return 30;
        default: return 31;
    }
}
int lis(const vector<int> &a) {
    vector<int> t;
    for (int x : a) {
        auto it = lower_bound(t.begin(), t.end(), x);
        if (it == t.end()) t.push_back(x);
        else *it = x;
    }
    return t.size();
}
template <typename T> T biggest(T a, T b) { return a > b ? a : b; }
int main() {
    int n;
    cin >> n;
    int a[n + 1];
    a[0] = 0;
    for (int i = 1; i <= n; i++) cin >> a[i];
    vector<int> v(n), prefix(n + 1);
    for (int i = 0; i < n; i++) v[i] = a[i + 1];
    for (int i = 0; i < n; i++) prefix[i + 1] = prefix[i] + v[i];
    for (int i = n - 1; i >= 0; i--) if (i > 0 && v[i] < v[i - 1]) cout << i << ' ';
    for (int i = 1; i < n; i++) if (v[i] == v[i - 1]) cout << "same ";
    for (int i = 0; i < n - 1; i++) for (int j = 0; j < n - i - 1; j++) if (v[j] > v[j + 1]) swap(v[j], v[j + 1]);
    int key, j;
    for (int i = 1; i < n; i++) {
        key = v[i];
        j = i - 1;
        while (j >= 0 && v[j] > key) { v[j + 1] = v[j]; j--; }
        v[j + 1] = key;
    }
    int lo = 0, hi = n - 1, target = 3, at = -1;
    while (lo <= hi) {
        int mid = lo + (hi - lo) / 2;
        if (v[mid] == target) { at = mid; break; }
        if (v[mid] < target) lo = mid + 1; else hi = mid - 1;
    }
    int l = 0, r = n;
    while (l < r) {
        int mid = (l + r) / 2;
        if (v[mid] >= target) r = mid; else l = mid + 1;
    }
    int p = 0, q = n;
    while (q - p > 1) { int m = (p + q) / 2; if (v[m] <= target) p = m; else q = m; }
    int smallest;
    if (n > 0) smallest = v[0]; else smallest = 0;
    stack<char> st;
    string s = "(())";
    bool ok = true;
    for (int i = 0; i < (int)s.size(); i++) {
        if (s[i] == '(') st.push(s[i]);
        else if (!st.empty()) st.pop();
        else ok = false;
    }
    bool swapped;
    do { swapped = false; for (int i = 1; i < n; i++) if (v[i] < v[i - 1]) { swap(v[i], v[i - 1]); swapped = true; } } while (swapped);
    function<int(int)> fib = [&](int k) { return k < 2 ? k : fib(k - 1) + fib(k - 2); };
    Node *root = nullptr;
    for (int x : v) root = insert(root, x);
    int bits = 0;
    for (int m = n; m; m &= m - 1) bits++;
    int flipped = n ^ 1, x1 = 5, x2 = 7;
    x1 ^= x2; x2 ^= x1; x1 ^= x2;
    int total = 0, x = n;
    while (x > 0) { total += x % 10; x /= 10; }
    do { int next; if (!(cin >> next)) break; total += next; } while (true);
    string text;
    stringstream in("a b c");
    while (in >> text) total++;
    for (;;) { if (total-- <= 0) break; }
    vector<Point> points = {{1, 2}, {0, 5}};
    sort(points.begin(), points.end());
    int unused = 0;
    if ((unused = lis(v)) > 2) cout << unused;
    int k = 0;
    while (k < n && v[k] != target) k++;
    cout << at << l << p << smallest << ok << fib(5) << height(root) << bits << flipped << x1 << x2 << total << sign(-3) << daysIn(2) << isEven(4) << points[0].x << biggest(2, 3) << accumulate(v.begin(), v.end(), 0LL) << k << prefix[n] << endl;
}
