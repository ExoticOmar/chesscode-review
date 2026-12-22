# ChessCode Review

Reviews your C++, Java or Python the way a chess player reviews a game: every important line gets
a rating, and every mistake comes with an explanation and, where only one fix is possible, the
corrected code. Made for competitive programming.

It works offline. You need no account and no API key, and your code stays on your computer.

![A C++ file with a Slow and a Warning badge, and the sidebar with the score and the lines to fix](images/overview.png)

## The six ratings

| Badge | Rating | Meaning |
| --- | --- | --- |
| `??` | **Bug** | Wrong answer, crash or code that doesn't compile |
| `?` | **Warning** | Probably a mistake, or wrong for some inputs |
| `?!` | **Slow** | Works, but risks the time limit |
| `✓` | **OK** | A good, normal choice |
| `!` | **Clean** | Well written |
| `♛` | **Optimal** | The best known approach for this step |

Lines without a badge are lines the checks have nothing to say about.

## Get started

1. Open a C++, Java or Python file. Badges appear beside the line numbers as you type.
2. Point at the code of a rated line to see why the rating matters.
3. Click the pawn icon in the Activity Bar to open the sidebar. It shows the **Eval Bar**, a score
   and a list of the lines to fix. The bar runs from -10 to +10, and the worst problem sets how
   high it can go.

## Fix a line

![The rating card on a slow loop, with the reason, the suggested fix and an Apply Fix link](images/rating-card.png)

- Point at the code just right of a badge, or right-click the badge and choose **Show Rating
  Card**. The card shows why the rating matters and what the fix changes. **Show Fix**, above the
  line or in the sidebar, explains the problem too.
- **Apply Fix** in the card changes the code. The Quick Fix menu (Ctrl+. or Cmd+.), the link
  above the line and the sidebar do the same. Ctrl+Z takes the whole fix back.
- **Preview Diff** opens VS Code's diff with your code and the corrected version. The check
  mark at the top right applies it.
- A problem with more than one possible fix gets advice instead of buttons.

## Check your loops against the limits

Write the problem's limits in a comment above your code:

```cpp
// 1 <= n, m <= 2*10^5, 2s
// t <= 10^4, sum of n <= 2*10^5
```

- A loop that needs too many steps gets **Slow**, with the number of steps and the complexity to
  aim for.
- Loops in loops that surely fit get **OK**. Other Slow marks, such as for `endl`, go away when
  your limits are small enough.
- Between the two, ChessCode says nothing, because it depends on what each step does.

Without a time, it uses 1 second. `nums.length <= 10^4` works too. The comment must hold only
limits, and inside a function it also needs a time. The sidebar shows the limits that were read.
The numbers are estimates: your code isn't run. For Python they leave room for PyPy, so slow
loops that only CPython can't manage may get no mark.

## What it can and can't do

| Part | Where it runs | When |
| --- | --- | --- |
| Syntax errors, common mistakes, good patterns | Your computer | As you type or save |
| Real compiler errors | The C++, Java or Python extension, if you have it | When it reports them |
| AI Deep Review | GitHub Copilot, a free model on your computer, or Claude | Only when you ask. Off by default |

ChessCode never compiles or runs your code. The local checks follow simple values, such as
a variable that is always 0, and know about 100 common mistakes.
They can't prove that a solution is correct or fast enough, so on their own they never
take the Eval Bar above +5.

If the C++ extension can't find a header such as `bits/stdc++.h`, its errors are ignored,
because it then reports correct code as wrong.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `chesscode.enable` | `true` | Rate C++, Java and Python files |
| `chesscode.checkOn` | `type` | Check as you `type`, or only when you `save` |
| `chesscode.goodBadges` | `true` | Also show OK, Clean and Optimal badges |
| `chesscode.codeLens` | `true` | Show the fix links above lines |
| `chesscode.ai.enabled` | `false` | Allow AI Deep Review |
| `chesscode.ai.source` | `copilot` | Who does it: `copilot`, `ollama` or `claude` |
| `chesscode.ai.ollamaModel` | empty | The Ollama model. Empty uses one that is installed |
| `chesscode.ai.model` | `claude-sonnet-5-6` | The Claude model, if the source is `claude` |

## Optional AI review

Run **ChessCode: Run AI Deep Review** from the Command Palette, or press the button in the
sidebar. **ChessCode: Choose AI Source** switches between these:

| Source | Cost | Your code goes to |
| --- | --- | --- |
| GitHub Copilot (default) | No key. Uses your plan's monthly AI credits | GitHub |
| Ollama | Free, no account | Nowhere, it stays on your computer |
| Claude | Billed to your own API key | Anthropic |

- **GitHub Copilot:** install the GitHub Copilot Chat extension and sign in with GitHub. The
  first time, VS Code asks if ChessCode may use Copilot. Choose Allow.
- **Ollama:** install it from https://ollama.com and run `ollama pull qwen3:8b` in a terminal
  (a 5 GB download, for a computer with 8 GB of memory or more). Small models miss more and
  can be slow without a graphics card.
- **Claude:** paste a key from https://platform.claude.com. VS Code keeps it in its secret
  storage, not in your settings. **ChessCode: Remove Claude API Key** deletes it.

## Privacy

ChessCode collects no data and sends nothing anywhere on its own. Your code leaves your computer
only if you turn on AI Deep Review, choose GitHub Copilot or Claude, and start a review.

## License

MIT. The packages that ChessCode includes are listed in `THIRD_PARTY_NOTICES.txt`.

ChessCode Review is an independent project. It isn't connected to or endorsed by any chess website.
