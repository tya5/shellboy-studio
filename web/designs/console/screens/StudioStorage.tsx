import { studioStorageGroups, type StudioStorageGroup as Group, type StudioStorageTotal as Total } from "../../../data/src";
import { useEffect, useRef, useState } from "preact/hooks";
import { formatBytes, type AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/components/Section";
import { SettingRow } from "../system/components/SettingRow";
import { WorkSheet } from "../system/components/WorkSheet";
import { visibleFocusTarget } from "../system/focus";

type DeletableGroup = Exclude<Group, "guides">;

const deleteAction = (total: Total | null | undefined) => !total || total.reason ? { kind: "unavailable" } as const
  : total.count === 0 ? { kind: "empty" } as const : { kind: "ready", total } as const;

export function StudioStorage({ model }: { model: AppModel }) {
  const t = model.t.value;
  const connection = model.data.connection.value;
  const totals = model.data.rescue.value?.totals;
  const [feedback, setFeedback] = useState("");
  const [selection, select] = useState<{ group: DeletableGroup; total: Total }>();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ title: "studioStorage.failed" | "studioStorage.partial" | "studioStorage.unconfirmed"; reason: string }>();
  const epoch = useRef(0);
  const opener = useRef<HTMLButtonElement>();
  const heading = useRef<HTMLHeadingElement>(null);
  const request = (group?: DeletableGroup) => model.data.link.call("bridge.studio_storage", group
    ? { action: "delete", group } : { action: "list" }, { mutation: group !== undefined }).promise;
  const load = async (current: number) => {
    setFeedback("");
    const reply = await request();
    if (epoch.current !== current) return;
    if (!reply.ok) setFeedback(reply.error.message);
  };
  useEffect(() => {
    const current = ++epoch.current;
    setPending(false);
    select(undefined);
    if (connection === "open") void load(current);
    return () => { ++epoch.current; };
  }, [connection, model]);
  const remove = async () => {
    if (!selection || pending) return;
    const current = epoch.current;
    setPending(true);
    const reply = await request(selection.group);
    if (epoch.current !== current) return;
    setPending(false);
    if (!reply.ok) {
      const error = reply.error;
      const code = error.kind === "bridge" ? error.code : error.kind;
      const title = code === "inventory_partially_removed" ? "studioStorage.partial"
        : code === "inventory_failed" || code === "busy" || code === "not_applied" || code === "not_connected"
          ? "studioStorage.failed" : "studioStorage.unconfirmed";
      setFailure({ title, reason: error.message });
      return;
    }
    select(undefined);
  };
  const amount = (total: Total) => t("studioStorage.amount", { count: total.count, size: formatBytes(total.bytes) });
  return <><Section headingRef={heading} title={t("studioStorage.title")} sub={t("studioStorage.scope")}>
    {feedback && <Notice tone="bad" actions={<Button variant="ghost" onClick={() => void load(epoch.current)}>{t("studioStorage.retry")}</Button>}>{feedback}</Notice>}
    {studioStorageGroups.map(group => {
      const total = totals?.[group];
      const label = t(`studioStorage.${group}`);
      const action = deleteAction(total);
      return <SettingRow key={group} label={label} description={<>{total && !total.reason ? amount(total) : total?.reason ?? t("studioStorage.unavailable")}<br />{t(`studioStorage.${group}.note`)}</>}
        control={group === "guides" ? null : <Button variant="ghost" reasonSlot disabled={action.kind !== "ready"} disabledReason={action.kind === "empty" ? t("studioStorage.empty") : action.kind === "unavailable" ? t("studioStorage.deleteUnavailable") : undefined} aria-label={t("studioStorage.deleteGroup", { group: label })} onClick={event => {
          if (action.kind !== "ready") return;
          opener.current = event.currentTarget;
          setFailure(undefined);
          select({ group, total: action.total });
        }}>{t("studioStorage.delete")}</Button>} />;
    })}
  </Section>
  {selection && <WorkSheet open committedReturn role="alertdialog" dismissOnOutside={false}
    title={failure ? t(failure.title) : t("studioStorage.confirm", { group: t(`studioStorage.${selection.group}`) })}
    close={{ label: t(failure ? "common.close" : "core.cancel"), placement: "compact-footer", focus: { transition: failure ? "failure" : "confirm" } }}
    onClose={() => { if (!pending) select(undefined); }} getReturnFocusTarget={() => deleteAction(totals?.[selection.group]).kind !== "unavailable" ? visibleFocusTarget(opener.current) ?? heading.current : heading.current}
    footerActions={<Button variant={failure ? "warn" : "stop-confirm"} disabled={pending} disabledReason={t("activity.actionPending")} onClick={() => void remove()}>{t(failure ? "studioStorage.retry" : "studioStorage.delete")}</Button>}>
    {failure ? <Notice tone="bad">{failure.reason}</Notice> : <p>{t("studioStorage.confirmBody", { amount: amount(selection.total) })}</p>}
  </WorkSheet>}</>;
}
