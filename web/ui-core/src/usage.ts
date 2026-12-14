// Usage facts as the owner measured them, from `usage.get`. A sum the owner doesn't know is
// absent here; nothing is estimated. Field shapes observed on the pinned revision.
import type { ThreadDetails } from "../../data/src";
import { usageCache, readTokenParts, terminalUsage, type TokenParts } from "./analytics";

const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export type ContextRingState = "unknown" | "normal" | "threshold" | "disabled" | "summarizing";
export interface ContextFacts {
  inputTokens: number | undefined;
  threshold: number | undefined;
  state: ContextRingState;
  fill: number | undefined;
}

export function contextFacts(d: ThreadDetails | undefined): ContextFacts | undefined {
  if (!d) return;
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

function agentFailureReason(details: unknown) {
  const reason = obj(details)?.agent_failure_reason;
  switch (reason) {
    case "not_signed_in":
    case "selection_refused":
    case "agent_exited":
    case "refused": return reason;
    default: return undefined;
  }
}

export interface RecoveryFacts {
  agentFailureReason?: ReturnType<typeof agentFailureReason>;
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
      const failure = agentFailureReason(parsed.details);
      if (failure) return { agentFailureReason: failure, message: undefined, hint: undefined };
      return {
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
