import { ByteSizeValue, ClockTimeValue, CountPhrase, countFact } from "../components/StableValue";
import type { ComponentChildren } from "preact";
import { useComputed, type ReadonlySignal } from "@preact/signals";
import type { Translate } from "../../../../ui-core/src/i18n";
import { activityStatusLabel, formatBytes, formatDateTime, formatDuration, formatNumber, parseTime, showConfigValue } from "../../../../ui-core/src";
import { deliveryStateLabel } from "../../../../ui-core/src/status";
import { excludedUsageLabel, tokenAmount } from "../../../../ui-core/src/usage-label";
import { CompactValue } from "../components/CompactValue";
import { StatusMark } from "../components/StatusMark";
import { INDEX_CONTENT, type PropertyValue, type ReportedModel } from "./spec";

export function Elapsed({ clock, started }: { clock: ReadonlySignal<number>; started: number }) {
  const text = useComputed(() => formatDuration(Math.max(0, clock.value - started)));
  return <>{text.value}</>;
}

export function instructionState(t: Translate, state: "applied" | "next-reply" | "previously-applied" | "off") {
  return t(state === "applied" ? "section.applied" : state === "next-reply" ? "section.nextReply" : state === "previously-applied" ? "instructions.previous" : "instructions.off");
}

export function clockTime(iso: string, language: string) {
  return new Date(iso).toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" });
}

export function displayPath(path: string, home?: string) {
  if (!home) return path;
  if (path === home) return "~";
  const prefix = home.replace(/[\\/]$/, "");
  return path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}\\`) ? `~${path.slice(prefix.length)}` : path;
}

/** A value's note that takes its own line under the value, so it never narrows the label (Studio 580). */
export function valueNote(value: PropertyValue | ReportedModel, t: Translate): string | undefined {
  if (value.kind === "reported-model") return value.name;
  return value.kind === "ratio" && value.excluded ? excludedUsageLabel(t, value.excluded) : undefined;
}

export function formatProperty(value: PropertyValue | ReportedModel, t: Translate, language: string, clock?: ReadonlySignal<number>): ComponentChildren {
  switch (value.kind) {
    case "shortcut": return <kbd class="section-shortcut-value">{value.key}</kbd>;
    case "expiry": return t("pair.expires", { time: new Date(value.ms).toLocaleTimeString(language) });
    case "bounded-bytes": {
      const used = value.used === undefined ? t("common.notReported") : formatBytes(value.used);
      const limit = value.limit === undefined ? t("common.notReported") : formatBytes(value.limit);
      return <span data-tone={value.atLimit ? "bad" : undefined}>{value.entries === undefined ? t("res.cacheText", { used, limit }) : <CountPhrase locale={language} pattern={t("res.cacheEntries", { used, limit })} facts={{ entries: countFact(value.entries) }} />}</span>;
    }
    case "unreported-resource": return value.reason ? <>{t("common.notReported")} <span class="section-value-note">{value.reason}</span></> : t("common.notReported");
    case "connection-check": return <span role="status">{t(value.outcome === "idle" ? "config.checkIdle" : value.outcome === "running" ? value.reply ? "agentConnection.reply.runningValue" : "config.checkRunningValue"
      : value.outcome === "failed" ? "config.checkFailedValue" : value.outcome === "received" ? "agentConnection.reply.received" : "config.checkReadyValue")}</span>;
    case "config-transition": return <code>{showConfigValue(value.before) ?? t("share.unset")} {"\u2192"} {showConfigValue(value.after) ?? t("share.unset")}</code>;
    case "count-fact": return <CountPhrase locale={language} pattern="{n}" facts={{ n: value.fact }} />;
    case "exact": return formatNumber(value.n, language);
    case "lower-bound": return t("usage.minimum", { value: formatNumber(value.n, language) });
    // The excluded note is the row's own line under the value (valueNote), never beside it (Studio 580).
    case "ratio": return value.fraction === undefined ? t("analytics.noValue") : new Intl.NumberFormat(language, { style: "percent" }).format(value.fraction);
    case "tokens": {
      if (value.inconsistent) return t("common.inconsistent");
      if (value.known === undefined) return t("analytics.noValue");
      const amount = tokenAmount(t, value.known, language, value.lowerBound);
      return <CompactValue {...amount} />;
    }
    // Memory is a size like any other: the shared size writes it (Studio issue 658).
    case "memory": return value.limitBytes === undefined ? <ByteSizeValue bytes={value.bytes} />
      : <><ByteSizeValue bytes={value.bytes} /> / <ByteSizeValue bytes={value.limitBytes} /></>;
    case "missing": return t("analytics.noValue");
    // The agent's name for the model is the row's own line under the value (valueNote).
    case "reported-model": return value.model;
    case "unknown-until-run": return t("sheet.unknownUntilRun");
    case "time": return formatDateTime(value.iso, language);
    case "clock-time": return <ClockTimeValue iso={value.iso} value={clockTime(value.iso, language)} />;
    case "delivery": return deliveryStateLabel(t, value.state);
    case "index-content": return value.selected.map(kind => { const id = INDEX_CONTENT.find(value => value === kind); return id ? t(`set.kind.${id}`) : kind; }).join(", ");
    case "milliseconds": return t("contextCommands.timeoutMs", { ms: value.ms });
    case "duration": return formatDuration(value.ms);
    case "elapsed": { const start = parseTime(value.startedAt); return clock && start !== undefined ? <Elapsed clock={clock} started={start} /> : null; }
    case "size": return `${value.lowerBound ? "≥ " : ""}${formatBytes(value.bytes)}`;
    case "path": return <code>{displayPath(value.path, value.home)}</code>;
    case "text": return value.text;
    case "command": return <code>{value.command}</code>;
    case "cron": return <code>{value.expression} ({t("schedule.zone")})</code>;
    case "count-phrase": return <CountPhrase locale={language} pattern={value.pattern} facts={value.facts} />;
    case "scope": return value.name;
    case "guide-config-owned": return t("guide.configOwned");
    case "boolean": case "definition-state": return t((value.kind === "boolean" ? value.on : value.enabled) ? "schedule.on" : "schedule.off");
    case "attachment-kind": return t(value.image ? "panel.attachmentImage" : "panel.attachmentFile");
    case "instruction-state": return instructionState(t, value.state);
    case "thread-status": case "execution-status": return activityStatusLabel(t, value.state);
    case "execution-result": return <>{value.state && <StatusMark shell status={value.state} label={activityStatusLabel(t, value.state)} />}
      {value.at && <time dateTime={value.at}>{new Date(value.at).toLocaleString(language)}</time>}
      {value.exit !== undefined && <span>{t("schedule.exit", { code: value.exit })}</span>}</>;
  }
}
