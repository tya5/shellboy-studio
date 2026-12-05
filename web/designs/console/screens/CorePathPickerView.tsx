import type { JSX } from "preact";
import { isImeKeydown } from "../../../ui-core/src";
import type { Lang, Translate } from "../../../ui-core/src/i18n";
import { matchesPathFilter, pathChoice, type CorePathIntent, type CorePathState } from "./core-path-picker-state";
import { Button } from "../system/components/Button";
import { DataTable } from "../system/components/DataTable";
import { Disclosure } from "../system/components/Disclosure";
import { Field } from "../system/components/Field";
import { ListRow } from "../system/components/ListRow";
import { Notice } from "../system/components/Notice";
import { Picker } from "../system/components/Picker";
import { Switch } from "../system/components/Switch";

export type CorePathViewState = {
  state: CorePathState;
  t: Translate;
  locale: Lang;
  initial?: string;
  chooseLabel?: string;
  choiceNote?: string;
  workingFolder?: string;
  guidePlaces?: readonly { name: string; path: string }[];
  placesOpen: boolean;
};

export function CorePathPickerView({ view, onIntent, returnFocus, onResultKeyDown }: {
  view: CorePathViewState;
  onIntent(intent: CorePathIntent): void;
  returnFocus(): HTMLElement | null;
  onResultKeyDown?: JSX.KeyboardEventHandler<HTMLDivElement>;
}) {
  const { state, t, locale, initial, chooseLabel, choiceNote, workingFolder, guidePlaces, placesOpen } = view;
  const { kind, listing, typed, staged, hidden, filter, error, sort } = state;
  const busy = !!state.request;
  const results = (listing?.entries ?? []).filter(row => (hidden || !row.name.startsWith(".")) && (row.folder || kind === "file" && matchesPathFilter(row.name, filter))).sort((a, b) =>
    Number(b.folder) - Number(a.folder) || (sort.descending ? -1 : 1) * (sort.key === "name" ? a.name.localeCompare(b.name, locale)
      : sort.key === "modified" ? (a.modified ?? 0) - (b.modified ?? 0) : (a.bytes ?? 0) - (b.bytes ?? 0)));
  const choice = pathChoice(state)?.path;
  const suggestions = typed ? results.filter(row => row.path.startsWith(typed) && row.path !== typed) : [];
  const columns = (["name", "modified", "size"] as const).map(key => ({ label: t(`picker.${key}`), track: key, numeric: key === "size",
    sort: sort.key === key ? (sort.descending ? "descending" as const : "ascending" as const) : undefined,
    onSort: () => onIntent({ type: "sort", key }) }));
  const places = [[t("picker.home"), listing?.home], [t("picker.threadFolder"), workingFolder], [t("picker.root"), listing?.ancestors[0]?.path ?? listing?.directory]] as const;
  return <Picker title={t(kind === "folder" ? "picker.folder" : "picker.file")} chooseLabel={chooseLabel ?? t("picker.use")} cancelLabel={t("threadSettings.cancel")}
    onClose={() => onIntent({ type: "close" })} returnFocus={returnFocus} chooseDisabled={!choice} onChoose={() => { if (choice) onIntent({ type: "choose" }); }}
    choice={<div role="status">{choice ?? t("picker.emptyChoice")}{choice && choiceNote && <div>{choiceNote}</div>}</div>}
    navigation={<nav aria-label={t("picker.path")}>
      {listing?.ancestors.map(ancestor => <Button key={ancestor.path} variant="ghost" onClick={() => onIntent({ type: "browse", path: ancestor.path })}>{ancestor.name}</Button>)}
      {listing && (kind === "folder" && !staged
        ? <Button aria-current="location" variant="ghost" disabled={busy || !!error || typed !== undefined}
            onClick={() => onIntent({ type: "stage", selected: { path: listing.directory, folder: true } })}>{listing.directory}</Button>
        : <span aria-current="location">{listing.directory}</span>)}
    </nav>}
    input={<><Field ariaLabel={t("picker.typePath")} value={typed ?? listing?.directory ?? initial ?? ""}
      onInput={event => onIntent({ type: "type", value: event.currentTarget.value })} onKeyDown={event => {
        if (event.key !== "Enter" || isImeKeydown(event)) return;
        event.preventDefault(); event.stopPropagation();
        onIntent({ type: "browse", path: typed ?? listing?.directory });
      }} /></>}
    places={<Disclosure touchTarget open={placesOpen}><summary>{t("picker.places")}</summary>
      {places.flatMap(([title, path]) => path ? [<ListRow key={title} id={title} title={title} wrapTitle icon="thread.directory" onSelect={() => onIntent({ type: "browse", path })} />] : [])}
      {guidePlaces?.map(source => <ListRow key={`guide:${source.name}`} id={`guide:${source.name}`} title={source.name} wrapTitle icon="thread.directory" onSelect={() => onIntent({ type: "browse", path: source.path, resolveChoice: false })} />)}
    </Disclosure>}
    results={<>
      {suggestions.length ? <div data-picker-completions>{suggestions.map(row => <Button key={row.path} variant="ghost" onClick={() => onIntent({ type: "browse", path: row.path })}>{row.path}</Button>)}</div> : null}
      <div data-picker-controls>
        {kind === "file" && <Field as="select" label={t("picker.filter")} value={filter} onSelectChange={value => onIntent({ type: "filter", value })}
          options={[{ value: "all", label: t("picker.all") }, { value: "md", label: "Markdown" }, { value: "png", label: "PNG" }]} />}
        <Switch label={t("picker.hidden")} stateLabel={t("picker.hidden")} checked={hidden} onChange={value => onIntent({ type: "browse", path: typed || choice || listing?.directory || initial || undefined, hidden: value, resolveChoice: typed !== undefined || !!choice || !listing })} />
      </div>
      {busy && <Notice tone="wait">{t("common.loading")}</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      {!busy && !error && listing?.listing_status === "unavailable" && <Notice tone="bad">{t("picker.listingUnavailable")}</Notice>}
      {!busy && !error && listing?.listing_status === "truncated" && <Notice tone="wait">{t("picker.truncated")}</Notice>}
      <div onKeyDown={onResultKeyDown}><DataTable flat centerRows caption={t("picker.contents")} columns={columns} rows={results.map(row => ({ key: row.path, cells: [
        <ListRow id={row.path} title={row.name} icon={row.folder ? "thread.directory" : "artifact.text"} selected={row.path === choice} disabled={busy}
          pickerResult onSelect={() => onIntent(row.folder ? { type: "browse", path: row.path } : { type: "stage", selected: row })}
          onActivate={row.folder ? undefined : () => onIntent({ type: "choose", selected: row })} />,
        row.modified === null ? "—" : new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(row.modified * 1000),
        row.bytes === null ? "—" : `${(row.bytes / 1024).toFixed(1)} KB`,
      ] }))} /></div>
    </>} />;
}
