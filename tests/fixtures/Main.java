// Price Limits: a shop has n items and q customers.
// For each limit x, print how many items cost at most x,
// and the total cost of those items.
// n, q <= 200000, price <= 1e9
import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        StreamTokenizer in = new StreamTokenizer(new BufferedReader(new InputStreamReader(System.in)));
        PrintWriter out = new PrintWriter(new BufferedWriter(new OutputStreamWriter(System.out)));

        in.nextToken();
        int n = (int) in.nval;
        in.nextToken();
        int q = (int) in.nval;

        int[] price = new int[n];
        for (int i = 0; i < n; i++) {
            in.nextToken();
            price[i] = (int) in.nval;
        }

        Arrays.sort(price);

        long[] prefix = new long[n + 1];
        for (int i = 0; i < n; i++) prefix[i + 1] = prefix[i] + price[i];

        while (q-- > 0) {
            in.nextToken();
            int x = (int) in.nval;
            int cnt = (int) Arrays.stream(price).filter(p -> p <= x).count();
            int cost = prefix[cnt];
            out.println(cnt + " " + cost);
        }
        out.flush();
    }
}
