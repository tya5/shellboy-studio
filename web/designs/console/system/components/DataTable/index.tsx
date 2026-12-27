import { Button } from "../Button";
import { createContext, type ComponentChildren } from "preact";
import { useContext } from "preact/hooks";

export interface DataColumn {
  label: string;
  /** Numbers align right, in the mono face. */
  numeric?: boolean;
  /** First child is a subject name (link or span), followed by optional notes. */
  name?: boolean;
  track?: string;
  sort?: "ascending" | "descending";
  onSort?: () => void;
}

export function tableLayout(flat?: boolean, compact?: boolean) {
  return flat ? (compact ? "compact" : "flat") : "stack";
}

export const EmbeddedTableLayout = createContext<ReturnType<typeof tableLayout> | undefined>(undefined);

export function DataTable({ caption, columns, rows, flat, centerRows, compact, contained }: { caption: string; columns: DataColumn[]; rows: { key: string; cells: ComponentChildren[] }[]; /** Keep columns on a phone: only for tables known to fit. */ flat?: boolean; /** Center cells in rows with taller interactive content. */ centerRows?: boolean; /** Fit action rows and exact values into a narrow flat table. */ compact?: boolean; /** The parent owns scrolling, including the native header. */ contained?: boolean }) {
  const embedded = useContext(EmbeddedTableLayout);
  const layout = embedded ?? tableLayout(flat, compact);
  return (
    <div class="tbl-wrap" data-table-layout={embedded ? undefined : layout} data-contained={contained || undefined}>
      <table class={layout === "stack" ? "tbl tbl-stack" : "tbl"} data-name-column={columns.some(c => c.name) || undefined} data-center-rows={centerRows || undefined} data-compact={layout === "compact" || undefined}>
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
                <td key={i} class={columns[i]?.numeric ? "num" : undefined} data-label={columns[i]?.label} data-name-cell={columns[i]?.name || undefined}>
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
