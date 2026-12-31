import { MountedConversation } from "./conversation-host";
import { refusalWords } from "../../../ui-core/src/refusal-words";
import { ownedScrollport } from '../system/owned-scrollport';
import type { ComponentProps } from "preact";
import { CorePathPicker, type PathPickerModel } from "./CorePathPicker";
import type { ComponentChildren } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { displayThreadTitle, rowsOf } from "../../../ui-core/src/threads";
import type { SavedSettingsAction, SavedThreadSettings, ThreadDetails } from "../../../data/src";
import { readThreadSettings, type AppModel, type MessageKey } from "../../../ui-core/src";
import { coreSummaryApplies } from "../../../ui-core/src/usage";
import { Section } from "../system/section/Section";
import type { PropertyRowSpec, PropertyValue } from "../system/section/spec";
import { ownerInfo, peekOwnerScope, pathBrowseOwner, pathBrowseUnavailable } from "../../../ui-core/src/owner-connection";
import { ACTION_PENDING, type Control, READY, running, UNAVAILABLE } from "../system/connection-status";

export type RoutedThreadSetting = "title" | "connection" | "model" | "effort";
type InlineField = Parameters<AppModel["ops"]["setThreadSetting"]>[1];
type FieldName = InlineField | RoutedThreadSetting;
const unreadable = Symbol("unreadable override");
type Value = string | number | boolean | typeof unreadable | undefined;
export type SettingsDestination = { instance?: string; thread: string; field: FieldName | "instructions"; consume(): void };
type Row<F extends FieldName = FieldName> = { field: F; label: MessageKey; own: Value; inherited?: Value; defaultable?: boolean };
const settingId = (field: FieldName | "instructions") => `thread.${field}`;

function rows(details: ThreadDetails, saved: Partial<SavedThreadSettings>, title = saved.title) {
  // A committed answer newer than the detail read also carries the newer effective values.
  const d = readThreadSettings((saved.detail_revision ?? -1) > (details.detail_revision ?? -1) ? saved : details, saved);
  return [
      { field: "title", label: "threadSettings.title", own: title },
      { field: "cwd", label: "threadSettings.cwd", own: d.cwd },
      { field: "connection", label: "model.connection", own: d.connection },
      { field: "model", label: "details.model", own: d.model },
      { field: "effort", label: "model.effort", own: d.effort },
      { field: "max_tokens", label: "config.conn.max_tokens", own: d.maxTokensState.kind === "unknown" ? unreadable : d.maxTokens, inherited: d.effectiveMaxTokens, defaultable: true },
      { field: "auto_compact_at", label: "thread.auto", own: d.autoCompactAt, inherited: d.effectiveAutoCompactAt, defaultable: true },
      { field: "auto_compact_target_percent", label: "threadSettings.percent", own: d.autoCompactTargetPercent, inherited: d.effectiveAutoCompactTargetPercent, defaultable: true },
      { field: "summary_max_chars", label: "threadSettings.chars", own: d.summaryMaxChars, inherited: d.effectiveSummaryMaxChars, defaultable: true },
      { field: "spill", label: "threadSettings.spill", own: d.spill, inherited: d.effectiveSpill, defaultable: true },
  ] as const satisfies readonly Row[];
}

function wireValue(value: Value) {
  return typeof value === "boolean" ? value ? "on" : "off" : value === unreadable ? "" : String(value ?? "");
}

type ThreadSettingsModel = PathPickerModel & {
  config: Pick<AppModel["config"], "connectionKind">;
  data: Pick<AppModel["data"], "capabilities" | "threadRows">;
  ops: Pick<AppModel["ops"], "setThreadSetting">;
  connection: AppModel["connection"];
};

type SettingScope = Pick<NonNullable<AppModel["binding"]["value"]>, "threadId" | "capture">;

