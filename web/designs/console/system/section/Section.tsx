import { InlineSentence } from "../InlineText";
import { refusalReason } from "../../../../ui-core/src/refusal-words";
import { Heading } from "../heading-level";
import { External } from "../components/External";
import { ByteSizeValue, ClockTimeValue, CountPhrase, CountValue, countFact, hiddenCount, StableValue, type CountFact } from "../components/StableValue";
import { AnalyticsTable } from "./analytics-table";
import { clockTime, displayPath, Elapsed, formatProperty, instructionState, valueNote } from "./values";
import { renderSpeakerFacts } from "./speaker";
import { EffortControl } from "../components/ModelPicker/EffortControl";
import { ConnectionModelBinding } from "../components/ModelPicker/ConnectionModelBinding";
import { PairingQr } from "../components/PairingQr";
import type { ComponentChildren, ComponentProps, JSX } from "preact";
import { useCallback, useContext, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type ReadonlySignal } from "@preact/signals";
import { deliveryStateLabel } from "../../../../ui-core/src/status";
import type { Translate } from "../../../../ui-core/src/i18n";
import { activityStatusLabel, formatBytes, formatClock, formatDateTime, formatDuration, formatNumber, isImeKeydown, parseTime } from "../../../../ui-core/src";
import { AppFrame } from "../components/AppFrame";
import { CompositionBar, CompositionKey } from "../components/CompositionBar";
import { Chart } from "../components/Chart";
import { DataTable, EmbeddedTableLayout, tableLayout } from "../components/DataTable";
import { LogBlock } from "../components/LogBlock";
import { ButtonGroup } from "../components/ButtonGroup";
import { Check } from "../components/Check";
import { ActionRow, Button, ContinuationButton, IconButton } from "../components/Button";
import { Icon } from "../components/Icon";
import { ListRow, readOnlyRow, rowButton, rowChoice } from "../components/ListRow";
import { Notice } from "../components/Notice";
import { Field } from "../components/Field";
import { CopyButton } from "../components/CopyButton";
import { LocationPath } from "../components/LocationPath";
import { CompactionTable } from "./compaction-table";
import { SectionLanguage } from "./language";
import { ACTION_PENDING, ConnectionStatus, type Control, control as controlOf, pageBlock, READY, running } from "../connection-status";
import { PanelBack, SectionPage } from "./navigation";
import { INDEX_CONTENT } from "./spec";
import { StatusMark } from "../components/StatusMark";
import { RowMenu, RowMenuTrigger, useRowMenu } from "../components/useRowMenu";
import { Switch } from "../components/Switch";
import type { ListRowSpec, PropertyValue, PropertyRowSpec, SectionSpec, LabelOnlySectionSpec, ViewSpec } from "./spec";
import "./list-section.css";

const stateLabel = {
  loading: "common.loading",
  partial: "panel.partial",
  empty: "panel.emptyList",
  failed: "section.readFailed",
  stale: "activity.refreshFailed",
  "sign-in-needed": "owners.signIn",
  unavailable: "common.notReadable",
  "retained-unavailable": "owners.unavailable",
} as const;

function SpeakerSlot({ fact, t }: { fact: Extract<NonNullable<NonNullable<ListRowSpec["line2"]>["left"]>, { kind: "speaker" }>; t: Translate }) {
  const display = renderSpeakerFacts(fact.speaker, fact.title, t);
  return <>{display.label}{display.header?.fallbackId && <> {display.header.fallbackId}</>}{display.claim && <> {display.claim}</>}
    {fact.waitingOnOwnAsk && <> {t("convo.relation.awaiting_own_ask")}</>}</>;
}

function storageValue(value: NonNullable<ListRowSpec["storageValue"]>, t: Translate, language: string): ComponentChildren {
  switch (value.kind) {
    case "unreported": return t("common.notReported");
    case "bytes": return <span data-tone={value.atLimit ? "bad" : undefined}><ByteSizeValue bytes={value.bytes} lowerBound={value.lowerBound} /></span>;
    case "measure-state": return t(value.state === "measuring" ? "largeThreads.rowMeasuring" : value.state === "unreadable" ? "largeThreads.unreadable" : "largeThreads.unmeasured");
    case "count-phrase": return <CountPhrase locale={language} pattern={value.pattern} facts={value.facts} />;
    case "clock-time": return <time dateTime={value.iso}>{formatClock(value.iso, false, value.localDate, language)}</time>;
  }
}

/** The wide title track reserves a lane for title-line fields even when their values have not arrived. */
function reservesTitleValue(row: ListRowSpec): boolean {
  if ("navigation" in row) return false;
  if (row.target.kind === "choose") return "reason" in row.target;
  return "value" in row && row.valuePlacement !== "secondary";
}

function hasTitleValueLane(row: Exclude<ListRowSpec, { navigation: unknown }>): boolean {
  return "mark" in row && !!row.mark && row.mark.kind !== "execution" && row.valuePlacement !== "secondary";
}

