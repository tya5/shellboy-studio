import type { ComponentChildren } from "preact";
import { parseTime, threadStatusLabel, type AppModel } from "../../../ui-core/src";
import { deliveryStateLabel } from "../../../ui-core/src/status";
import { ConversationRow, heldCharacter, rowCharacter } from "../system/components/ConversationRow";
import { CountValue, countFact } from "../system/components/StableValue";
import { ClockElapsed } from "./clock-display";

export function ConversationStatusView({ t, lang, activity, status, interruptedByShutdown, work, clock, recovery }: {
  t: AppModel["t"]["value"];
  lang: AppModel["lang"]["value"];
  activity: string | undefined;
  interruptedByShutdown: boolean;
  work: AppModel["work"]["value"];
  status: NonNullable<AppModel["selectedRow"]["value"]>["status"] | undefined;
  clock: AppModel["now"];
  /** A recovery wait: its short reason, actions and the right-panel destination for the full content. */
  recovery?: { reason: string; actions: ComponentChildren; open?: (() => void) | undefined } | undefined;
}) {
  const running = work.running[0];
  const start = running?.startedAt ? parseTime(running.startedAt) : undefined;
  const errorActivity = status === "error" && (activity === "recovery" || activity === "failed") ? activity : undefined;
  const label = status ? threadStatusLabel(t, lang, status, activity) : "";
  const interruption = status !== "running" && interruptedByShutdown ? t("core.runInterrupted") : undefined;
  // Informational only: the failure names its own Run; stopping stays with the existing Activity action.
  const settlement = work.stopSettlementFailure;
  return <>
    <ConversationRow kind="status" character={rowCharacter(errorActivity ?? status)} word={interruption ?? label}
      text={recovery ? recovery.reason : running?.label}
      facts={!recovery && running ? <>
        {work.running.length > 1 ? <span>{t("work.runningCount", { n: work.running.length })}</span> : null}
        {start === undefined ? null : <span data-run-elapsed><ClockElapsed clock={clock} started={start} /></span>}
      </> : undefined}
      actions={recovery?.actions} open={recovery?.open ? { label: t("status.recovery"), run: recovery.open } : undefined} />
    {settlement ? <div key="conversation-stop-settlement" class="conversation-stop-note muted" data-stop-settlement-failure={settlement.failure} data-stop-settlement-run={settlement.runId}>{t(`run.stopSettlement.${settlement.failure}`, { run: settlement.runId })}</div> : null}
    <span key="conversation-announcement" class="conversation-announcement" data-conversation-announcement role="status" aria-live="polite" aria-atomic="true">
      {label}{interruption ? <span>{label ? ": " : ""}{interruption}</span> : null}
    </span>
  </>;
}

/** The held-message summary: the newest held message, the exact count, and the way to the Work pending list. */
export function ConversationHeldView({ t, lang, work, open }: {
  t: AppModel["t"]["value"]; lang: AppModel["lang"]["value"]; work: AppModel["work"]["value"]; open(): void;
}) {
  const pending = work.pending;
  const newest = pending.at(-1);
  const complete = work.coverage === "complete";
  const none = complete && !newest;
  return <ConversationRow kind="held" whole character={heldCharacter(pending.length)}
    word={newest ? deliveryStateLabel(t, newest.state) : none ? t("work.pendingNone") : ""}
    text={newest ? newest.label || t("work.textUnavailable") : none ? t("work.pendingNone") : undefined} muted={!newest}
    facts={<CountValue fact={complete || newest ? countFact(pending.length, complete) : undefined} locale={lang} />}
    open={{ label: t("work.pending"), run: open }} />;
}
