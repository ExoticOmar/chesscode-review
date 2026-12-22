/** The placeholders of printf, scanf and String.format, such as %d and %.2f. */

const MARK = /%[-+ 0#,(]*\d*(?:\.\d+)?((?:ll|l|hh|h|z|I64)?[a-zA-Z])|%%/g;

/** The kind of each placeholder, such as d, lld or f. Nothing if one of them is unusual. */
export function readMarks(format: string): string[] | undefined {
  const kinds = [...format.matchAll(MARK)].flatMap((match) => match[1] ?? []);
  const count = format.replace(/%%/g, "").match(/%[^%"]/g)?.length ?? 0;
  return kinds.length === count ? kinds : undefined;
}

/** The same format with another kind for one placeholder: %.2d becomes %.2f. */
export function changeMark(format: string, index: number, kind: string): string {
  let at = 0;
  return format.replace(MARK, (whole, old?: string) => (old && at++ === index ? whole.slice(0, -old.length) + kind : whole));
}
