import type { MessageKey } from "./i18n";
import { statusOfShell, type ShellStatusKey } from "./status";
import { CANONICAL_CASES, workDisplayMetadata, type NormalizedSavedItem, type WorkDisplayMetadata, type CanonicalCase, type ProjectedSavedItem } from "./conversation-items";
export type WorkTypeIconRole = NonNullable<CanonicalCase["iconRole"]> | "work.terminal";
type WorkLabelKey = Extract<MessageKey, `work.${string}`>;
// Strings are verbatim owner content; keys name Studio-issued wording.
type WorkContentKey = WorkLabelKey | "output.shellSummary";
type WorkLabelPart = string | { readonly key: WorkContentKey };
const word = (key: WorkContentKey): WorkLabelPart => Object.freeze({ key });

export interface WorkElementDisplay {
  readonly iconRole: WorkTypeIconRole;
  readonly replyRecoveryThreadId?: string;
  readonly typeLabel: WorkLabelKey;
  readonly contentLabel: { readonly parts: readonly WorkLabelPart[]; readonly context: readonly { readonly name: string; readonly value: string }[] };
  readonly state: { readonly source: "wire" | "client"; readonly value: string; readonly executionStatus?: ShellStatusKey; readonly exitCode?: number | null } | null;
  readonly detailPolicy: "none" | "unavailable" | "actual-safe-typed" | "existing-shell-output";
}
/** Issuer-qualified inputs captured inside the capability-bound accepted plan. */
export interface CapturedWorkElement {
  readonly key: string;
  readonly source: NormalizedSavedItem;
  readonly classification: Extract<CanonicalCase, { readonly classification: "work" }>;
  readonly metadata: WorkDisplayMetadata;
}
export function captureWorkElement(item: ProjectedSavedItem): CapturedWorkElement | undefined {
  const facts = workDisplayMetadata(item), c = item.classification;
  if (!facts || !c || c !== CANONICAL_CASES[c.id] || c.classification !== "work" || !("displayPolicy" in c)) return;
  return Object.freeze({ key: item.key, source: item.source, classification: c, metadata: facts });
}

/** Direct issuer path, for pre-publication composition only. */
export function workElementDisplay(item: ProjectedSavedItem): WorkElementDisplay | undefined {
  return capturedWorkElementDisplay(item, captureWorkElement(item));
}
export function workExecutionDisplay(item: ProjectedSavedItem, executionId: string): WorkElementDisplay | undefined {
  return capturedWorkExecutionDisplay(item, captureWorkElement(item), executionId);
}