function boundRow(row: ListRowSpec, t: Translate, language: string, clock?: ReadonlySignal<number>, connectionStatus?: string): ComponentProps<typeof ListRow> {
  const mark = "mark" in row ? row.mark : undefined;
  const markNode = !mark || mark.kind === "execution" ? undefined : mark.kind === "icon" ? <Icon role={mark.icon} size="small" /> : mark.kind === "thread-status"
    ? <StatusMark status={mark.state} label={mark.label ?? activityStatusLabel(t, mark.state)} word={false} />
    : <StatusMark shell status={mark.state} label={activityStatusLabel(t, mark.state)} word={false} />;
  const target = row.target.kind === "none" ? readOnlyRow : row.target.kind === "open" ? rowButton(row.target.open, undefined, row.target.triggerRef)
    : row.target.kind === "choose" ? rowChoice(row.target.choose, row.target.disabled)
    : { kind: "link" as const, href: row.target.href, onNavigate: row.target.navigate };
  if ("navigation" in row) return { id: row.id, title: row.title, navigation: true,
    target: row.target.kind === "open" && row.block ? rowButton(row.target.open, undefined, row.target.triggerRef, controlOf(row.block, connectionStatus).state) : target };
  const control = row.control;
  const action = row.action;
  const value = row.value && (row.value.kind === "guide-config-owned" ? t("guide.configOwned") : row.value.kind === "instruction-state" ? instructionState(t, row.value.state) : row.value.kind === "definition-state" ? t(row.value.enabled ? "schedule.on" : "schedule.off") : row.value.kind === "attachment-kind" ? t(row.value.image ? "panel.attachmentImage" : "panel.attachmentFile") : (row.value.kind === "thread-status" ? row.value.label : undefined) ?? activityStatusLabel(t, row.value.state));
  const storage = row.storageValue;
  const holder = row.pendingInput?.holder;
  const line = row.line2;
  const left = line?.left;
  const right = line?.right;
  const connection = left?.kind === "connection" ? <>
    {left.model ? <code>{left.model}</code> : t("config.noDefaultModel")}
    {left.default && <> / {t("model.effort.default")}</>}
    <> / {t(`config.connectionCredential.${left.credential}`)}</>
  </> : undefined;
  const leftText = !left ? undefined  : left.kind === "connection" ? connection : left.kind === "speaker" ? <SpeakerSlot fact={left} t={t} /> : left.kind === "command" ? left.command : left.kind === "path" ? displayPath(left.path, left.home) : left.kind === "excerpt" ? left.text : left.kind === "delivery" ? deliveryStateLabel(t, left.state) : left.kind === "revision" ? `v${left.version}` : left.name;
  const started = right?.kind === "elapsed" ? parseTime(right.startedAt) : undefined;
  const topValue = hasTitleValueLane(row);
  const rightText = right?.kind === "compact-date" ? new Date(right.iso).toLocaleDateString(language, { month: "numeric", day: "numeric" })
    : right?.kind === "duration" ? formatDuration(right.ms) : right?.kind === "size" ? formatBytes(right.bytes)
    : undefined;
  const choiceDate = row.target.kind === "choose" ? row.target.date : undefined;
  const choiceValue = row.target.kind === "choose" && row.target.disabled && row.target.reason ? row.target.reason
    : choiceDate ? <time dateTime={choiceDate.iso}>{formatDateTime(choiceDate.iso, language)}</time>
    : row.target.kind === "choose" ? row.target.reason : undefined;
  return {
    execution: mark?.kind === "execution" ? { facts: { title: row.title, ...mark }, t, clock } : undefined,
    card: true, id: row.id, settingId: row.settingId, selected: row.selected, waiting: row.waiting, title: row.title, target, leading: markNode, stacked: !!mark && (!!row.pendingInput || !!line || !topValue), titleLane: row.pendingInput ? "pending-input" : undefined, trailingValue: row.target.kind === "choose" ? choiceValue : topValue ? value : undefined,
    check: row.check && { label: row.check.label, checked: row.check.checked, onToggle: row.check.toggle }, description: row.description, endCount: row.endCount,
    holder: holder && <>{t("panel.heldBy")}: {holder.kind === "run" ? holder.label ?? t("core.run") : holder.label ?? t("output.shellSummary")}</>,
    error: row.feedback?.kind === "error" ? row.feedback.message : undefined,
    menuLabel: row.menu?.label,
    actions: row.menu?.items.map(item => ({ key: item.id, icon: item.icon, label: item.label, disabled: item.disabled, disabledReason: item.disabledReason,
      destructive: item.destructive, modalHandoff: item.modalHandoff, run: item.run, href: item.href })),
    storage: storage && { depth: row.storageDepth, fact: typeof row.storageFact === "object" ? <CountPhrase locale={language} pattern={row.storageFact.pattern} facts={{ count: row.storageFact.count }} /> : row.storageFact,
      title: row.storageKey ? <CompositionKey part={row.storageKey} label={row.title} /> : undefined,
      size: storageValue(storage, t, language) },
    facts: line || row.valuePlacement === "secondary" ? {
      left: leftText,
      right: right?.kind === "time" ? { kind: "full-timestamp", iso: right.iso, label: new Date(right.iso).toLocaleString(language) }
        : right && { kind: "value", content: right.kind === "exact" || right.kind === "lower-bound"
          ? <CountValue fact={countFact(right.n, right.kind === "exact")} locale={language} />
          : right.kind === "clock-time" ? <ClockTimeValue iso={right.iso} value={clockTime(right.iso, language)} />
          : <StableValue kind="elapsed" value={clock && started !== undefined ? <Elapsed clock={clock} started={started} /> : rightText} /> },
      status: row.valuePlacement === "secondary" ? { label: value } : undefined,
    } : undefined,
    feedback: row.artifactReveal && <>
      <span role="status" data-artifact-reveal-status="" class={row.artifactReveal.status === "revealed" ? "artifact-reveal-message" : undefined}>
        {row.artifactReveal.status === "revealed" ? t("artifact.reveal.revealed") : null}
      </span>
      {row.artifactReveal.status && row.artifactReveal.status !== "revealed" && row.artifactReveal.status !== "busy_request" &&
        <span role="alert" class="artifact-reveal-message">{t(`artifact.reveal.${row.artifactReveal.status}`)}</span>}
    </>,
    // The action's name is its visible label, then the row's title (WCAG 2.5.3: the label comes first).
    afterActions: action ? <span data-row-text-action="">{action.copy ? <CopyButton treatment="text" text={action.copy.text} label={action.label} name={`${action.label} ${row.title}`} state={action.state}
      copiedLabel={action.copy.copiedLabel} failedLabel={action.copy.failedLabel} />
      : <Button variant="ghost" state={action.state} reason={action.reason} aria-expanded={action.expanded} label={`${action.label} ${row.title}`} onClick={event => action.run(event.currentTarget)}>{action.label}</Button>}</span> : control && <span data-row-control={control.kind}>{control.kind === "switch"
      ? <Switch hideStateLabel label={control.label} stateLabel={t(control.on ? "schedule.on" : "schedule.off")} checked={control.on} {...controlOf(control.block, connectionStatus)} onChange={control.change} />
      : <Button tooltipSlot variant="ghost" icon actionTooltip={control.label} label={control.label}
        {...controlOf(control.block, connectionStatus)} onClick={event => control.run(event.currentTarget)}><Icon role={control.icon} size="small" /></Button>}</span>,
  };
}

