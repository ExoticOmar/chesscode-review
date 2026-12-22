import { useEffect, useState } from "react";
import { isFlagged, RATING_LABELS } from "../../../shared/ratings";
import type { FromPanel, PanelState } from "../messages";
import { EvalBar } from "./EvalBar";
import { LineList } from "./LineList";
import { RatingIcon } from "./RatingIcon";

declare function acquireVsCodeApi(): { postMessage: (message: FromPanel) => void };
const vscode = acquireVsCodeApi();

export function App() {
  const [state, setState] = useState<PanelState | null>(null);
  useEffect(() => {
    const receive = (event: MessageEvent<PanelState>) => setState(event.data);
    window.addEventListener("message", receive);
    vscode.postMessage({ type: "ready" });
    return () => window.removeEventListener("message", receive);
  }, []);
  if (!state) return null;

  const { file, isOff, isReviewing } = state;
  const lines = file?.review.lineEvaluations ?? [];

  return (
    <div className="panel">
      <EvalBar value={file?.review.evalBarValue ?? null} />
      <main>
        {file ? (
          <>
            <p className="file-name">{file.name}</p>
            <p className="score">
              <strong>{Math.round(file.review.overallScore)}</strong> / 100
            </p>
            <p>{file.review.summary}</p>
            <ul className="tally" aria-label="Lines per rating">
              {RATING_LABELS.map((label) => (
                <li key={label}>
                  <RatingIcon label={label} />
                  {label} <b>{lines.filter((l) => l.label === label).length}</b>
                </li>
              ))}
            </ul>
            <LineList title="To fix" evaluations={lines.filter(isFlagged)} code={file.code} send={vscode.postMessage} />
            <LineList title="Good lines" evaluations={lines.filter((l) => !isFlagged(l))} code={file.code} send={vscode.postMessage} />
            <p className="note">
              {file.hasAi
                ? "Includes an AI review. The AI can be wrong."
                : "Local checks only. They look for known patterns and can't prove that a solution is correct or fast enough."}
            </p>
          </>
        ) : (
          <p>{isOff ? "ChessCode Review is turned off in Settings." : "Open a C++, Java or Python file to see its ratings."}</p>
        )}
        <footer>
          {file && (
            <button disabled={isReviewing} onClick={() => vscode.postMessage({ type: "deepReview" })}>
              {isReviewing ? "Reviewing…" : "Run AI Deep Review"}
            </button>
          )}
          <button className="quiet" onClick={() => vscode.postMessage({ type: "settings" })}>
            Settings
          </button>
        </footer>
      </main>
    </div>
  );
}
