import type { SubmissionReview } from "../../shared/schema";

/** What the extension and its sidebar say to each other. */

export interface PanelState {
  /** Null when no C++, Java or Python file is open. */
  file: { name: string; code: string; review: SubmissionReview; hasAi: boolean } | null;
  isOff: boolean;
  isReviewing: boolean;
}

export type FromPanel =
  | { type: "ready" }
  | { type: "deepReview" }
  | { type: "settings" }
  | { type: "reveal"; line: number }
  | { type: "preview"; line: number }
  | { type: "apply"; line: number };
