import type { JSX } from "preact";
import { useId, useRef, useState } from "preact/hooks";
import { isImeKeydown } from "../../../ui-core/src";
import type { Lang, Translate } from "../../../ui-core/src/i18n";
import { matchesPathFilter, pathChoice, type CorePathIntent, type CorePathState } from "./core-path-picker-state";
import { Button } from "../system/components/Button";
import { DataTable } from "../system/components/DataTable";
import { Disclosure } from "../system/components/Disclosure";
import { Field } from "../system/components/Field";
import { ListRow } from "../system/components/ListRow";
import { Notice } from "../system/components/Notice";
import { PathBreadcrumb } from "../system/components/PathBreadcrumb";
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

export function pickerParentShortcut(event: Pick<KeyboardEvent, "key" | "metaKey" | "altKey" | "shiftKey" | "ctrlKey" | "repeat" | "isComposing" | "keyCode" | "defaultPrevented">, mac: boolean) {
  return !event.defaultPrevented && !isImeKeydown(event) && !event.repeat && event.key === "ArrowUp" && !event.ctrlKey && !event.shiftKey
    && event.metaKey === mac && event.altKey !== mac;
}

function directoryName(directory: string, parent: string | undefined) {
  if (!parent || !directory.startsWith(parent)) return directory;
  const suffix = directory.slice(parent.length);
  return (parent.endsWith("/") || (!parent.startsWith("/") && parent.endsWith("\\")) ? suffix : suffix.replace(/^[/\\]/, "")) || directory;
}

