import { BlockedActionNotice } from "../system/components/Notice/BlockedActionNotice";
import type { OwnerContext } from "../../../data/src";
import { INDEX_RETENTION_REFUSAL } from "../../../data/src/store-index";
import type { DesignContext } from "../../../ui-core/src";
import { panelPageState } from "../../../ui-core/src/accepted-page";
import type { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { Button } from "../system/components/Button";
import { useId, useEffect } from "preact/hooks";
import { Composer } from "../system/components/Composer";
import { Section } from "../system/section/Section";
import { Message } from "../system/components/Message";
import { running, UNAVAILABLE } from "../system/connection-status";
type RemoteProps = { context: DesignContext; owners: OwnerSwitch };

function statusLabel(t: DesignContext["model"]["t"]["value"], state: "loading" | "unavailable" | "sign_in_needed") {
  return t(state === "loading" ? "common.loadingRows" : state === "sign_in_needed" ? "owners.signIn" : "owners.unavailable");
}

export function RemoteThreadList({ context, owners, owner, close }: RemoteProps & { owner: OwnerContext; close(): void }) {
  const t = context.model.t.value, session = owners.session.value;
  const data = session?.data.ownerContext === owner ? session.data : undefined;
  const list = data?.threadList.value;
  const denied = owners.signInNeeded.value;
  useEffect(() => {
    if (!denied && !data) owners.enableAwaiting(owner);
    const demand = data?.trackThreadList();
    return () => demand?.close();
  }, [owners, owner, data, denied]);
  const unavailable = list?.error || (data && data.availability.value === "ownerDown");
  const selected = owners.selected.value === owner ? owners.thread.value : undefined;
  const noticeId = useId();
  const refreshing = list?.loading || list?.loadingMore || list?.actionBusy;
  const loading = !!(refreshing && list?.loaded && !denied && !unavailable);
  return <div class="side-list" data-remote-list="">
    <div class="band"><Button variant="ghost" state={refreshing ? running(t("common.loadingRows")) : undefined} onClick={() => void owners.refreshSection(owner)}>{t("owners.reload")}</Button></div>
    {denied || unavailable ? <div class="side-note" role="status">{t(denied ? "owners.signIn" : list?.error === INDEX_RETENTION_REFUSAL ? "owners.bounded" : "owners.unavailable")}</div> :
      <Section continuationBlocker={list?.loaded && !unavailable ? noticeId : undefined} t={t} subject="remote-threads" spec={{ title: t("threads.title"),
        state: panelPageState(list, false),
        rows: (list?.items ?? []).map(row => ({ family: "list", id: row.thread_id, title: row.title || row.thread_id,
          mark: { kind: "icon", icon: "nav.conversation" }, selected: selected?.owner === owner && selected.threadId === row.thread_id,
          target: { kind: "open", open: () => { if (data && owners.open(data.threadContext(row.thread_id))) close(); } },
        })),
        more: list?.action === "more" ? { hidden: "unknown", pending: list.loadingMore, blocked: list.actionBusy ? "busy" : undefined,
          open: () => { void data?.loadMoreThreads(); } } : undefined,
      }} />}
    <BlockedActionNotice id={noticeId} reason={loading ? t("common.loadingRows") : undefined} />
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
            text={item.excerpt} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} /> : null) : panelPageState(history, false) === "empty" && <p>{t("convo.empty")}</p>}
          {history.transportReady === false || history.error ? <p role="status">{statusLabel(t, "unavailable")}</p> : !history.loaded && <p role="status">{statusLabel(t, "loading")}</p>}
        </>}
      </div>
      <div class="dock"><Composer label={t("composer.label")} placeholder={t("owners.readOnly")} sendLabel={t("composer.send")} send={{ state: UNAVAILABLE }}
        disabledInput context={<span class="caption muted" data-composer-owner="">{label}</span>}
        stop={{ label: t("composer.stop"), disabledReason: t("owners.readOnly") }} /></div>
    </div>;
}
