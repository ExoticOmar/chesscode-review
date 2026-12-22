# Build, run and test

You need Node 22 or newer and VS Code 1.90 or newer.

## Run it with F5

1. In a terminal in this folder, run `npm install`.
2. Open this folder itself in VS Code: `code .` (or File > Open Folder).
3. Press **F5**. VS Code builds the extension and opens a second window, the Extension
   Development Host, with three sample files.
4. In the second window, open `PriceLimits.cpp`. Six badges appear: OK on lines 9 and
   15, Optimal on 18, Slow on 23 and 25, and Warning on 24.
5. Click the pawn icon in the Activity Bar. The Eval Bar shows -6 and the score is 20.
6. Click **Preview Fix** above line 24. Check the diff, then click the check mark at the
   top right of the editor to apply it. The bar rises to +1.
7. Put the cursor on `endl` and press Ctrl+. (Cmd+. on a Mac), then choose the fix.
8. Delete a semicolon. A Bug badge appears and the bar drops to -10. **Show Fix** in the
   sidebar explains it, and **Apply Suggested Fix** puts the semicolon back.
9. After changing the source, run **Developer: Reload Window** in the second window
   once `npm run build` is done, or stop and press F5 again.

If F5 asks which debugger to use, you opened a parent folder. Open this one.

To see an error in the extension itself, look in the first window's Debug Console.

## Automated tests

`npm test` checks the rules, the suggested fixes, the review format, the scoring and the AI
guardrails. `npm run compile` checks the types and builds `dist/`.

## Make a .vsix

Run `npm run package`. It builds everything and creates `chesscode-review-vscode-<version>.vsix`. To try it,
choose **... > Install from VSIX** in VS Code's Extensions view.

## Publish to the Marketplace

1. Run `npm run package` to create the `.vsix` file.
2. Sign in at https://marketplace.visualstudio.com/manage with the account that owns the
   `OmarMallah` publisher, and upload the file there.

For a later release, raise `version` in `package.json` and add it to `CHANGELOG.md` first.

## Files

```
package.json          Commands, activation events, settings and the sidebar entry
src/extension.ts      Starts everything and connects the parts
src/reviews.ts        Checks open files and keeps their current reviews
src/decorations.ts    The badges in the gutter
src/diagnostics.ts    Reads compiler errors, and fills the Problems list
src/compilerMessages.ts  Explains common compiler errors
src/fixes.ts          Show, preview and apply a suggested fix
src/target.ts         Checks which line a command is about
src/card.ts           The card of a rated line
src/hovers.ts         Opens the card on hover
src/config.ts         Reads the settings
src/engine/           The local checks
  checkCode.ts          Runs the rules on a file and keeps the worst finding per line
  facts.ts, types.ts    What is known without running the code: values, loop ranges, types
  syntax.ts, rule.ts    Helpers for rules
  limits.ts             Reads the problem's limits from comments
  workload.ts           Estimates the steps of loops from those limits
  syntaxErrors.ts       Explains syntax errors, and repairs the ones with a single possible fix
  parser.ts             Loads the C++, Java and Python parsers
  rules/                One file per topic: numbers, arrays, containers, loops, pairs, flow,
                        scope, names, then cpp, java and python, and good for the good patterns
src/ai/               The optional AI review
  deepReview.ts         The command, the questions it asks, and the key
  sources.ts            The list of AI sources
  copilot.ts, ollama.ts, claude.ts   One file per source
  answer.ts             The shape of the answer, and how text is read into it
  reviewCode.ts         Guards against false alarms
src/webview/          The sidebar. panel.ts is the VS Code side, ui/ is the page
shared/               The review format, labels, icons, scoring and edits
scripts/build.mts     Builds dist/
tests/                Automated tests, and the sample files that F5 opens
```

To add a rule, add one entry to the file in `src/engine/rules/` that fits. Every problem needs
`why` (what goes wrong) and `fix` (what the correct code does). Add `edits` only if there is a
single right fix, with `editNodes`, `insertAbove` or `insertAtTop` from `rule.ts`. Then add the
mistake to `tests/fixtures/mistakes/`, after you ran it for real to see what it does. The
programs in `tests/fixtures/correct/` must stay free of problems.
