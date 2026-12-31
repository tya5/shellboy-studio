import { canonicalItemCase, projectHistoryWindowItems, workDisplayMetadata, type ProjectedSavedItem } from "./conversation-items";
import { senderFact } from "../../data/src/sender";
// Pure rendering from strictly decoded selected-path history-window DTOs.
import { type HistoryItem, type ShellEntry, HISTORY_WINDOW_EXCERPT_CHARS } from "../../data/src/protocol";
import { parseTime } from "./format";
import { statusOfShell, type ShellStatusKey } from "./status";
import { senderHeaderDisplay, type SenderHeaderDisplay } from "./sender-display";
import type { SenderTitle } from "./sender-titles";

export interface StepRow {
  executionId: string;
  command: string;
  /** The model's one-line account of the call, when the owner reports it. */
  description?: string;
  commandTruncated: boolean;
  /** Cutoff of the selected excerpt, if its publisher reported it. */
  commandExcerptTruncated?: boolean;
  status: ShellStatusKey | undefined;
  state: string | undefined;
  exitCode: number | null | undefined;
  startedAt: string | undefined;
  endedAt: string | undefined;
  /** Measured from saved times. Undefined until the shell has both. */
  durationMs: number | undefined;
  cwd: string | undefined;
  /** A delegated agent's tool (Studio #571): its output is this saved `tool_result` node, read
   * through `history.read`, not a Shellboy shell. Absent for every native execution. */
  savedResult?: string;
  /** A delegated call's saved node and call id: the full command is read from Core's display
   * outline of that node on open, as a shell's is read from `shell.get`. */
  savedCall?: { readonly nodeId: string; readonly callId: string };
  /** The agent's tool name, the title when the call gives no description. */
  toolName?: string;
}

/**
 * The step a delegated agent's tool call shows in the shared step view: the same slots a shell
 * link fills, from the call's own facts (Core #729), and the saved result as its output source.
 * One projection owner: the work display facts; nothing here parses output.
 */
export function delegatedToolStep(item: ProjectedSavedItem): StepRow | undefined {
  const facts = workDisplayMetadata(item);
  const source = item.source;
  if (!facts || source.kind !== "tool" || !source.callId || (source.executionIds?.length ?? 0) > 0) return undefined;
  if (!facts.toolDisplay && !facts.savedResult) return undefined;
  const name = facts.descriptor?.name_state === "available" ? facts.descriptor.name : undefined;
  return {
    executionId: `call:${source.callId}`,
    command: facts.toolDisplay?.argument_excerpt ?? "",
    ...(facts.toolDisplay?.description ? { description: facts.toolDisplay.description } : {}),
    // Core's row excerpt (80 characters, controls as spaces) never proves the full command, so the
    // detail reads it on open and offers Copy only for that.
    commandTruncated: true,
    // No shell status: the row shows completed from its display state once the result is saved,
    // and no exit code was ever given.
    status: undefined,
    state: undefined,
    exitCode: undefined,
    startedAt: undefined,
    endedAt: undefined,
    durationMs: undefined,
    cwd: undefined,
    ...(facts.savedResult ? { savedResult: facts.savedResult } : {}),
    ...(source.nodeId ? { savedCall: { nodeId: source.nodeId, callId: source.callId } } : {}),
    ...(name && name !== "shell" ? { toolName: name } : {}),
  };
}

export type Speaker = { kind: "model"; threadId: string; label?: string } | { kind: "unknown"; model: boolean; label?: string } | { kind: "you" } | { kind: "shellboy" } | { kind: "cli" } | { kind: "other"; label: string };

export type ConversationRow =
  | { type: "publication"; id: string; state: "tool" | "unknown"; attemptId?: string; ordinal?: number; kind?: string; error?: boolean }
  | { type: "message"; id: string; itemIdentity?: string; speaker: Speaker; text: string; truncated: boolean; at: string | undefined }
  | { type: "steps"; id: string; steps: StepRow[]; entries: ({ kind: "step"; step: StepRow } | { kind: "compacted"; id: string; text: string })[] }
  | { type: "note"; id: string; kind: string; text: string; at: string | undefined };


export function speakerOf(item: { readonly kind?: string; readonly provenance?: { readonly sender?: unknown } }): Speaker {
  if (item.kind === "assistant_response") return { kind: "shellboy" };
  const sender = senderFact(item.provenance?.sender);
  if (sender.kind === "human") return { kind: "you" };
  if (sender.kind === "external_cli") return sender.label?.trim() ? { kind: "other", label: `CLI: ${sender.label}` } : { kind: "cli" };
  if (sender.kind === "model") return sender;
  if (sender.kind === "unknown_model") return { kind: "unknown", model: true, label: sender.label };
  return { kind: "unknown", model: false, label: sender.label };
}

export function speakerDisplay(speaker: Speaker, title: SenderTitle | undefined, labels: {
  you: string; shellboy: string; cli: string; model: string; unknownModel: string; unknown: string;
  claimed: (label: string) => string;
}): { readonly label: string; readonly header?: SenderHeaderDisplay; readonly claim?: string } {
  const label = speaker.kind === "you" ? labels.you : speaker.kind === "shellboy" ? labels.shellboy
    : speaker.kind === "cli" ? labels.cli : speaker.kind === "model" ? labels.model
    : speaker.kind === "unknown" ? (speaker.model ? labels.unknownModel : labels.unknown) : speaker.label;
  const header = speaker.kind === "model" ? senderHeaderDisplay(speaker.threadId, title, labels.model) : undefined;
  const claim = (speaker.kind === "model" || speaker.kind === "unknown") && speaker.label !== undefined
    ? labels.claimed(speaker.label) : undefined;
  return Object.freeze({ label: header?.label ?? label, ...(header ? { header } : {}), ...(claim ? { claim } : {}) });
}

