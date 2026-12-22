import { describe, expect, it } from "vitest";
import { RATING_ICONS, ratingIconUrl, ratingSvg } from "../shared/ratingIcons";
import { RATING_CSS_VARS, RATING_LABELS } from "../shared/ratings";

describe("rating icons", () => {
  it.each([
    ["Bug", "#c2255c"],
    ["Warning", "#d9480f"],
    ["Slow", "#94700a"],
    ["OK", "#5c6f87"],
    ["Clean", "#1c74d4"],
    ["Optimal", "#6741d9"],
  ] as const)("draws %s on a %s badge", (label, color) => {
    expect(RATING_ICONS[label].color).toBe(color);
    expect(ratingSvg(label)).toContain(`rx="6.5" fill="${color}"`);
  });

  it("gives every rating a different mark", () => {
    expect(new Set(RATING_LABELS.map((l) => RATING_ICONS[l].mark)).size).toBe(6);
  });

  it.each(RATING_LABELS)("makes a %s image URL that is safe in CSS and Markdown", (label) => {
    expect(ratingIconUrl(label)).toMatch(/^data:image\/svg\+xml,[^()'"\s]+$/);
    expect(RATING_CSS_VARS[`--${label.toLowerCase()}-icon`]).toContain(ratingIconUrl(label));
  });
});
