import type { RatingLabel } from "./schema";

/*
 * The badge artwork, kept as SVG text because it is used in two ways:
 * React draws it directly, and Monaco needs it as an image URL.
 * Marks are drawn shapes, not letters, so they look the same in every font.
 */

const question = '<path d="M8.6 9.3a3.4 3.4 0 1 1 5 3c-1.1.6-1.6 1.2-1.6 2.3"/><path d="M12 18v.01"/>';
const exclamation = '<path d="M12 6v8.2"/><path d="M12 18v.01"/>';

/** Two marks side by side, each made narrower to fit the badge. */
const pair = (left: string, right: string) =>
  `<g transform="translate(-1.9 2.4) scale(.8)">${left}</g>` +
  `<g transform="translate(6.7 2.4) scale(.8)">${right}</g>`;

interface Icon {
  /** Badge color. Also used for the label text and the line tint. */
  color: string;
  mark: string;
  markColor: string;
}

const WHITE = "#ffffff";

export const RATING_ICONS: Record<RatingLabel, Icon> = {
  Bug: { color: "#c2255c", markColor: WHITE, mark: pair(question, question) },
  Warning: { color: "#d9480f", markColor: WHITE, mark: question },
  Slow: { color: "#94700a", markColor: WHITE, mark: pair(question, exclamation) },
  OK: { color: "#5c6f87", markColor: WHITE, mark: '<path d="m7 12.6 3.4 3.4L17.2 8.8"/>' },
  Clean: { color: "#1c74d4", markColor: WHITE, mark: exclamation },
  Optimal: {
    color: "#6741d9",
    markColor: WHITE,
    // A crown
    mark: '<path fill="currentColor" stroke-width="1.6" d="M5.6 8.2 9 11.4l3-5.2 3 5.2 3.4-3.2-1.3 7.6H6.9z"/><path stroke-width="2" d="M7 18.7h10"/>',
  },
};

/** A complete SVG for one rating. */
export function ratingSvg(label: RatingLabel, size = 18): string {
  const { color, mark, markColor } = RATING_ICONS[label];
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">` +
    `<rect width="24" height="24" rx="6.5" fill="${color}"/>` +
    `<g fill="none" color="${markColor}" stroke="${markColor}" stroke-width="2.7" ` +
    `stroke-linecap="round" stroke-linejoin="round">${mark}</g></svg>`
  );
}

/** The same SVG as an image URL, for CSS and Monaco's tooltips. */
export function ratingIconUrl(label: RatingLabel): string {
  // encodeURIComponent leaves ( ) and ' alone, but they would end a CSS or Markdown URL.
  const encoded = encodeURIComponent(ratingSvg(label)).replace(
    /[()']/g,
    (c) => `%${c.charCodeAt(0).toString(16)}`,
  );
  return `data:image/svg+xml,${encoded}`;
}
