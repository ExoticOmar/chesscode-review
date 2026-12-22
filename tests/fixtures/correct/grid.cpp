#include <iostream>
#include <queue>
#include <string>
#include <cstring>
#include <cstdio>
#include <vector>
#include <set>
#include <map>
using namespace std;
int dx[] = {0, 0, 1, -1}, dy[4] = {1, -1, 0, 0};
int memo[105][105];
char g[105][105];
bool seen[105][105];
int h, w;
void dfs(int x, int y) {
    if (x < 0 || y < 0 || x >= h || y >= w) return;
    if (seen[x][y] || g[x][y] == '#') return;
    seen[x][y] = true;
    for (int d = 0; d < 4; d++) dfs(x + dx[d], y + dy[d]);
}
int paths(int x, int y) {
    if (x == h - 1 && y == w - 1) return 1;
    if (x >= h || y >= w) return 0;
    int &r = memo[x][y];
    if (r != -1) return r;
    r = 0;
    r += paths(x + 1, y);
    r += paths(x, y + 1);
    return r;
}
int main() {
    memset(memo, -1, sizeof memo);
    if (scanf("%d %d", &h, &w) != 2) return 0;
    for (int i = 0; i < h; i++) scanf("%s", g[i]);
    int islands = 0;
    for (int i = 0; i < h; i++)
        for (int j = 0; j < w; j++)
            if (!seen[i][j] && g[i][j] != '#') {
                dfs(i, j);
                islands++;
            }
    queue<pair<int, int>> q;
    vector<vector<int>> dist(h, vector<int>(w, -1));
    q.push({0, 0});
    dist[0][0] = 0;
    while (!q.empty()) {
        int x = q.front().first, y = q.front().second;
        q.pop();
        for (int d = 0; d < 4; d++) {
            int nx = x + dx[d], ny = y + dy[d];
            if (nx < 0 || ny < 0 || nx >= h || ny >= w || dist[nx][ny] != -1 || g[nx][ny] == '#') continue;
            dist[nx][ny] = dist[x][y] + 1;
            q.push({nx, ny});
        }
    }
    set<int> kept = {1, 2, 3};
    for (auto it = kept.begin(); it != kept.end();) {
        if (*it % 2 == 0) it = kept.erase(it);
        else ++it;
    }
    map<string, int> count;
    for (char c : string("hello")) count[string(1, c)]++;
    printf("%d %d %d %d\n", islands, paths(0, 0), dist[h - 1][w - 1], (int)kept.size());
}
