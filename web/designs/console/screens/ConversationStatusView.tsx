import { activityLabel, activityStatus, activityStatusLabel, parseTime, statusLabel, type AppModel } from "../../../ui-core/src";
import { ConversationCharacter } from "../system/components/ConversationCharacter";
import { StatusMark } from "../system/components/StatusMark";
import { Tooltip } from "../system/components/Tooltip";
import { ClockElapsed } from "./clock-display";

export function statusCharacter(status: string): string {
  switch (status) {
    case "awaiting": return "ask";
    case "recovery": case "failed": return "error";
    case "running": case "waiting": return "thinking";
    default: return "neutral";
  }
}

export function ConversationStatusView({ t, lang, row, work, awaitingHuman, clock }: {
  t: AppModel["t"]["value"];
  lang: AppModel["lang"]["value"];
  row: AppModel["selectedRow"]["value"];
  work: AppModel["work"]["value"];
  awaitingHuman: boolean;
  clock: AppModel["now"];
}) {
  const status = awaitingHuman || row?.status === "awaiting" ? "awaiting" : activityStatus(row?.summary.activity);
  const running = work.running[0];
  const start = running?.startedAt ? parseTime(running.startedAt) : undefined;
  const activity = row?.summary.activity;
  const errorActivity = status === "error" && (activity === "recovery" || activity === "failed") ? activity : undefined;
  const character = errorActivity ?? status;
  const label = errorActivity ? t(`status.${errorActivity}`) : status === "running" && activity ? activityLabel(lang, activity) : status ? activityStatusLabel(t, status) : "";
  const interrupted = status !== "running" && row?.summary.latest_run_stop_reason === "app_shutdown";
  // Informational only: the failure names its own Run; stopping stays with the existing Activity action.
  const settlement = work.stopSettlementFailure;
  const line = <div key="conversation-status" class={`work-row conversation-status${running ? " conversation-status-tools" : ""}`}>{status === "idle" ? <StatusMark status="idle" label={interrupted ? t("core.runInterrupted") : statusLabel(t, "idle")} /> : status ? <><ConversationCharacter name={statusCharacter(character ?? "neutral")} running={status === "running"} /><span>{interrupted ? t("core.runInterrupted") : label}</span>
    {running ? <span class="conversation-status-run">
      <Tooltip className="conversation-status-description-tooltip" label={running.label}><span tabIndex={0} data-status-description>{running.label}</span></Tooltip>
      <span class="conversation-status-facts">
        {work.running.length > 1 ? <span>{t("work.runningCount", { n: work.running.length })}</span> : null}
        {start === undefined ? null : <span data-run-elapsed><ClockElapsed clock={clock} started={start} /></span>}
      </span>
    </span> : null}
  </> : " "}</div>;
  // Supporting text under the status (Material 3 supporting text): it wraps in full, never ellipsized.
  return <>{line}
    {settlement ? <div key="conversation-stop-settlement" class="conversation-stop-note muted" data-stop-settlement-failure={settlement.failure} data-stop-settlement-run={settlement.runId}>{t(`run.stopSettlement.${settlement.failure}`, { run: settlement.runId })}</div> : null}
    <span key="conversation-announcement" class="conversation-announcement" data-conversation-announcement role="status" aria-live="polite" aria-atomic="true">
      {interrupted ? t("core.runInterrupted") : status === "idle" ? statusLabel(t, "idle") : label}
    </span>
  </>;
}

