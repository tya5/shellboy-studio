import { signal } from "@preact/signals-core";
import type { LauncherState } from "../../../data/src/protocol";
import type { OwnerView } from "../../../data/src/store-session";
import type { ConnectionView } from "../../../ui-core/src/model";

export type AppConnectionState = { wasConnected: boolean; managedShellShown?: true; exit?: "detached" | "not-sent"; checking?: true };
/** Quit sent from Settings > Core: the App shows the same quit end state as the startup Quit. */
export const settingsQuit = signal(false);
export type AppConnectionEvent = { type: "connection"; connection: ConnectionView; managedShellShown?: boolean } | { type: "exitResult"; sent: boolean; checking?: boolean };
export type AppConnectionFacts = { connection: ConnectionView; owner: OwnerView; launcher: LauncherState | null; managedDesktop: boolean };

export function transitionAppConnection(state: AppConnectionState, event: AppConnectionEvent): { state: AppConnectionState; stopLink?: true } {
  if (event.type === "connection") {
    if (event.connection !== "connected") return { state };
    const managedShellShown = state.managedShellShown || (event.managedShellShown ? true : undefined);
    return { state: state.wasConnected && managedShellShown === state.managedShellShown
      ? state : { ...state, wasConnected: true, managedShellShown } };
  }
  return event.sent ? { state: { ...state, exit: "detached", ...(event.checking ? { checking: true as const } : {}) }, stopLink: true } : { state: { ...state, exit: "not-sent" } };
}

export function projectAppConnection(state: AppConnectionState, { connection, owner, launcher, managedDesktop }: AppConnectionFacts) {
  const failure = launcher?.phase === "failed" ? launcher.failure : undefined;
  const refusal = failure ? (failure.kind === "protocol_mismatch" ? failure.message : undefined)
    : owner.state === "protocol_refused" ? owner.refusal : undefined;
  const status: "connected" | "mismatch" | "disconnected" | "reconnecting" | "connecting" = connection === "connected" ? "connected" : refusal ? "mismatch"
    : connection === "ownerDown" || connection === "authNeeded" ? "disconnected" : state.wasConnected ? "reconnecting" : "connecting";
  const trouble = launcher?.phase === "failed" || launcher?.failure?.kind === "exited_before_ready";
  const startup = managedDesktop && !state.managedShellShown && connection !== "connected" && launcher
    ? trouble ? { kind: "trouble", launcher } as const : launcher.phase === "starting" ? { kind: "progress" } as const : undefined
    : undefined;
  return { status, refusal, startup, detached: state.exit === "detached", checking: state.checking === true, quitNotSent: state.exit === "not-sent" };
}
