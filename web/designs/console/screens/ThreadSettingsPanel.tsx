import { CorePathPicker, pathPickerOwner, type PathPickerModel } from "./CorePathPicker";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Cancel, type Outcome, type ThreadDetails } from "../../../data/src";
import { isImeKeydown, readThreadSettings, type AppModel, type MessageKey } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { ButtonGroup } from "../system/components/ButtonGroup";
import { Field } from "../system/components/Field";
import { Markdown } from "../system/components/Message";
import { WorkSheet } from "../system/components/WorkSheet";
import { Section } from "../system/components/Section";
import { SettingRow } from "../system/components/SettingRow";
import { SettingFeedbackLine } from "./SettingsConfig";

export type RoutedThreadSetting = "title" | "connection" | "model" | "effort";
const hasOtherEditor = (field: FieldName): field is RoutedThreadSetting => field === "title" || field === "connection" || field === "model" || field === "effort";
type FieldName = Parameters<AppModel["ops"]["setThreadSetting"]>[1];
const unreadable = Symbol("unreadable override");
type Value = string | number | boolean | typeof unreadable | undefined;
export type SettingsDestination = { thread: string; field: FieldName; consume(): void };
type Row = { field: FieldName; label: MessageKey; own: Value; inherited?: Value; defaultable?: boolean };
const settingId = (field: FieldName) => `thread.${field}`;

function rows(details: ThreadDetails): { section: MessageKey; entries: Row[] }[] {
  const d = readThreadSettings(details);
  return [
    { section: "set.section.general", entries: [
      { field: "title", label: "threadSettings.title", own: details.title },
      { field: "cwd", label: "threadSettings.cwd", own: d.cwd },
      { field: "agents", label: "threadSettings.agents", own: d.agentsPath },
    ] },
    { section: "set.section.connections", entries: [
      { field: "connection", label: "model.connection", own: d.connection },
      { field: "model", label: "details.model", own: d.model },
      { field: "effort", label: "model.effort", own: d.effort },
      { field: "max_tokens", label: "config.conn.max_tokens", own: d.maxTokensState.kind === "unknown" ? unreadable : d.maxTokens, inherited: d.effectiveMaxTokens, defaultable: true },
    ] },
    { section: "set.section.compaction", entries: [
      { field: "auto_compact_at", label: "thread.auto", own: d.autoCompactAt, inherited: d.effectiveAutoCompactAt, defaultable: true },
      { field: "auto_compact_target_percent", label: "threadSettings.percent", own: d.autoCompactTargetPercent, inherited: d.effectiveAutoCompactTargetPercent, defaultable: true },
      { field: "summary_max_chars", label: "threadSettings.chars", own: d.summaryMaxChars, inherited: d.effectiveSummaryMaxChars, defaultable: true },
      { field: "spill", label: "threadSettings.spill", own: d.spill, inherited: d.effectiveSpill, defaultable: true },
    ] },
  ];
}

function wireValue(value: Value) {
  return typeof value === "boolean" ? value ? "on" : "off" : value === unreadable ? "" : String(value ?? "");
}

type ThreadSettingsModel = PathPickerModel & {
  data: Pick<AppModel["data"], "capabilities">;
  ops: Pick<AppModel["ops"], "setThreadSetting" | "instructionFile">;
  handle: { peek(): { threadId: string } | undefined };
};

export function ThreadSettingsPanel({ model, details, destination, onChangeOwner }: { model: ThreadSettingsModel; details: ThreadDetails; destination?: SettingsDestination | undefined; onChangeOwner?: (field: RoutedThreadSetting) => void }) {
  const t = model.t.value;
  const root = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<FieldName>();
  useLayoutEffect(() => {
    if (!destination) return;
    const row = root.current?.querySelector<HTMLElement>(`[data-setting-id="${settingId(destination.field)}"]`);
    if (!row) return;
    setHighlight(destination.field);
    row.scrollIntoView?.({ block: "nearest" });
    row.querySelector("button")?.focus({ preventScroll: true });
    destination.consume();
  }, [destination]);
  const enabled = model.data.capabilities.value.includes("thread.settings") && model.data.owner.value.state === "connected";
  return <div class="stack" ref={root}>
    {rows(details).map(({ section, entries }) => <Section key={section} title={t(section)}>
      {entries.map(row => {
        const field = row.field;
        return hasOtherEditor(field)
          ? <SettingRow key={field} settingId={settingId(field)} label={t(row.label)} highlighted={highlight === field}
              read={<span class={field === "model" ? "mono" : undefined}>{(typeof row.own === "string" && row.own) || t(field === "title" ? "threadSettings.automatic" : "config.notSet")}</span>}
              control={<Button variant="ghost" aria-label={t("threadSettings.changeNamed", { field: t(row.label) })} disabled={!enabled || !onChangeOwner} onClick={() => onChangeOwner?.(field)}>{t("threadSettings.change")}</Button>} />
          : <ThreadSetting key={field} model={model} row={row} details={details} enabled={enabled} highlighted={highlight === field} />;
      })}
    </Section>)}
  </div>;
}

