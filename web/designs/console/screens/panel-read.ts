// The section read owner moved to ui-core (#558); screens keep this import path.
export { panelPageState, panelReadStatus, subjectState, type SubjectRead } from "../../../ui-core/src/accepted-page";

/** A Section's Retry: there while its read failed, blocked by the status bar's connection status while it is lost (#603). */
export function sectionRetry(run: (() => void) | undefined, disconnected: boolean, busy?: boolean) {
  return run ? { run, busy, blockedBy: disconnected ? "connection" as const : undefined } : undefined;
}
