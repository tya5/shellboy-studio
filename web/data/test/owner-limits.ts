import type { CallFrame } from "./harness";

const encoder = new TextEncoder();
const bytes = (text: string) => encoder.encode(text).length;

const refusal = (code: string, message: string) => ({ ok: false as const, code, message });
const invalid = (message: string) => refusal("invalid_argument", message);
const inputLimit = (message: string) => refusal("input_limit", message);
const inRange = (value: unknown, min: number, max: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
const bounded = (id: unknown, max: number) => typeof id === "string" && id.length > 0 && bytes(id) <= max;
const pageLimits = new Map<string, number>([
  ...["status", "thread.list", "thread.tags", "thread.cwds", "message.list", "message.recipients",
    "history.list", "history.relations", "history.export", "shell.list", "compact.list", "context.list",
    "attachment.list", "draft.list"].map(op => [op, 200] as const),
  ["usage.get", 168], ["history.search", 50], ["thread.branches", 200], ["artifact.list", 200], ["artifact.get", 200],
]);

/** Request admission, independent of the fixture's rows or scenario response. */
export function refuseOwnerArgs(call: CallFrame) {
  const args = (call.args ?? {}) as Record<string, unknown>;
  const op = call.command;
  const pageLimit = pageLimits.get(op);
  if (pageLimit !== undefined && args.limit !== undefined && !inRange(args.limit, 1, pageLimit)) {
    return invalid(op === "usage.get" ? "usage group limit must be 1..=168"
      : op === "thread.branches" ? "branch limit must be in 1..=200"
      : op.startsWith("artifact.") ? "artifact page limit must be 1-200" : `limit must be in 1..=${pageLimit}`);
  }
  if (op === "history.window") {
    if (args.ordinal != null && args.node_id != null) return invalid("give at most one of ordinal and node_id");
    if (args.expect_node_id != null && args.ordinal == null) return invalid("expect_node_id needs ordinal");
    const { before = 20, after = 20 } = args;
    if (!inRange(before, 0, 0xffffffff) || !inRange(after, 0, 0xffffffff)) return invalid("invalid window side");
    const positions = Number(before) + Number(after) + 1;
    if (positions > 200) return invalid("before + after + 1 must be at most 200");
    if (args.excerpt_chars !== undefined && !inRange(args.excerpt_chars, 0, 4096))
      return invalid("excerpt-chars must be in 0..=4096");
    const ids = args.observe_node_ids;
    if (Array.isArray(ids)) {
      if (ids.length && args.include_observation !== true) return invalid("observe_node_ids needs include_observation");
      if (ids.length > 128 || ids.some(id => !bounded(id, 512))) return invalid("observe_node_ids takes at most 128 nonempty node IDs");
    }
    if (args.include_observation === true && positions > 128)
      return inputLimit("Selected observation exceeds its 128-node window bound");
  } else if (op === "history.list" && args.excerpt_chars !== undefined && !inRange(args.excerpt_chars, 0, 4096)) {
    return invalid("excerpt-chars must be in 0..=4096");
  }
  if (op === "thread.list") {
    const ids = Array.isArray(args.thread_ids) ? args.thread_ids : undefined;
    if (args.roots === true && (args.parent != null || args.count_only === true || ids)) return invalid("roots cannot be combined with parent, count_only or thread_ids");
    if (args.include_availability === true && (!ids?.length || args.root != null || args.state != null))
      return invalid("include_availability requires nonempty exact Thread IDs without root or state");
    if (ids) {
      if (typeof args.root === "string" && bytes(args.root) > 256) return invalid("root exceeds the Thread identity bound");
      if (ids.length > 200) return inputLimit("thread_ids accepts at most 200 IDs");
      if (args.cursor != null || (args.order !== undefined && args.order !== "created") || args.query != null
        || args.awaiting != null || (args.archived !== undefined && args.archived !== "exclude")
        || (Array.isArray(args.tags) && args.tags.length > 0) || args.cwd != null)
        return invalid("thread_ids cannot be combined with a cursor, non-default order, or discovery filters other than state");
      if (ids.some(id => typeof id !== "string" || !id.trim().length)) return invalid("thread ID must not be empty");
      if (args.include_availability === true && ids.some(id => !bounded(id, 256))) return invalid("thread ID exceeds 256 bytes");
      if (new Set(ids).size !== ids.length) return invalid("thread_ids must not contain duplicates");
    }
  }
  if (op === "attachment.list" && Array.isArray(args.attachment_ids)) {
    const ids = args.attachment_ids;
    if (args.thread_id == null || args.cursor != null || !ids.length)
      return invalid("attachment_ids requires an explicit Thread, at least one ID, and no cursor");
    if (ids.length > Number(args.limit ?? 50)) return inputLimit("attachment_ids exceeds the page limit");
    if (ids.some(id => typeof id !== "string" || !id.trim().length)) return invalid("attachment ID must not be empty");
    if (ids.some(id => !bounded(id, 256)) || new Set(ids).size !== ids.length)
      return invalid("attachment_ids must be unique bounded IDs");
  }
  if (op === "history.read" && Array.isArray(args.node_ids)) {
    const ids = args.node_ids;
    if ((args.limit_bytes !== undefined && args.limit_bytes !== 65536)
      || (typeof args.encoding === "string" && args.encoding.toLowerCase() !== "utf-8")
      || args.node_id || args.display != null || args.parts || args.end_message_only || args.cursor != null)
      return invalid("Exact node selection cannot be combined with body options");
    if (!ids.length || ids.length > 200 || ids.some(id => !bounded(id, 256)) || new Set(ids).size !== ids.length)
      return invalid("Expected a bounded list of distinct node IDs");
    if (args.excerpt_chars != null && !inRange(args.excerpt_chars, 1, 4096))
      return invalid("excerpt_chars must be in 1..=4096");
  } else if (op === "history.read" && args.excerpt_chars != null) {
    return invalid("excerpt_chars requires node_ids");
  } else if ((op === "history.read" || op === "shell.read") && args.limit_bytes !== undefined
    && !inRange(args.limit_bytes, 1, 65536)) {
    return invalid("limit must be in 1..=65536");
  }
}