/** A text setting over its draft (Studio issue 676): typing is local, so the field is never disabled. A refused text is marked and described by its row's message. */
function ConfigText({ editor, feedback, label, t }: { feedback?: PropertyRowSpec["feedback"]; editor: Extract<NonNullable<PropertyRowSpec["editor"]>, { kind: "config-text" }>; label: string; t: Translate }) {
  const refused = feedback?.kind === "error";
  return <Field ariaLabel={label} aria-describedby={[editor.describedBy, refused && feedback.id].filter(Boolean).join(" ") || undefined} aria-invalid={refused || undefined}
    class="mono" inputMode={editor.entry === "integer" ? "numeric" : editor.entry === "size" ? "text" : undefined} enterKeyHint={editor.entry === "size" ? "done" : undefined}
    placeholder={t("config.notSet")} value={editor.text}
    onInput={event => editor.input(event.currentTarget.value)}
    onKeyDown={event => {
      if (isImeKeydown(event)) return;
      if (event.key === "Enter") editor.commit(true);
      if (event.key === "Escape") editor.discard();
    }}
    onBlur={() => editor.commit(false)} />;
}

/**
 * A control while the connection is lost: unavailable, named by the status bar's connection status `by` (Studio issue 603),
 * unless its own action runs (running wins). A region whose action runs gives its controls `running` itself (Studio issue 629).
 */
function shared(own: Control, by: string | undefined): Control {
  return by === undefined || own.state.kind === "running" ? own : { state: { kind: "unavailable", by } };
}