const codePoints = (s: string): number => {
  let n = 0;
  for (const _ of s) n++;
  return n;
};

/** Execution facts are side metadata, never a source of semantic node classification. */
export function collectExecutionSteps(items: readonly HistoryItem[], shells: ReadonlyMap<string, ShellEntry> = new Map()): StepRow[] {
  const steps: StepRow[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const executions = item.executions ?? [];
    for (const e of executions) {
      if (seen.has(e.execution_id)) continue;
      seen.add(e.execution_id);
      const fact = shells.get(e.execution_id);
      const state = fact?.state ?? e.state;
      const startedAt = fact?.started_at;
      const endedAt = fact?.ended_at;
      const start = parseTime(startedAt);
      const end = parseTime(endedAt);
      steps.push({
        executionId: e.execution_id,
        command: e.command_excerpt ?? fact?.command_excerpt ?? "",
        ...(typeof e.description === "string" && e.description !== "" ? { description: e.description } : {}),
        commandTruncated: e.command_truncated === true || fact?.command_excerpt_truncated === true,
        commandExcerptTruncated: e.command_excerpt !== undefined ? e.command_truncated : fact?.command_excerpt_truncated,
        // Without the shell.list fact the exit code is unknown, which is not a failure.
        status: state === "exited" && fact?.exit_code === undefined ? undefined : statusOfShell(state, fact?.exit_code),
        state,
        exitCode: fact?.exit_code,
        startedAt,
        endedAt,
        durationMs: start !== undefined && end !== undefined ? end - start : undefined,
        cwd: e.cwd,
      });
    }
  }
  return steps;
}

export interface HistoryPresentation {
  readonly projection: ReturnType<typeof projectHistoryWindowItems>["projection"];
  readonly rows: ConversationRow[];
  readonly steps: StepRow[];
  /** Actual canonical provenance for view/measurement, not a position-derived key. */
  readonly nodeIdByRowId: ReadonlyMap<string, string>;
}
/** Presentation only: canonical semantic order is produced once for the whole input. */
export function materializeHistoryPresentation(items: readonly HistoryItem[], shells: ReadonlyMap<string, ShellEntry> = new Map(), revision: number = 0): HistoryPresentation {
  const projection = projectHistoryWindowItems({ revision, nodes: items }).projection;
  const rows: ConversationRow[] = [];
  const nodes = new Map(items.map(node => [node.node_id, node]));
  const nodeIdByRowId = new Map<string, string>();
  const count = new Map<string, number>();
  for (const item of projection.items) if (item.source.nodeId) count.set(item.source.nodeId, (count.get(item.source.nodeId) ?? 0) + 1);
  for (const item of projection.items) {
    const nodeId = item.source.nodeId;
    const node = nodes.get(nodeId);
    if (!node || !nodeId) continue;
    const id = count.get(nodeId) === 1 ? nodeId : item.key;
    nodeIdByRowId.set(id, nodeId);
    const source = item.source;
    const at = node.provenance?.created_at;
    const render = (item.classification ?? canonicalItemCase(source)).render;
    switch (render) {
      case "human-message": case "received-model": case "received-cli": case "received-unknown": case "model-message": case "summary":
        rows.push({ type: "message", id, itemIdentity: "itemIdentity" in source ? source.itemIdentity : undefined, speaker: speakerOf(node), text: "text" in source ? source.text : "", truncated: source.kind === "text" && source.textComplete === false, at });
        break;
      case "attachment": case "tool": case "compressed-tool": case "thinking": case "thinking-marker": case "state-change": case "stream-change": case "notification": case "child-notification": case "shell-notification": case "interruption": case "unsupported": case "unavailable": case "empty-ordinary":
        rows.push({ type: "note", id, kind: source.kind, text: "", at });
        break;
      default: { const unreachable: never = render; throw new Error(`Unhandled canonical render: ${unreachable}`); }
    }
  }
  const steps = collectExecutionSteps(items, shells);
  // Attach side metadata to actual nodes without changing canonical semantic decisions.
  const emitted = new Set<string>();
  const stepById = new Map(steps.map(step => [step.executionId, step]));
  for (const node of items) {
    const selected = (node.executions ?? []).flatMap(execution => {
      const step = stepById.get(execution.execution_id);
      if (!step || emitted.has(step.executionId)) return [];
      emitted.add(step.executionId); return [step];
    });
    if (!selected.length) continue;
    const nodeId = node.node_id ?? "";
    const id = `execution-facts:${nodeId}`;
    nodeIdByRowId.set(id, nodeId);
    const after = rows.map(row => nodeIdByRowId.get(row.id)).lastIndexOf(nodeId);
    rows.splice(after < 0 ? rows.length : after + 1, 0, { type: "steps", id, steps: selected, entries: selected.map(step => ({ kind: "step", step })) });
  }
  return { projection, rows, steps, nodeIdByRowId };
}
