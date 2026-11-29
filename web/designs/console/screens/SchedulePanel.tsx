import { SectionRow } from "../system/components/Section";
import { useRef, useState } from "preact/hooks";
import type { DefinitionAction, DefinitionKind, ShellDefinition } from "../../../data/src/schedules";
import type { AppModel } from "../../../ui-core/src/model";
import { activityStatusLabel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Icon } from "../system/components/Icon";
import { KeyValue } from "../system/components/KeyValue";
import { PanelSection, panelReadStatus } from "./PanelSection";
import { ListRow } from "../system/components/ListRow";
import { LogBlock } from "../system/components/LogBlock";
import { StatusMark } from "../system/components/StatusMark";
import { Switch } from "../system/components/Switch";
import { WorkSheet } from "../system/components/WorkSheet";
import { ScheduleLayout, ScheduleRow, ScheduleControl, ScheduleDetailLayout, ScheduleActions } from "../system/components/ScheduleLayout";


const nameOf = (row: ShellDefinition) => row.description?.trim() || row.command;
const shellStatus = (row: ShellDefinition) => {
  switch (row.latest?.state) {
    case "starting": case "running": case "stopping": return "running";
    case "exited": return row.latest.exit === 0 ? "completed" : "failed";
    case "failed": case "stopped": return row.latest.state;
    default: return undefined;
  }
};

