import { tokenAmount } from "./usage-label";
import { CorePathPicker, pathPickerOwner, pathPickerUnavailable, type PathPickerModel } from "./CorePathPicker";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ThreadDetails } from "../../../data/src";
import { isImeKeydown, readThreadSettings, type AppModel, type MessageKey } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { ButtonGroup } from "../system/components/ButtonGroup";
import { Field } from "../system/components/Field";
import { WorkSheet } from "../system/components/WorkSheet";
import { Section } from "../system/components/Section";
import { SettingRow } from "../system/components/SettingRow";
import { SettingFeedbackLine } from "./SettingsConfig";

export type RoutedThreadSetting = "title" | "connection" | "model" | "effort";
const hasOtherEditor = (field: FieldName): field is RoutedThreadSetting => field === "title" || field === "connection" || field === "model" || field === "effort";
type FieldName = Parameters<AppModel["ops"]["setThreadSetting"]>[1];
const unreadable = Symbol("unreadable override");
type Value = string | number | boolean | typeof unreadable | undefined;
export type SettingsDestination = { instance?: string; thread: string; field: FieldName | "instructions"; consume(): void };
type Row = { field: FieldName; label: MessageKey; own: Value; inherited?: Value; defaultable?: boolean };
const settingId = (field: FieldName | "instructions") => `thread.${field}`;

