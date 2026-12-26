import { Notice } from "../system/components/Notice";
import { countFact } from "../system/components/StableValue";
import type { ComponentProps } from "preact";
import type { ThreadHandle } from "../../../data/src";
import { Section } from "../system/section/Section";
import type { ListRowSpec, PropertyRowSpec, PropertyValue } from "../system/section/spec";
import { useContext, useRef, useState } from "preact/hooks";
import { ConnectionStatus, blocked, control } from "../system/connection-status";
import type { DefinitionAction, DefinitionKind, ShellDefinition } from "../../../data/src/schedules";
import type { AppModel } from "../../../ui-core/src/model";
import { Button } from "../system/components/Button";
import { Icon } from "../system/components/Icon";
import { countFromCut, readSubjectState, SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import { sectionRetry } from "./panel-read";
import { Switch } from "../system/components/Switch";
import { SheetParts, WorkSheet } from "../system/components/WorkSheet";
import "./schedule-detail.css";


const nameOf = (row: ShellDefinition) => row.name || row.description?.trim() || row.command;
const shellStatus = (row: ShellDefinition) => {
  switch (row.latest?.state) {
    case "starting": case "running": case "stopping": return "running";
    case "exited": return row.latest.exit === 0 ? "completed" : "failed";
    case "failed": case "stopped": return row.latest.state;
    default: return undefined;
  }
};

type DefinitionPanelModel = Pick<AppModel, "t" | "connection" | "lang" | "definitionActionReason" | "runDefinitionAction"> & {
  handle: { readonly value: Pick<NonNullable<AppModel["handle"]["value"]>, "threadId" | "definitions" | "retryRead"> | undefined };
};

type DefinitionPanelProps = {
  model: DefinitionPanelModel; kind: DefinitionKind; open?: (id: string, opener: HTMLButtonElement) => void; detailId?: string; observation?: Pick<ThreadHandle, "threadId" | "definitions" | "retryRead">; readOnly?: boolean; publication?: ThreadHandle["definitions"][DefinitionKind]["value"];
};

function useDefinitionPanel({ model, kind, open, observation, readOnly, publication, listEnabled = true }: DefinitionPanelProps & { listEnabled?: boolean }) {
  const t = model.t.value;
  const handle = observation ?? model.handle.value;
  const resource = publication ?? handle?.definitions[kind].value;
  const disconnected = model.connection.value !== "connected";
  const [confirm, setConfirm] = useState<{ threadId: string; id: string; opener: HTMLElement | null }>();
  const [feedback, setNotice] = useState<{ id: string; key: "activity.actionRefused" | "schedule.unconfirmed" | "schedule.failed" }>();
  const busy = useRef<string>();
  const [pending, setPending] = useState<string>();
  const reasonFor = (target: ShellDefinition | string, threadId = handle?.threadId) => {
    const reason = readOnly ? "activity.actionRefused" : pending !== undefined ? "activity.actionPending" : threadId ? model.definitionActionReason(kind, threadId, target) : "activity.actionRefused";
    return reason;
  };
  // A lost connection is named once by the status bar; its actions keep their place, blocked by it (#603).
  const connectionStatus = useContext(ConnectionStatus);
  const controlFor = (reason: ReturnType<typeof reasonFor>) => control(blocked(reason, t), connectionStatus);
  const act = async (threadId: string, target: ShellDefinition | string, action: DefinitionAction) => {
    const id = typeof target === "string" ? target : target.id;
    if (busy.current) return;
    busy.current = id;
    setPending(id);
    setNotice(undefined);
    const out = await model.runDefinitionAction(kind, threadId, target, action);
    busy.current = undefined;
    setPending(undefined);
    if (!out.ok) setNotice({ id, key: "refused" in out ? "activity.actionRefused" : out.error.kind === "unconfirmed" ? "schedule.unconfirmed" : "schedule.failed" });
  };
  const actOnRow = (row: ShellDefinition, action: DefinitionAction) => handle && act(handle.threadId, row, action);
  const confirmRemoval = (row: ShellDefinition, opener: HTMLElement | null) => {
    if (handle && !reasonFor(row)) setConfirm({ threadId: handle.threadId, id: row.id, opener });
  };
  const controls = (row: ShellDefinition) => {
    const reason = reasonFor(row);
    return <>
      {kind === "service"
        ? <Button variant="ghost" reasonSlot {...controlFor(reason)} aria-label={t(row.enabled ? "service.stopNamed" : "service.startNamed", { name: nameOf(row) })} onClick={() => void actOnRow(row, row.enabled ? "stop" : "start")}>{t(row.enabled ? "service.stop" : "service.start")}</Button>
        : <Switch label={t("schedule.enabledNamed", { name: nameOf(row) })} stateLabel={t(row.enabled ? "schedule.on" : "schedule.off")} checked={row.enabled} {...controlFor(reason)} onChange={checked => void actOnRow(row, checked ? "enable" : "disable")} />}
      {kind === "schedule" ? <Button variant="ghost" label={t("schedule.removeNamed", { name: nameOf(row) })} reasonSlot {...controlFor(reason)} onClick={event => confirmRemoval(row, event.currentTarget)}><Icon role="action.delete" size="small" /><span data-icon-label="">{t("schedule.remove")}</span></Button> : null}
    </>;
  };
  const rowActions = (row: ShellDefinition) => {
    const reason = reasonFor(row);
    return [
      { id: "toggle", label: t(row.enabled ? "schedule.turnOff" : "schedule.turnOn"), icon: "action.power" as const, disabled: !!reason, disabledReason: reason ? t(reason) : "", run: () => void actOnRow(row, row.enabled ? "disable" : "enable") },
      { id: "remove", label: t("schedule.remove"), icon: "action.delete" as const, disabled: !!reason, disabledReason: reason ? t(reason) : "", run: (opener: HTMLElement | null) => confirmRemoval(row, opener) },
    ];
  };
  const target = confirm && confirm.threadId === handle?.threadId ? resource?.value?.get(confirm.id) : undefined;
  const reason = confirm ? reasonFor(confirm.id, confirm.threadId) : undefined;
  const notices: DefinitionNotices = { t, language: model.lang.value, feedback: feedback?.key, confirm: confirm ? {
    name: target ? nameOf(target) : undefined, command: target?.command, next: target?.next ?? undefined, reason, close: () => setConfirm(undefined),
    returnFocus: () => confirm.opener?.isConnected ? confirm.opener : null,
    remove: () => { setConfirm(undefined); void act(confirm.threadId, confirm.id, "remove"); },
  } : undefined };
  const section = open && listEnabled ? (() => {
    const rows = [...resource?.value?.values() ?? []].map((row): ListRowSpec => {
      const shell = shellStatus(row);
      const reason = reasonFor(row);
      const verb = row.enabled ? "stop" : "start";
      return {
        family: "list", id: row.id, title: nameOf(row),
        mark: shell ? { kind: "execution-status", state: shell } : { kind: "icon", icon: "work.command" },
        valuePlacement: "secondary", value: { kind: "definition-state", enabled: row.enabled },
        line2: { left: { kind: "command", command: row.command }, right: kind === "schedule" && row.next ? { kind: "time", iso: row.next } : undefined },
        target: readOnly ? { kind: "none" } : { kind: "open", open: opener => open(row.id, opener) },
        menu: !readOnly && kind === "schedule" ? { label: t("schedule.actions", { name: nameOf(row) }), items: rowActions(row) } : undefined,
        control: !readOnly && kind === "service" ? { kind: "icon", icon: row.enabled ? "action.stop" : "core.start",
          label: t(row.enabled ? "service.stopNamed" : "service.startNamed", { name: nameOf(row) }),
          block: blocked(reason, t), run: () => void actOnRow(row, verb) } : undefined,
      };
    });
    return definitionListSection({ t, kind, resource, disconnected, rows, retry: !readOnly && handle ? () => handle.retryRead(kind) : undefined });
  })() : undefined;
  return { section, resource, disconnected, controls, notices };
}

type DefinitionNotices = {
  t: AppModel["t"]["value"]; language: string; feedback?: "activity.actionRefused" | "schedule.unconfirmed" | "schedule.failed";
  confirm?: { name?: string; command?: string | undefined; next?: string | undefined; reason?: ReturnType<DefinitionPanelModel["definitionActionReason"]> | "activity.actionPending" | "activity.actionRefused"; close(): void; returnFocus(): HTMLElement | null; remove(): void };
};

/** The last action's refusal line, rendered from useDefinitionPanel's data. */
function DefinitionFeedback({ notices: { t, feedback } }: { notices: DefinitionNotices }) {
  return feedback ? <Notice tone="bad">{t(feedback)}</Notice> : null;
}

/** The removal confirmation sheet, rendered from useDefinitionPanel's data. */
function DefinitionConfirmation({ notices: { t, language, confirm } }: { notices: DefinitionNotices }) {
  const connectionStatus = useContext(ConnectionStatus);
  // The removal is the footer's delete confirmation; its blocked reason stands at the start of the footer (Studio 640).
  const removal = control(blocked(confirm?.reason, t), connectionStatus);
  return confirm ? <WorkSheet open role="alertdialog" dismissOnOutside={false} title={t("schedule.remove")}
    close={{ label: t("common.close"), placement: "compact-footer", focus: "initial", cancel: { label: t("threadSettings.cancel") } }}
    confirmation={{ label: t("schedule.remove"), visible: true, state: removal.state, reason: removal.reason, activate: confirm.remove }}
    getReturnFocusTarget={confirm.returnFocus} onClose={confirm.close}>
    <SheetParts t={t} language={language} title={t("schedule.remove")} effect={t("sheet.schedule.effect")}
      facts={[{ family: "property", id: "name", label: t("sheet.schedule.name"), value: { kind: "scope", name: confirm.name ?? t("schedule.none") } } satisfies PropertyRowSpec, ...(confirm.command ? [{ family: "property", id: "command", label: t("sheet.schedule.command"), value: { kind: "command", command: confirm.command } } satisfies PropertyRowSpec] : []),
        ...(confirm.next ? [{ family: "property", id: "next", label: t("sheet.schedule.next"), value: { kind: "time", iso: confirm.next } } satisfies PropertyRowSpec] : [])]} />
  </WorkSheet> : null;
}

/** Renders a definition list's notices where useDefinitionList returned them. */
export function DefinitionListOverlay({ notices }: { notices?: DefinitionNotices }) {
  return notices ? <><DefinitionFeedback notices={notices} /><DefinitionConfirmation notices={notices} /></> : null;
}

export function useDefinitionList(props: DefinitionPanelProps, admitted: boolean) {
  const { section, notices } = useDefinitionPanel({ ...props, listEnabled: admitted });
  return { section, overlay: admitted ? notices : undefined };
}

export function SchedulePanel(props: DefinitionPanelProps) {
  const { model, kind, detailId, open } = props;
  const { section, resource, disconnected, controls, notices } = useDefinitionPanel(props);
  const t = model.t.value;
  const detail = detailId ? resource?.value?.get(detailId) : undefined;
  if (open) return <>{section && <Section {...section} />}<DefinitionFeedback notices={notices} /><DefinitionConfirmation notices={notices} /></>;
  if (!resource) return null;
  const rows: PropertyRowSpec[] = [];
  const add = (id: string, label: Parameters<typeof t>[0], value: PropertyValue) => rows.push({ family: "property", id, label: t(label), value });
  const text = (name: string): PropertyValue => ({ kind: "scope", name });
  const time = (iso?: string): PropertyValue => iso ? { kind: "time", iso } : text(t("schedule.none"));
  if (detail) {
    add("kind", "schedule.kind", text(t(kind === "service" ? "service.heading" : detail.cron ? "schedule.cron" : "schedule.once")));
    if (kind === "schedule") add("when", "schedule.when", detail.cron ? { kind: "cron", expression: detail.cron } : time(detail.at));
    if (detail.name && detail.description?.trim()) add("description", "schedule.description", text(detail.description));
    add("next", "schedule.next", kind === "service" ? text(t("schedule.serviceNoNext")) : time(detail.next));
    if (detail.lastSkippedAt) add("skipped", "schedule.lastSkipped", time(detail.lastSkippedAt));
    if (detail.notifySkipped !== undefined) add("notify", "schedule.notifySkipped", { kind: "boolean", on: detail.notifySkipped });
    add("result", "schedule.result", detail.latest ? { kind: "execution-result", state: shellStatus(detail), at: detail.latest.ended ?? detail.latest.started, exit: detail.latest.exit } : text(t("schedule.none")));
    if (detail.latest?.endReason) add("end", "schedule.endReason", { kind: "command", command: detail.latest.endReason });
    add("cwd", "schedule.cwd", { kind: "path", path: detail.cwd });
    add("command", "schedule.command", { kind: "command", command: detail.command });
  }
  const state = readSubjectState(resource, disconnected, !detail);
  return <div class="definition-detail-page">
    <DefinitionFeedback notices={notices} />
    <Section t={t} subject="definition-detail" language={model.lang.value}
      spec={{ title: detail ? nameOf(detail) : t(kind === "schedule" ? "schedule.heading" : "service.heading"), rows, state }} />
    {detail?.latest?.output && <Section t={t} subject="execution-output" spec={{ title: t("schedule.output"), state: SUBJECT_READY, view: { kind: "log", text: detail.latest.output } }} />}
    {detail && <div class="definition-actions">{controls(detail)}</div>}
    <DefinitionConfirmation notices={notices} />
  </div>;
}

export function DefinitionListView(props: Parameters<typeof definitionListSection>[0]) {
  return <Section {...definitionListSection(props)} />;
}

function definitionListSection({ t, kind, resource, disconnected, rows = [], retry }: {
  t: AppModel["t"]["value"]; kind: DefinitionKind;
  resource: { value: ReadonlyMap<string, ShellDefinition> | undefined; loading: boolean; error?: unknown } | undefined;
  disconnected: boolean; rows?: readonly ListRowSpec[]; retry?: () => void;
}): ComponentProps<typeof Section> {
  const definitions = resource?.value;
  return { t, subject: kind, spec: { title: t(kind === "schedule" ? "schedule.heading" : "service.heading"),
    rows, state: readSubjectState(resource, disconnected, definitions?.size === 0), retry: sectionRetry(retry, disconnected, resource?.loading),
    count: countFact(countFromCut({ loaded: definitions !== undefined, complete: true }, definitions?.size ?? 0)) } };
}
