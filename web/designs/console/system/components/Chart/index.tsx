import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { niceMax } from "../../../../../ui-core/src";
import { CompactValue } from "../CompactValue";
import { Disclosure } from "../Disclosure";
import { DataTable } from "../DataTable";

export interface ChartSeries {
  id: string;
  label: string;
  /** A validated chart hue, or `neutral` for a single series with no identity to carry. */
  tone: "1" | "2" | "3" | "neutral";
}

export interface ChartPoint {
  key: string;
  /** Exact category label, when the identity key is not the displayed interval. */
  detail?: string;
  /** Short label for the axis. */
  label: string;
  /** Absent means the owner reported nothing: nothing is drawn, and it is not zero. */
  values: Record<string, number | undefined>;
  /** Shown with the value, e.g. that some records had no value. */
  note?: string | undefined;
}

const HEIGHT = 168;
const AXIS_BOTTOM = 22;
const AXIS_GAP = 6;
const LABEL_INSET = 4;
const FALLBACK_GLYPH_WIDTH = 16;
const END_ROOM = 8;
const MAX_BAR = 24;
const GAP = 2;
const RADIUS = 4;
const LABEL_MIN = 44;
const MIN_SEGMENT = 2;
const TIP_WIDTH = 220;
const TIP_GAP = 8;

function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth > 0) setWidth(el.clientWidth);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Rounded at the data end, square at the baseline. */
const column = (x: number, y: number, w: number, h: number, round: boolean): string => {
  const r = round ? Math.min(RADIUS, w / 2, h) : 0;
  return `M${x} ${y + h}V${y + r}${r ? `Q${x} ${y} ${x + r} ${y}` : ""}H${x + w - r}${r ? `Q${x + w} ${y} ${x + w} ${y + r}` : ""}V${y + h}Z`;
};

