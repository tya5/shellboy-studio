import { LoadingCount } from "../LoadingRows";
import { type CountFact } from "../StableValue";
import { describeCount, fullCount } from "../StableValue/spelling";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef } from "preact/hooks";
import { Icon } from "../Icon";
import { Button, IconButton } from "../Button";
import { OwnerStateMark, type OwnerStateView } from "../StatusMark";
import { type ControlState } from "../../connection-status";

/** A heading over rows that belong together, with one checkbox for all of them. */
export function ThreadGroup({ level, label, mono, verbatim, count, countCaption, lowerBoundLabel, locale, countLoading, countPartial, all, some, selectLabel, onSelect, fold, refresh, ownerState, children }: { /** The sidebar level (Studio issue 654): 1 is the full-width heading with a surface (a machine, Needs you), 2 the label without fill under it (a band, a machine inside Needs you). */ level?: 1 | 2; label: string; mono?: boolean; verbatim?: boolean; count?: CountFact; countCaption?: (numeral: string) => string; lowerBoundLabel?: (caption: string) => string; locale?: string; countLoading?: boolean; countPartial?: string; all?: boolean; some?: boolean; selectLabel?: string; onSelect?: ((on: boolean) => void) | undefined; fold?: { open: boolean; show: string; hide: string; onToggle: () => void } | undefined; refresh?: { label: string; state?: ControlState | undefined; run(): void }; /** An owner's group: the reserved state slot before the count, `null` while no state is shown (Studio 608). */ ownerState?: OwnerStateView | null; children?: ComponentChildren }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = !!some && !all;
  }, [all, some]);
  const numeral = fullCount(count, locale ?? "en", false);
  const caption = numeral === undefined ? undefined : countCaption?.(numeral) ?? numeral;
  // The fold's name starts with its visible text, the name then the full count (Studio 559);
  // the action and the partial note describe it. aria-expanded carries the state.
  const foldName = fold && [label, ownerState?.label, describeCount(count, locale, countCaption, lowerBoundLabel)].filter(Boolean).join(", ");
  const foldFacts = fold && [fold.open ? fold.hide : fold.show, countPartial].filter(Boolean).join(", ");
  const factsId = useId();
  const headerRefresh = fold?.open !== false && !onSelect ? refresh : undefined;
  const content = (
    <>
      {!onSelect && !fold ? <span class="tcheck-gap" /> : null}
      <span class={["tgroup-name", mono ? "mono" : verbatim ? "tgroup-name-verbatim" : "", ].filter(Boolean).join(" ")} data-icon-label={fold ? "" : undefined}>{label}</span>
      {ownerState !== undefined && <span class="tgroup-state"><OwnerStateMark state={ownerState} /></span>}
      <span class="tgroup-count caption muted">{caption === undefined ? null : <span title={caption}>{caption}</span>}{!count && countLoading && <LoadingCount />}{countPartial && <span aria-hidden="true"> !</span>}</span>
      {fold ? <span class="tgroup-chevron"><Icon role={fold.open ? "group.collapse" : "group.expand"} size="small" /></span> : null}
      {fold ? <span id={factsId} hidden>{foldFacts}</span> : null}
    </>
  );
  return (
    <section class="tgroup" data-level={level} aria-label={label} aria-busy={countLoading || undefined} data-group-heading={fold ? "section" : undefined}>
      <header class={headerRefresh ? "tgroup-header-refresh" : undefined}>
        {onSelect ? (
          <label class="tcheck">
            <input ref={box} type="checkbox" aria-label={selectLabel} checked={all} onChange={(e) => onSelect(e.currentTarget.checked)} />
          </label>
        ) : null}
        {fold ? (
          <Button variant="outline" class="tgroup-toggle" aria-expanded={fold.open} label={foldName} aria-describedby={factsId} onClick={fold.onToggle}>{content}</Button>
        ) : content}
        {headerRefresh && <span class="tgroup-refresh">
          <IconButton glyph="action.refresh" compactIcon label={headerRefresh.label} state={headerRefresh.state} onClick={headerRefresh.run} />
        </span>}
      </header>
      {children}
    </section>
  );
}