function InstructionFile({ model, thread, path }: { model: ThreadSettingsModel; thread: string; path: string }) {
  const t = model.t.value;
  const owner = model.data.owner.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : null;
  const description = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [request, setRequest] = useState<{
    owner: typeof owner; cancel: Cancel; result?: Outcome<string>;
  }>();
  useLayoutEffect(() => {
    if (request && request.owner !== owner) setRequest(undefined);
    return () => request?.cancel.cancel();
  }, [request?.cancel, owner]);
  const current = request?.owner === owner ? request : undefined;
  const close = () => { request?.cancel.cancel(); setRequest(undefined); };
  return <>
    <Button panelLink class="mono" buttonRef={button} disabled={!instance} onClick={() => {
      if (!instance || current) return;
      const cancel = new Cancel();
      setRequest({ owner, cancel });
      void model.ops.instructionFile(thread, path, instance, cancel).then(result => {
        if (!cancel.cancelled && model.data.owner.peek() === owner) setRequest({ owner, cancel, result });
      });
    }}>{path}</Button>
    {current && <WorkSheet open title={t("threadSettings.instructionPreview")} describedBy={description}
      close={{ label: t("common.close"), focus: "initial" }} onClose={close} getReturnFocusTarget={() => button.current}>
      <p id={description} class="mono">{path}</p>
      <div class="artifact-preview">
        {!current.result ? <p role="status">{t("artifact.loading")}</p>
          : !current.result.ok ? <p role="alert">{current.result.error.kind === "owner" ? current.result.error.message : t("artifact.noPreview")}</p>
          : <Markdown text={current.result.value} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} />}
      </div>
    </WorkSheet>}
  </>;
}

