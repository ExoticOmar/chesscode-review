import { getEdits, toHunk } from "../../../shared/edits";
import type { LineEvaluation } from "../../../shared/schema";

interface Props {
  /** All lines of the current code. */
  lines: string[];
  evaluation: LineEvaluation;
  onApply: () => void;
  /** Opens the full diff in the editor. */
  onPreview: () => void;
}

/** Why a problem matters, what the correct code does, and the exact change if it is certain. */
export function SuggestedFix({ lines, evaluation, onApply, onPreview }: Props) {
  const { explanation, complexityImpact, lineNumber } = evaluation;
  const hunks = getEdits(evaluation).map((edit) => toHunk(lines, edit));

  return (
    <section className="suggested-fix" aria-label={`Fix for line ${lineNumber}`}>
      {explanation && (
        <>
          <h3>Why it matters</h3>
          <p>{explanation.why}</p>
          <h3>Suggested Fix</h3>
          <p>{explanation.fix}</p>
        </>
      )}
      {hunks.map(({ startLine, removed, added }) => (
        <div key={startLine}>
          {startLine !== lineNumber && <p className="note">Line {startLine}</p>}
          <pre>
            {removed.map((line, i) => (
              <del key={i}>{line}</del>
            ))}
            {added.map((line, i) => (
              <ins key={i}>{line}</ins>
            ))}
          </pre>
        </div>
      ))}
      {complexityImpact && <p>{complexityImpact}</p>}
      {hunks.length > 0 && (
        <footer>
          <button onClick={onApply}>Apply Suggested Fix</button>
          <button className="quiet" onClick={onPreview}>
            Preview Fix
          </button>
        </footer>
      )}
    </section>
  );
}
