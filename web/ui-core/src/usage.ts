// Usage facts as the owner measured them, from `usage.get`. A sum the owner doesn't know is
// absent here; nothing is estimated. Field shapes observed on the pinned revision.
import type { ThreadDetails } from "../../data/src";
import { usageCache, readTokenParts, terminalUsage, type TokenParts } from "./analytics";
import type { Translate } from "./i18n";
import type { ConnectionKind } from "./config";

const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export type ContextRingState = "unknown" | "normal" | "threshold" | "disabled" | "summarizing" | "agent" | "agentUnknown";
export interface ContextFacts {
  /** Core's measured input, or on an agent Thread the agent's own `used`. */
  inputTokens: number | undefined;
  /** What the fill is drawn against: Core's effective summary threshold, or on an agent Thread the agent's `size`. */
  threshold: number | undefined;
  state: ContextRingState;
  fill: number | undefined;
}

/**
 * Core's own summary (threshold and target) applies only to an `http` connection: an agent keeps its own context,
 * and its billed input is not the size of that context (#601). An unknown kind shows neither.
 */
export const coreSummaryApplies = (kind: ConnectionKind | undefined) => kind === "http";

/**
 * The one decider of the composer's ring. On an `http` connection: Core's measured input against its summary threshold.
 * On an agent connection: the agent's own occupancy after its last Turn (`agent_context`, Core #745), with no threshold
 * or summary state; without a pair, or with a zero size, the track stays with an unknown state (#626). While the kind
 * is not known: no ring. Nothing is estimated.
 */
export function contextFacts(d: ThreadDetails | undefined, kind: ConnectionKind | undefined): ContextFacts | undefined {
  if (!d) return;
  if (kind === "agent") {
    const pair = obj(d.agent_context), used = num(pair?.used), size = num(pair?.size);
    return used !== undefined && used >= 0 && size !== undefined && size > 0
      ? { inputTokens: used, threshold: size, state: "agent", fill: Math.min(100, used * 100 / size) }
      : { inputTokens: undefined, threshold: undefined, state: "agentUnknown", fill: undefined };
  }
  if (!coreSummaryApplies(kind)) return;
  const input = num(obj(obj(d?.context_usage)?.last_successful_attempt)?.input_tokens);
  const limit = num(d?.effective_auto_compact_at);
  const inputTokens = input !== undefined && input >= 0 ? input : undefined;
  const threshold = limit !== undefined && limit >= 0 ? limit : undefined;
  // A current owner fact does not depend on a previous input measurement.
  if (d?.summarizing === true) return { inputTokens, threshold, state: "summarizing", fill: undefined };
  if (threshold === 0) return { inputTokens, threshold, state: "disabled", fill: 0 };
  if (threshold === undefined || inputTokens === undefined) return { inputTokens, threshold, state: "unknown", fill: undefined };
  return { inputTokens, threshold, state: inputTokens >= threshold ? "threshold" : "normal",
    fill: Math.min(100, inputTokens * 100 / threshold) };
}

export interface UsageFacts {
  attempts: number;
  conversation: TokenParts;
  cacheExcluded: number;
  cachedPercent: number | undefined;
  scopeIncomplete: boolean;
  summary: { parts: TokenParts; requests: number | undefined; incomplete: boolean } | undefined;
}

export function usageFacts(d: Record<string, unknown> | undefined): UsageFacts | undefined {
  if (!obj(d?.model_attempts) && !obj(d?.compaction)) return undefined;
  const { conversation, requests } = terminalUsage(d?.model_attempts);
  const scopeIncomplete = obj(d?.coverage)?.scope_complete === false;
  const rate = usageCache(conversation, d?.cache);
  const summary = obj(d?.compaction);
  return {
    attempts: requests,
    conversation,
    cacheExcluded: rate.excluded,
    cachedPercent: rate.value === undefined ? undefined : Math.round(rate.value * 100),
    scopeIncomplete,
    summary: summary ? { parts: readTokenParts(summary), requests: num(summary.requests), incomplete: scopeIncomplete || (num(summary.malformed_records) ?? 0) > 0 } : undefined,
  };
}

export function needsConnectionSetup(code: unknown, details: unknown): boolean {
  const failure = obj(details)?.failure_kind;
  return code === "config_invalid" || code === "ConfigInvalid" || failure === "config_missing" || failure === "config_invalid";
}

/** Core's typed reasons that have a recovery text (`recovery.agentFailure.*`). */
const AGENT_FAILURE_KEYS = ["not_signed_in", "selection_refused", "agent_exited", "refused"] as const;
/** The agent's own reason for ending a delegated Turn unfinished (Core #726). */
const AGENT_STOP_REASONS = ["max_tokens", "max_turn_requests", "refusal"] as const;
export type AgentStopReason = typeof AGENT_STOP_REASONS[number];

function agentStopReason(reason: unknown): AgentStopReason | undefined {
  const stop = obj(obj(reason)?.agent_stopped)?.stop_reason;
  return AGENT_STOP_REASONS.find(known => known === stop);
}

