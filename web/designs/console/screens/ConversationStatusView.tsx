import { useShellExtent } from "../system/shell-extent";
import { parseTime, threadStatusLabel, type AppModel } from "../../../ui-core/src";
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

export function ConversationStatusView({ t, lang, activity, status, interruptedByShutdown, work, clock }: {
  t: AppModel["t"]["value"];
  lang: AppModel["lang"]["value"];
  activity: string | undefined;
  interruptedByShutdown: boolean;
  work: AppModel["work"]["value"];
  status: NonNullable<AppModel["selectedRow"]["value"]>["status"];
  clock: AppModel["now"];
}) {
  const statusExtent = useShellExtent<HTMLDivElement>("block");
  const settlementExtent = useShellExtent<HTMLDivElement>("block");
  const running = work.running[0];
  const start = running?.startedAt ? parseTime(running.startedAt) : undefined;
  const errorActivity = status === "error" && (activity === "recovery" || activity === "failed") ? activity : undefined;
  const character = errorActivity ?? status;
  const label = status ? threadStatusLabel(t, lang, status, activity) : "";
  const interruption = status !== "running" && interruptedByShutdown ? t("core.runInterrupted") : undefined;
  const visibleLabel = interruption ?? label;
  // Informational only: the failure names its own Run; stopping stays with the existing Activity action.
  const settlement = work.stopSettlementFailure;
  const line = <div ref={statusExtent} key="conversation-status" class={`work-row conversation-status${running ? " conversation-status-tools" : ""}`}>{status === "idle" ? <StatusMark status="idle" label={visibleLabel} /> : status ? <><ConversationCharacter name={statusCharacter(character ?? "neutral")} running={status === "running"} /><span>{visibleLabel}</span>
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
    {settlement ? <div ref={settlementExtent} key="conversation-stop-settlement" class="conversation-stop-note muted" data-stop-settlement-failure={settlement.failure} data-stop-settlement-run={settlement.runId}>{t(`run.stopSettlement.${settlement.failure}`, { run: settlement.runId })}</div> : null}
    <span key="conversation-announcement" class="conversation-announcement" data-conversation-announcement role="status" aria-live="polite" aria-atomic="true">
      {label}{interruption ? <>{label ? " · " : ""}{interruption}</> : null}
    </span>
  </>;
}
