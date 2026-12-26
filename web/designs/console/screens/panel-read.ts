// The section read owner moved to ui-core (#558); screens keep this import path.
import { readFailed, subjectState } from "../../../ui-core/src/accepted-page";
export { panelPageState, panelReadStatus, subjectState, type SubjectRead } from "../../../ui-core/src/accepted-page";

/** A Section's Retry: there while its read failed, blocked by the status bar's connection status while it is lost (#603). */
export function sectionRetry(run: (() => void) | undefined, disconnected: boolean, busy?: boolean) {
  return run ? { run, busy, blockedBy: disconnected ? "connection" as const : undefined } : undefined;
}

/** One read a Section waits for: whether a value was accepted, whether its first value is on its way, the error of its last
 *  read, and the Retry that runs it again. */
export type SectionInput = { readonly loaded: boolean; readonly loading: boolean; readonly error?: unknown; readonly retry?: () => void };

/**
 * The Usage section over its two reads, usage.get and the Thread detail its model row reads (Studio issue 637). Its first
 * load waits for both, so the row comes with the section; after that the accepted values stay. The first read with an
 * error decides the state, and the Retry runs that read again.
 */
export function usageSectionRead(usage: SectionInput, detail: SectionInput, disconnected: boolean) {
  const reads = [usage, detail];
  // Only a read that failed while connected is a failure; a cancelled or unanswered one is no result (#603).
  const failed = reads.find(read => readFailed(read.error));
  const missing = reads.some(read => !read.loaded && readFailed(read.error));
  return {
    state: subjectState({ loaded: usage.loaded && detail.loaded, firstLoading: !missing && reads.some(read => !read.loaded && read.loading),
      error: failed?.error, readiness: disconnected ? "unavailable" : "ready" }),
    retry: sectionRetry((failed ?? usage).retry, disconnected),
  };
}
