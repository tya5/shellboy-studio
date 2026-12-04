import { useEffect, useRef, useState } from "preact/hooks";
import { formatBytes, type AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/components/Section";
import { SettingRow } from "../system/components/SettingRow";
import { WorkSheet } from "../system/components/WorkSheet";

const groups = ["reports", "rescue", "logs", "guides"] as const;
type Group = typeof groups[number];
type Total = { count: number; bytes: number; reason?: string };
type Totals = Record<Group, Total>;

function isTotal(value: unknown): value is Total {
  if (!value || typeof value !== "object") return false;
  const total = value as Partial<Total>;
  return [total.count, total.bytes].every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)
    && (total.reason === undefined || typeof total.reason === "string");
}

function readTotals(value: unknown): Totals | undefined {
  if (!value || typeof value !== "object") return;
  const totals = value as Partial<Totals>;
  if (groups.every(group => isTotal(totals[group]))) return totals as Totals;
}

export function StudioStorage({ model }: { model: AppModel }) {
  const t = model.t.value;
  const connection = model.data.connection.value;
  const [totals, setTotals] = useState<Totals>();
  const [feedback, setFeedback] = useState("");
  const [selection, select] = useState<{ group: Group; total: Total }>();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const epoch = useRef(0);
  const opener = useRef<HTMLButtonElement>();
  const heading = useRef<HTMLDivElement>(null);
  const request = (group?: Group) => model.data.link.call("bridge.studio_storage", group
    ? { action: "delete", group } : { action: "list" }, { mutation: group !== undefined }).promise;
  const load = async (current: number) => {
    setFeedback("");
    const reply = await request();
    if (epoch.current !== current) return;
    const measured = reply.ok ? readTotals(reply.response.result) : undefined;
    if (measured) setTotals(measured);
    else setFeedback(reply.ok ? t("studioStorage.unavailable") : reply.error.message);
  };
  useEffect(() => {
    const current = ++epoch.current;
    setTotals(undefined);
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
      setFailure(reply.error.message);
      return;
    }
    const measured = readTotals(reply.response.result);
    if (!measured) { setFailure(t("studioStorage.unavailable")); return; }
    setTotals(measured);
    select(undefined);
  };
  const amount = (total: Total) => t("studioStorage.amount", { count: total.count, size: formatBytes(total.bytes) });
  return <><div ref={heading} tabIndex={-1}><Section title={t("studioStorage.title")} sub={t("studioStorage.scope")}>
    {feedback && <Notice tone="bad" actions={<Button variant="ghost" onClick={() => void load(epoch.current)}>{t("studioStorage.retry")}</Button>}>{feedback}</Notice>}
    {groups.map(group => {
      const total = totals?.[group];
      const label = t(`studioStorage.${group}`);
      return <SettingRow key={group} label={label} description={<>{total && !total.reason ? amount(total) : total?.reason ?? t("studioStorage.unavailable")}<br />{t(`studioStorage.${group}.note`)}</>}
        control={<Button variant="ghost" disabled={!total || !!total.reason || !total.count} aria-label={t("studioStorage.deleteGroup", { group: label })} onClick={event => {
          if (!total) return;
          opener.current = event.currentTarget;
          setFailure("");
          select({ group, total });
        }}>{t("studioStorage.delete")}</Button>} />;
    })}
  </Section></div>
  {selection && <WorkSheet open committedReturn role="alertdialog" dismissOnOutside={false}
    title={failure ? t("studioStorage.failed") : t("studioStorage.confirm", { group: t(`studioStorage.${selection.group}`) })}
    close={{ label: t(failure ? "common.close" : "core.cancel"), placement: "compact-footer", focus: { transition: failure ? "failure" : "confirm" } }}
    onClose={() => { if (!pending) select(undefined); }} getReturnFocusTarget={() => opener.current?.disabled ? heading.current : opener.current ?? null}
    footerActions={<Button variant={failure ? "warn" : "stop-confirm"} disabled={pending} onClick={() => void remove()}>{t(failure ? "studioStorage.retry" : "studioStorage.delete")}</Button>}>
    {failure ? <Notice tone="bad">{failure}</Notice> : <p>{t("studioStorage.confirmBody", { amount: amount(selection.total) })}</p>}
  </WorkSheet>}</>;
}