/** Caller qualifies the containing accepted reference/capability; no proof is reissued here. */
export function capturedWorkElementDisplay(item: ProjectedSavedItem, capture: CapturedWorkElement | undefined): WorkElementDisplay | undefined {
  if (!capture || capture.key !== item.key || capture.source !== item.source
    || capture.classification !== item.classification || capture.metadata.scopeKey !== JSON.stringify(item.source.keyScope ?? [])) return;
  return display(item, capture);
}
export function capturedWorkExecutionDisplay(item: ProjectedSavedItem, capture: CapturedWorkElement | undefined, executionId: string): WorkElementDisplay | undefined {
  if (!capture?.metadata.shells.some(shell => shell.execution_id === executionId)) return;
  if (!capturedWorkElementDisplay(item, capture)) return;
  return display(item, capture, executionId);
}
function display(item: ProjectedSavedItem, capture: CapturedWorkElement, executionId?: string): WorkElementDisplay | undefined {
  const facts = capture.metadata, c = capture.classification;
  const source = item.source;
  const context: { name: string; value: string }[] = [];
  if (facts.nodeKind) context.push({ name: "kind", value: facts.nodeKind });
  if (facts.createdAt) context.push({ name: "created_at", value: facts.createdAt });
  let parts: WorkLabelPart[], label: WorkLabelKey;
  let replyRecoveryThreadId: string | undefined;
  let iconRole: WorkTypeIconRole = c.iconRole;
  let state: WorkElementDisplay["state"] = facts.publicState ? { source: "wire", value: facts.publicState } : null, detail: WorkElementDisplay["detailPolicy"] = "unavailable";
  switch (c.displayPolicy) {
    case "associated-tool": {
      label = "work.typeTool";
      const descriptor = facts.descriptor;
      const name = descriptor?.name_state === "available" ? descriptor.name : undefined;
      if (descriptor) {
        context.push({ name: "call_id_state", value: descriptor.call_id_state }, { name: "name_state", value: descriptor.name_state });
        if (descriptor.call_id_state === "available" && descriptor.call_id) context.push({ name: "call_id", value: descriptor.call_id });
      }
      if (facts.detailAvailability) context.push({ name: "detail_availability", value: facts.detailAvailability });
      const shells = executionId === undefined ? facts.shells : facts.shells.filter(shell => shell.execution_id === executionId);
      const linked = facts.detailAvailability === "execution_linked" || (source.kind === "tool" && (source.executionIds?.length || source.executionId));
      if (shells.length || (linked && name === "shell")) iconRole = "work.terminal";
      if (shells.length) {
        parts = shells.map(shell => shell.description?.trim() ? shell.description : shell.command_excerpt?.trim() ? shell.command_excerpt : name ?? word("work.executionContentMissing"));
        const first = shells[0]!;
        // An exit code the history link does not carry is unknown, not a failure.
        const executionStatus = first.state === "exited" && first.exit_code === undefined ? undefined : statusOfShell(first.state, first.exit_code);
        state = first.state ? { source: "wire", value: first.state, ...(executionStatus ? { executionStatus } : {}), ...(first.exit_code !== undefined ? { exitCode: first.exit_code } : {}) } : null;
        detail = "existing-shell-output";
        for (const shell of shells) {
          context.push({ name: "execution_id", value: shell.execution_id });
        }
      } else if (facts.toolDisplay || facts.savedResult) {
        // A delegated agent's tool (Studio #571): the same text order as a shell row, from the
        // call's own facts. It completed when its saved result exists; no exit code was given.
        const shown = facts.toolDisplay;
        parts = [shown?.description?.trim() ? shown.description : shown?.argument_excerpt?.trim() ? shown.argument_excerpt : name ?? word("work.executionContentMissing")];
        if (facts.savedResult) {
          state = { source: "wire", value: "completed", executionStatus: "completed" };
          detail = "actual-safe-typed";
        }
        if (source.kind === "tool" && source.callId) context.push({ name: "call_id", value: source.callId });
      } else {
        if (name === "shell" && !linked) {
          iconRole = "work.terminal";
          parts = [word("output.shellSummary")];
        } else {
          parts = [name ?? (source.kind === "tool" && source.compressed ? word("work.compressedExecutionContentMissing") : word("work.executionContentMissing"))];
        }
        if (source.kind === "tool" && source.callId) context.push({ name: "call_id", value: source.callId });
      }
      break;
    }
    case "reasoning-unavailable": label = "work.reasoning"; parts = [word("work.reasoningContentUnavailable")]; break;
    case "notification-context": {
      label = "work.notification";
      const notification = facts.notification;
      if (!notification) return;
      switch (notification.kind) {
        case "turn_started": parts = [word("work.turnStarted")]; break;
        case "recovery_resumed": parts = [word("work.recoveryResumed")]; break;
        case "reply_recovery_wait":
          replyRecoveryThreadId = notification.thread_id;
          parts = [word("work.replyRecoveryWait")];
          break;
        case "instructions_observed":
          parts = [{ first_seen: word("work.instructionsObserved"), updated: word("work.instructionsUpdated"), removed: word("work.instructionsRemoved") }[notification.observation]];
          break;
        case "thread_settings_changed":
          parts = [word(notification.agent_background_ended ? "work.settingsChangedBackgroundEnded" : "work.threadSettingsChanged")];
          for (const field of notification.changed_fields) context.push({ name: "changed_field", value: field });
          break;
        case "shell_ended": {
          parts = [word("work.shellEnded")];
          context.push({ name: "execution_id", value: notification.execution_id });
          const executionStatus = notification.state === "exited" && notification.exit_code === undefined ? undefined : statusOfShell(notification.state, notification.exit_code);
          state = { source: "wire", value: notification.state, ...(executionStatus ? { executionStatus } : {}),
            ...(notification.exit_code !== undefined ? { exitCode: notification.exit_code } : {}) };
          break;
        }
      }
      break;
    }
    case "problem-context": label = "work.typeResponseState"; parts = [word("work.responseStateMissing")]; break;
    case "wire-problem": {
      label = "work.typeUnavailable";
      const reason = source.kind === "unavailable" ? source.reason : undefined;
      parts = [word("work.displayContentUnavailable")];
      if (reason) { state = { source: "wire", value: reason }; context.push({ name: "reason", value: reason }); }
      break;
    }
    case "unknown-problem": label = "work.typeUnsupported"; parts = [word(facts.nodeKind ? "work.itemDetailsUnsupported" : "work.itemKindMissing")]; break;
  }
  return Object.freeze({ iconRole, ...replyRecoveryThreadId && { replyRecoveryThreadId }, typeLabel: label, contentLabel: Object.freeze({ parts: Object.freeze(parts), context: Object.freeze(context.map(value => Object.freeze(value))) }), state: state ? Object.freeze(state) : null, detailPolicy: detail });
}
