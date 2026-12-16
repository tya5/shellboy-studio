import type { Outcome } from "./errors";
import type { Page } from "./protocol";

/** Until Core #704, one expired attachment cursor restarts that explicit press. */
export async function readMoreOutputs<Row, Result extends Outcome<Page<Row>>>(
  section: "artifacts" | "attachments", cursor: string, active: () => boolean,
  read: (cursor?: string) => Promise<Result>,
): Promise<Result> {
  const first = await read(cursor);
  if (section === "attachments" && active() && !first.ok && first.error.kind === "owner" && first.error.code === "cursor_expired") {
    return read();
  }
  return first;
}
