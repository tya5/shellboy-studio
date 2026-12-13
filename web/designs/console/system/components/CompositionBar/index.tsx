import type { ComponentChildren } from "preact";

export type CompositionPart = "history" | "raw" | "index" | "managed";
const paints: Record<CompositionPart | "overhead", string> = {
  history: "var(--chart-1)", raw: "var(--chart-2)", index: "var(--chart-3)", managed: "var(--fg)",
  overhead: "repeating-linear-gradient(135deg, var(--inset) 0 var(--space-4), var(--muted) var(--space-4) var(--space-8))",
};

/** Decorative geometry; callers provide the readable category labels and amounts. */
export function CompositionBar({ total, parts, subtotal }: { total: number; parts: readonly { key: CompositionPart; value: number }[]; subtotal: number }) {
  const at = (value: number) => `${100 * (value / total)}%`;
  let start = 0;
  return <div class="composition-bar" aria-hidden="true">
    <div class="composition-bar-track" style={{ background: paints.overhead }}><svg width="100%" height="100%">
      {parts.map(part => {
        const x = at(start);
        start += part.value;
        return <rect key={part.key} x={x} width={at(part.value)} height="100%" fill={paints[part.key]} />;
      })}

    </svg></div>
    {subtotal > 0 ? <div class="composition-bar-bracket" style={{ inlineSize: at(subtotal) }} /> : null}
  </div>;
}

export function CompositionKey({ part, label }: { part: CompositionPart | "overhead"; label: string }) {
  return <span class="composition-key" data-part={part}><span class="composition-key-swatch" aria-hidden="true" style={{ background: paints[part] }} />{label}</span>;
}

export function CompositionThresholdFacts({ children }: { children: ComponentChildren }) {
  return <div class="composition-thresholds caption muted">{children}</div>;
}
