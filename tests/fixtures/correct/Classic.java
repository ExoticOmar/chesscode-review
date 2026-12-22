import java.io.*;
import java.util.*;

class Classic {
    static final int MOD = 1_000_000_007;
    static int[] parent;
    private int size;
    private Node head;

    static class Node { int value; Node next; Node(int value) { this.value = value; } }

    Classic(int size) { this.size = size; }
    int getSize() { return size; }
    void add(int v) { Node n = new Node(v); n.next = head; head = n; size++; }
    int sum() { int s = 0; for (Node n = head; n != null; n = n.next) s += n.value; return s; }

    static int find(int x) { return parent[x] == x ? x : (parent[x] = find(parent[x])); }
    static long power(long b, long e) { long r = 1; while (e > 0) { if ((e & 1) == 1) r = r * b % MOD; b = b * b % MOD; e >>= 1; } return r; }
    static int gcd(int a, int b) { return b == 0 ? a : gcd(b, a % b); }
    static boolean isPalindrome(String s) {
        int i = 0, j = s.length() - 1;
        while (i < j) { if (s.charAt(i++) != s.charAt(j--)) return false; }
        return true;
    }
    static int search(int[] a, int target) {
        int lo = 0, hi = a.length - 1;
        while (lo <= hi) {
            int mid = (lo + hi) >>> 1;
            if (a[mid] == target) return mid;
            if (a[mid] < target) lo = mid + 1;
            else hi = mid - 1;
        }
        return -1;
    }
    static String name(int day) {
        switch (day) {
            case 1:
            case 7:
                return "weekend";
            default:
                throw new IllegalArgumentException("day");
        }
    }
    static int forever(Scanner in) {
        while (true) {
            if (in.hasNextInt()) return in.nextInt();
            in.next();
        }
    }
    public static void main(String[] args) throws IOException {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        StringTokenizer st = new StringTokenizer(br.readLine());
        int n = Integer.parseInt(st.nextToken());
        int[] a = new int[n];
        for (int i = 0; i < n; i++) a[i] = i * 7 % 5;
        long[] prefix = new long[n + 1];
        for (int i = 0; i < n; i++) prefix[i + 1] = prefix[i] + a[i];
        for (int i = 0; i < n - 1; i++) for (int j = 0; j < n - 1 - i; j++) if (a[j] > a[j + 1]) { int t = a[j]; a[j] = a[j + 1]; a[j + 1] = t; }
        parent = new int[n + 1];
        for (int i = 0; i <= n; i++) parent[i] = i;
        Map<Integer, Integer> count = new HashMap<>();
        for (int x : a) count.merge(x, 1, Integer::sum);
        int best = Integer.MIN_VALUE;
        for (Map.Entry<Integer, Integer> e : count.entrySet()) best = Math.max(best, e.getValue());
        double average = n == 0 ? 0 : (double) prefix[n] / n;
        String line, text = "";
        while ((line = br.readLine()) != null && !line.isEmpty()) text = line.trim();
        boolean found;
        if (n > 3) found = true; else found = false;
        List<Integer> list = new ArrayList<>(List.of(1, 2, 3));
        list.removeIf(x -> x % 2 == 0);
        for (Iterator<Integer> it = list.iterator(); it.hasNext();) if (it.next() == 3) it.remove();
        for (int i = 0; i < list.size(); i++) text += list.get(i);
        int[][] grid = new int[3][4];
        for (int i = 0; i < grid.length; i++) for (int j = 0; j < grid[i].length; j++) grid[i][j] = i ^ j;
        int digit = '7' - '0', bits = 0;
        for (int m = n; m != 0; m &= m - 1) bits++;
        float ratio = 0.5f;
        long big = 1L << 40, area = (long) n * n;
        Classic c = new Classic(0);
        c.add(4);
        System.out.printf("%d %.2f %s%n", best, average, text);
        System.out.println(c.sum() + " " + c.getSize() + found + digit + bits + ratio + big + area + find(n) + power(2, n) + gcd(n, 6) + isPalindrome("abba") + search(a, 3) + name(1) + forever(new Scanner("x 5")));
    }
}