function PropertyEditor({ editor, feedback, label, labelId, value, t, blockedBy, choiceReasonId }: { choiceReasonId?: string; labelId?: string; feedback?: PropertyRowSpec["feedback"]; blockedBy?: string; label: string; value: ComponentChildren; editor: NonNullable<PropertyRowSpec["editor"]>; t: Translate }) {
  const connectionStatus = useContext(ConnectionStatus);
  if (editor.kind === "copy") return <span class="section-property-copy">{value}<CopyButton text={editor.text} label={editor.label} copiedLabel={t("code.copied")} failedLabel={t("output.copyFailed")} /></span>;
  if (editor.kind === "config-model") return <ConnectionModelBinding readConnections={editor.readConnections} browse={editor.browse} t={t} label={editor.chooserLabel} control={shared(editor.control, blockedBy)} readChoice={editor.readChoice} onSave={editor.change} />;
  if (editor.kind === "config-effort") {
    // While its own save runs the segments are running, and no line comes and goes under them (Studio issue 629).
    return <EffortControl label={label} value={editor.current} reset={editor.rejection}
      labels={{ default: t("model.effort.default"), low: "low", medium: "medium", high: "high", other: t("model.effort.other") }}
      state={shared(editor.control, blockedBy).state} onSelect={editor.change} onCommit={editor.change} />;
  }
  if (editor.kind === "config-text") return <ConfigText editor={editor} feedback={feedback} label={label} t={t} />;
  if (editor.kind === "config-choice") {
    const own = shared(editor.control, blockedBy);
    return <ButtonGroup label={label}>
      {editor.choices.map(choice => <Button variant="outline" key={choice} reasonSlot
        state={choiceReasonId && own.state.kind === "ready" ? { kind: "unavailable", by: choiceReasonId } : own.state}
        aria-describedby={own.state.kind !== "ready" ? choiceReasonId : undefined}
        aria-pressed={editor.current === choice} onClick={() => editor.change(choice)}>{choice}</Button>)}
    </ButtonGroup>;
  }
  if (editor.kind === "config-boolean") {
    const own = shared(editor.control, blockedBy);
    // Inherit keeps its own reason while already inherited, whatever else runs (Studio issue 624).
    const inherit = editor.current === undefined ? { state: own.state.kind === "running" ? own.state : READY, reason: t("config.alreadyInherited") } : own;
    return <ButtonGroup label={label}>
      {([true, false] as const).map(on => <Button variant="outline" key={String(on)} {...own} reasonSlot aria-pressed={editor.current === on} onClick={() => editor.change(on)}>{t(on ? "config.on" : "config.off")}</Button>)}
      {editor.inherit && <Button variant="outline" {...inherit} reasonSlot aria-pressed={editor.current === undefined} onClick={editor.inherit}>{t("config.inherit")}</Button>}
    </ButtonGroup>;
  }
  if (editor.kind === "config-index-content") return <fieldset class="settings-checks" aria-labelledby={labelId} disabled={shared(editor.control, blockedBy).state.kind !== "ready"}>
    {INDEX_CONTENT.map(kind => <Check key={kind} checked={editor.selected.includes(kind)} onChange={on => editor.change(on ? [...editor.selected, kind] : editor.selected.filter(value => value !== kind))}>{t(`set.kind.${kind}`)}</Check>)}
  </fieldset>;
  if (editor.kind === "update") return <PropertyUpdate blockedBy={blockedBy} editor={editor} label={label} value={value} t={t} />;
  if (editor.kind === "switch") return <Switch label={editor.label} stateLabel={t(editor.on ? "schedule.on" : "schedule.off")} checked={editor.on} describedBy={editor.describedBy} {...controlOf(editor.block, connectionStatus)} onChange={editor.change} />;
  if (editor.kind === "location") return <LocationPath key={editor.path} path={editor.path}>
    <CopyButton treatment="text" text={editor.path} canCopy={editor.current} label={t("set.locationsCopy")}
      copiedLabel={t("set.locationsCopied")} failedLabel={t("output.copyFailed")} />
    {editor.reveal && <Button variant="ghost" onClick={editor.reveal}>{t("set.locationsReveal")}</Button>}
  </LocationPath>;
  if (editor.kind === "integer-entry") return <Field ariaLabel={label} inputMode="numeric" value={editor.draft}
    onInput={event => editor.input(event.currentTarget.value)} onBlur={event => editor.commit(event.currentTarget.value)}
    onKeyDown={event => {
      if (isImeKeydown(event)) return;
      if (event.key === "Enter") editor.commit(event.currentTarget.value);
      if (event.key === "Escape") editor.discard();
    }} />;
  if (editor.kind === "decimal") return <Field ariaLabel={label} type="number" min={String(editor.min)} step={String(editor.step)} inputMode="decimal" value={editor.draft} onInput={event => editor.input(event.currentTarget.value)} />;
  if (editor.kind === "choose") return <select onChange={event => editor.select(event.currentTarget.value)}>{editor.choices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}</select>;
  return <form onSubmit={event => { event.preventDefault(); const value = new FormData(event.currentTarget).get("value"); if (typeof value === "string") editor.apply(value); }}>
    <input name="value" defaultValue={editor.initial} /><button type="submit">{t("threadSettings.save")}</button></form>;
}

