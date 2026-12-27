import { Button } from "../Button";
import type { ComponentChildren } from "preact";

export interface DataColumn {
  label: string;
  /** Numbers align right, in the mono face. */
  numeric?: boolean;
  track?: string;
  sort?: "ascending" | "descending";
  onSort?: () => void;
}

export function tableLayout(flat?: boolean, compact?: boolean) {
  return flat ? (compact ? "compact" : "flat") : "stack";
}

export function DataTable({ caption, columns, rows, flat, centerRows, compact, contained }: { caption: string; columns: DataColumn[]; rows: { key: string; cells: ComponentChildren[] }[]; /** Keep columns on a phone: only for tables known to fit. */ flat?: boolean; /** Center cells in rows with taller interactive content. */ centerRows?: boolean; /** Fit action rows and exact values into a narrow flat table. */ compact?: boolean; /** The parent owns scrolling, including the native header. */ contained?: boolean }) {
  return (
    <div class="tbl-wrap" data-table-layout={tableLayout(flat, compact)} data-contained={contained || undefined}>
      <table class={flat ? "tbl" : "tbl tbl-stack"} data-center-rows={centerRows || undefined} data-compact={compact || undefined}>
        <caption class="vh">{caption}</caption>
        {columns.some(c => c.track) ? <colgroup>{columns.map(c => <col key={c.track ?? c.label} data-picker-track={c.track} />)}</colgroup> : null}
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i} scope="col" class={c.numeric ? "num" : undefined} aria-sort={c.sort}>{c.onSort ? <Button variant="plain" onClick={c.onSort}>{c.label}{c.sort ? <span aria-hidden="true">{c.sort === "ascending" ? " ↑" : " ↓"}</span> : null}</Button> : c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              {r.cells.map((cell, i) => (
                <td key={i} class={columns[i]?.numeric ? "num" : undefined} data-label={columns[i]?.label}>
                  <div class="cell">{cell}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
