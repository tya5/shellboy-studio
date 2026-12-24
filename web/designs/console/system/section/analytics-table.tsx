import type { Ref } from "preact";
import type { Translate } from "../../../../ui-core/src/i18n";
import { CountPhrase, countFact } from "../components/StableValue";
import { excludedUsageLabel } from "../../../../ui-core/src/usage-label";
import { Button } from "../components/Button";
import { DataTable } from "../components/DataTable";
import { RankedBar } from "../components/RankedBar";
import { Tooltip } from "../components/Tooltip";
import type { PropertyValue, TableShape } from "./spec";
import { formatProperty } from "./values";

export type AnalyticsCell = PropertyValue
  | { readonly kind: "blank" }
  | { readonly kind: "table-thread"; readonly name: string; readonly href?: string; readonly incomplete: boolean }
  | { readonly kind: "table-summary"; readonly tokens?: readonly { readonly label: string; readonly value: PropertyValue }[]; readonly requests: number; readonly lowerBound: boolean }
  | { readonly kind: "table-model-actions"; readonly thread: string; readonly opened: boolean; readonly toggle: () => void; readonly compactionHref: string }
  | { readonly kind: "table-cache-rate"; readonly fraction?: number; readonly missing: string; readonly excluded: number }
  | { readonly kind: "rank-share"; readonly value: number; readonly total: number }
  | { readonly kind: "rank-count"; readonly n: number; readonly href?: string }
  | { readonly kind: "rank-bar"; readonly name?: string; readonly parts: readonly number[]; readonly max: number }
  | { readonly kind: "table-action"; readonly label: string; readonly accessibleLabel: string; readonly buttonRef?: Ref<HTMLButtonElement>; readonly run: () => void; readonly excluded?: number };
export function AnalyticsTable({ view, title, t, language }: { view: TableShape<AnalyticsCell>; title: string; t: Translate; language: string }) {
  return <DataTable caption={view.caption ?? title} flat={view.flat} compact={view.compact} centerRows={view.centerRows}
    columns={view.columns.map(column => typeof column === "string" ? { label: column } : column)}
    rows={view.rows.map(row => ({ key: row.id, cells: row.cells.map(value => {
      switch (value.kind) {
          case "blank": return null;
          case "table-thread": return <>{value.href ? <a class="nav-link" href={value.href}>{value.name}</a> : <span class="mono">{value.name}</span>}
            {value.incomplete && <div class="muted caption">{t("common.incomplete")}</div>}</>;
          case "table-summary": {
            const text = <>{t("usage.requests")}: <CountPhrase locale={language} pattern="{n}" facts={{ n: countFact(value.requests, !value.lowerBound) }} lowerBound={value => t("usage.minimum", { value })} /></>;
            return value.tokens ? <>{value.tokens.map(token => <div key={token.label}>{token.label}: {formatProperty(token.value, t, language)}</div>)}<div>{text}</div></> : text;
          }
          case "table-model-actions": return <><Button variant="plain" aria-pressed={value.opened} aria-label={`${t("usage.showModels")}: ${value.thread}`} onClick={value.toggle}>{t("usage.showModels")}</Button>
            <a class="nav-link" href={value.compactionHref}>{t("threads.show")}</a></>;
          case "table-cache-rate": return <>{value.fraction === undefined ? value.missing : new Intl.NumberFormat(language, { style: "percent" }).format(value.fraction)}
            {value.excluded > 0 && <div class="muted caption">{excludedUsageLabel(t, value.excluded)}</div>}</>;
          case "rank-count": return <><CountPhrase locale={language} pattern="{n}" facts={{ n: countFact(value.n) }} />{value.href && <> <a class="nav-link" href={value.href}>{t("analytics.bucketOpen")}</a></>}</>;
          case "rank-bar": return <RankedBar name={value.name} parts={[...value.parts]} max={value.max} />;
          case "rank-share": {
            if (!value.total) return t("analytics.noValue");
            const fraction = value.value / value.total;
            return fraction > 0 && fraction < 0.001 ? "<0.1%" : `${Math.round(fraction * 1000) / 10}%`;
          }
          case "table-action": return <><Tooltip label={value.label}><Button variant="ghost" aria-label={value.accessibleLabel} buttonRef={value.buttonRef}
            onClick={value.run}>{value.label}</Button></Tooltip>{value.excluded ? <div class="muted caption">{excludedUsageLabel(t, value.excluded)}</div> : null}</>;
        default: return formatProperty(value, t, language);
      }
    }) }))} />;
}
