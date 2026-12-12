import type { ThreadContext, ThreadSummary } from "../../data/src";
import type { PendingItem } from "./pending";

export function panelDecisions(context: ThreadContext, owner: ThreadContext["owner"], children: readonly ThreadSummary[], human: readonly PendingItem[]) {
  const direct = new Map(children.filter(row => row.parent_thread_id === context.threadId).map(row => [row.thread_id, row]));
  if (context.owner !== owner) return { direct: new Map<string, ThreadSummary>(), questions: [] as PendingItem[], represented: new Set<string>() };
  const questions = human.filter(item => item.threadId === context.threadId || direct.has(item.threadId));
  return { direct, questions, represented: new Set(questions.map(item => item.id)) };
}