function PropertyUpdate({ editor, label, value, t, blockedBy }: { blockedBy?: string; editor: Extract<NonNullable<PropertyRowSpec["editor"]>, { kind: "update" }>; label: string; value: ComponentChildren; t: Translate }) {
  const root = useRef<HTMLDivElement>(null);
  const draft = editor.draft;
  const editing = draft !== undefined;
  useLayoutEffect(() => { if (editing) root.current?.querySelector<HTMLElement>("input,select")?.focus(); }, [editing]);
  const own = shared(editor.control, blockedBy);
  const closed = own.state.kind !== "ready" || !!own.reason;
  if (!draft) return <Button variant="plain" class="section-property-trigger" buttonRef={editor.trigger} aria-label={editor.label} {...own} onClick={editor.open}><span class="section-property-text">{value}</span><Icon role="settings.picker" size="small" /></Button>;
  return <div class="section-property-editor" ref={root} onKeyDown={event => {
    if (isImeKeydown(event) || closed || draft.pickerOpen) return;
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); draft.cancel(); }
    if (event.key === "Enter" && (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) { event.preventDefault(); draft.save(); }
  }}>
    {draft.choices ? <Field ariaLabel={label} as="select" value={draft.value} disabled={closed} options={draft.choices} onSelectChange={draft.change} />
      : <Field ariaLabel={label} value={draft.value} disabled={closed} onInput={event => draft.change(event.currentTarget.value)} />}
    {draft.browse ? <Button variant="ghost" buttonRef={draft.browse.trigger} {...own} onClick={draft.browse.open}>{t("picker.browse")}</Button>
      : draft.browseUnavailable && <span class="muted caption">{draft.browseUnavailable}</span>}
    <div class="band end">
      {draft.reset && <Button variant="ghost" {...own} onClick={draft.reset}>{t("threadSettings.reset")}</Button>}
      <Button variant="ghost" {...own} onClick={draft.cancel}>{t("threadSettings.cancel")}</Button>
      <Button variant="primary" {...own} onClick={draft.save}>{t("threadSettings.save")}</Button>
    </div>
  </div>;
}

/** One diagnostic fact as Section's own Property row; an absent fact takes no row (Studio issue 549). */
function DiagnosticRow({ label, children }: { label: string; children: ComponentChildren }) {
  return <dl class="section-value-row" data-row-family="property"><dt>{label}</dt><dd>{children}</dd></dl>;
}

function EmbeddedView({ view, title, t, language }: { view: ViewSpec; title: string; t: Translate; language: string }) {
  switch (view.kind) {
    case "composition-bar": return <CompositionBar total={view.total} subtotal={view.subtotal} parts={[...view.parts]} />;
    case "qr-code": return <PairingQr value={view.url} label={view.label} url={view.url} />;
    case "copyable-command": return <div class="section-copyable-command"><code>{view.command}</code>
      <CopyButton text={view.command} label={t("code.copy")} copiedLabel={t("code.copied")} failedLabel={t("code.copyFailed")} /></div>;
    case "log": return <LogBlock text={view.text} boxed />;
    case "diagnostic": return <div class="section-diagnostic">
      {view.code || view.message || view.hint || view.operationId ? <div data-owner-diagnostic="">
        {view.code ? <DiagnosticRow label={t("diagnostic.field.code")}><code>{view.code}</code></DiagnosticRow> : null}
        {view.message ? <DiagnosticRow label={t("diagnostic.field.reason")}>{view.message}</DiagnosticRow> : null}
        {view.hint ? <DiagnosticRow label={t("diagnostic.field.hint")}>{view.hint}</DiagnosticRow> : null}
        {view.operationId ? <DiagnosticRow label={t("diagnostic.field.operation")}><code>{view.operationId}</code></DiagnosticRow> : null}
      </div> : null}
      {view.notes.map((note, index) => <p key={index}>{note}</p>)}
    </div>;
    case "form": return <form class="section-form" onSubmit={event => {
      event.preventDefault();
      if (view.action.state.kind === "ready" && !view.action.reason) view.submit();
    }}>
      <Field label={view.field.label} value={view.field.value} maxLength={view.field.maxLength} onInput={event => view.field.change(event.currentTarget.value)} />
      <div class="section-form-submit"><Button type="submit" variant="primary" state={view.action.state} reason={view.action.reason}>{view.action.label}</Button></div>
      {view.refusal && <Notice tone="bad">{view.refusal}</Notice>}
    </form>;
    case "app-frame": return <AppFrame title={view.title} url={view.admittedUrl} hidden={view.hidden} />;
    case "compaction-table": return <CompactionTable t={t} language={language} events={view.events} weights={view.weights} dateKey={view.dateKey} />;
    case "analytics-table": return <AnalyticsTable view={view} title={title} t={t} language={language} />;
    case "data-table": return <DataTable caption={view.caption ?? title} centerRows={view.centerRows}
      columns={view.columns.map(column => typeof column === "string" ? { label: column } : column)}
      rows={view.rows.map(row => ({ key: row.id, cells: row.cells.map(value => {
        switch (value.kind) {
          case "index-model": return <code>{value.connection ?? ""} / {value.model ?? ""}</code>;
          case "index-state": return <>{value.state}{value.selected && <span class="muted caption section-value-note">{t("res.space.selected")}</span>}</>;
          default: return formatProperty(value, t, language);
        }
      }) }))} />;
    case "chart": return <Chart title={title} kind={view.plot} series={[...view.series]}
      points={view.points.map(point => ({ key: point.id, label: point.label, values: point.values }))}
      format={value => formatNumber(value, language)} ariaSummary={title} tableLabel={title}
      categoryLabel={view.categoryLabel} noData={t("panel.emptyList")} />;
  }
}

