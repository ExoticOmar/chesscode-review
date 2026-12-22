# Price Limits: a shop has n items and q customers.
# For each limit x, print how many items cost at most x,
# and the total cost of those items.
# n, q <= 200000, price <= 1e9
# Input: "n q" on one line, the prices on the next, then one x per line.
import sys
from bisect import bisect_right
from itertools import accumulate

input = sys.stdin.readline

def main():
    n, q = int(input()), int(input())
    price = sorted(map(int, input().split()))
    prefix = list(accumulate(price, initial=0))

    out = []
    for _ in range(q):
        x = int(input())
        cnt = sum(p <= x for p in price)
        out.append(f"{cnt} {prefix[cnt]}")
    print("\n".join(out))

main()
