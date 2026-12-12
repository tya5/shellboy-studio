import type { OwnerContext } from "../../../data/src";
import { INDEX_RETENTION_REFUSAL } from "../../../data/src/store-index";
import type { DesignContext } from "../../../ui-core/src";
import type { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { Button } from "../system/components/Button";
import { Field } from "../system/components/Field";
import { AppSidebarListStatus } from "./AppFrame";
import { Composer } from "../system/components/Composer";
import { ListRow } from "../system/components/ListRow";
import { Message } from "../system/components/Message";
export function OwnerPicker({ remote, selected, select, t }: {
  remote: OwnerContext; selected?: OwnerContext; select(owner?: OwnerContext): void; t: DesignContext["model"]["t"]["value"];
}) {
  return <div class="side-search"><Field id="owner-picker" as="select" label={t("owners.picker")}
    value={selected === remote ? "remote" : "local"}
    onSelectChange={value => select(value === "remote" ? remote : undefined)}
    options={[{ value: "local", label: t("owners.local") }, { value: "remote", label: new URL(remote.endpoint).host }]} /></div>;
}

type RemoteProps = { context: DesignContext; owners: OwnerSwitch };

function statusLabel(t: DesignContext["model"]["t"]["value"], state: "loading" | "unavailable" | "sign_in_needed") {
  return t(state === "loading" ? "common.loadingRows" : state === "sign_in_needed" ? "owners.signIn" : "owners.unavailable");
}

export function RemoteThreadList({ context, owners, close }: RemoteProps & { close(): void }) {
  const t = context.model.t.value, data = owners.session.value?.data, list = data?.threadList.value;
  const denied = owners.signInNeeded.value;
  return <div class="side-list" data-remote-list="">
    <Button variant="ghost" disabled={list?.loading || list?.loadingMore || list?.actionBusy} disabledReason={t("common.loadingRows")} onClick={() => owners.refresh()}>{t("owners.reload")}</Button>
    {denied ? <div class="side-note" role="status">{t("owners.signIn")}</div> : <>
      {list?.items.map(row => <ListRow key={row.thread_id} navigation id={row.thread_id} title={row.title || row.thread_id}
        selected={owners.thread.value?.threadId === row.thread_id} onSelect={() => { owners.open(row.thread_id); close(); }} />)}
      {list?.action === "more" && <Button variant="list-action" disabled={list.actionBusy} disabledReason={t("common.loadingRows")}
        onClick={() => void data?.loadMoreThreads()}>{t("threads.more")}</Button>}
      {list?.error && <div class="side-note" role="status">{t(list.error === INDEX_RETENTION_REFUSAL ? "owners.bounded" : "owners.unavailable")}</div>}
      <AppSidebarListStatus t={t} loading={!list?.loaded && list?.loading === true} empty={list?.emptyAllowed === true} filtered={false} />
    </>}
  </div>;
}

export function RemoteConversation({ context, owners }: RemoteProps) {
  const t = context.model.t.value, owner = owners.selected.value;
  if (!owner) return null;
  const label = new URL(owner.endpoint).host, thread = owners.thread.value, history = owners.session.value?.historyView.value;
  return <div class="convo" data-remote-owner="">
      <div class="scroll" data-remote-history="" aria-live="polite">
        {owners.signInNeeded.value ? <p role="status">{statusLabel(t, "sign_in_needed")}</p> : thread && history && <>
          {history.items.length ? history.items.map((item, i) => item.excerpt ? <Message key={item.node_id ?? i} bot={item.kind !== "user"} who={item.kind ?? label}
            text={item.excerpt} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} /> : null) : history.emptyAllowed && <p>{t("convo.empty")}</p>}
          {history.transportReady === false || history.error ? <p role="status">{statusLabel(t, "unavailable")}</p> : !history.loaded && <p role="status">{statusLabel(t, "loading")}</p>}
        </>}
      </div>
      <div class="dock"><Composer label={t("composer.label")} placeholder={t("owners.readOnly")} sendLabel={t("composer.send")} canSend={false} busy={false}
        disabledInput context={<span class="caption muted" data-composer-owner="">{label}</span>}
        stop={{ label: t("composer.stop"), disabledReason: t("owners.readOnly") }} /></div>
    </div>;
}
