import { TooltipBubble, useTooltip } from "../Tooltip";
import { StableValue } from "../StableValue";
import { useComputed, type ReadonlySignal } from "@preact/signals";
import { activityStatusLabel, formatDuration, parseTime } from "../../../../../ui-core/src";
import type { Translate } from "../../../../../ui-core/src/i18n";
import { StatusMark } from "../StatusMark";
import type { ShellStatusKey } from "../../../../../ui-core/src/status";
import type { ComponentChildren } from "preact";
import { useMemo } from "preact/hooks";
import { Icon, type IconRole } from "../Icon";
import type { WorkElementDisplay } from "../../../../../ui-core/src/work-element-display";

export interface FormattedWorkElementDisplay {
  readonly source: WorkElementDisplay;
  readonly context: WorkElementDisplay["contentLabel"]["context"];
  readonly visibleContext: readonly string[];
  readonly iconRole: IconRole;
  readonly typeAccessibleLabel: string;
  readonly contentLabel: string;
  readonly state: string | null;
  readonly executionStatus: ShellStatusKey | undefined;
  readonly stateSourceLabel: "CLIENT" | null;
  readonly detailPolicy: WorkElementDisplay["detailPolicy"];
}

/** Formatting only: retain issued facts and provenance without joins or classification. */
export function formatWorkElementDisplay(source: WorkElementDisplay, t: Translate, replyRecoveryTitle?: string): FormattedWorkElementDisplay {
  const iconRole: IconRole = source.iconRole;
  return {
    source, context: source.contentLabel.context, iconRole,
    visibleContext: source.contentLabel.context.filter(entry => entry.name === "description" || entry.name === "time").map(entry => entry.value),
    typeAccessibleLabel: t(source.typeLabel),
    contentLabel: source.replyRecoveryThreadId !== undefined && replyRecoveryTitle?.trim()
      ? t("work.replyRecoveryWaitNamed", { title: replyRecoveryTitle })
      : source.contentLabel.parts.map(part => typeof part === "string" ? part : t(part.key)).join("; "),
    state: source.typeLabel === "work.notification" && source.state?.executionStatus !== undefined ? activityStatusLabel(t, source.state.executionStatus) : source.state?.value ?? null,
    executionStatus: source.state?.executionStatus,
    stateSourceLabel: source.state?.source === "client" ? "CLIENT" : null,
    detailPolicy: source.detailPolicy,
  };
}

export type ExecutionFacts = {
  readonly title: string;
  readonly command?: string;
  readonly commandExcerptTruncated?: boolean;
  readonly qualifiedHome?: string;
  readonly icon: IconRole;
  readonly status?: ShellStatusKey;
  readonly placement?: "foreground" | "background";
  readonly time?: { readonly kind: "elapsed"; readonly start: string } | { readonly kind: "duration"; readonly ms: number };
};

export type ExecutionLineProps = { facts: ExecutionFacts; t: Translate; clock?: ReadonlySignal<number>; statusWord?: boolean };

function ExecutionElapsed({ clock, start }: { clock: ReadonlySignal<number>; start: number }) {
  const elapsed = useComputed(() => formatDuration(Math.max(0, clock.value - start)));
  return <>{elapsed.value}</>;
}

function displayExecutionCommand(command: string, home?: string): string {
  if (!home || !(home.startsWith("/") || /^[A-Za-z]:[\\/]/.test(home) || home.startsWith("\\\\"))) return command;
  const prefix = home.replace(/[\\/]+$/, "");
  if (!prefix || /^[A-Za-z]:$/.test(prefix)) return command;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Display only: match path boundaries, not lookalike prefixes or relatives.
  return command.replace(new RegExp(`(^|[\\s'"=;&|()<>])${escaped}(?=$|[\\\\/\\s'";&|()<>])`, "g"), "$1~");
}

/** History and Inspector provide different triggers; both render this same execution line. */
export function ExecutionLine({ facts, t, clock, statusWord = true }: ExecutionLineProps) {
  const start = facts.time?.kind === "elapsed" ? parseTime(facts.time.start) : undefined;
  const leadingStatus = !statusWord && facts.status !== undefined;
  const status = facts.status === undefined ? undefined : <StatusMark shell status={facts.status} label={activityStatusLabel(t, facts.status)} word={statusWord} />;
  return <span class="execution-line" data-mark-leading={!statusWord || undefined} data-execution-line="">
    <span class="work-element-row__icon" data-icon-role={leadingStatus ? undefined : facts.icon}>{leadingStatus ? status : <Icon role={facts.icon} size="small" />}</span>
    <span class="work-element-row__content" data-truncatable="" data-row-title="" data-icon-label="">{facts.title}</span>
    {statusWord && <StableValue kind="status" className="work-element-row__state" value={status} />}
    {facts.placement === "foreground" && <span class="execution-line__placement-label" data-section-slot="placement" role="img" aria-label={t("work.foreground")} />}
    {statusWord && <StableValue kind="elapsed" className="execution-line__time" value={facts.time?.kind === "duration" ? formatDuration(facts.time.ms) : clock && start !== undefined && <ExecutionElapsed clock={clock} start={start} />} />}
    {(facts.command || facts.placement === "background" || (!statusWord)) && <span class="execution-line__facts" data-section-slot="line2">
      <code data-truncatable="" data-command-cut={facts.commandExcerptTruncated || undefined}>{facts.command && displayExecutionCommand(facts.command, facts.qualifiedHome)}{facts.commandExcerptTruncated ? "…" : null}</code>
      {facts.placement === "background" && <span data-section-slot="placement" role="img" aria-label={t("work.background")}>
        <Icon role="work.backgroundPlacement" size="small" />
      </span>}
      {!statusWord && <StableValue kind="elapsed" className="execution-line__time" value={facts.time?.kind === "duration" ? formatDuration(facts.time.ms) : clock && start !== undefined && <ExecutionElapsed clock={clock} start={start} />} />}
    </span>}
  </span>;
}