export function SchedulePanel({ model, kind, open, detailId }: {
  model: AppModel; kind: DefinitionKind; open?: (id: string, opener: HTMLButtonElement) => void; detailId?: string;
}) {
  const t = model.t.value;
  const handle = model.handle.value;
  const resource = handle?.definitions[kind].value;
  const disconnected = model.connection.value !== "connected";
  const unavailable = disconnected || !!resource?.error;
  const [confirm, setConfirm] = useState<{ id: string; opener: HTMLElement | null }>();
  const [feedback, setNotice] = useState<{ id: string; key: "schedule.unconfirmed" | "schedule.failed" }>();
  const busy = useRef<string>();
  const [pending, setPending] = useState<string>();
  const act = async (row: ShellDefinition, action: DefinitionAction) => {
    if (busy.current) return;
    busy.current = row.id;
    setPending(row.id);
    setNotice(undefined);
    const out = await model.runDefinitionAction(kind, row, action);
    busy.current = undefined;
    setPending(undefined);
    if (!out.ok) setNotice({ id: row.id, key: out.error.kind === "unconfirmed" ? "schedule.unconfirmed" : "schedule.failed" });
  };
  const status = (row: ShellDefinition, word: boolean) => {
    const value = shellStatus(row);
    return value ? <StatusMark shell status={value} label={activityStatusLabel(t, value)} word={word} /> : null;
  };
  const time = (value?: string, compact = false) => value ? new Date(value).toLocaleString(model.lang.value, { dateStyle: compact ? "short" : "medium", timeStyle: "short" }) : t("schedule.none");
  const state = (row: ShellDefinition) => shellStatus(row) === "running" ? t("work.running") : row.enabled ? t("schedule.waiting") : t("schedule.stopped");
  const controls = (row: ShellDefinition) => {
    const disabled = unavailable || pending !== undefined;
    return <>
      <ScheduleControl>{kind === "service"
        ? <Button variant="ghost" disabled={disabled} aria-label={t(row.enabled ? "service.stopNamed" : "service.startNamed", { name: nameOf(row) })} onClick={() => void act(row, row.enabled ? "stop" : "start")}>{t(row.enabled ? "service.stop" : "service.start")}</Button>
        : <Switch label={t("schedule.enabledNamed", { name: nameOf(row) })} stateLabel={t(row.enabled ? "schedule.on" : "schedule.off")} checked={row.enabled} disabled={disabled} onChange={checked => void act(row, checked ? "enable" : "disable")} />}</ScheduleControl>
      {kind === "schedule" ? <ScheduleControl remove><Button variant="ghost" label={t("schedule.removeNamed", { name: nameOf(row) })} disabled={disabled} onClick={event => setConfirm({ id: row.id, opener: event.currentTarget })}><Icon role="action.delete" size="small" /><span data-icon-label="">{t("schedule.remove")}</span></Button></ScheduleControl> : null}
    </>;
  };
  const rowActions = (row: ShellDefinition) => {
    const disabled = unavailable || pending !== undefined;
    return [
      { key: "toggle", label: t(row.enabled ? "schedule.turnOff" : "schedule.turnOn"), icon: "action.power" as const, disabled, run: () => void act(row, row.enabled ? "disable" : "enable") },
      { key: "remove", label: t("schedule.remove"), icon: "action.delete" as const, disabled, run: (opener: HTMLElement | null) => setConfirm({ id: row.id, opener }) },
    ];
  };
  const detail = detailId ? resource?.value?.get(detailId) : undefined;
  const target = confirm ? resource?.value?.get(confirm.id) : undefined;
  const title = t(kind === "schedule" ? "schedule.heading" : "service.heading");
  const feedbackLine = feedback ? <p role="alert">{t(feedback.key)}</p> : null;
  const confirmation = confirm ? <WorkSheet open role="alertdialog" dismissOnOutside={false} focusCloseOnOpen title={t("schedule.confirm")} closeLabel={t("threadSettings.cancel")} getReturnFocusTarget={() => confirm.opener?.isConnected ? confirm.opener : null} onClose={() => setConfirm(undefined)}>
    <p>{target ? t("schedule.removeCopy", { name: nameOf(target) }) : t("schedule.none")}</p>
    <Button variant="warn" disabled={!target || unavailable || pending !== undefined} onClick={() => { if (target) { setConfirm(undefined); void act(target, "remove"); } }}>{t("schedule.remove")}</Button>
  </WorkSheet> : null;
  if (open) return <PanelSection label={title} count={resource?.value?.size} resource={resource} disconnected={disconnected}
    loadingLabel={t("common.loading")} emptyLabel={t(kind === "service" ? "service.empty" : "schedule.empty")} unavailableLabel={t("activity.listReadFailed")} refreshFailedLabel={t("activity.refreshFailed")}>
    {feedbackLine}
    {[...resource?.value?.values() ?? []].map(row => <SectionRow key={row.id}><ScheduleRow kind={kind}>
      <ListRow card id={row.id} title={nameOf(row)} stacked={kind === "schedule"}
        subtitle={kind === "schedule" ? time(row.next, true) : state(row)} onSelect={opener => open(row.id, opener)}
        menuLabel={kind === "schedule" ? t("schedule.actions", { name: nameOf(row) }) : undefined}
        actions={kind === "schedule" ? rowActions(row) : undefined}>
        {kind === "schedule" ? <span class="caption muted">{t(row.enabled ? "schedule.on" : "schedule.off")}</span> : null}{status(row, false)}
      </ListRow>
      {kind === "service" ? controls(row) : null}
    </ScheduleRow></SectionRow>)}
    {confirmation}
  </PanelSection>;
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
        { key: t("schedule.next"), value: kind === "service" ? t("schedule.serviceNoNext") : time(detail.next) },
        { key: t("schedule.result"), value: detail.latest ? <>{status(detail, true)} {time(detail.latest.ended ?? detail.latest.started)} {detail.latest.exit === undefined ? null : t("schedule.exit", { code: detail.latest.exit })}</> : t("schedule.none") },
        { key: t("schedule.cwd"), value: <code>{detail.cwd}</code> },
        { key: t("schedule.command"), value: <code>{detail.command}</code> },
      ]} />
      {detail.latest?.output ? <><h4>{t("schedule.output")}</h4><LogBlock text={detail.latest.output} boxed /></> : null}
      <ScheduleActions>{controls(detail)}</ScheduleActions>
    </ScheduleDetailLayout> : !load ? <p class="muted caption">{t("schedule.gone")}</p> : null}
    {confirmation}
  </ScheduleLayout>;
}
