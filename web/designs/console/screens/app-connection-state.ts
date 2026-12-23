import type { LauncherState, StartupStage } from "../../../data/src/protocol";
import type { CallReply } from "../../../data/src/link";
import type { OwnerView } from "../../../data/src/store-session";
import type { ConnectionView } from "../../../ui-core/src/model";
import { ownerRefusal } from "../../../ui-core/src/owner-connection";

/** The one Quit state shared by the startup and Settings Quit buttons (#528). */
export type QuitState = { phase: "not-sent" } | { phase: "quitting" } | { phase: "refused"; reason: string } | { phase: "quit"; databaseRunning: boolean };
export type QuitAnswer = { kind: "accepted" } | { kind: "not-sent" } | { kind: "refused"; reason: string } | { kind: "unknown" };
export type AppConnectionState = { wasConnected: boolean; managedShellShown?: true; quit?: QuitState };
export type AppConnectionEvent = { type: "connection"; connection: ConnectionView; managedShellShown?: boolean }
  | { type: "quitSent" } | { type: "quitAnswer"; answer: QuitAnswer; databaseRunning: boolean };
export type AppConnectionFacts = { connection: ConnectionView; owner: OwnerView; launcher: LauncherState | null; managedDesktop: boolean };

const databaseStages = new Set<StartupStage>(["database", "database_pragmas", "database_migration", "database_validate", "database_foreign_keys", "database_quick_check"]);
export const isDatabaseStage = (stage: StartupStage | null | undefined) => !!stage && databaseStages.has(stage);

/** The bridge answers Quit on its own call; a lost answer is unknown, never quit or refused. */
export function quitAnswer(reply: CallReply): QuitAnswer {
  if (reply.ok) return { kind: "accepted" };
  const { error } = reply;
  if (error.kind === "not_connected") return { kind: "not-sent" };
  return error.kind === "bridge" || error.kind === "busy" ? { kind: "refused", reason: error.message } : { kind: "unknown" };
}

export function transitionAppConnection(state: AppConnectionState, event: AppConnectionEvent): { state: AppConnectionState; stopLink?: true } {
  if (event.type === "connection") {
    if (event.connection !== "connected") return { state };
    const managedShellShown = state.managedShellShown || (event.managedShellShown ? true : undefined);
    return { state: state.wasConnected && managedShellShown === state.managedShellShown
      ? state : { ...state, wasConnected: true, managedShellShown } };
  }
  if (event.type === "quitSent") return state.quit?.phase === "quitting" || state.quit?.phase === "quit" ? { state } : { state: { ...state, quit: { phase: "quitting" } } };
  if (state.quit?.phase !== "quitting") return { state };
  const { answer } = event;
  switch (answer.kind) {
    case "accepted": return { state: { ...state, quit: { phase: "quit", databaseRunning: event.databaseRunning } }, stopLink: true };
    case "not-sent": return { state: { ...state, quit: { phase: "not-sent" } } };
    case "refused": return { state: { ...state, quit: { phase: "refused", reason: answer.reason } } };
    case "unknown": return { state: { ...state, quit: undefined } };
  }
}

export function projectAppConnection(state: AppConnectionState, { connection, owner, launcher, managedDesktop }: AppConnectionFacts) {
  const failure = launcher?.phase === "failed" ? launcher.failure : undefined;
  const refusal = failure ? (failure.kind === "protocol_mismatch" ? failure.message : undefined)
    : ownerRefusal(owner);
  const status: "connected" | "mismatch" | "disconnected" | "reconnecting" | "connecting" = connection === "connected" ? "connected" : refusal ? "mismatch"
    : connection === "ownerDown" || connection === "authNeeded" ? "disconnected" : state.wasConnected ? "reconnecting" : "connecting";
  const trouble = launcher?.phase === "failed" || launcher?.failure?.kind === "exited_before_ready";
  const startup = managedDesktop && !state.managedShellShown && connection !== "connected" && launcher
    ? trouble ? { kind: "trouble", launcher } as const : launcher.phase === "starting" ? { kind: "progress" } as const : undefined
    : undefined;
  return { status, refusal, startup, quit: quitView(state.quit) };
}

export type QuitProblem = { key: "launcher.exitNotSent" } | { reason: string };
export type QuitView = { ended?: { databaseRunning: boolean }; quitting: boolean; problem?: QuitProblem };

/** What both Quit buttons and the App chrome show for the shared Quit state. */
export function quitView(quit: QuitState | undefined): QuitView {
  return {
    ended: quit?.phase === "quit" ? { databaseRunning: quit.databaseRunning } : undefined,
    quitting: quit?.phase === "quitting",
    problem: quit?.phase === "not-sent" ? { key: "launcher.exitNotSent" } : quit?.phase === "refused" ? { reason: quit.reason } : undefined,
  };
}

/** Run Quit through the shared state: publish each step before stopping Link on acceptance. */
export function runQuit(link: { studioExit(): Promise<CallReply>; stop(): void }, read: () => AppConnectionState,
  publish: (state: AppConnectionState) => void, databaseRunning: () => boolean) {
  const step = (event: AppConnectionEvent) => {
    const next = transitionAppConnection(read(), event);
    publish(next.state);
    if (next.stopLink) link.stop();
  };
  const before = read();
  step({ type: "quitSent" });
  if (read() === before) return;
  void link.studioExit().then(reply => step({ type: "quitAnswer", answer: quitAnswer(reply), databaseRunning: databaseRunning() }));
}

/** The one fact the bottom band slot shows (Studio 552). */
export type BandNotice =
  | { kind: "error"; text: string; source: "thread" | "model" }
  | { kind: "setup"; text: string }
  | { kind: "diagnostic"; text: string }
  | { kind: "release"; version: string };
export type BandNoticeFacts = {
  /** ThreadActions.feedback: an error from a Thread menu, header or delete dialog action. */
  threadError?: string | undefined;
  /** AppModel.actionError: an error from Stop, Interrupt, Retry, Archive, New or a shell action. */
  actionError?: string | undefined;
  setupWarning?: string | null | undefined;
  diagnostic?: string | null | undefined;
  /** The newer release the person has not dismissed. */
  release?: string | null | undefined;
};

/** The band slot's single priority: action error > setup warning > desktop diagnostic > release. */
export function bandNotice({ threadError, actionError, setupWarning, diagnostic, release }: BandNoticeFacts): BandNotice | undefined {
  if (threadError) return { kind: "error", text: threadError, source: "thread" };
  if (actionError) return { kind: "error", text: actionError, source: "model" };
  if (setupWarning) return { kind: "setup", text: setupWarning };
  if (diagnostic) return { kind: "diagnostic", text: diagnostic };
  if (release) return { kind: "release", version: release };
  return undefined;
}