// Callers pass the formatted bundle unchanged; control and lifetime stay caller-owned.
type DisplayFacts = {
  display: FormattedWorkElementDisplay;
  anchorKey: string;
  execution?: ExecutionLineProps;
  toolBubble?: { commandLifetime: object; command: (visible: string) => string | Promise<string | undefined> };
};

export type WorkElementRowProps = DisplayFacts & (
  | {
      detailPolicy: "none" | "unavailable";
      children?: never;
      open?: never;
      onToggle?: never;
    }
  | {
      detailPolicy: "actual-safe-typed" | "existing-shell-output";
      children: ComponentChildren;
      open: boolean;
      onToggle: (next: boolean, opener?: HTMLElement) => void;
    }
);

const toolRestMs = 300;

function ToolSummary({ words, toolBubble: { commandLifetime, command: commandText }, label, children }: { words: string; toolBubble: NonNullable<DisplayFacts["toolBubble"]>; label: string; children: ComponentChildren }) {
  const revision = useMemo(() => ({ words, commandLifetime }), [words, commandLifetime]);
  const { handlers, bubble } = useTooltip({
    restMs: toolRestMs,
    revision,
    measure: anchor => {
      const title = anchor.querySelector<HTMLElement>("[data-row-title]");
      const command = anchor.querySelector<HTMLElement>("code[data-truncatable]");
      const cutTitle = title && title.scrollWidth > title.clientWidth ? title.textContent || undefined : undefined;
      const content = (code?: string) => cutTitle || code ? { title: cutTitle, code } : undefined;
      if (!command || (!command.hasAttribute("data-command-cut") && command.scrollWidth <= command.clientWidth)) return content();
      const full = commandText(command.textContent ?? "");
      return full instanceof Promise ? full.then(content) : content(full);
    },
  });
  return <summary class="work-element-row__line" aria-label={label} {...handlers}>{children}<TooltipBubble {...bubble} /></summary>;
}

/** Caller owns CASE selection, safe content, identity, and bounded detail lifetime. */
export function WorkElementRow(props: WorkElementRowProps) {
  const { display } = props;
  if (display.detailPolicy !== props.detailPolicy) throw new Error("WorkElementRow detail policy mismatch");
  if (!display.contentLabel.trim()) throw new Error("WorkElementRow requires factual contentLabel");
  const execution = props.execution;
  const stateLabel = execution?.facts.status !== undefined ? activityStatusLabel(execution.t, execution.facts.status) : display.state;
  const accessibleLabel = [display.typeAccessibleLabel, display.contentLabel, ...display.visibleContext, display.stateSourceLabel, stateLabel].filter(value => value !== null && value !== "").join(". ");
  const line = execution ? <ExecutionLine {...execution} /> : (
    <>
      <span class="work-element-row__icon" data-icon-role={display.iconRole}><Icon role={display.iconRole} /></span>
      <span class="work-element-row__content" data-icon-label="">{display.contentLabel}{display.visibleContext.map((value, index) => <span key={index} class="work-element-row__context"> {value}</span>)}</span>
      {display.state !== null && <span class="work-element-row__state">{display.stateSourceLabel !== null && <span>{display.stateSourceLabel}{" "}</span>}{display.executionStatus === undefined ? display.state : <StatusMark shell status={display.executionStatus} label={display.state} />}</span>}
    </>
  );
  if (props.detailPolicy === "none" || props.detailPolicy === "unavailable") {
    const statusOnly = !execution && display.source.typeLabel === "work.notification" && display.executionStatus !== undefined;
    return (
      <div class="work-element-row" data-work-element-key={props.anchorKey} data-state-source={display.source.state?.source} data-state-value={display.source.state?.value} data-exit-code={display.source.state?.exitCode ?? undefined} data-detail-policy={props.detailPolicy}>
        <div class={statusOnly ? "work-element-row__line execution-line" : "work-element-row__line"} data-status-only={statusOnly || undefined} role="group" aria-label={accessibleLabel} title={display.typeAccessibleLabel}>{line}</div>
      </div>
    );
  }
  if (props.children == null || typeof props.children === "boolean" || props.children === "") {
    throw new Error("WorkElementRow disclosure requires actual detail");
  }
  return (
    <details class="work-element-row" data-tool-bubble={!!props.toolBubble || undefined} data-work-element-key={props.anchorKey} data-state-source={display.source.state?.source} data-state-value={display.source.state?.value} data-exit-code={display.source.state?.exitCode ?? undefined} data-detail-policy={props.detailPolicy}
      open={props.open} onToggle={event => {
        const next = event.currentTarget.open;
        // Native toggle also fires after controlled open synchronization.
        if (next !== props.open) props.onToggle(next, event.currentTarget.querySelector<HTMLElement>("summary") ?? undefined);
      }}>
      {props.toolBubble
        ? <ToolSummary words={JSON.stringify([props.open, execution?.facts.title, execution?.facts.command, execution?.facts.commandExcerptTruncated, execution?.facts.qualifiedHome])} toolBubble={props.toolBubble} label={accessibleLabel}>{line}</ToolSummary>
        : <summary class="work-element-row__line" aria-label={accessibleLabel} title={display.typeAccessibleLabel}>{line}</summary>}
      <div class="work-element-row__detail">{props.children}</div>
    </details>
  );
}
