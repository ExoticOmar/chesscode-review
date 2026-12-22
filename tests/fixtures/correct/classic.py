import sys
import heapq
from collections import defaultdict, deque
from functools import lru_cache
import math

MOD = 10**9 + 7
memo = {}
total_calls = 0


class Node:
    count = 0

    def __init__(self, value, left=None, right=None):
        self.value = value
        self.left = left
        self.right = right
        Node.count += 1

    @staticmethod
    def make():
        return Node(1)

    @property
    def size(self):
        return 1 + (self.left.size if self.left else 0) + (self.right.size if self.right else 0)


def fib(n):
    if n in memo:
        return memo[n]
    memo[n] = n if n < 2 else fib(n - 1) + fib(n - 2)
    return memo[n]


@lru_cache(maxsize=None)
def ways(i, j):
    if i == 0 or j == 0:
        return 1
    return ways(i - 1, j) + ways(i, j - 1)


def tracked():
    global total_calls
    total_calls += 1
    return total_calls


def is_prime(n):
    if n < 2:
        return False
    for i in range(2, int(n**0.5) + 1):
        if n % i == 0:
            return False
    return True


def search(a, target):
    lo, hi = 0, len(a)
    while lo < hi:
        mid = (lo + hi) // 2
        if a[mid] < target:
            lo = mid + 1
        else:
            hi = mid
    return lo


def bubble(a):
    n = len(a)
    for i in range(n):
        for j in range(0, n - i - 1):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
    return a


def dijkstra(graph, start):
    dist = {start: 0}
    heap = [(0, start)]
    while heap:
        d, u = heapq.heappop(heap)
        if d > dist.get(u, math.inf):
            continue
        for v, w in graph[u]:
            if d + w < dist.get(v, math.inf):
                dist[v] = d + w
                heapq.heappush(heap, (dist[v], v))
    return dist


def outer(items):
    result = []

    def visit(i):
        nonlocal best
        if i == len(items):
            best = max(best, sum(result))
            return
        result.append(items[i])
        visit(i + 1)
        result.pop()
        visit(i + 1)

    best = 0
    visit(0)
    return best


def main():
    n = int(input())
    raw = input().split()
    a = [int(x) for x in raw]
    prefix = [0] * (n + 1)
    for i in range(n):
        prefix[i + 1] = prefix[i] + a[i]
    for i in range(1, n):
        if a[i] < a[i - 1]:
            print(i, end=" ")
    for i in range(n - 1, -1, -1):
        if i + 1 < n and a[i] == a[i + 1]:
            print("same")
    dp = [[0] * (n + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        for j in range(1, n + 1):
            dp[i][j] = max(dp[i - 1][j], dp[i][j - 1])
    graph = defaultdict(list)
    graph[1].append((2, 5))
    graph[2].append((1, 5))
    q = deque([1])
    seen = {1}
    while q:
        u = q.popleft()
        for v, _ in graph[u]:
            if v not in seen:
                seen.add(v)
                q.append(v)
    average = prefix[n] / n if n else 0
    evens = [x for x in a if x % 2 == 0]
    text = "n=%d" % n
    name = "x"
    name = name.upper()
    copies = "ab" * 3
    print(f"{average:.2f} {text} {name} {copies}")
    while True:
        try:
            line = input()
        except EOFError:
            break
        if not line:
            continue
        print(line)
    flags = n ^ 1
    first = evens[0] if evens else None
    if first is not None and first > 0:
        print(first)
    print(fib(10), ways(2, 2), tracked(), is_prime(7), search(sorted(a), 3), bubble(a), dijkstra(graph, 1), outer([1, 2]), flags)
    print(Node(1, Node(2)).size, Node.make().value, Node.count, 5 % 3, MOD)
    print(max(a, key=lambda v: (v % 3, v)), {k: v for k, v in zip(a, a)}, file=sys.stderr)


if __name__ == "__main__":
    main()
