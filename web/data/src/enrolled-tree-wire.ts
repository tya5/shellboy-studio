import type { ThreadSummary } from "./protocol";

export const ENROLLED_TREE_HEADER = "x-shellboy-enrolled-capability";
export const ENROLLED_TREE = "enrolled-thread-tree-v1";
/** Keep HTTP metadata outside the JSON contract. */
export const enrolledTreeHeader = Symbol("enrolled tree response header");

const encoder = new TextEncoder();
const bounded = (text: unknown, max: number): text is string => typeof text === "string" && text.length > 0
  && text.length <= max && encoder.encode(text).length <= max;
const object = (raw: unknown): raw is Record<string, unknown> => raw !== null && typeof raw === "object" && !Array.isArray(raw);
const keys = (record: Record<string, unknown>, ...allowed: string[]) => Object.keys(record).every(key => allowed.includes(key));

type Scope = { kind: "roots"; limit: number; cursor?: string }
  | { kind: "children"; parent_thread_id: string; limit: number; cursor?: string }
  | { kind: "child_total"; parent_thread_id: string; count: "all" | "running" };

export function enrolledTreeQuery(args: Record<string, unknown> | undefined): Scope | undefined {
  if (!args || (args.archived !== undefined && args.archived !== "exclude")) return;
  if (args.count_only === true && bounded(args.parent, 128) && keys(args, "parent", "archived", "count_only", "state")
    && (args.state === undefined || args.state === "running")) {
    return { kind: "child_total", parent_thread_id: args.parent, count: args.state === "running" ? "running" : "all" };
  }
  const { cursor, limit } = args;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 50 || (cursor !== undefined && !bounded(cursor, 1024))) return;
  const page = { limit, ...(cursor !== undefined && { cursor }) };
  if (args.roots === true && args.order === "created" && keys(args, "roots", "order", "archived", "limit", "cursor")) return { kind: "roots", ...page };
  if (bounded(args.parent, 128) && keys(args, "parent", "archived", "limit", "cursor")) return { kind: "children", parent_thread_id: args.parent, ...page };
}

/** Check the projection envelope here; Operations decodes each ThreadSummary at the existing list boundary. */
export function enrolledTreePage(query: Scope, raw: unknown) {
  if (!object(raw) || raw.kind !== query.kind) return;
  if (query.kind !== "roots" && raw.parent_thread_id !== query.parent_thread_id) return;
  if (query.kind === "child_total") {
    if (!keys(raw, "kind", "parent_thread_id", "count", "total") || raw.count !== query.count || typeof raw.total !== "number"
      || !Number.isSafeInteger(raw.total) || raw.total < 0) return;
    return { items: [], total: raw.total };
  }
  if (!keys(raw, "kind", "limit", "items", "next_cursor", ...(query.kind === "children" ? ["parent_thread_id"] : []))
    || raw.limit !== query.limit || !Array.isArray(raw.items) || raw.items.length > query.limit
    || (raw.next_cursor !== undefined && !bounded(raw.next_cursor, 1024))) return;
  const seen = new Set<string>();
  for (const row of raw.items) {
    if (!object(row) || typeof row.thread_id !== "string" || !row.thread_id || seen.has(row.thread_id) || row.archived_at != null
      || (query.kind === "children" && row.parent_thread_id !== query.parent_thread_id)) return;
    seen.add(row.thread_id);
  }
  return { items: raw.items as ThreadSummary[], limit: query.limit, next_cursor: raw.next_cursor, filters: {
    order: "created", archived: "exclude", ...(query.kind === "roots" && { roots: true }),
  } };
}
