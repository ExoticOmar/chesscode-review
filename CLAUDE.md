# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

ChessCode Review is a VS Code extension that rates lines of C++, Java and Python like moves in a chess game review, and suggests fixes. It has no server, login, database or required API key, and the local checks must keep working offline.

## Commands

Needs Node 22 or newer.

```sh
npm ci
npm run build                                    # type check (tsc --noEmit), then bundle into dist/
npm test                                         # all tests
npx vitest run tests/card.test.ts                # one file
npx vitest run tests/card.test.ts -t "Windows"   # tests whose name matches
npx tsc --noEmit                                 # types only
npm run package                                  # build and create the .vsix
```

There is no linter. F5 in VS Code opens an Extension Development Host on `tests/fixtures`. `DEVELOPING.md` lists what `PriceLimits.cpp` should show there, and has a map of the files.

The tests run outside VS Code. They load the grammars from `node_modules`, so they don't need a build. Code that imports `vscode` can only be tested with a mock, as in `tests/card.test.ts`, so check changes to hovers, commands, decorations or the sidebar in a real editor window too.

## Architecture

**One contract.** `shared/schema.ts` defines `SubmissionReview` and `LineEvaluation` with zod, and the TypeScript types come from it. Local checks, compiler errors and AI reviews all produce this shape. The order of `RATING_SYMBOLS` (worst to best) matters, because it decides which finding wins on a line. A line has at most one rating, and Bug, Warning and Slow must have an explanation. Those symbols are part of the data format; the badges themselves are drawn from `shared/ratingIcons.ts`.

**State.** `src/reviews.ts` holds the current review of each file, and everything on screen is drawn from it through `onDidChange`. `fresh(document)` returns a review only if the code is unchanged, so use it for anything that points at or edits lines. `latest(document)` can be a moment old, and is for the sidebar.

**From code to rating:**
1. `src/engine/checkCode.ts` parses the code with tree-sitter (WebAssembly) and passes over the tree once, running the rules registered for each node type and keeping the worst finding per line.
2. Rules get a `Context`. `Facts` knows values, types and loop ranges without running the code, and answers `undefined` unless it is sure. `Workload` exists only if a comment gives the problem's limits (`limits.ts`), and estimates the steps of loops from them.
3. A Slow finding can carry `work`. With known limits, `checkCode` then drops it if it is fast enough, so rules don't compare with the limits themselves.
4. `shared/mergeReviews.ts` combines local, compiler and AI results. `carryOver` moves an older AI review onto edited code. `shared/scoring.ts` works out the Eval Bar, which local checks alone never take above +5.

**Fixes.** Every way to apply a fix (card, CodeLens, Quick Fix, sidebar, diff preview) runs the `chesscode.applyFix` command in `src/fixes.ts`. Command arguments are only `[uri, lineNumber]`. The edits are looked up in the current review and never taken from the arguments, because any link or extension can start a command. `src/target.ts` checks them.

**AI review.** Off by default, and it runs only when the person asks. Each source in `src/ai/` implements `AskAi`, and `reviewCode.ts` filters its answers: flags without evidence or with low confidence are dropped, and an unsure Bug becomes a Warning. The Claude key lives only in VS Code's SecretStorage.

**Sidebar.** `src/webview/panel.ts` sends the state to a React page in `src/webview/ui/`, which has its own bundle and a strict content security policy. `messages.ts` types both directions.

## Rules for changes

- A false alarm on correct code is worse than a missed mistake. If a rule isn't sure, it returns nothing. The programs in `tests/fixtures/correct/` must stay free of Bug and Warning ratings.
- Add a rule to the file in `src/engine/rules/` that fits its topic. Give it `edits` only if there is a single right fix, built with `editNodes`, `insertAbove` or `insertAtTop` from `rule.ts`. Otherwise `fix` explains what to do.
- Add each new mistake to `tests/fixtures/mistakes/`, after running it for real to see what it does.
- Read a document's text with `codeOf()`, because the engine expects `\n` line ends.
- Keep the code simple, readable and modular, with short comments that say why.

## Pitfalls

- VS Code decodes the arguments of a `command:` link in Markdown once more than those of other commands. Every Windows path is affected (`c%3A` arrives as `c:`), so compare files through `target.ts`.
- `.vscodeignore` leaves everything out and then lists what ships. A new file that users need must be added there.
- The build fails if a bundled package has no license, because `scripts/build.mts` collects them into `dist/THIRD_PARTY_NOTICES.txt`.
- The README is also the Marketplace page. Its images load from this GitHub repository, so it has to stay public and keep its name.

## Releases

Raise `version` with `npm version <x.y.z> --no-git-tag-version`, add it to `CHANGELOG.md`, and run `npm run package`. The owner uploads the `.vsix` by hand with **Update** on the Marketplace's publisher page. A published version can't be replaced, and removing the extension loses its name for good. Never change `name` or `publisher` in `package.json`, because they are the extension's ID and its public link.
