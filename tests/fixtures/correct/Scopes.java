import java.util.*;
import java.util.function.*;
import java.util.stream.*;

class Scopes {
    enum Level { LOW, HIGH }
    record Point(int x, int y) { int dist() { return Math.abs(x) + Math.abs(y); } }
    static class Pair<A, B> { final A first; final B second; Pair(A first, B second) { this.first = first; this.second = second; } }
    private static final Map<String, Integer> prices = new HashMap<>();
    static int counter;
    static { prices.put("tea", 3); prices.put("milk", 2); }
    int[] data = new int[4];
    int used = 0;

    void push(int value) { if (used == data.length) data = Arrays.copyOf(data, used * 2); data[used++] = value; }
    int pop() { return data[--used]; }
    static int sum(int... values) { int total = 0; for (int value : values) total += value; return total; }
    static <T extends Comparable<T>> T biggest(List<T> items) { T best = items.get(0); for (T item : items) if (item.compareTo(best) > 0) best = item; return best; }
    static String describe(Object thing) {
        if (thing instanceof String text) return text.toUpperCase();
        if (!(thing instanceof Integer number)) return "?";
        return "n" + number;
    }
    static int days(Level level) {
        return switch (level) { case LOW -> 1; case HIGH -> { int extra = 2; yield extra * 3; } };
    }
    static int cost(String name) {
        Integer price = prices.get(name);
        if (price == null) throw new NoSuchElementException(name);
        return price;
    }
    static void permute(int[] a, int at, List<String> out) {
        if (at == a.length) { out.add(Arrays.toString(a)); return; }
        for (int i = at; i < a.length; i++) { swap(a, i, at); permute(a, at + 1, out); swap(a, i, at); }
    }
    static void swap(int[] a, int i, int j) { int t = a[i]; a[i] = a[j]; a[j] = t; }
    static int tryParse(String s) { try { return Integer.parseInt(s); } catch (NumberFormatException e) { return -1; } finally { counter++; } }
    static int loopForever(Iterator<Integer> it) { for (;;) { int next = it.next(); if (next > 2) return next; } }
    public static void main(String[] args) {
        Scopes stack = new Scopes();
        for (int i = 0; i < 6; i++) stack.push(i * i);
        int top = stack.pop();
        List<Point> points = new ArrayList<>();
        points.add(new Point(3, 4)); points.add(new Point(1, -1));
        points.sort(Comparator.comparingInt(Point::dist).thenComparing((p, q) -> q.x() - p.x()));
        BiFunction<Integer, Integer, Integer> add = (a, b) -> a + b;
        Supplier<String> greet = () -> { String name = "bo"; return "hi " + name; };
        String joined = points.stream().filter(p -> p.dist() > 1).map(p -> p.x() + "," + p.y()).collect(Collectors.joining(";"));
        int evens = IntStream.range(0, 10).filter(v -> v % 2 == 0).sum();
        search:
        for (int row = 0; row < 3; row++) { for (int col = 0; col < 3; col++) { if (row * col == 2) { counter = row; break search; } if (col > row) continue search; } }
        try (Scanner in = new Scanner("4 5")) { int first = in.nextInt(), second = in.nextInt(); System.out.println(first * second); }
        PriorityQueue<int[]> queue = new PriorityQueue<>((a, b) -> Integer.compare(a[1], b[1]));
        queue.add(new int[]{1, 5}); queue.offer(new int[]{2, 3});
        while (!queue.isEmpty()) { int[] now = queue.poll(); if (now[1] < 5) queue.add(new int[]{now[0], 9}); }
        char[] letters = "hello".toCharArray(); int[] seen = new int[26];
        for (char c : letters) seen[c - 'a']++;
        StringBuilder text = new StringBuilder(); for (int i = letters.length - 1; i >= 0; i--) text.append(letters[i]);
        long product = 1; for (int i = 1; i <= 15; i++) product *= i;
        double average = sum(1, 2, 4) / 3.0; int rounded = (int) Math.round(average); boolean odd = rounded % 2 != 0;
        Runnable task = new Runnable() { int runs = 0; public void run() { runs++; counter += runs; } }; task.run();
        List<String> all = new ArrayList<>(); permute(new int[]{1, 2, 3}, 0, all);
        int[] copy = letters.length > 3 ? new int[]{1, 2} : new int[0];
        for (int i = 0; i < copy.length - 1; i++) if (copy[i] < copy[i + 1]) counter++;
        Pair<String, Integer> pair = new Pair<>("k", 1);
        String s1 = "a", s2 = null; if (s2 == null || s2.isEmpty()) s2 = s1;
        int lo = 0, hi = 9; while (lo < hi) { int mid = lo + (hi - lo + 1) / 2; if (mid * mid <= 30) lo = mid; else hi = mid - 1; }
        System.out.println(top + joined + add.apply(1, 2) + greet.get() + evens + counter + text + product + rounded + odd + all.size() + pair.first + pair.second + s2.equals("a") + lo + biggest(List.of(3, 8)) + describe("x") + describe(3) + days(Level.HIGH) + cost("tea") + tryParse("z") + loopForever(List.of(1, 5).iterator()) + seen[0]);
    }
}