export function useThreadSettingsPanel({ model, scope, details, saved, action, cwdSupported, destination, onChangeOwner, readOnly }: { model: ThreadSettingsModel; scope?: SettingScope; readOnly?: boolean; details: ThreadDetails; saved: SavedThreadSettings; action?: SavedSettingsAction; cwdSupported?: boolean; destination?: SettingsDestination | undefined; onChangeOwner?: (field: RoutedThreadSetting) => void }) {
  const t = model.t.value;
  const heading = useRef<HTMLHeadingElement>(null);
  const [highlight, setHighlight] = useState<FieldName | "instructions">();
  useLayoutEffect(() => {
    if (!destination || destination.thread !== details.thread_id) return;
    const instance = ownerInfo(model.data)?.instance_id ?? undefined;
    if (destination.instance !== instance) return;
    const row = heading.current?.closest("section")?.querySelector<HTMLElement>(`[data-setting-id="${settingId(destination.field)}"]`);
    if (!row) return;
    setHighlight(destination.field);
    ownedScrollport('inspector', heading.current?.closest<HTMLElement>('#panel-page-thread'))?.reveal(row);
    row.querySelector("button")?.focus({ preventScroll: true });
    destination.consume();
  }, [destination]);
  const connected = model.connection.value === "connected";
  const offered = model.data.capabilities.value.includes("thread.settings");
  const enabled = !readOnly && connected && offered;
  // A lost connection is named once by the status bar: rows keep their values and boxes, blocked by it (#603).
  const unavailable = connected && !offered ? t("threadSettings.unavailable") : undefined;
  const lost = connected ? undefined : { edit: true, by: "connection" } as const;
  // The title is a summary fact: read it from the canonical row, as the header does, when the row is present.
  const own = useMemo(() => rowsOf(model.data, () => [details.thread_id]), [model.data, details.thread_id]);
  const titleFact = own.value.get(details.thread_id)?.summary ?? (details.title_fallback ? details : undefined);
  const [title, cwd, connection, chosenModel, effort, maxTokens, compactAt, compactPercent, maxChars, spill] = rows(details, saved, displayThreadTitle(t, titleFact) ?? saved.title);
  const mounted = useContext(MountedConversation);
  const options = { model, binding: scope ?? mounted, details, saved, action, enabled, unavailable, connected, highlight };
  const directory = useThreadSetting({ ...options, row: cwd, cwdSupported });
  const tokens = useThreadSetting({ ...options, row: maxTokens });
  const threshold = useThreadSetting({ ...options, row: compactAt });
  const percent = useThreadSetting({ ...options, row: compactPercent });
  const summary = useThreadSetting({ ...options, row: maxChars });
  const spillover = useThreadSetting({ ...options, row: spill });
  // While one setting saves, every control of the panel is running with the same words; no line comes and goes (#629).
  const formBusy = [directory, tokens, threshold, percent, summary, spillover].some(setting => setting.busy);
  const routed = (row: Row<RoutedThreadSetting>): PropertyRowSpec => ({
    family: "property", id: row.field, label: t(row.label), settingId: settingId(row.field), highlighted: highlight === row.field, sharedBlocker: lost,
    value: { kind: "scope", name: (typeof row.own === "string" && row.own) || t(row.field === "title" ? "threadSettings.automatic" : "config.notSet") },
    editor: { kind: "update", label: t("threadSettings.changeNamed", { field: t(row.label) }), control: { state: formBusy ? running(t(ACTION_PENDING)) : enabled && onChangeOwner ? READY : UNAVAILABLE }, open: () => { if (enabled) onChangeOwner?.(row.field); } },
  });
  const section: ComponentProps<typeof Section> = { t, language: model.lang.value, subject: "thread-settings", spec: {
    title: t("threadSettings.tab"), headingRef: heading, state: "ready",
    rows: [routed(title), directory.spec(formBusy), routed(connection), routed(chosenModel), routed(effort), tokens.spec(formBusy),
      ...coreSummaryApplies(model.config.connectionKind(details.connection)) ? [threshold.spec(formBusy), percent.spec(formBusy), summary.spec(formBusy)] : [], spillover.spec(formBusy)],
  } };
  return { section, picker: directory.picker };
}

export function ThreadSettingsPanel(props: Parameters<typeof useThreadSettingsPanel>[0]) {
  const { section, picker } = useThreadSettingsPanel(props);
  return <><Section {...section} /><SettingPathPicker picker={picker} /></>;
}

