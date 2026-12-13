import type { ThreadHandle } from "../../../data/src";
import type { ComponentChildren } from "preact";
import { Section, sectionRow, type SectionListRow } from "../system/components/Section";
import { useRef, useState } from "preact/hooks";
import type { DefinitionAction, DefinitionKind, ShellDefinition } from "../../../data/src/schedules";
import type { AppModel } from "../../../ui-core/src/model";
import { activityStatusLabel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Icon } from "../system/components/Icon";
import { KeyValue } from "../system/components/KeyValue";
import { panelList, panelReadStatus, panelStatus } from "./panel-read";
import { readOnlyRow, rowButton } from "../system/components/ListRow";
import { LogBlock } from "../system/components/LogBlock";
import { StatusMark } from "../system/components/StatusMark";
import { Switch } from "../system/components/Switch";
import { WorkSheet } from "../system/components/WorkSheet";
import { ScheduleLayout, ScheduleControl, ScheduleDetailLayout, ScheduleActions } from "../system/components/ScheduleLayout";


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
  handle: { readonly value: Pick<NonNullable<AppModel["handle"]["value"]>, "threadId" | "definitions"> | undefined };
};

export function SchedulePanel({ model, kind, open, detailId, observation, readOnly, publication, collapsible }: {
  model: DefinitionPanelModel; kind: DefinitionKind; open?: (id: string, opener: HTMLButtonElement) => void; detailId?: string; observation?: Pick<ThreadHandle, "threadId" | "definitions">; readOnly?: boolean; collapsible?: boolean; publication?: ThreadHandle["definitions"][DefinitionKind]["value"];
}) {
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
  const status = (row: ShellDefinition, word: boolean) => {
    const value = shellStatus(row);
    return value ? <StatusMark shell status={value} label={activityStatusLabel(t, value)} word={word} /> : null;
  };
  const time = (value?: string, compact = false) => value ? new Date(value).toLocaleString(model.lang.value, { dateStyle: compact ? "short" : "medium", timeStyle: "short" }) : t("schedule.none");
  const state = (row: ShellDefinition) => shellStatus(row) === "running" ? t("work.running") : row.enabled ? t("schedule.waiting") : t("schedule.stopped");
  const controls = (row: ShellDefinition) => {
    const reason = reasonFor(row);
    return <>
      <ScheduleControl>{kind === "service"
        ? <Button variant="ghost" disabled={!!reason} disabledReason={reason ? t(reason) : ""} aria-label={t(row.enabled ? "service.stopNamed" : "service.startNamed", { name: nameOf(row) })} onClick={() => void actOnRow(row, row.enabled ? "stop" : "start")}>{t(row.enabled ? "service.stop" : "service.start")}</Button>
        : <Switch label={t("schedule.enabledNamed", { name: nameOf(row) })} stateLabel={t(row.enabled ? "schedule.on" : "schedule.off")} checked={row.enabled} disabled={!!reason} disabledReason={reason ? t(reason) : ""} onChange={checked => void actOnRow(row, checked ? "enable" : "disable")} />}</ScheduleControl>
      {kind === "schedule" ? <ScheduleControl remove><Button variant="ghost" label={t("schedule.removeNamed", { name: nameOf(row) })} disabled={!!reason} disabledReason={reason ? t(reason) : ""} onClick={event => confirmRemoval(row, event.currentTarget)}><Icon role="action.delete" size="small" /><span data-icon-label="">{t("schedule.remove")}</span></Button></ScheduleControl> : null}
    </>;
  };
  const rowActions = (row: ShellDefinition) => {
    const reason = reasonFor(row);
    return [
      { key: "toggle", label: t(row.enabled ? "schedule.turnOff" : "schedule.turnOn"), icon: "action.power" as const, disabled: !!reason, disabledReason: reason ? t(reason) : "", run: () => void actOnRow(row, row.enabled ? "disable" : "enable") },
      { key: "remove", label: t("schedule.remove"), icon: "action.delete" as const, disabled: !!reason, disabledReason: reason ? t(reason) : "", run: (opener: HTMLElement | null) => confirmRemoval(row, opener) },
    ];
  };
  const detail = detailId ? resource?.value?.get(detailId) : undefined;
  const feedbackLine = feedback ? <p role="alert">{t(feedback.key)}</p> : null;
  const target = confirm && confirm.threadId === handle?.threadId ? resource?.value?.get(confirm.id) : undefined;
  const reason = confirm ? reasonFor(confirm.id, confirm.threadId) : undefined;
  const confirmation = confirm ? <WorkSheet open role="alertdialog" dismissOnOutside={false} title={t("schedule.confirm")} close={{ label: t("threadSettings.cancel"), focus: "initial" }} getReturnFocusTarget={() => confirm.opener?.isConnected ? confirm.opener : null} onClose={() => setConfirm(undefined)}>
    <p>{target ? t("schedule.removeCopy", { name: nameOf(target) }) : t("schedule.none")}</p>
    <Button variant="warn" disabled={!!reason} disabledReason={reason ? t(reason) : ""} onClick={() => { setConfirm(undefined); void act(confirm.threadId, confirm.id, "remove"); }}>{t("schedule.remove")}</Button>
  </WorkSheet> : null;
  if (open) {
    const rows = [...resource?.value?.values() ?? []].map(row => sectionRow(row.id, {
      card: true, stacked: kind === "schedule", id: row.id, title: nameOf(row),
      subtitle: kind === "schedule" ? time(row.next, true) : state(row),
      target: readOnly ? readOnlyRow : rowButton(opener => open(row.id, opener)),
      menuLabel: kind === "schedule" ? t("schedule.actions", { name: nameOf(row) }) : undefined,
      actions: !readOnly && kind === "schedule" ? rowActions(row) : undefined,
      afterActions: !readOnly && kind === "service" ? controls(row) : undefined,
      children: <>{kind === "schedule" && <span class="caption muted">{t(row.enabled ? "schedule.on" : "schedule.off")}</span>}{status(row, false)}</>,
    }));
    return <DefinitionListView t={t} kind={kind} resource={resource} disconnected={disconnected} collapsible={collapsible} rows={rows}>
      {feedbackLine}{confirmation}
    </DefinitionListView>;
  }
  if (!resource) return null;
  const readStatus = panelReadStatus(resource, disconnected);
  const labels = { loading: "common.loading", unavailable: "activity.listReadFailed", refreshFailed: "activity.refreshFailed" } as const;
  const load = readStatus ? t(labels[readStatus]) : undefined;
  return <ScheduleLayout>
    {load ? <p class="caption muted" role="status">{load}</p> : null}
    {feedbackLine}
    {detail ? <ScheduleDetailLayout>
      <h3>{nameOf(detail)}</h3>
      <KeyValue rows={[
        { key: t("schedule.kind"), value: t(kind === "service" ? "service.heading" : detail.cron ? "schedule.cron" : "schedule.once") },
        ...(kind === "schedule" ? [{ key: t("schedule.when"), value: detail.cron ? <code>{detail.cron} · {t("schedule.zone")}</code> : time(detail.at) }] : []),
        ...(detail.name && detail.description?.trim() ? [{ key: t("schedule.description"), value: detail.description }] : []),
        { key: t("schedule.next"), value: kind === "service" ? t("schedule.serviceNoNext") : time(detail.next) },
        ...(detail.lastSkippedAt ? [{ key: t("schedule.lastSkipped"), value: time(detail.lastSkippedAt) }] : []),
        ...(detail.notifySkipped !== undefined ? [{ key: t("schedule.notifySkipped"), value: t(detail.notifySkipped ? "schedule.on" : "schedule.off") }] : []),
        { key: t("schedule.result"), value: detail.latest ? <>{status(detail, true)} {time(detail.latest.ended ?? detail.latest.started)} {detail.latest.exit === undefined ? null : t("schedule.exit", { code: detail.latest.exit })}</> : t("schedule.none") },
        ...(detail.latest?.endReason ? [{ key: t("schedule.endReason"), value: <code>{detail.latest.endReason}</code> }] : []),
        { key: t("schedule.cwd"), value: <code>{detail.cwd}</code> },
        { key: t("schedule.command"), value: <code>{detail.command}</code> },
      ]} />
      {detail.latest?.output ? <><h4>{t("schedule.output")}</h4><LogBlock text={detail.latest.output} boxed /></> : null}
      <ScheduleActions>{controls(detail)}</ScheduleActions>
    </ScheduleDetailLayout> : !load ? <p class="muted caption">{t("schedule.gone")}</p> : null}
    {confirmation}
  </ScheduleLayout>;
}

export function DefinitionListView({ t, kind, resource, disconnected, children, collapsible, rows = [] }: {
  t: AppModel["t"]["value"]; kind: DefinitionKind;
  resource: { value: ReadonlyMap<string, ShellDefinition> | undefined; loading: boolean; error?: unknown } | undefined;
  disconnected: boolean; collapsible?: boolean; children?: ComponentChildren; rows?: readonly SectionListRow[];
}) {
  const title = t(kind === "schedule" ? "schedule.heading" : "service.heading");
  return <Section inspectorHeading disclosure={collapsible ? {} : undefined} title={title} count={resource?.value?.size}
    status={panelStatus(resource, disconnected, false, t("common.loading"), t("activity.listReadFailed"), t("activity.refreshFailed"))}
    list={panelList(t, kind, rows, resource?.value?.size)}
    empty={!disconnected && resource?.value?.size === 0 ? t(kind === "service" ? "service.empty" : "schedule.empty") : undefined}>{children}</Section>;
}
