interface Props {
  /** From -10 to +10, or null before the first review. */
  value: number | null;
}

export function EvalBar({ value }: Props) {
  const height = (((value ?? 0) + 10) / 20) * 100;
  const label = value === null ? "" : `${value > 0 ? "+" : ""}${Number(value.toFixed(1))}`;

  return (
    <aside className="eval-bar">
      <span>AC</span>
      <div
        className="eval-track"
        role="meter"
        aria-label="Solution health"
        aria-valuemin={-10}
        aria-valuemax={10}
        aria-valuenow={value ?? 0}
        aria-valuetext={value === null ? "Not reviewed yet" : label}
      >
        <div className="eval-fill" style={{ height: `${height}%` }} />
        {/* The number sits on whichever side is winning, as on a chess board. */}
        <strong className={(value ?? 0) >= 0 ? "ahead" : "behind"}>{label}</strong>
      </div>
      <span>TLE</span>
    </aside>
  );
}