function rows(details: ThreadDetails): { section: MessageKey; entries: Row[] }[] {
  const d = readThreadSettings(details);
  return [
    { section: "set.section.general", entries: [
      { field: "title", label: "threadSettings.title", own: details.title },
      { field: "cwd", label: "threadSettings.cwd", own: d.cwd },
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
  ops: Pick<AppModel["ops"], "setThreadSetting">;
  handle: { peek(): { threadId: string } | undefined };
};

export function ThreadSettingsPanel({ model, details, cwdSupported, destination, onChangeOwner, instructions }: { model: ThreadSettingsModel; instructions?: ComponentChildren; details: ThreadDetails; cwdSupported?: boolean; destination?: SettingsDestination | undefined; onChangeOwner?: (field: RoutedThreadSetting) => void }) {
  const t = model.t.value;
  const root = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<FieldName | "instructions">();
  useLayoutEffect(() => {
    if (!destination || destination.thread !== details.thread_id) return;
    const owner = model.data.owner.value;
    const instance = owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
    if (destination.instance !== instance) return;
    const row = root.current?.querySelector<HTMLElement>(`[data-setting-id="${settingId(destination.field)}"]`);
    if (!row) return;
    setHighlight(destination.field);
    row.scrollIntoView?.({ block: "nearest" });
    (destination.field === "instructions" ? row : row.querySelector("button"))?.focus({ preventScroll: true });
    destination.consume();
  }, [destination]);
  const enabled = model.data.capabilities.value.includes("thread.settings") && model.data.owner.value.state === "connected";
  return <div class="stack" ref={root}>
    {instructions}
    {rows(details).map(({ section, entries }) => <Section key={section} title={t(section)}>
      {entries.map(row => {
        const field = row.field;
        return hasOtherEditor(field)
          ? <SettingRow key={field} settingId={settingId(field)} label={t(row.label)} highlighted={highlight === field}
              read={<span class={field === "model" ? "mono" : undefined}>{(typeof row.own === "string" && row.own) || t(field === "title" ? "threadSettings.automatic" : "config.notSet")}</span>}
              control={<Button variant="ghost" aria-label={t("threadSettings.changeNamed", { field: t(row.label) })} disabled={!enabled || !onChangeOwner} onClick={() => onChangeOwner?.(field)}>{t("threadSettings.change")}</Button>} />
          : <ThreadSetting key={field} model={model} row={row} details={details} enabled={enabled} cwdSupported={field === "cwd" ? cwdSupported : undefined} highlighted={highlight === field} />;
      })}
    </Section>)}
  </div>;
}

function ThreadSetting({ model, row, details, enabled, cwdSupported, highlighted }: { model: ThreadSettingsModel; row: Row; details: ThreadDetails; enabled: boolean; cwdSupported?: boolean; highlighted: boolean }) {
  const thread = details.thread_id;
  const t = model.t.value;
  const label = t(row.label);
  const [edit, setEdit] = useState<string>();
  const [picking, setPicking] = useState(false);
  const picker = useRef<HTMLButtonElement>(null);
  const pathField = row.field === "cwd";
  const local = pathPickerOwner(model);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [cwdRefusal, setCwdRefusal] = useState<{ owner: ReturnType<typeof model.data.owner.peek>; connection: typeof details.connection }>();
  const cwdReadOnly = cwdSupported === false || (cwdSupported === undefined && (cwdRefusal !== undefined && cwdRefusal.owner === model.data.owner.value && cwdRefusal.connection === details.connection));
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
    if (!enabled || busy || cwdReadOnly) return;
    if (row.own !== unreadable && value === wireValue(shown)) { close(); return; }
    const scope = lifetime.current;
    const handle = model.handle.peek();
    const owner = model.data.owner.peek();
    if (!scope || !handle || handle.threadId !== thread || owner.state !== "connected") return;
    setSaving(true); setError(undefined); setUndo(undefined);
    const connection = details.connection;
    const out = await model.ops.setThreadSetting(thread, row.field, value);
    if (lifetime.current !== scope || model.handle.peek() !== handle || model.data.owner.peek() !== owner) return;
    setSaving(false);
    if (!out.ok) {
      const details = out.error.kind === "owner" ? out.error.details as { reason?: unknown; capability?: unknown } | undefined : undefined;
      if (row.field === "cwd" && details?.capability === "cwd_change" && details.reason === "agent_capability_unsupported") {
        setCwdRefusal({ owner, connection });
        setEdit(undefined);
        return;
      }
      setError(row.field === "cwd" && details?.capability === "cwd_change"
        ? details.reason === "agent_capabilities_unknown" ? t("agentConnection.cwdUnknown") : out.error.message
        : out.error.message);
      return;
    }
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
  const feedback = busy || error || saved ? <SettingFeedbackLine text={busy ? t("common.loading") : error ?? t("config.applyNow")}
    undoLabel={t("config.undo")} disabledReason={disabledReason} busy={!enabled || busy} onUndo={undoValue && !error ? () => void save(wireValue(undoValue.previous)) : undefined} /> : null;
  if (cwdReadOnly) return <SettingRow settingId={settingId(row.field)} label={label} highlighted={highlighted}
    description={t("agentConnection.cwdUnsupported")} read={<code>{displayed}</code>} control={null} />;
  return <SettingRow settingId={settingId(row.field)} label={label} highlighted={highlighted} feedback={feedback}
    read={editing ? undefined : <><span class={typeof shown === "number" || row.field === "cwd" || row.field === "model" ? "mono" : undefined}>{row.field === "max_tokens" && typeof shown === "number" ? tokenAmount(t, shown, model.lang.value) : displayed}</span>{row.defaultable ? <div class="muted caption">{t(inherited ? "threadSettings.default" : "threadSettings.overridden")}</div> : null}</>}
    control={editing ? <div class="stack" ref={editor} onKeyDown={event => {
      if (isImeKeydown(event) || busy || picking) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key === "Enter" && (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) { event.preventDefault(); void save(edit); }
    }}>
      {row.field === "spill" ? <Field ariaLabel={label} as="select" value={edit} disabled={busy} options={[{ value: "on", label: t("config.on") }, { value: "off", label: t("config.off") }]} onSelectChange={setEdit} />
        : <Field ariaLabel={label} value={edit} disabled={busy} onInput={event => setEdit(event.currentTarget.value)} />}
      {pathField && (local ? <Button buttonRef={picker} variant="ghost" disabled={busy} disabledReason={disabledReason} onClick={() => setPicking(true)}>{t("picker.browse")}</Button>
        : <span class="muted caption">{t(pathPickerUnavailable(model))}</span>)}
      {picking && editing && <CorePathPicker model={model} kind={row.field === "cwd" ? "folder" : "file"} initial={edit}
        onChoose={selected => setEdit(selected.path)} onClose={() => setPicking(false)} returnFocus={() => picker.current} />}
      <div class="band end"><Button disabled={busy} disabledReason={disabledReason} onClick={close}>{t("threadSettings.cancel")}</Button>
      <Button variant="primary" disabled={busy || !enabled} disabledReason={disabledReason} onClick={() => void save(edit)}>{t("threadSettings.save")}</Button></div>
    </div> : <ButtonGroup label={label}>
      <Button variant="ghost" buttonRef={change} disabled={!enabled || busy} disabledReason={disabledReason} onClick={() => { if (busy) return; setError(undefined); setEdit(wireValue(shown)); }}>{t("threadSettings.change")}</Button>
      {row.defaultable && !inherited ? <Button variant="ghost" disabled={!enabled || busy} disabledReason={disabledReason} onClick={() => void save("")}>{t("threadSettings.reset")}</Button> : null}
    </ButtonGroup>} />;
}
