import type { Page, RunStopSettlementFailure, ShellEntry, ThreadOpenCalls, WorkItem } from "../../data/src";
import { readFailed, type CountEvidence, type SubjectState } from "./accepted-page";

export interface WorkRow {
  id: string;
  state: string;
  label: string;
  command?: string;
  description?: string;
  startedAt?: string;
  /** An external agent's own call (#765): it has no page of its own, no placement and no stop. */
  call?: true;
}
export interface WorkRegions {
  running: WorkRow[];
  pending: WorkRow[];
  coverage: "unobserved" | "partial" | "complete";
  /** The stopping Run's saved stop settlement failure: stop was not confirmed. */
  stopSettlementFailure?: { runId: string; failure: RunStopSettlementFailure };
}

export function toolLabel(description: string | undefined, command: string | undefined, fallback = ""): string {
  return description?.trim() || command?.trim() || fallback;
}

/**
 * Core delivers held messages by the receipt's `created_at`, then its rowid (control/revisit.rs,
 * turn_interrupt.rs, thread_header.rs: `ORDER BY created_at,rowid`). The Work page is ordered by latest
 * activity instead and carries `created_at` but not the rowid, so `created_at` is the order key it gives.
 * Core writes it as UTC RFC 3339 with a variable fraction, so the key is the instant and the fraction
 * to nanoseconds. A message without a readable key keeps its page position after the keyed ones.
 */
function sendKey(createdAt: string | undefined): readonly [number, string] | undefined {
  const parts = createdAt ? /^(.+T\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?(Z|[+-]\d\d:\d\d)$/.exec(createdAt) : null;
  const instant = parts ? Date.parse(`${parts[1]}${parts[3]}`) : NaN;
  return Number.isFinite(instant) ? [instant, (parts![2] ?? "").padEnd(9, "0")] : undefined;
}
function compareSendKeys(a: readonly [number, string] | undefined, b: readonly [number, string] | undefined): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  return a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
}

/** Only classified facts on this bounded page. Private: every reader takes `threadWork`. */
function workRegions(page: Page<WorkItem> | undefined, shells: ReadonlyMap<string, ShellEntry>, shellSummary: string, savedMessageIds: ReadonlySet<string> = new Set(), messageBodies: ReadonlyMap<string, string> = new Map()): WorkRegions {
  const running: WorkRow[] = [];
  const pending: WorkRow[] = [];
  const coverage: WorkRegions["coverage"] = !page ? "unobserved" : page.next_cursor !== undefined ? "partial" : "complete";
  let stopSettlementFailure: WorkRegions["stopSettlementFailure"];
  for (const item of page?.items ?? []) {
    if (item.kind === "run" && item.stop_settlement_failure) {
      stopSettlementFailure = { runId: item.id, failure: item.stop_settlement_failure };
    }
    if (item.kind === "shell" && item.execution_id && ["starting", "running", "stopping"].includes(item.state)) {
      const shell = shells.get(item.execution_id);
      running.push({ id: item.execution_id, state: item.state, command: item.command_excerpt,
        ...(item.description !== undefined ? { description: item.description } : {}),
        label: toolLabel(item.description, item.command_excerpt, shellSummary),
        ...((item.started_at || shell?.started_at) ? { startedAt: item.started_at || shell?.started_at } : {}) });
    } else if (item.kind === "message" && item.message_id && !savedMessageIds.has(item.message_id) && ["accepted", "held"].includes(item.state)) {
      const label = messageBodies.get(item.message_id) ?? item.excerpt ?? "";
      pending.push({ id: item.message_id, state: item.state, startedAt: item.created_at ?? undefined, label: label.replace(/\s+/g, " ").trim().slice(0, 512) });
    }
  }
  // Held messages in send order, the order Core delivers them (Studio 585).
  pending.sort((a, b) => compareSendKeys(sendKey(a.startedAt), sendKey(b.startedAt)));
  return { running, pending, coverage, ...(stopSettlementFailure ? { stopSettlementFailure } : {}) };
}

