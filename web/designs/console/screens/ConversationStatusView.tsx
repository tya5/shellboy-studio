import type { ComponentChildren, ComponentProps } from "preact";
import { parseTime, threadStatusLabel, type AppModel } from "../../../ui-core/src";
import { deliveryStateLabel } from "../../../ui-core/src/status";
import type { OwnSend } from "../../../ui-core/src/model";
import type { OwnSendRow } from "../../../ui-core/src/own-send-presentation";
import { ConversationPendingOutcome, ConversationPendingRegion, ConversationRow, heldCharacter, rowCharacter, type RowActions } from "../system/components/ConversationRow";
import { CountValue, countFact } from "../system/components/StableValue";
import { ClockElapsed } from "./clock-display";

export function ConversationStatusView({ t, lang, activity, status, interruptedByShutdown, work, clock, recovery, openWork }: {
  t: AppModel["t"]["value"];
  lang: AppModel["lang"]["value"];
  activity: string | undefined;
  interruptedByShutdown: boolean;
  work: AppModel["work"]["value"];
  status: NonNullable<AppModel["selectedRow"]["value"]>["status"] | undefined;
  clock: AppModel["now"];
  /** A recovery wait: its short reason, actions and the right-panel destination for the full content. */
  recovery?: { reason: string; actions: RowActions; open?: (() => void) | undefined } | undefined;
  /** Opens the right panel's Work tab, whose first card holds the full stop-settlement text. */
  openWork?: (() => void) | undefined;
}) {
  const running = work.running[0];
  const start = running?.startedAt ? parseTime(running.startedAt) : undefined;
  const errorActivity = status === "error" && (activity === "recovery" || activity === "failed") ? activity : undefined;
  const label = status ? threadStatusLabel(t, lang, status, activity) : "";
  const interruption = status !== "running" && interruptedByShutdown ? t("core.runInterrupted") : undefined;
  // Informational only: the failure names its own Run; stopping stays with the existing Activity action.
  // A recovery wait outranks it; the full text is the Work tab's first card (#547).
  const settlement = recovery ? undefined : work.stopSettlementFailure;
  return <>
    <ConversationRow kind="status" character={rowCharacter(settlement ? "failed" : errorActivity ?? status)} word={settlement ? t("run.stopSettlement.title") : interruption ?? label}
      text={recovery ? recovery.reason : settlement ? t("run.stopSettlement.short", { run: settlement.runId }) : running?.label}
      facts={!recovery && !settlement && running ? <>
        {work.runningCount.count > 1 ? <span>{t(work.runningCount.exact ? "work.runningCount" : "work.runningCountAtLeast", { n: work.runningCount.count })}</span> : null}
        {start === undefined ? null : <span data-run-elapsed><ClockElapsed clock={clock} started={start} /></span>}
      </> : undefined}
      rowActions={recovery?.actions} open={recovery?.open ? { label: t("status.recovery"), run: recovery.open }
        : settlement && openWork ? { label: t("run.stopSettlement.title"), run: openWork } : undefined} />
    <span key="conversation-announcement" class="conversation-announcement" data-conversation-announcement role="status" aria-live="polite" aria-atomic="true">
      {label}{interruption ? <span>{label ? ": " : ""}{interruption}</span> : null}
    </span>
  </>;
}

/** The held-message summary: the newest held message, the exact count, and the way to the Work pending list. */
export function ConversationHeldView({ t, lang, work, open, send, ownText, unconfirmedActions, retained = [], active }: {
  t: AppModel["t"]["value"]; lang: AppModel["lang"]["value"]; work: AppModel["work"]["value"]; open(): void;
  /** An own send whose acceptance is unconfirmed: the same row takes its text and actions in place (#547). */
  retained?: readonly { key: string; record: OwnSend; notice: ComponentChildren }[];
  active?: OwnSend;
  send: OwnSendRow; ownText?: string | undefined; unconfirmedActions?: RowActions | undefined;
}) {
  // The held messages of the Thread's one Work projection: the same rows and count as the Work tab's Pending.
  const { rows, count } = work.held;
  const newest = rows.at(-1);
  const none = ownText === undefined && count?.exact === true && !newest;
  return <ConversationPendingRegion>
    {retained.map(({ key, record, notice }) => <ConversationPendingOutcome key={key} operationId={record.operationId} state={record.state}
      row={<ConversationRow kind="held" character={heldCharacter(1)}
        word={t(record.state === "refused" ? "composer.pending.failed" : "composer.pending.unconfirmed")} text={record.text} />}
      notice={notice} />)}
    <div data-pending-summary="" data-pending-own-message={active?.operationId} data-send-state={active?.state} data-canonical-queued={active?.messageId}>
      {send.kind === "unconfirmed" ? <ConversationRow kind="held" character={rowCharacter("failed")} word={t("composer.pending.unconfirmed")}
        text={send.text} rowActions={unconfirmedActions} open={{ label: t("work.pending"), run: open }} />
      : <ConversationRow kind="held" whole character={heldCharacter(rows.length)}
    word={ownText !== undefined ? "" : newest ? deliveryStateLabel(t, newest.state) : none ? t("work.pendingNone") : ""}
    text={ownText ?? (newest ? newest.label || t("work.textUnavailable") : none ? t("work.pendingNone") : undefined)} muted={ownText === undefined && !newest}
    facts={<CountValue fact={count && countFact(count)} locale={lang} />}
    open={{ label: t("work.pending"), run: open }} />}
    </div>
  </ConversationPendingRegion>;
}
