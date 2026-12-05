import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";

/** Decorative geometry; callers provide the readable category labels and amounts. */
export function CompositionBar({ total, parts, subtotal }: { total: number; parts: readonly number[]; subtotal: number }) {
  const hatch = useId();
  const at = (value: number) => `${100 * (value / total)}%`;
  const fills = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--fg)"];
  let start = 0;
  return <div class="composition-bar" aria-hidden="true">
    <svg class="composition-bar-track" width="100%">
      <defs><pattern id={hatch} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="8" height="8" fill="var(--inset)" /><rect width="4" height="8" fill="var(--muted)" />
      </pattern></defs>
      {parts.map((part, index) => {
        const x = at(start);
        start += part;
        return <rect key={index} x={x} width={at(part)} height="100%" fill={fills[index]} />;
      })}
      <rect x={at(subtotal)} width={at(total - subtotal)} height="100%" fill={`url(#${hatch})`} />
    </svg>
    {subtotal > 0 ? <svg class="composition-bar-bracket" width="100%">
      <line x1="0.5" x2="0.5" y1="0" y2="90%" />
      <line x1={at(subtotal)} x2={at(subtotal)} y1="0" y2="90%" />
      <line x1="0.5" x2={at(subtotal)} y1="90%" y2="90%" />
    </svg> : null}
  </div>;
}

export function CompositionKey({ part, label }: { part: "history" | "raw" | "index" | "managed" | "overhead"; label: string }) {
  return <span class="composition-key" data-part={part}>{label}</span>;
}

export function CompositionThresholdFacts({ children }: { children: ComponentChildren }) {
  return <div class="composition-thresholds caption muted">{children}</div>;
}