export function Chart({
  kind,
  title,
  sub,
  source,
  series,
  points,
  format,
  exactFormat,
  floorMax,
  whole,
  ariaSummary,
  tableLabel,
  categoryLabel,
  noData,
  extra,
  selection,
  reference,
}: {
  kind: "columns" | "line";
  title: string;
  sub?: ComponentChildren;
  source?: ComponentChildren;
  series: ChartSeries[];
  points: ChartPoint[];
  format: (n: number) => string;
  /** Exact values in the existing data table; plot labels stay compact. */
  exactFormat?: (n: number) => string;
  /** The axis reaches at least this, e.g. 1 for a rate. */
  floorMax?: number;
  /** Counts: no tick between whole numbers. */
  whole?: boolean;
  ariaSummary: string;
  tableLabel: string;
  categoryLabel: string;
  noData: string;
  extra?: ComponentChildren;
  selection?: { key: string | undefined; select: (key: string) => void };
  /** A comparable reference on the same column scale, aligned by the current point keys. */
  reference?: { label: string; currentLabel: string; values: ReadonlyMap<string, number>; details: ReadonlyMap<string, string>; differenceLabel: string; differences: ReadonlyMap<string, string> };
}) {
  const [ref, width] = useWidth(560);
  const [active, setActive] = useState<number | undefined>(undefined);
  const [measured, setMeasured] = useState<{ key: string; width: number } | undefined>();
  const total = (p: ChartPoint): number => series.reduce((sum, s) => sum + (p.values[s.id] ?? 0), 0);
  const comparison = kind === "columns" ? reference : undefined;
  const hasData = points.some((p) => comparison?.values.has(p.key) || series.some((s) => p.values[s.id] !== undefined));
  const peak = Math.max(0, ...points.map(p => Math.max(total(p), comparison?.values.get(p.key) ?? 0)));
  const max = Math.max(niceMax(peak), floorMax ?? 0);
  const ticks = [0, max / 2, max].filter((v) => !whole || Number.isInteger(v));
  const tickLabels = ticks.map(format);
  const tickKey = JSON.stringify(tickLabels);
  const fallbackWidth = Math.max(0, ...tickLabels.map((label) => Array.from(label).length * FALLBACK_GLYPH_WIDTH));
  const axisLeft = (measured?.key === tickKey ? measured.width : fallbackWidth) + AXIS_GAP + LABEL_INSET;
  useEffect(() => {
    const el = ref.current;
    if (!el || !hasData) return;
    let cancelled = false;
    const measure = () => {
      const labels = el.querySelectorAll<SVGTextElement>(".chart-y-tick");
      if (!labels.length || typeof labels[0]?.getComputedTextLength !== "function") return;
      const lengths = Array.from(labels, (label) => label.getComputedTextLength());
      if (!cancelled && lengths.every(Number.isFinite) && Math.max(...lengths) > 0) setMeasured({ key: tickKey, width: Math.ceil(Math.max(...lengths)) });
    };
    measure();
    if (document.fonts) void document.fonts.ready.then(measure);
    return () => { cancelled = true; };
  }, [tickKey, hasData, ref]);
  const plotH = HEIGHT - AXIS_BOTTOM - END_ROOM;
  const plotW = Math.max(1, width - axisLeft - END_ROOM);
  const band = plotW / Math.max(points.length, 1);
  const y = (v: number) => END_ROOM + plotH - (v / max) * plotH;
  const x = (i: number) => axisLeft + band * i;
  const outerW = Math.min(MAX_BAR, Math.max(2, band - GAP));
  const barW = comparison ? outerW * 0.65 : outerW;
  const every = Math.max(1, Math.ceil(LABEL_MIN / band));
  const lastIndex = points.length - 1;
  const showLabel = (i: number) => (lastIndex - i) % every === 0;
  const current = !selection && active !== undefined ? points[active] : undefined;
  const selected = selection ? points.findIndex(p => p.key === selection.key) : active;
  // Beside the hovered column, so it never hides the mark it describes.
  const tipLeft = active === undefined ? 0 : x(active) + band + TIP_GAP + TIP_WIDTH <= width ? x(active) + band + TIP_GAP : Math.max(0, x(active) - TIP_GAP - TIP_WIDTH);

  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const step = e.key === "ArrowRight" ? 1 : -1;
      setActive(Math.min(lastIndex, Math.max(0, (active ?? (step > 0 ? -1 : lastIndex + 1)) + step)));
    } else if (e.key === "Escape") setActive(undefined);
  };

  const line = (s: ChartSeries) => {
    const segments: string[] = [];
    let open = false;
    let d = "";
    points.forEach((p, i) => {
      const v = p.values[s.id];
      if (v === undefined) {
        if (d) segments.push(d);
        d = "";
        open = false;
        return;
      }
      d += `${open ? "L" : "M"}${x(i) + band / 2} ${y(v)}`;
      open = true;
    });
    if (d) segments.push(d);
    return segments;
  };

  return (
    <figure role="figure" aria-label={title} class="chart-figure">
      <figcaption class="chart-head">
        <h3>{title}</h3>
        {sub ? <div class="muted caption">{sub}</div> : null}
      </figcaption>
      {series.length > 1 || comparison ? (
        <ul class="chart-legend">
          {series.map((s) => (
            <li key={s.id}>
              <span class={`swatch t${s.tone}`} aria-hidden="true" />
              {comparison && series.length === 1 ? comparison.currentLabel : s.label}
            </li>
          ))}
          {comparison ? <li><span class="swatch chart-reference-key" aria-hidden="true" />{comparison.label}</li> : null}
        </ul>
      ) : null}
      <div class="chart-plot" ref={ref}>
        {hasData ? (
          <svg
            class="chart-svg"
            role="img"
            aria-label={ariaSummary}
            width={width}
            height={HEIGHT}
            viewBox={`0 0 ${width} ${HEIGHT}`}
            tabIndex={selection ? undefined : 0}
            onKeyDown={key}
            onBlur={() => setActive(undefined)}
            onPointerLeave={() => setActive(undefined)}
          >
            {ticks.map((v, i) => (
              <g key={v}>
                <line class={v === 0 ? "axis" : "grid"} x1={axisLeft} x2={width - END_ROOM} y1={y(v)} y2={y(v)} />
                <text class="tick chart-y-tick" x={axisLeft - AXIS_GAP} y={y(v) + 4} text-anchor="end">{tickLabels[i]}</text>
              </g>
            ))}
            {points.map((p, i) => (showLabel(i) ? <text key={p.key} class="tick" x={x(i) + band / 2} y={HEIGHT - 6} text-anchor="middle">{p.label}</text> : null))}
            {selected !== undefined && selected >= 0 ? <rect class="chart-band" x={x(selected)} y={END_ROOM} width={band} height={plotH} /> : null}
            {comparison ? points.map((p, i) => {
              const value = comparison.values.get(p.key);
              return value !== undefined && value > 0 ? <path key={p.key} class="chart-reference"
                d={column(x(i) + (band - outerW) / 2, y(value), outerW, y(0) - y(value), true)} /> : null;
            }) : null}
            {kind === "columns"
              ? points.map((p, i) => {
                  let cursor = y(0);
                  const present = series.filter((s) => (p.values[s.id] ?? 0) > 0);
                  return (
                    <g key={p.key}>
                      {present.map((s, n) => {
                        const natural = ((p.values[s.id] as number) / max) * plotH;
                        const gap = n > 0 ? GAP : 0;
                        const h = Math.max(MIN_SEGMENT, natural - gap);
                        const top = cursor - gap - h;
                        cursor = Math.min(cursor - natural, top);
                        return <path key={s.id} class={`chart-fill t${s.tone}`} d={column(x(i) + (band - barW) / 2, top, barW, h, n === present.length - 1)} />;
                      })}
                    </g>
                  );
                })
              : series.map((s) => (
                  <g key={s.id}>
                    {line(s).map((d) => (
                      <path key={d} class={`chart-stroke t${s.tone}`} d={d} />
                    ))}
                    {points.map((p, i) => {
                      const v = p.values[s.id];
                      if (v === undefined) return null;
                      const isolated = points[i - 1]?.values[s.id] === undefined && points[i + 1]?.values[s.id] === undefined;
                      return i === active || isolated || i === lastIndex ? <circle key={p.key} class={`dot t${s.tone}`} cx={x(i) + band / 2} cy={y(v)} r={4} /> : null;
                    })}
                  </g>
                ))}
            {points.map((p, i) => (
              <rect key={p.key} class="chart-hit" x={x(i)} y={0} width={band} height={HEIGHT} onPointerEnter={selection ? undefined : () => setActive(i)} onPointerMove={selection ? undefined : () => setActive(i)} onPointerDown={selection ? undefined : () => setActive(i)} onClick={selection ? () => selection.select(p.key) : undefined} />
            ))}
          </svg>
        ) : (
          <div class="chart-empty muted">{noData}</div>
        )}
        {current ? (
          <div class="chart-tip" role="status" style={{ left: `${tipLeft}px`, width: `${TIP_WIDTH}px` }}>
            <div class="tip-head">{current.key}</div>
            {series.map((s) => {
              const v = current.values[s.id];
              const exact = v === undefined ? undefined : exactFormat?.(v);
              return (
                <div class="tip-row" key={s.id}>
                  <span class={`tip-key t${s.tone}`} aria-hidden="true" />
                  <b>{v === undefined ? noData : exact === undefined ? format(v) : <CompactValue exact={exact} compact={format(v)} />}</b>
                  <span>{s.label}</span>
                </div>
              );
            })}
            {current.note ? <div class="tip-note">{current.note}</div> : null}
          </div>
        ) : null}
      </div>
      {extra}
      <Disclosure class="chart-table" touchTarget>
        <summary>{tableLabel}</summary>
        <DataTable
          flat
          caption={title}
          columns={[{ label: categoryLabel }, ...series.map((s) => ({ label: comparison && series.length === 1 ? comparison.currentLabel : s.label, numeric: true })),
            ...(comparison ? [{ label: comparison.label, numeric: true }, { label: comparison.differenceLabel, numeric: true }] : [])]}
          rows={points.map((p) => ({
            key: p.key,
            cells: [
              <>
                {p.detail ?? p.key}
                {p.note ? <div class="muted caption">{p.note}</div> : null}
              </>,
              ...series.map((s) => {
                const v = p.values[s.id];
                if (v === undefined) return <span class="muted">{noData}</span>;
                const exact = exactFormat?.(v);
                return exact === undefined ? format(v) : <CompactValue exact={exact} compact={format(v)} />;
              }),
              ...(comparison ? [<>
                {comparison.values.has(p.key) ? format(comparison.values.get(p.key)!) : <span class="muted">{noData}</span>}
                <div class="muted caption">{comparison.details.get(p.key)}</div>
              </>, comparison.differences.get(p.key) ?? <span class="muted">{noData}</span>] : []),
            ],
          }))}
        />
      </Disclosure>
      {source ? <div class="sect-source">{source}</div> : null}
    </figure>
  );
}
