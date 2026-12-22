#include <iostream>
#include <vector>
#include <cmath>
#include <iomanip>
#include <algorithm>
#include <climits>
using namespace std;
const long long MOD = 1e9 + 7;
long long power(long long b, long long e) {
    long long r = 1;
    b %= MOD;
    while (e > 0) {
        if (e & 1) r = r * b % MOD;
        b = b * b % MOD;
        e >>= 1;
    }
    return r;
}
int gcd_(int a, int b) { return b == 0 ? a : gcd_(b, a % b); }
bool isPrime(int n) {
    if (n < 2) return false;
    for (int i = 2; (long long)i * i <= n; i++)
        if (n % i == 0) return false;
    return true;
}
int main() {
    int n;
    cin >> n;
    vector<bool> sieve(n + 1, true);
    vector<int> primes;
    for (int i = 2; i <= n; i++) {
        if (!sieve[i]) continue;
        primes.push_back(i);
        for (long long j = 1LL * i * i; j <= n; j += i) sieve[j] = false;
    }
    int divisors = 0;
    for (int i = 1; i <= n; i++) if (n % i == 0) divisors++;
    long long fact = 1;
    for (int i = 1; i <= n; i++) fact = fact * i % MOD;
    int small = 1;
    for (int i = 2; i <= 10; i++) small *= i;
    int best = INT_MIN, worst = INT_MAX;
    for (size_t i = 0; i + 1 < primes.size(); i++) {
        int gap = primes[i + 1] - primes[i];
        best = max(best, gap);
        worst = min(worst, gap);
    }
    int sum = 0, count = 0;
    for (int p : primes) sum += p, ++count;
    double average = count ? (double)sum / count : 0;
    double other = count == 0 ? 0 : 1.0 * sum / count;
    int half = n / 2, middle = (n + 1) / 2;
    double rounded = half;
    cout << fixed << setprecision(3) << average << ' ' << other << ' ' << rounded << ' ' << middle << endl;
    cout << power(2, n) << ' ' << gcd_(n, 12) << ' ' << isPrime(n) << ' ' << divisors << ' ' << fact << ' ' << small << ' ' << best << worst << endl;
    double lo = 0, hi = n;
    while (hi - lo > 1e-9) {
        double mid = (lo + hi) / 2;
        if (mid * mid < n) lo = mid;
        else hi = mid;
    }
    for (int it = 0; it < 100; it++) {
        double mid = (lo + hi) / 2;
        (mid * mid < n ? lo : hi) = mid;
    }
    cout << lo << '\n';
    return 0;
}