function ThreadSetting({ model, row, details, enabled, highlighted }: { model: ThreadSettingsModel; row: Row; details: ThreadDetails; enabled: boolean; highlighted: boolean }) {
  const thread = details.thread_id;
  const t = model.t.value;
  const label = t(row.label);
  const [edit, setEdit] = useState<string>();
  const [picking, setPicking] = useState(false);
  const picker = useRef<HTMLButtonElement>(null);
  const pathField = row.field === "agents" || row.field === "cwd";
  const local = pathPickerOwner(model);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [settle, setSettle] = useState<{ expected: Value; previous: Value; before: ThreadDetails }>();
  const [undo, setUndo] = useState<{ expected: Value; previous: Value }>();
  const lifetime = useRef<object>();
  const change = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => { const scope = {}; lifetime.current = scope; return () => { lifetime.current = undefined; }; }, []);
  const editing = edit !== undefined;
  useLayoutEffect(() => {
    if (editing) editor.current?.querySelector<HTMLElement>("input,select")?.focus();
    else if (returnFocus.current) { returnFocus.current = false; change.current?.focus(); }
  }, [editing]);
  useEffect(() => {
    if (!settle || details === settle.before) return;
    if (!Object.is(row.own, settle.expected)) {
      if (!Object.is(row.own, settle.previous)) { setSettle(undefined); setError(t("config.changedElsewhere")); }
      return;
    }
    setSettle(undefined);
    setUndo(settle);
  }, [settle, details, row.own]);
  useEffect(() => {
    if (undo && !Object.is(undo.expected, row.own)) setUndo(undefined);
  }, [undo, row.own]);
  const busy = saving || settle !== undefined;
  const close = () => { returnFocus.current = true; setEdit(undefined); };
  const inherited = row.defaultable && row.own === undefined;
  const shown = inherited ? row.inherited : row.own;
  const save = async (value: string) => {
    if (!enabled || busy) return;
    if (row.own !== unreadable && value === wireValue(shown)) { close(); return; }
    const scope = lifetime.current;
    const handle = model.handle.peek();
    const owner = model.data.owner.peek();
    if (!scope || !handle || handle.threadId !== thread || owner.state !== "connected") return;
    setSaving(true); setError(undefined); setUndo(undefined);
    const out = await model.ops.setThreadSetting(thread, row.field, value);
    if (lifetime.current !== scope || model.handle.peek() !== handle || model.data.owner.peek() !== owner) return;
    setSaving(false);
    if (!out.ok) { setError(out.error.message); return; }
    if (out.value.thread_id !== thread) { setError(t("common.notReadable")); return; }
    const result = rows(out.value).flatMap(section => section.entries).find(r => r.field === row.field);
    setSettle({ expected: result?.own, previous: row.own, before: details });
    close();
  };
  const displayed = shown === unreadable ? t("common.notReadable") : typeof shown === "boolean" ? t(shown ? "config.on" : "config.off")
    : shown === undefined || shown === "" ? t("config.notSet") : String(shown);
  const saved = undo && Object.is(undo.expected, row.own) ? undo : undefined;
  const undoValue = saved && saved.previous !== unreadable && !Object.is(saved.expected, saved.previous) ? saved : undefined;
  const disabledReason = t(busy ? "activity.actionPending" : model.data.owner.value.state === "connected" ? "threadSettings.unavailable" : "activity.actionDisconnected");
  const feedback = busy || error || saved ? <SettingFeedbackLine text={busy ? t("common.loading") : error ?? t(row.field === "agents" ? "threadSettings.applyNextTurn" : "config.applyNow")}
    undoLabel={t("config.undo")} disabledReason={disabledReason} busy={!enabled || busy} onUndo={undoValue && !error ? () => void save(wireValue(undoValue.previous)) : undefined} /> : null;
  return <SettingRow settingId={settingId(row.field)} label={label} highlighted={highlighted} feedback={feedback}
    read={editing ? undefined : row.field === "agents" && typeof shown === "string" && shown
      ? <InstructionFile key={JSON.stringify([thread, shown])} model={model} thread={thread} path={shown} /> : <><span class={typeof shown === "number" || row.field === "cwd" || row.field === "agents" || row.field === "model" ? "mono" : undefined}>{displayed}</span>{row.defaultable ? <div class="muted caption">{t(inherited ? "threadSettings.default" : "threadSettings.overridden")}</div> : null}</>}
    control={editing ? <div class="stack" ref={editor} onKeyDown={event => {
      if (isImeKeydown(event) || busy || picking) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key === "Enter" && (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) { event.preventDefault(); void save(edit); }
    }}>
      {row.field === "spill" ? <Field ariaLabel={label} as="select" value={edit} disabled={busy} options={[{ value: "on", label: t("config.on") }, { value: "off", label: t("config.off") }]} onSelectChange={setEdit} />
        : <Field ariaLabel={label} value={edit} disabled={busy} onInput={event => setEdit(event.currentTarget.value)} />}
      {pathField && (local ? <Button buttonRef={picker} variant="ghost" disabled={busy} disabledReason={disabledReason} onClick={() => setPicking(true)}>{t("picker.browse")}</Button>
        : <span class="muted caption">{t("picker.remote")}</span>)}
      {picking && editing && <CorePathPicker model={model} kind={row.field === "cwd" ? "folder" : "file"} initial={edit}
        onChoose={selected => setEdit(selected.path)} onClose={() => setPicking(false)} returnFocus={() => picker.current} />}
      <div class="band end"><Button disabled={busy} disabledReason={disabledReason} onClick={close}>{t("threadSettings.cancel")}</Button>
      <Button variant="primary" disabled={busy || !enabled} disabledReason={disabledReason} onClick={() => void save(edit)}>{t("threadSettings.save")}</Button></div>
    </div> : <ButtonGroup label={label}>
      <Button variant="ghost" buttonRef={change} disabled={!enabled || busy} disabledReason={disabledReason} onClick={() => { if (busy) return; setError(undefined); setEdit(wireValue(shown)); }}>{t("threadSettings.change")}</Button>
      {row.defaultable && !inherited ? <Button variant="ghost" disabled={!enabled || busy} disabledReason={disabledReason} onClick={() => void save("")}>{t("threadSettings.reset")}</Button> : null}
    </ButtonGroup>} />;
}