/** A typed reason is its name or an object keyed by it, e.g. `{"selection_refused": {field}}` (Core 135). */
function reasonName(reason: unknown): string | undefined {
  if (typeof reason === "string") return reason;
  const keys = Object.keys(obj(reason) ?? {});
  return keys.length === 1 ? keys[0] : undefined;
}

/** Both refusal forms read as the agent's refusal; a typed reason without a text keeps Core's message. */
function agentFailureReason(reason: unknown, stop: AgentStopReason | undefined) {
  if (stop === "refusal") return "refused";
  const name = reasonName(reason);
  return AGENT_FAILURE_KEYS.find(known => known === name);
}

const START_STEPS = ["program", "handshake", "new_session", "load_session", "option", "prompt"] as const;
const PLAIN_START_CAUSES = ["closed", "invalid_reply", "unsupported_version", "invalid_setup"] as const;
type StartFailure = { step: typeof START_STEPS[number] } & (
  { cause: typeof PLAIN_START_CAUSES[number] }
  | { cause: "os_error" | "agent_error" | "exited"; code?: number; signal?: number }
);

function agentStartFailure(reason: unknown): StartFailure | undefined {
  const failure = obj(obj(reason)?.start_failed);
  const step = START_STEPS.find(step => step === failure?.step);
  if (!step) return;
  const cause = reasonName(failure?.cause);
  const plain = PLAIN_START_CAUSES.find(known => known === cause);
  if (plain && failure?.cause === plain) return { step, cause: plain };
  if (cause !== "os_error" && cause !== "agent_error" && cause !== "exited") return;
  const detail = obj(obj(failure?.cause)?.[cause]);
  if (!detail || Object.keys(detail).length > 1) return;
  if (typeof detail.code === "number" && Number.isSafeInteger(detail.code)) return { step, cause, code: detail.code };
  if (cause === "exited" && typeof detail.signal === "number" && Number.isSafeInteger(detail.signal)) return { step, cause, signal: detail.signal };
  if (cause !== "agent_error" && Object.keys(detail).length === 0) return { step, cause };
}

export function recoveryMessage(t: Translate, facts: RecoveryFacts): string | undefined {
  const start = facts.agentStartFailure;
  if (start) {
    const code = "code" in start ? start.code : undefined;
    const signal = "signal" in start ? start.signal : undefined;
    const cause = code !== undefined
      ? start.cause === "exited" ? t("recovery.startExitCode", { code })
        : start.cause === "agent_error" ? t("recovery.startCause.agent_error", { code })
        : t("recovery.startCause.os_error") + t("recovery.startCode", { code })
      : signal !== undefined ? t("recovery.startSignal", { signal }) : t(`recovery.startCause.${start.cause}`);
    return t("recovery.startFailed", { step: t(`recovery.startStep.${start.step}`), cause });
  }
  return facts.agentFailureReason ? t(`recovery.agentFailure.${facts.agentFailureReason}`) : facts.message;
}

export interface RecoveryFacts {
  agentStartFailure?: StartFailure;
  agentFailureReason?: typeof AGENT_FAILURE_KEYS[number];
  agentStopReason?: AgentStopReason;
  code?: string;
  configuration?: boolean;
  message: string | undefined;
  hint: string | undefined;
}

/** `recovery_reason` is a JSON string on the pinned revision; otherwise it is shown as text. */
export function recoveryFacts(d: ThreadDetails | import("../../data/src/protocol").ThreadExecution | undefined): RecoveryFacts | undefined {
  const reason = d?.recovery_reason;
  if (typeof reason !== "string" || reason === "") return undefined;
  try {
    const parsed = obj(JSON.parse(reason));
    if (parsed) {
      const typedReason = obj(parsed.details)?.agent_failure_reason;
      const start = agentStartFailure(typedReason);
      if (start) return { agentStartFailure: start, message: undefined, hint: undefined };
      const stop = agentStopReason(typedReason);
      const typed = stop ? { agentStopReason: stop } : {};
      const failure = agentFailureReason(typedReason, stop);
      if (failure) return { agentFailureReason: failure, ...typed, message: undefined, hint: undefined };
      return {
        ...typed,
        ...(needsConnectionSetup(parsed.code, parsed.details) ? { configuration: true } : {}),
        ...(typeof parsed.code === "string" && { code: parsed.code }),
        message: typeof parsed.message === "string" ? parsed.message : undefined,
        hint: typeof parsed.hint === "string" ? parsed.hint : undefined,
      };
    }
  } catch {
    // Not JSON: the text is the reason.
  }
  return { message: reason, hint: undefined };
}

/**
 * The one decision that this failure was the agent's refusal, for both Core forms: the typed `refused`
 * and `agent_stopped{refusal}` (`agentFailureReason` maps both to `refused`). Every Retry surface and the
 * refusal note read only this (#566): Retry is never offered after a refusal, because a blind resend of
 * the refused request risks the account. The person sends a new instruction instead.
 */
export function isRefusal(facts: Pick<RecoveryFacts, "agentFailureReason"> | undefined): boolean {
  return facts?.agentFailureReason === "refused";
}