export function CorePathPickerView({ view, onIntent, returnFocus, onResultKeyDown }: {
  view: CorePathViewState;
  onIntent(intent: CorePathIntent): void;
  returnFocus(): HTMLElement | null;
  onResultKeyDown?: JSX.KeyboardEventHandler<HTMLDivElement>;
}) {
  const { state, t, locale, initial, chooseLabel, choiceNote, workingFolder, guidePlaces, placesOpen } = view;
  const { kind, listing, typed, staged, hidden, filter, error, sort } = state;
  const busy = !!state.request;
  const mac = typeof navigator !== "undefined" && /Macintosh|Mac OS X/.test(navigator.userAgent);
  const parent = listing?.ancestors.at(-1);
  const address = useRef<HTMLDivElement>(null);
  const completionList = useRef<HTMLDivElement>(null);
  const suggestionLabelId = useId();
  const [editing, setEditing] = useState(false);
  const endEdit = (event: JSX.TargetedFocusEvent<HTMLElement>) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || (!address.current?.contains(next) && !completionList.current?.contains(next))) setEditing(false);
  };
  const browse = (path: string | undefined) => { setEditing(false); onIntent({ type: "browse", path }); };
  const navigate = (path: string) => {
    browse(path);
    // The selected ancestor or suggestion can leave the DOM on the next publication.
    queueMicrotask(() => address.current?.querySelector("input")?.focus({ preventScroll: true }));
  };
  const results = (listing?.entries ?? []).filter(row => (hidden || !row.name.startsWith(".")) && (row.folder || kind === "file" && matchesPathFilter(row.name, filter))).sort((a, b) =>
    Number(b.folder) - Number(a.folder) || (sort.descending ? -1 : 1) * (sort.key === "name" ? a.name.localeCompare(b.name, locale)
      : sort.key === "modified" ? (a.modified ?? 0) - (b.modified ?? 0) : (a.bytes ?? 0) - (b.bytes ?? 0)));
  const choice = pathChoice(state)?.path;
  const suggestions = editing && typed && !busy && !error ? results.filter(row => row.path.startsWith(typed) && row.path !== typed) : [];
  const columns = (["name", "modified", "size"] as const).map(key => ({ label: t(`picker.${key}`), track: key, numeric: key === "size",
    sort: sort.key === key ? (sort.descending ? "descending" as const : "ascending" as const) : undefined,
    onSort: () => onIntent({ type: "sort", key }) }));
  const places = [[t("picker.home"), listing?.home], [t("picker.threadFolder"), workingFolder], [t("picker.root"), listing?.ancestors[0]?.path ?? listing?.directory]] as const;
  return <Picker title={t(kind === "folder" ? "picker.folder" : "picker.file")} chooseLabel={chooseLabel ?? t("picker.use")} cancelLabel={t("threadSettings.cancel")}
    onClose={() => onIntent({ type: "close" })} returnFocus={returnFocus} chooseDisabled={!choice} onChoose={() => { if (choice) onIntent({ type: "choose" }); }}
    onKeyDown={event => {
      if (!parent || busy || !pickerParentShortcut(event, mac)) return;
      event.preventDefault(); event.stopPropagation();
      browse(parent.path);
    }} keyShortcuts={parent && !busy ? `${mac ? "Meta" : "Alt"}+ArrowUp` : undefined}
    choice={<><div role="status">{choice ?? t("picker.emptyChoice")}{choice && choiceNote && <div>{choiceNote}</div>}</div>
      {listing && kind === "folder" && !staged && !busy && !error && typed === undefined
        ? <Button variant="ghost" onClick={() => {
          address.current?.querySelector("input")?.focus({ preventScroll: true });
          onIntent({ type: "stage", selected: { path: listing.directory, folder: true } });
        }}>{t("picker.selectCurrent")}</Button> : null}</>}
    navigation={listing && <PathBreadcrumb label={t("picker.path")} overflowLabel={t("picker.ancestors")} ancestors={listing.ancestors}
      current={{ path: listing.directory, name: directoryName(listing.directory, parent?.path) }} onNavigate={navigate} />}
    input={<div ref={address}><Field ariaLabel={t("picker.typePath")} value={typed ?? listing?.directory ?? initial ?? ""}
      onInput={event => { setEditing(true); onIntent({ type: "type", value: event.currentTarget.value }); }} onBlur={endEdit} onKeyDown={event => {
        if (isImeKeydown(event)) return;
        if (event.key === "ArrowDown" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          const suggestion = completionList.current?.querySelector("button");
          if (suggestion) { event.preventDefault(); suggestion.focus(); }
        }
        if (event.key !== "Enter") return;
        event.preventDefault(); event.stopPropagation();
        browse(typed ?? listing?.directory);
      }} /></div>}
    places={<Disclosure touchTarget open={placesOpen}><summary>{t("picker.places")}</summary>
      {places.flatMap(([title, path]) => path ? [<ListRow key={title} id={title} title={title} wrapTitle icon="thread.directory" onSelect={() => onIntent({ type: "browse", path })} />] : [])}
      {guidePlaces?.map(source => <ListRow key={`guide:${source.name}`} id={`guide:${source.name}`} title={source.name} wrapTitle icon="thread.directory" onSelect={() => onIntent({ type: "browse", path: source.path, resolveChoice: false })} />)}
    </Disclosure>}
    table={{ onKeyDown: onResultKeyDown, controls: <>
      {suggestions.length ? <section data-picker-suggestions aria-labelledby={suggestionLabelId}>
        <div class="muted caption" id={suggestionLabelId}>{t("picker.suggestions")}</div>
        <div data-picker-completions ref={completionList} onFocusOut={endEdit}>{suggestions.map(row => <Button key={row.path} variant="ghost"
          onMouseDown={event => event.preventDefault()} onClick={() => navigate(row.path)}>{row.path}</Button>)}</div>
      </section> : null}
      <div data-picker-controls>
        {kind === "file" && <Field as="select" label={t("picker.filter")} value={filter} onSelectChange={value => onIntent({ type: "filter", value })}
          options={[{ value: "all", label: t("picker.all") }, { value: "md", label: "Markdown" }, { value: "png", label: "PNG" }]} />}
        <Switch label={t("picker.hidden")} stateLabel={t("picker.hidden")} checked={hidden} onChange={value => onIntent({ type: "browse", path: typed || choice || listing?.directory || initial || undefined, hidden: value, resolveChoice: typed !== undefined || !!choice || !listing })} />
      </div>
      {busy && <Notice tone="wait">{t("common.loading")}</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      {!busy && !error && listing?.listing_status === "unavailable" && <Notice tone="bad">{t("picker.listingUnavailable")}</Notice>}
      {!busy && !error && listing?.listing_status === "truncated" && <Notice tone="wait">{t("picker.truncated")}</Notice>}
    </> }} results={<DataTable contained flat centerRows caption={t("picker.contents")} columns={columns} rows={results.map(row => ({ key: row.path, cells: [
        <ListRow id={row.path} title={row.name} icon={row.folder ? "thread.directory" : "artifact.text"} selected={row.path === choice} disabled={busy}
          pickerResult onSelect={() => onIntent(row.folder ? { type: "browse", path: row.path } : { type: "stage", selected: row })}
          onActivate={row.folder ? undefined : () => onIntent({ type: "choose", selected: row })} />,
        row.modified === null ? "—" : new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(row.modified * 1000),
        row.bytes === null ? "—" : `${(row.bytes / 1024).toFixed(1)} KB`,
      ] }))} />} />;
}
