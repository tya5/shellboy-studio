import { useComputed, type ReadonlySignal } from "@preact/signals";
import { effectiveTokens, formatClock, formatNumber, splitParts, tokenAmount, type CompactionEvent, type Translate, type Weights } from "../../../../ui-core/src";
import { CompactValue } from "../components/CompactValue";
import { DataTable } from "../components/DataTable";
import { RangeBar } from "../components/RangeBar";
import { CompactionInputCell, compactionKindLabel } from "../compaction-cells";

function CompactionTime({ dateKey, at, language }: { dateKey: ReadonlySignal<string>; at: string; language: string }) {
  return <>{useComputed(() => formatClock(at, false, dateKey.value, language)).value}</>;
}

const REASON: Record<string, Parameters<Translate>[0]> = { proactive_threshold: "compact.proactive", failure: "compact.failure" };

function Effect({ t, e, max, shared, language }: { t: Translate; language: string; e: CompactionEvent; max: number; shared: boolean }) {
  const input = <CompactionInputCell t={t} event={e} language={language} />;
  if (!e.triggerApplies && !e.afterApplies) return <span class="muted">{input}</span>;
  return (
    <>
      <div class="mono">
        {input}
      </div>
      {e.triggerInput !== undefined && e.afterInput !== undefined ? <RangeBar from={e.triggerInput} to={e.afterInput} max={max} aria={t("compact.aria", { from: e.triggerInput, to: e.afterInput })} /> : null}
      {!e.triggerApplies ? <div class="muted caption">{t("compact.manual")}</div> : null}
      {shared ? <div class="muted caption">{t("compact.shared")}</div> : null}
    </>
  );
}

export function CompactionTable({ t, events, weights, dateKey, language }: {
  t: Translate; events: readonly CompactionEvent[]; weights: Weights;
  dateKey: ReadonlySignal<string>; language: string;
}) {
  const max = Math.max(0, ...events.flatMap((e) => [e.triggerInput ?? 0, e.afterInput ?? 0]));
  const attempts = new Map<string, number>();
  for (const e of events) if (e.afterAttempt) attempts.set(e.afterAttempt, (attempts.get(e.afterAttempt) ?? 0) + 1);
  return (
    <DataTable
      caption={t("compact.heading")}
      columns={[{ label: t("compact.at") }, { label: t("compact.kind") }, { label: t("compact.effect") }, { label: t("compact.cost"), numeric: true }]}
      rows={events.map((e) => {
        const split = e.summary ? splitParts(e.summary) : undefined;
        const effective = e.summary ? effectiveTokens(e.summary, weights) : undefined;
        const kind = compactionKindLabel(t, e.kind);
        const reason = e.reason ? REASON[e.reason] : undefined;
        return {
          key: e.id,
          cells: [
            <span class="mono">{e.at ? <CompactionTime dateKey={dateKey} at={e.at} language={language} /> : t("analytics.noValue")}</span>,
            <>
              {kind ?? <span class="mono">{e.kind}</span>}
              {reason ? <div class="muted caption">{t(reason)}</div> : null}
              {e.state ? <div class="muted caption mono">{e.state}</div> : null}
            </>,
            <Effect t={t} e={e} language={language} max={max} shared={!!e.afterAttempt && (attempts.get(e.afterAttempt) ?? 0) > 1} />,
            split && effective !== undefined ? (
              <>
                {<CompactValue {...tokenAmount(t, effective, language)} />}
                <div class="muted caption">{t("compact.costNote", { requests: formatNumber(e.summaryRequests ?? 0, language) })}</div>
              </>
            ) : (
              <span class="muted">{t("analytics.noValue")}</span>
            ),
          ],
        };
      })}
    />
  );
}