/** Components and formatters are private to this typed entry point. */
type SectionProps = { t: Translate; subject: string; clock?: ReadonlySignal<number>; language?: string }
  & ({ spec: SectionSpec; labelOnly?: undefined } | { spec: LabelOnlySectionSpec; labelOnly: true });
export function Section({ spec, labelOnly, t, subject, clock, language: formatterLanguage }: SectionProps) {
  const modelLanguage = useContext(SectionLanguage)?.value;
  const connectionStatus = useContext(ConnectionStatus);
  const language = modelLanguage ?? formatterLanguage ?? "en";
  const { state, more, headingAction } = spec;
  const active = state === "ready" || state === "stale";
  const list = spec.rows?.every(row => row.family === "list") ? spec.rows as readonly ListRowSpec[] : undefined;
  const page = useContext(SectionPage);
  const opener = useRef<HTMLButtonElement>(null), back = useRef<HTMLButtonElement>(null), restore = useRef(false);
  const section = useRef<HTMLElement>(null), continuationButton = useRef<HTMLButtonElement>(null);
  const continuationMessage = useId();
  const feedbackPrefix = useId();
  const [handoff, setHandoff] = useState<{ ids?: readonly string[] }>();
  useLayoutEffect(() => {
    if (!handoff?.ids) return;
    if (document.activeElement === continuationButton.current) {
      const target = [...(section.current?.querySelectorAll<HTMLElement>("[data-panel-row-id]") ?? [])]
        .find(row => handoff.ids!.includes(row.dataset.panelRowId!));
      target?.querySelector<HTMLElement>("[data-panel-row-trigger]")?.focus();
    }
    setHandoff(undefined);
  }, [handoff]);
  const full = page?.active?.id === subject && page?.active?.group === undefined;
  const cap = 5;
  const hidden = list && hiddenCount(Math.min(cap, list.length), list.length, spec.count);
  const capped = !!page && !full && hidden !== undefined && !spec.completeFacts;
  const showAll = (fact: CountFact) => <span><CountPhrase locale={language} pattern={t("panel.showAll")} facts={{ n: fact }} /></span>;
  const rows = active || state === "retained-unavailable" ? list?.slice(0, capped ? cap : undefined) : undefined;
  useLayoutEffect(() => () => page?.retire({ id: subject }), [subject]);
  useLayoutEffect(() => {
    if (full) back.current?.focus();
    else if (restore.current) { restore.current = false; opener.current?.focus(); }
  }, [full]);
  const values = active && !list ? spec.rows : undefined;
  // A row blocked by the lost connection names the status bar's connection status (Studio issue 603).
  const rowBlocker = (row: PropertyRowSpec) => row.sharedBlocker ? connectionStatus : undefined;
  const status = state === "ready" ? (more?.pending && !more.owner ? t(stateLabel.loading) : undefined)
    : state === "empty" ? undefined : t(stateLabel[state]);
  const statusLine = <p class="section-status" role="status" data-section-slot="status">{status}</p>;
  const failed = state === "stale" || state === "failed";
  const failureSummary = failed && spec.failureSubject
    ? t(state === "stale" ? "section.namedStale" : "section.namedFailure", { subject: spec.failureSubject }) : status;
  const reason = failed && spec.failureSubject && spec.failureEvidence
    ? refusalReason(t, spec.failureEvidence.operation, spec.failureEvidence.error) : undefined;
  const retry = spec.retry && (state === "stale" || state === "failed") ? <Button variant="retry" data-section-slot="retry"
    {...controlOf(spec.retry.blockedBy === "connection" ? { kind: "connection" } : spec.retry.busy ? { kind: "running", words: t("common.loadingRows") } : undefined, connectionStatus)} onClick={spec.retry.run}>{t("action.retry")}</Button> : undefined;
  const openContinuation = () => {
    if (!more) return;
    const result = more.open();
    if (!result || document.activeElement !== continuationButton.current) return;
    setHandoff({});
    void result.then(ids => setHandoff(ids?.length ? { ids } : undefined));
  };
  const continuation = (more || handoff) && <Notice key="continuation-lane" lane="section" tone={more?.retry ? "bad" : undefined}
    actions={<ContinuationButton key="continuation" buttonRef={continuationButton} retry={!!more?.retry} t={t} data-section-slot="continuation"
      aria-describedby={more?.retry ? continuationMessage : undefined}
      {...controlOf(pageBlock(more?.blocked === "unavailable" ? "unavailable" : more?.pending || !more ? "busy" : more.blocked, t("common.loadingRows")), connectionStatus)}
      onClick={openContinuation}>{!more || more.hidden === "unknown" ? more?.owner ? t("owners.moreNamed", { owner: more.owner }) : t("section.showMore") : showAll(more.hidden)}</ContinuationButton>}>
    <span id={continuationMessage}>{t("section.moreFailed")}</span>
  </Notice>;
  const menuOwnerRef = useRef<HTMLSpanElement | null>(null);
  const bindHeadingMenu = useCallback((node: HTMLSpanElement | null) => {
    const previous = menuOwnerRef.current;
    menuOwnerRef.current = node;
    if (node || !previous?.isConnected) return;
    const title = previous.closest('[data-section-slot="heading"]')?.querySelector<HTMLElement>('h2[tabindex="-1"],h3[tabindex="-1"]');
    if (!title) return;
    const doc = previous.ownerDocument;
    const menuId = previous.querySelector("[aria-controls]")?.getAttribute("aria-controls");
    const active = doc.activeElement;
    if (active && (previous.contains(active) || (menuId && doc.getElementById(menuId)?.contains(active)))) {
      title.focus();
    }
  }, []);
  const menu = useRowMenu(headingAction?.kind === "menu" ? { label: headingAction.label,
    entries: headingAction.items.map(item => ({ key: item.id, label: item.label, icon: item.icon, destructive: item.destructive,
      disabled: item.disabled, disabledReason: item.disabledReason, onSelect: item.run, href: item.href })) } : undefined);
  const compactHeading = headingAction?.kind === "icon" && headingAction.compact;
  const headingControl = headingAction?.kind === "action" ? controlOf(headingAction.block, connectionStatus) : undefined;
  const action = headingAction?.kind === "icon" ? <IconButton glyph={headingAction.icon} label={headingAction.label}
    compactIcon={headingAction.compact} {...controlOf(headingAction.block, connectionStatus)} onClick={event => headingAction.run(event.currentTarget)} /> : headingAction?.kind === "action"
    ? headingAction.href === undefined
      ? <Button tooltipSlot {...headingControl!} label={headingAction.name} variant="ghost" buttonRef={headingAction.buttonRef} onClick={event => headingAction.run(event.currentTarget)}>{headingAction.label}</Button>
      : <Button label={headingAction.name} variant="ghost" href={headingAction.href}>{headingAction.label}</Button>
    : headingAction?.kind === "external" ? <External href={headingAction.href} name={`${headingAction.label}: ${spec.title}`}>{headingAction.label}</External>
    : headingAction?.kind === "menu" ? <span ref={bindHeadingMenu} data-row-menu-owner=""><RowMenuTrigger menu={menu} /><RowMenu menu={menu} /></span> : undefined;
  const view = spec.view;
  const layout = view?.kind === "analytics-table" || view?.kind === "data-table" ? tableLayout(view.flat, view.compact)
    : view?.kind === "compaction-table" ? tableLayout() : undefined;
  if (page?.active && !full) return null;
  const card = <section ref={section} class="sect" lang={modelLanguage} aria-label={spec.title} data-setting-id={spec.settingId} data-section="" data-section-state={state}>
    {!labelOnly && <div class="section-heading" data-section-slot="heading" data-inspector-heading="true"><div class="section-title"><Heading headingRef={spec.headingRef} tabIndex={spec.headingRef ? -1 : undefined}>
      <span class={compactHeading ? "section-heading-label" : undefined} title={compactHeading ? spec.title : undefined}>{spec.title}</span><CountValue className="sect-count" fact={spec.count} locale={language} /></Heading></div><span class="section-action-lane" data-section-slot="action-lane">{action}</span></div>}
    <div data-section-body="" data-table-layout={layout} data-disclosure-only={list ? !list.some(reservesTitleValue) || undefined : undefined} data-reserved-control={list?.some(row => row.control) || undefined}>
      {status && (failed ? <Notice key="section-failure" tone="bad" actions={retry}><span data-section-slot="status">{reason && failureSummary ? t("refusal.joinSentences", { left: failureSummary, right: reason }) : failureSummary}</span></Notice> : statusLine)}
      {state === "empty" && <p class="section-status" data-section-slot="empty">{t(stateLabel.empty)}</p>}
      {rows?.map(row => <ListRow key={row.id} {...boundRow(row, t, language, clock, connectionStatus)} sectionFamily="list" />)}
      {values?.map(row => {
        if (row.family === "list") return null;
        if (row.value.kind === "shortcut") return <dl key={row.id} class="section-shortcut-row" data-unavailable={row.value.unavailable || undefined}>
          <dt><Icon role={row.value.icon} size="small" /><span>{row.label}</span>
          </dt>
          <dd>{row.value.strike ? <s>{formatProperty(row.value, t, language, clock)}</s> : formatProperty(row.value, t, language, clock)}</dd>
          <dd class="section-shortcut-source">{t(row.value.unavailable ? "shortcuts.unavailable" : row.value.custom ? "shortcuts.custom" : "shortcuts.default")}</dd>
          {row.value.winners?.map(winner => <dd class="section-shortcut-winner" key={`${winner.scope}:${winner.command}`}>
            <Icon role={winner.icon} size="small" /><span>{winner.scope && `${t(winner.scope)}: `}{t(winner.command)}</span>
            {winner.unavailable && <span class="section-shortcut-unavailable">{t("shortcuts.unavailable")}</span>}
          </dd>)}
        </dl>;
        const editor = row.family === "property" ? row.editor : undefined;
        const blockedBy = row.family === "property" && row.sharedBlocker?.edit ? rowBlocker(row) : undefined;
        const choiceReason = editor?.kind === "config-choice" ? shared(editor.control, blockedBy).reason : undefined;
        const labelId = editor?.kind === "config-index-content" ? `${feedbackPrefix}-label-${row.id}` : undefined;
        const choiceReasonId = choiceReason ? `${feedbackPrefix}-choice-${row.id}` : undefined;
        return <dl key={row.id} class="section-value-row" data-row-family={row.family} data-value-text={row.value.kind === "reported-model" || undefined} data-setting-id={row.family === "property" ? row.settingId : undefined} data-highlighted={row.family === "property" && row.highlighted || undefined}>
          <dt id={labelId}>{row.family === "property" && row.compositionKey ? <CompositionKey part={row.compositionKey} label={row.label} /> : row.label}</dt><dd data-tone={row.value.kind === "connection-check" && row.value.outcome === "failed" ? "bad" : undefined}>{row.family === "property" && row.editor ? <PropertyEditor blockedBy={blockedBy} choiceReasonId={choiceReasonId} editor={row.editor} feedback={row.feedback} label={row.label} labelId={labelId} value={formatProperty(row.value, t, language, clock)} t={t} /> : formatProperty(row.value, t, language, clock)}</dd>
          {valueNote(row.value, t) && <dd class="section-value-note">{valueNote(row.value, t)}</dd>}
          {/* A message has its own row right under its setting, before the help; the field and label never move (Studio issue 676). */}
          {choiceReason && <dd role="status" id={choiceReasonId}>{choiceReason}</dd>}
          {row.family === "property" && row.feedback && <dd id={row.feedback.id} role={row.feedback.kind === "error" ? "alert" : "status"}>{typeof row.feedback.message === "string" ? row.feedback.message : <InlineSentence parts={row.feedback.message} />}{row.feedback.undo && <Button {...shared(row.feedback.undo.control, row.sharedBlocker?.undo ? rowBlocker(row) : undefined)} variant="ghost" onClick={row.feedback.undo.run}>{t("config.undo")}</Button>}</dd>}
          {row.family === "property" && row.help && <dd class="section-value-help" id={row.help.id}>{row.help.text}{row.help.link && <> <a class="nav-link" href={row.help.link.href}>{row.help.link.label}</a></>}</dd>}
        </dl>;
      })}
      {active && spec.view ? <div data-embedded-view={spec.view.kind}><EmbeddedTableLayout.Provider value={layout}><EmbeddedView view={spec.view} title={spec.title} t={t} language={language} /></EmbeddedTableLayout.Provider></div> : null}
      {active && capped && <div data-section-slot="continuation-lane"><Button variant="list-action" buttonRef={opener} data-section-slot="show-all" onClick={() => page?.open({ id: subject })}>
        {showAll(hidden)}<span class="section-drill-in-cue"><Icon role="list.openDetail" size="small" /></span>
      </Button></div>}
      {!capped && continuation}
      {spec.actions && <div data-section-slot="actions">
        {/* Each place keeps its action from start to end; a replacing action takes the same Button, so focus stays (Studio issue 671). */}
        <ActionRow>{spec.actions.items.map((item, index) => {
          const onClick: JSX.MouseEventHandler<HTMLButtonElement> = event => item.run(event.currentTarget);
          const props = { tooltipSlot: true, buttonRef: item.buttonRef, ...controlOf(item.block, connectionStatus), onClick };
          const label = item.icon ? <><Icon role={item.icon} size="small" /><span data-icon-label="">{item.label}</span></> : item.label;
          return item.variant ? <Button key={index} variant={item.variant} {...props}>{label}</Button>
            : <Button key={index} variant="ghost" {...props}>{label}</Button>;
        })}</ActionRow>
      </div>}
    </div>
  </section>;
  return full && page ? <div>
    <div class="panel-detail-head"><PanelBack t={t} tabLabel={page.tabLabel} buttonRef={back}
      onBack={() => { restore.current = true; page.open(); }} /></div>
    {card}
  </div> : card;
}
