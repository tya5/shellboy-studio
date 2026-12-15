import type { Page, RunStopSettlementFailure, ShellEntry, WorkItem } from "../../data/src";

export interface WorkRow {
  id: string;
  state: string;
  label: string;
  command?: string;
  startedAt?: string;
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

export function shellWorkLabel(shell: ShellEntry | undefined, summary: string): string {
  return toolLabel(typeof shell?.description === "string" ? shell.description : undefined, shell?.command_excerpt, summary);
}

/** Only classified facts on this bounded page. */
export function workRegions(page: Page<WorkItem> | undefined, shells: ReadonlyMap<string, ShellEntry>, shellSummary: string, savedMessageIds: ReadonlySet<string> = new Set(), messageBodies: ReadonlyMap<string, string> = new Map()): WorkRegions {
  const running: WorkRow[] = [];
  const pending: WorkRow[] = [];
  let coverage: WorkRegions["coverage"] = !page ? "unobserved" : page.next_cursor !== undefined ? "partial" : "complete";
  const runIds = new Set(page?.items.flatMap(item =>
    item.kind === "turn" && item.state === "running" && item.run_id ? [item.run_id]
      : item.kind === "run" && item.state === "stopping" ? [item.id] : []));
  const runId = runIds.size === 1 ? runIds.values().next().value : undefined;
  let stopSettlementFailure: WorkRegions["stopSettlementFailure"];
  for (const item of page?.items ?? []) {
    if (item.kind === "run" && item.stop_settlement_failure) {
      stopSettlementFailure = { runId: item.id, failure: item.stop_settlement_failure };
    } else if (item.kind === "shell" && item.execution_id && ["starting", "running", "stopping"].includes(item.state)) {
      if (!runId || !item.run_id) { coverage = "partial"; continue; }
      if (item.run_id !== runId) continue;
      const shell = shells.get(item.execution_id);
      running.push({ id: item.execution_id, state: item.state, command: shell?.command_excerpt, label: shellWorkLabel(shell, shellSummary), ...((item.started_at || shell?.started_at) ? { startedAt: item.started_at || shell?.started_at } : {}) });
    } else if (item.kind === "message" && item.message_id && !savedMessageIds.has(item.message_id) && ["accepted", "held"].includes(item.state)) {
      const label = messageBodies.get(item.message_id) ?? item.excerpt ?? "";
      pending.push({ id: item.message_id, state: item.state, startedAt: item.created_at ?? undefined, label: label.replace(/\s+/g, " ").trim().slice(0, 512) });
    }
  }
  return { running, pending, coverage, ...(stopSettlementFailure ? { stopSettlementFailure } : {}) };
}
