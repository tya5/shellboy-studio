import { focusByPrefix } from "../system/typeahead";
import { useEffect, useRef, useState } from "preact/hooks";
import type { PathEntry, PathListing } from "../../../data/src";
import { errorMessage } from "../../../ui-core/src/model";
import { isImeKeydown, type AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { DataTable } from "../system/components/DataTable";
import { Disclosure } from "../system/components/Disclosure";
import { Field } from "../system/components/Field";
import { ListRow } from "../system/components/ListRow";
import { Notice } from "../system/components/Notice";
import { Picker } from "../system/components/Picker";
import { Switch } from "../system/components/Switch";

export function pathPickerOwner(model: AppModel) {
  const owner = model.data.owner.value;
  return model.data.pathBrowse.value && model.data.connection.value === "open" && owner.state === "connected"
    ? owner.info.instance_id ?? undefined : undefined;
}

type Selection = { path: string; folder: true } | (PathEntry & { folder: false });
type Decision = { kind: "navigate" } | { kind: "stage"; selected: Selection };
const navigate: Decision = { kind: "navigate" };
const stage = (selected: Selection): Decision => ({ kind: "stage", selected });

export function CorePathPicker({ model, kind, initial, onClose, onChoose, returnFocus, chooseLabel, choiceNote }: {
  model: AppModel; kind: "file" | "folder"; initial?: string; onClose(): void; onChoose(selected: Selection): void;
  returnFocus(): HTMLElement | null; chooseLabel?: string; choiceNote?: string;
}) {
  const t = model.t.value;
  const locale = model.lang.value;
  const instance = pathPickerOwner(model);
  const original = useRef(instance);
  const sequence = useRef(0);
  const typeAhead = useRef({ value: "", at: 0 });
  const [session, update] = useState<{ listing?: PathListing; typed?: string; decision: Decision; hidden: boolean; filter: string; busy: boolean; error?: string }>({ hidden: false, filter: "all", busy: false, decision: navigate });
  const { listing, typed, decision, hidden, filter, busy, error } = session;
  const [sort, setSort] = useState<{ key: "name" | "modified" | "size"; descending: boolean }>({ key: "name", descending: false });
  async function load(path?: string, showHidden = hidden, resolveChoice = true) {
    if (!instance || instance !== original.current) return;
    const request = ++sequence.current;
    update(state => ({ ...state, hidden: showHidden, busy: true, error: undefined, decision: navigate }));
    const result = await model.ops.browsePath(instance, path, showHidden);
    if (request !== sequence.current || instance !== pathPickerOwner(model)) return;
    update(state => !result.ok ? { ...state, busy: false, error: errorMessage(result.error) } : {
      ...state, busy: false, listing: result.value, typed: undefined,
      decision: !resolveChoice ? navigate : kind === "folder"
        ? result.value.file === null ? stage({ path: result.value.directory, folder: true }) : navigate
        : result.value.file && matches(result.value.file.name, state.filter) ? !result.value.file.folder ? stage(result.value.file) : navigate : navigate,
    });
  }
  useEffect(() => { if (instance !== original.current) onClose(); }, [instance]);
  useEffect(() => {
    const unwatch = model.guideSources.watchPicker();
    void load(initial || undefined);
    return () => { ++sequence.current; unwatch(); };
  }, []);
  const matches = (name: string, by = filter) => by === "all" || name.toLowerCase().endsWith(`.${by}`);
  const accept = (resolved: Decision) => {
    if (resolved.kind === "stage" && instance && instance === pathPickerOwner(model) && !busy && !error) {
      onChoose(resolved.selected); onClose();
    }
  };
  const chooseResult = (row: PathEntry, activate: boolean) => {
    if (!row.folder) {
      const selected = stage(row);
      if (activate) accept(selected);
      else update(state => ({ ...state, typed: undefined, decision: selected }));
      return;
    }
    void load(row.path);
  };
  const results = (listing?.entries ?? []).filter(row => (hidden || !row.name.startsWith(".")) && (row.folder || kind === "file" && matches(row.name))).sort((a, b) =>
    Number(b.folder) - Number(a.folder) || (sort.descending ? -1 : 1) * (sort.key === "name" ? a.name.localeCompare(b.name, locale)
      : sort.key === "modified" ? (a.modified ?? 0) - (b.modified ?? 0) : (a.bytes ?? 0) - (b.bytes ?? 0)));
  const choice = typed === undefined && !busy && !error && decision.kind === "stage" ? decision.selected.path : undefined;
  const suggestions = typed ? results.filter(row => row.path.startsWith(typed) && row.path !== typed) : [];
  const columns = (["name", "modified", "size"] as const).map(key => ({ label: t(`picker.${key}`), track: key, numeric: key === "size",
    sort: sort.key === key ? (sort.descending ? "descending" as const : "ascending" as const) : undefined,
    onSort: () => setSort({ key, descending: sort.key === key && !sort.descending }) }));
  const places = [[t("picker.home"), listing?.home], [t("picker.threadFolder"), model.details.value?.cwd], [t("picker.root"), listing?.ancestors[0]?.path ?? listing?.directory]] as const;
  return <Picker title={t(kind === "folder" ? "picker.folder" : "picker.file")} chooseLabel={chooseLabel ?? t("picker.use")} cancelLabel={t("threadSettings.cancel")}
    onClose={onClose} returnFocus={returnFocus} chooseDisabled={!choice} onChoose={() => { if (choice) accept(decision); }}
    choice={<div role="status">{choice ?? t("picker.emptyChoice")}{choice && choiceNote && <div>{choiceNote}</div>}</div>}
    navigation={<nav aria-label={t("picker.path")}>
      {listing?.ancestors.map(ancestor => <Button key={ancestor.path} variant="ghost" onClick={() => void load(ancestor.path)}>{ancestor.name}</Button>)}
      {listing && (kind === "folder" && decision.kind === "navigate"
        ? <Button aria-current="location" variant="ghost" disabled={busy || !!error || typed !== undefined}
            onClick={() => update(state => ({ ...state, decision: stage({ path: listing.directory, folder: true }) }))}>{listing.directory}</Button>
        : <span aria-current="location">{listing.directory}</span>)}
    </nav>}
    input={<><Field ariaLabel={t("picker.typePath")} value={typed ?? listing?.directory ?? initial ?? ""}
      onInput={event => { const typed = event.currentTarget.value; ++sequence.current; update(state => ({ ...state, typed, busy: false, error: undefined, decision: navigate })); }} onKeyDown={event => {
        if (event.key !== "Enter" || isImeKeydown(event)) return;
        event.preventDefault(); event.stopPropagation();
        void load(typed ?? listing?.directory);
      }} /></>}
    places={<Disclosure touchTarget open={typeof matchMedia !== "undefined" && matchMedia("(min-width: 601px)").matches}><summary>{t("picker.places")}</summary>
      {places.flatMap(([title, path]) => path ? [<ListRow key={title} id={title} title={title} wrapTitle icon="thread.directory" onSelect={() => void load(path)} />] : [])}
      {model.guideSources.value.rows?.map(source => <ListRow key={`guide:${source.name}`} id={`guide:${source.name}`} title={source.name} wrapTitle icon="thread.directory" onSelect={() => void load(source.path, hidden, false)} />)}
    </Disclosure>}
    results={<>
      {suggestions.length ? <div data-picker-completions>{suggestions.map(row => <Button key={row.path} variant="ghost" onClick={() => void load(row.path)}>{row.path}</Button>)}</div> : null}
      <div data-picker-controls>
        {kind === "file" && <Field as="select" label={t("picker.filter")} value={filter} onSelectChange={value => update(state => ({ ...state, filter: value, decision: navigate }))}
          options={[{ value: "all", label: t("picker.all") }, { value: "md", label: "Markdown" }, { value: "png", label: "PNG" }]} />}
        <Switch label={t("picker.hidden")} stateLabel={t("picker.hidden")} checked={hidden} onChange={value => void load(typed || choice || listing?.directory || initial || undefined, value, typed !== undefined || !!choice || !listing)} />
      </div>
      {busy && <Notice tone="wait">{t("common.loading")}</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      {!busy && !error && listing?.listing_status === "unavailable" && <Notice tone="bad">{t("picker.listingUnavailable")}</Notice>}
      {!busy && !error && listing?.listing_status === "truncated" && <Notice tone="wait">{t("picker.truncated")}</Notice>}
      <div onKeyDown={event => {
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-picker-result]")];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (index < 0 || isImeKeydown(event)) return;
        const to = event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1 : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : undefined;
        if (to !== undefined) { event.preventDefault(); buttons[Math.max(0, Math.min(buttons.length - 1, to))]?.focus(); return; }
        if (event.key.length !== 1 || event.key === " " || event.ctrlKey || event.metaKey || event.altKey) return;
        focusByPrefix(typeAhead.current, event.key, buttons, index);
      }}><DataTable flat centerRows caption={t("picker.contents")} columns={columns} rows={results.map(row => ({ key: row.path, cells: [
        <ListRow id={row.path} title={row.name} icon={row.folder ? "thread.directory" : "artifact.text"} selected={row.path === choice} disabled={busy}
          pickerResult onSelect={() => chooseResult(row, false)}
          onActivate={row.folder ? undefined : () => chooseResult(row, true)} />,
        row.modified === null ? "—" : new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(row.modified * 1000),
        row.bytes === null ? "—" : `${(row.bytes / 1024).toFixed(1)} KB`,
      ] }))} /></div>
    </>} />;
}