export interface ThreadWorkInputs {
  /** The Thread's Work read: its last accepted page (retained after a failure) and the failure. */
  readonly read: { readonly value?: Page<WorkItem> | undefined; readonly error?: unknown } | undefined;
  /** The Thread's shell rows (`panelReads.shellRows`): a running item's start time when the item has none. */
  readonly shells: ReadonlyMap<string, ShellEntry>;
  readonly shellSummary: string;
  readonly savedMessageIds?: ReadonlySet<string> | undefined;
  readonly messageBodies?: ReadonlyMap<string, string> | undefined;
  /** The owner is connected; without it the retained facts stay as they are (a lost connection is the status bar's, Studio #603), never unavailable. */
  readonly connected: boolean;
  /** The calls the Thread's external agent runs now (`data.openCalls`). `exact` is false while the owner left this Thread out. */
  readonly calls?: ThreadOpenCalls | undefined;
  /** The model is responding (a Work row of its own). It is not listed while a call runs: the call is the step then, as a shell is. */
  readonly modelStep?: { readonly model?: string | undefined } | undefined;
}

export interface WorkSubject {
  /** Not exact only where the owner said there are more; a retained cut keeps its count after a disconnect or failure. */
  readonly count: CountEvidence;
  readonly state: SubjectState;
}

export interface ThreadWork extends WorkRegions, WorkSubject {
  /** Running shells and calls, those that are not listed included. Exact unless the owner says there are more. */
  readonly runningCount: { readonly count: number; readonly exact: boolean };
  readonly modelStep?: { readonly model?: string | undefined };
  /** The held messages in send order, oldest first: the held row (its newest is the last), the Work tab's
   * Pending rows and the pending part of its badge. */
  readonly held: WorkSubject & { readonly rows: readonly WorkRow[] };
}

/**
 * The one Work projection for a Thread (Studio 558 #7, #10): running and pending rows with their start
 * times, and the count and state of the Work section and of its held messages. The status row, the held
 * row and the Work tab read this one result for a Thread.
 */
export function threadWork({ read, shells, shellSummary, savedMessageIds, messageBodies, connected, calls, modelStep: step }: ThreadWorkInputs): ThreadWork {
  const regions = workRegions(read?.value, shells, shellSummary, savedMessageIds, messageBodies);
  const open = calls?.calls ?? [], omitted = calls?.omitted ?? 0, callsExact = calls?.exact ?? true;
  const modelStep = open.length + omitted ? undefined : step;
  if (open.length) {
    regions.running.push(...open.map((call): WorkRow => ({ id: call.id, state: "running", call: true, startedAt: call.received_at,
      label: toolLabel(call.display?.description, call.display?.argument_excerpt, call.name),
      ...(call.display?.argument_excerpt !== undefined && { command: call.display.argument_excerpt }),
      ...(call.display?.description !== undefined && { description: call.display.description }) })));
    // Newest start first: Core's Work page already gives running shells in that order.
    regions.running.sort((a, b) => -compareSendKeys(sendKey(a.startedAt), sendKey(b.startedAt)));
  }
  const loaded = read?.value !== undefined;
  const pageExact = regions.coverage !== "partial";
  // `exact` is false only where the owner said there are more; a first read under way is the state's to say.
  const subject = (rows: number, exact: boolean): WorkSubject => ({
    count: loaded || rows ? { count: rows, exact } : undefined,
    // A lost connection keeps the shown rows in their state; only a read that failed while connected is stale (#603).
    state: readFailed(read?.error) ? loaded || rows ? "stale" : "failed"
      : !connected && !loaded && !rows ? "unavailable"
      : rows ? "ready" : !loaded ? "loading" : exact ? "empty" : "partial",
  });
  const running = regions.running.length + omitted;
  const rows = running + regions.pending.length + (modelStep ? 1 : 0);
  return { ...regions, runningCount: { count: running, exact: pageExact && callsExact }, ...(modelStep ? { modelStep } : {}), ...subject(rows, pageExact && callsExact), held: { rows: regions.pending, ...subject(regions.pending.length, pageExact) } };
}
