import { ratingIconUrl, RATING_ICONS } from "./ratingIcons";
import { RATING_SYMBOLS, type LineEvaluation, type RatingLabel } from "./schema";

/** Rating names from worst to best. */
export const RATING_LABELS = Object.keys(RATING_SYMBOLS) as RatingLabel[];

/** Colors and icons for styles.css, as --bug, --bug-icon and so on. */
export const RATING_CSS_VARS = Object.fromEntries(
  RATING_LABELS.flatMap((label) => [
    [`--${label.toLowerCase()}`, RATING_ICONS[label].color],
    [`--${label.toLowerCase()}-icon`, `url("${ratingIconUrl(label)}")`],
  ]),
);

/** Flagged ratings are the ones the user should act on. */
export function isFlagged({ label }: Pick<LineEvaluation, "label">): boolean {
  return label === "Bug" || label === "Warning" || label === "Slow";
}
