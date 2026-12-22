import { ratingSvg } from "../../../shared/ratingIcons";
import type { RatingLabel } from "../../../shared/schema";

/** Rating badge. Decorative: always show the label beside it. */
export function RatingIcon({ label, size = 18 }: { label: RatingLabel; size?: number }) {
  return (
    <span
      className="rating-icon"
      aria-hidden="true"
      // Safe: the SVG is built only from our own constants.
      dangerouslySetInnerHTML={{ __html: ratingSvg(label, size) }}
    />
  );
}
