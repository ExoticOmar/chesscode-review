#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <functional>
#include <iostream>
#include <map>
#include <memory>
#include <numeric>
#include <optional>
#include <set>
#include <string>
#include <tuple>
#include <unordered_map>
#include <vector>
using namespace std;

enum Color { red, green, blue };
enum class Mode { fast, slow };
typedef pair<int, int> pii;
int globalCount;
static int cache_[50];
double shared_ = 1.5, ratio_{0.25};
const string letters = "abc";

template <class T, int size>
struct Ring {
    T data[size];
    int head = 0, count_ = 0;
    static int made;
    Ring() : head(0), count_(0) { made++; }
    void push(const T &item) { data[(head + count_) % size] = item; count_++; }
    T &operator[](int index) { return data[(head + index) % size]; }
};
template <class T, int size> int Ring<T, size>::made = 0;

class Account {
    double balance;
    vector<string> log;

public:
    explicit Account(double start) : balance(start) {}
    bool take(double amount) {
        if (amount > balance) return false;
        balance -= amount;
        log.push_back("take");
        return true;
    }
    double left() const { return balance; }
    size_t entries() const { return log.size(); }
};

int apply(int (*fn)(int), int value) { return fn(value); }
int twice(int v) { return v * 2; }
auto divide(int a, int b) -> optional<int> { if (b == 0) return nullopt; return a / b; }
void split(int total, int &half, int &rest) { half = total / 2; rest = total - half; }
int firstNegative(const vector<int> &v) {
    for (size_t i = 0; i < v.size(); i++) {
        if (v[i] < 0) return i;
    }
    return -1;
}
int collatz(long long n) { int steps = 0; while (n != 1) { n = n % 2 ? 3 * n + 1 : n / 2; ++steps; } return steps; }
int cached(int n) { if (n < 2) return n; int &slot = cache_[n]; if (slot) return slot; return slot = cached(n - 1) + cached(n - 2); }

int main() {
    map<string, vector<int>> groups;
    groups["a"].push_back(3);
    for (const auto &[key, list] : groups) cout << key << list.size();
    for (auto &entry : groups) for (int &item : entry.second) item *= 2;
    int half, rest;
    split(7, half, rest);
    auto [low, high] = minmax({3, 1, 2});
    tuple<int, string> pairUp{1, "x"};
    int number; string word;
    tie(number, word) = pairUp;
    int offset = 10;
    auto add = [offset, scale = 2](int v) { return v * scale + offset; };
    function<void(int)> walk = [&](int depth) { if (depth == 0) return; globalCount++; walk(depth - 1); };
    walk(3);
    if (auto found = groups.find("a"); found != groups.end()) cout << found->second[0];
    if (int left = 5, right = 6; left < right) cout << left; else cout << right;
    Color color = green;
    switch (color) {
        case red: { int inside = 1; cout << inside; break; }
        case green:
        case blue: cout << "cool"; break;
    }
    Mode mode = Mode::fast;
    switch (mode) { case Mode::fast: cout << 1; break; case Mode::slow: cout << 2; break; }
    try { if (rest > 100) throw runtime_error("big"); } catch (const exception &problem) { cout << problem.what(); }
    unique_ptr<Account> account = make_unique<Account>(50);
    account->take(20.5);
    Account *raw = account.get();
    Account *none = nullptr;
    if (none != nullptr) cout << none->left();
    none = raw;
    cout << none->left() << raw->entries();
    Ring<int, 4> ring;
    for (int i = 0; i < 6; i++) ring.push(i);
    array<int, 3> fixedSize = {1, 2, 3};
    int total = accumulate(fixedSize.begin(), fixedSize.end(), 0);
    int matrix[2][3] = {{1, 2, 3}, {4, 5, 6}};
    for (int r = 0; r < 2; r++) { for (int c = 0; c < 3; c++) total += matrix[r][c]; }
    for (int i = 0, j = 5; i < j; i++, j--) total += i * j;
    vector<vector<char>> board(3, vector<char>(3, '.'));
    for (auto &row : board) for (char &cell : row) if (cell == '.') cell = '#';
    vector<int> order(5);
    iota(order.begin(), order.end(), 0);
    sort(order.begin(), order.end(), [&](int a, int b) { return a % 3 != b % 3 ? a % 3 < b % 3 : a < b; });
    sort(order.rbegin(), order.rend());
    order.erase(remove_if(order.begin(), order.end(), [](int v) { return v % 2 == 0; }), order.end());
    int x;
    while (scanf("%d", &x) == 1 && x != 0) total += x;
    char line[20];
    snprintf(line, sizeof(line), "%d-%.2f", total, shared_ * ratio_);
    double root = sqrt(2.0), area = M_PI * root * root;
    bool isClose = fabs(root * root - 2.0) < 1e-9;
    int digits[10] = {}, best = 0;
    for (char ch : letters) digits[ch - 'a']++;
    for (int i = 1; i < 10; i++) if (digits[i] > digits[best]) best = i;
    int a = 5, b = 9, temp = a; a = b; b = temp;
    long long wide = 1LL << 40; unsigned int mask = 1u << 31;
    const char *names[] = {"zero", "one"};
    int guess = 0; bool done = false;
    while (!done) { guess++; if (guess * guess > 50) done = true; }
    outer:
    for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) if (i * j == 2) goto finish;
    if (total < 0) goto outer;
finish:
    cout << line << area << isClose << best << a << b << wide << mask << names[1] << guess << low << high << number << word << add(1) << apply(twice, 4) << divide(6, 4).value_or(0) << half << firstNegative(order) << collatz(6) << cached(20) << ring[0] << Ring<int, 4>::made << endl;
}