function useThreadSetting({ model, binding, row, details, saved, action, enabled, unavailable, connected, cwdSupported, highlight }: { model: ThreadSettingsModel; binding?: SettingScope; row: Row<InlineField>; details: ThreadDetails; saved: SavedThreadSettings; action?: SavedSettingsAction; enabled: boolean; unavailable?: string; connected: boolean; cwdSupported?: boolean; highlight?: FieldName | "instructions" }): { busy: boolean; spec: (formBusy: boolean) => PropertyRowSpec; picker?: SettingPathPick } {
  const thread = details.thread_id;
  const t = model.t.value;
  const label = t(row.label);
  const [edit, setEdit] = useState<string>();
  const [picking, setPicking] = useState(false);
  const picker = useRef<HTMLButtonElement>(null);
  const pathField = row.field === "cwd";
  const local = pathBrowseOwner(model.data);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const cwdReadOnly = cwdSupported === false;
  const [settle, setSettle] = useState<{ expected: Value; previous: Value; before: SavedThreadSettings }>();
  const [undo, setUndo] = useState<{ expected: Value; previous: Value }>();
  const lifetime = useRef<object>();
  const change = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => { const scope = {}; lifetime.current = scope; return () => { lifetime.current = undefined; }; }, []);
  const editing = edit !== undefined;
  useLayoutEffect(() => {
    if (!editing && returnFocus.current) { returnFocus.current = false; change.current?.focus(); }
  }, [editing]);
  useEffect(() => {
    if (!settle || saved === settle.before) return;
    if (!Object.is(row.own, settle.expected)) {
      if (!Object.is(row.own, settle.previous)) { setSettle(undefined); setError(t("config.changedElsewhere")); }
      return;
    }
    setSettle(undefined);
    setUndo(settle);
  }, [settle, saved, row.own]);
  useEffect(() => {
    if (undo && !Object.is(undo.expected, row.own)) setUndo(undefined);
  }, [undo, row.own]);
  const busy = saving || settle !== undefined;
  const close = () => { returnFocus.current = true; setEdit(undefined); };
  const inherited = row.defaultable && row.own === undefined;
  const shown = inherited ? row.inherited : row.own;
  const save = async (value: string) => {
    if (!enabled || busy || cwdReadOnly) return;
    if (!action?.isCurrent()) { setError(t("threadSettings.saveNotReady")); return; }
    if (row.own !== unreadable && value === wireValue(shown)) { close(); return; }
    const scope = lifetime.current;
    const current = binding?.capture(() => lifetime.current === scope && binding.threadId === thread);
    const owner = peekOwnerScope(model.data);
    if (!scope || !current?.() || model.connection.peek() !== "connected") return;
    setSaving(true); setError(undefined); setUndo(undefined);
    const out = await model.ops.setThreadSetting(thread, row.field, value, { canSend: () => current() && action.isCurrent(), onSent() {} });
    if (!current() || peekOwnerScope(model.data) !== owner) return;
    setSaving(false);
    if (!out.ok) {
      const details = out.error.kind === "owner" ? out.error.details as { reason?: unknown; capability?: unknown } | undefined : undefined;
      if (row.field === "cwd" && details?.capability === "cwd_change" && details.reason === "agent_capability_unsupported") {
        setError(refusalWords(t, "thread.folder", out.error));
        close();
        return;
      }
      setError(refusalWords(t, row.field === "cwd" ? "thread.folder" : "config.set", out.error));
      return;
    }
    if (out.value.thread_id !== thread) { setError(t("common.notReadable")); return; }
    const result = rows(out.value, out.value).find(r => r.field === row.field);
    setSettle({ expected: result?.own, previous: row.own, before: saved });
    // The committed answer is the saved value; no re-read is needed to show it (#527, #531).
    action.commit(out.value);
    close();
  };
  const displayed = shown === unreadable ? t("common.notReadable") : typeof shown === "boolean" ? t(shown ? "config.on" : "config.off")
    : shown === undefined || shown === "" ? t("config.notSet") : String(shown);
  const undoReceipt = undo && Object.is(undo.expected, row.own) ? undo : undefined;
  const undoValue = undoReceipt && undoReceipt.previous !== unreadable && !Object.is(undoReceipt.expected, undoReceipt.previous) ? undoReceipt : undefined;
  const control = (formBusy: boolean): Control => busy || formBusy ? { state: running(t(ACTION_PENDING)) } : enabled ? { state: READY } : unavailable ? { state: READY, reason: unavailable } : { state: UNAVAILABLE };
  const value: PropertyValue = row.field === "max_tokens" && typeof shown === "number" ? { kind: "tokens", known: shown, lowerBound: false }
    : pathField && typeof shown === "string" && shown ? { kind: "path", path: shown }
    : { kind: "scope", name: displayed };
  const spec = (formBusy: boolean): PropertyRowSpec => { const own = control(formBusy); return { family: "property", id: row.field, label, settingId: settingId(row.field), highlighted: highlight === row.field, value,
    sharedBlocker: connected ? undefined : { edit: !cwdReadOnly, undo: !!undoValue, by: "connection" },
    help: cwdReadOnly ? { id: `${settingId(row.field)}-help`, text: t("agentConnection.cwdUnsupported") } : undefined,
    feedback: error || saved ? { kind: error ? "error" : "status", message: error ?? t("config.applyNow"),
      undo: undoValue ? { control: own, run: () => void save(wireValue(undoValue.previous)) } : undefined } : undefined,
    editor: cwdReadOnly ? undefined : { kind: "update", label: t("threadSettings.changeNamed", { field: label }), trigger: change,
      control: own, open: () => { if (!busy) { setError(undefined); setEdit(wireValue(shown)); } },
      draft: edit === undefined ? undefined : { value: edit, change: setEdit, cancel: close, save: () => void save(edit),
        reset: row.defaultable && !inherited ? () => void save("") : undefined,
        choices: row.field === "spill" ? [{ value: "on", label: t("config.on") }, { value: "off", label: t("config.off") }] : undefined,
        browse: pathField && local ? { trigger: picker, open: () => setPicking(true) } : undefined,
        browseUnavailable: pathField && !local ? t(pathBrowseUnavailable(model.data)) : undefined, pickerOpen: picking },
    },
  }; };
  return { busy, spec, picker: pathField && picking && editing ? { model, initial: edit, choose: setEdit, close: () => setPicking(false), returnFocus: () => picker.current } : undefined };
}

type SettingPathPick = { model: ThreadSettingsModel; initial: string; choose(path: string): void; close(): void; returnFocus(): HTMLButtonElement | null };

/** The folder picker a path setting opened, rendered from useThreadSetting's data. */
export function SettingPathPicker({ picker }: { picker?: SettingPathPick }) {
  return picker ? <CorePathPicker model={picker.model} kind="folder" initial={picker.initial}
    onChoose={selected => picker.choose(selected.path)} onClose={picker.close} returnFocus={picker.returnFocus} /> : null;
}
