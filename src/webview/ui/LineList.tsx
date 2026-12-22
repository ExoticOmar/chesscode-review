import { useState } from "react";
import { isFlagged } from "../../../shared/ratings";
import type { LineEvaluation } from "../../../shared/schema";
import type { FromPanel } from "../messages";
import { RatingIcon } from "./RatingIcon";
import { SuggestedFix } from "./SuggestedFix";

interface Props {
  title: string;
  evaluations: LineEvaluation[];
  code: string;
  send: (message: FromPanel) => void;
}

/** Rated lines. Choosing one shows it in the editor. Show Fix explains a problem and its fix here. */
export function LineList({ title, evaluations, code, send }: Props) {
  const [open, setOpen] = useState<{ line: number; code: string } | null>(null);
  if (evaluations.length === 0) return null;

  return (
    <section>
      <h2>{title}</h2>
      <ul className="lines">
        {evaluations.map((evaluation) => {
          const { lineNumber, label, shortReason } = evaluation;
          // An edit can move other ratings to this line number, so it also closes the fix.
          const isOpen = open?.line === lineNumber && open.code === code;
          const reveal = () => send({ type: "reveal", line: lineNumber });
          return (
            <li key={lineNumber}>
              <button className="line" onClick={reveal}>
                <RatingIcon label={label} />
                <span>
                  <b>
                    {label}, line {lineNumber}
                  </b>
                  <br />
                  {shortReason}
                </span>
              </button>
              {isFlagged(evaluation) && (
                <button
                  className="quiet show-fix"
                  aria-expanded={isOpen}
                  aria-label={`${isOpen ? "Hide" : "Show"} Fix for line ${lineNumber}`}
                  onClick={() => {
                    setOpen(isOpen ? null : { line: lineNumber, code });
                    if (!isOpen) reveal();
                  }}
                >
                  {isOpen ? "Hide Fix" : "Show Fix"}
                </button>
              )}
              {isOpen && (
                <SuggestedFix
                  lines={code.split("\n")}
                  evaluation={evaluation}
                  onApply={() => send({ type: "apply", line: lineNumber })}
                  onPreview={() => send({ type: "preview", line: lineNumber })}
                />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
