import type { NamedWatch } from "./named-request-cut";
import type { LinkEvent } from "./link";
import type { OwnerInfo, OwnerLocations, OwnerState, PathBrowse, RevealPlatform, LauncherState, RescueState, ReleaseNoticeState, StartupStage } from "./protocol";
import type { StartupProgressRecord } from "./startup-progress";

export type OwnerView = { state: "unknown" } | OwnerState;
type Frame = Extract<LinkEvent, { kind: "frame" }>["frame"];
export const MAX_WATCHED_THREADS = 64;

export type WatchDemand = { unpaused: readonly string[]; hints: readonly string[]; list: boolean; named?: NamedWatch };

type Watch = { threadIds: string[]; list: boolean; named?: NamedWatch };

export function admitSessionWatch(occupied: ReadonlySet<string>, cold: Iterable<string>, id: string): "admit" | "refuse" | { evict: string } {
  if (occupied.has(id) || occupied.size < MAX_WATCHED_THREADS) return "admit";
  for (const victim of cold) return { evict: victim };
  return "refuse";
}

/** `managed`: what the launcher said about the Core it started; absent for a Core started outside Studio. */
export type RunningCore = { readonly instance_id: string; readonly managed?: Pick<LauncherState, "ready_at_ms" | "restarted_after"> };

/**
 * The running Core from its three facts: the record kept so far, the owner and the launcher's last frame. A connected owner
 * names the Core that runs, whatever the launcher says. The launcher proves the end of the Core it started only once that
 * Core is no longer connected; its frames may skip phases, so a restart may show no `stopped`.
 */
function currentCore(kept: RunningCore | undefined, owner: OwnerView, launcher: LauncherState | null): RunningCore | undefined {
  const connected = owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
  const core = connected !== undefined && connected !== kept?.instance_id ? { instance_id: connected } : kept;
  if (!launcher) return core;
  switch (launcher.phase) {
    case "stopping": return core;
    case "running": {
      const { instance_id, ready_at_ms, restarted_after } = launcher;
      return instance_id === null || connected !== undefined && connected !== instance_id ? core : { instance_id, managed: { ready_at_ms, restarted_after } };
    }
    // This Core runs, and this Studio did not start it: a Studio started again finds the Core of the one before.
    case "external": return connected !== undefined ? { instance_id: connected } : core?.managed ? undefined : core;
    default: return core?.managed && connected === undefined ? undefined : core;
  }
}

export type SessionState = {
  owner: OwnerView;
  locations?: OwnerLocations;
  /**
   * The Core record (Studio issue 603): the facts of the last connected owner, kept over a lost connection and replaced
   * by the next connected owner. Display readers use it; whether something may run now is the connection's.
   */
  ownerRecord?: OwnerInfo;
  /**
   * The Core last known to run, for display (Studio issue 674): kept over a lost connection, a hello and an unreachable
   * owner, which prove nothing, and dropped at its proven end. What may run now is read from `owner` and `launcher`.
   */
  runningCore?: RunningCore;
  /** The data directory of the last connected owner; `dataDir` is the bridge's, known before its owner connects. */
  ownerDataDir?: string;
  /** Accepted owner key, and the candidate supplied by the current socket hello. */
  ownerKey?: string;
  socketOwnerKey?: string;
  desktop: boolean;
  /** This browser can change this Studio's login registration. */
  loginStartup: boolean;
  /** The member's Studio of a Team: its front signs people in and owns the address. */
  team: boolean;
  localAttachments: boolean;
  desktopDiagnostic: string | null;
  rescue: RescueState | null;
  releaseNotice: ReleaseNoticeState | null;
  launcher: LauncherState | null;
  startupProgress: StartupProgressRecord | null;
  startupStage: StartupStage | null;
  pathBrowse: PathBrowse | undefined;
  /** The file manager this browser may open on this computer. A launch fact, kept over a closed socket. */
  revealPlatform: RevealPlatform | undefined;
  /** The enrolled Studio named by the bridge's hello: `undefined` before the first hello, `null` when none (Studio issue 600). A launch fact, kept over a closed socket. */
  enrolledOwner?: string | null;
  coreManagement: boolean;
  bundledServicesVersion?: string;
  bridgeVersion?: string;
  dataDir?: string;
  listen?: string;
  invalidFrames: { count: number; last: string | undefined };
  bridgeError?: { code: string; message: string };
  readEpoch: number;
  connectionGeneration: number;
  watchQueued: boolean;
  watchKey?: string;
};

export function initSession(): SessionState {
  return {
    owner: { state: "unknown" }, desktop: false, loginStartup: false, team: false, localAttachments: false, desktopDiagnostic: null, rescue: null,
    releaseNotice: null, launcher: null, startupProgress: null, startupStage: null,
    pathBrowse: undefined, revealPlatform: undefined, coreManagement: false, invalidFrames: { count: 0, last: undefined },
    readEpoch: 0, connectionGeneration: 0, watchQueued: false,
  };
}

export type SessionEvent =
  | { kind: "frame"; frame: Extract<Frame, { t: "startup_stage" | "rescue_state" | "release_notice" | "launcher_state" | "launcher_diagnostic" | "owner_locations" | "error" }> }
  | { kind: "invalidFrame"; reason: string }
  /** Core accepted the shutdown of this instance. */
  | { kind: "coreEnded"; instance: string }
  | { kind: "queueWatch" }
  | { kind: "flushWatch"; demand: WatchDemand };

type SessionCommand = { kind: "deferWatch" } | ({ kind: "watch" } & Watch);

export function transitionSession(state: SessionState, event: SessionEvent): { state: SessionState; command?: SessionCommand } {
  switch (event.kind) {
    case "invalidFrame": return { state: { ...state, invalidFrames: { count: state.invalidFrames.count + 1, last: event.reason } } };
    case "coreEnded": return { state: state.runningCore?.instance_id === event.instance ? { ...state, runningCore: undefined } : state };
    case "queueWatch": return state.watchQueued ? { state }
      : { state: { ...state, watchQueued: true }, command: { kind: "deferWatch" } };
    case "flushWatch": return deliverWatch(state, event.demand);
    case "frame": {
      const f = event.frame;
      switch (f.t) {
        case "startup_stage": return { state: { ...state, startupStage: f.stage, startupProgress: f.progress ?? null } };
        case "rescue_state": return { state: { ...state, rescue: f.state } };
        case "release_notice": return { state: { ...state, releaseNotice: f.state } };
        case "launcher_state": return { state: { ...state, launcher: f.state, runningCore: currentCore(state.runningCore, state.owner, f.state) } };
        case "launcher_diagnostic": return { state: { ...state, desktopDiagnostic: f.message } };
        case "owner_locations": {
          const owner = state.owner;
          return owner.state === "connected" && owner.info.instance_id === f.instance_id && owner.info.operation_epoch === f.operation_epoch
            ? { state: { ...state, locations: f.locations } } : { state };
        }
        case "error": return { state: { ...state, bridgeError: { code: f.error.code, message: f.error.message } } };
      }
    }
  }
}

/** Resolve a watch write from demand sampled at dispatch, including after reopen teardown. */
export function deliverWatch(state: SessionState, demand: WatchDemand, replay = false): { state: SessionState; command?: SessionCommand } {
  const threadIds = [...new Set([...demand.unpaused, ...demand.hints])];
  const key = JSON.stringify([[...threadIds].sort(), demand.list, demand.named]);
  const next = { ...state, watchKey: key, watchQueued: replay && state.watchQueued };
  return replay || key !== state.watchKey
    ? { state: next, command: { kind: "watch", threadIds, list: demand.list, ...(demand.named && { named: demand.named }) } }
    : { state: next };
}

/** The Refresher owns coalescing; the session decides whether an old read needs requalification. */
export function shouldRequalifyRead(state: SessionState, receipt: number, bridgeOpen: boolean): boolean {
  return receipt !== state.readEpoch && bridgeOpen && state.owner.state === "connected";
}

/** Compare the socket's owner before considering the Core instance. A changed hello proves a move even offline. */
export function ownerIdentityChange(state: SessionState, owner: OwnerState, key: string | undefined): "first" | "replaced" | "moved" | undefined {
  const hadOwner = state.ownerKey !== undefined || state.ownerRecord !== undefined;
  if (hadOwner && key !== state.ownerKey) return "moved";
  if (owner.state !== "connected") return;
  if (!hadOwner) return "first";
  if (state.ownerRecord && owner.info.instance_id !== state.ownerRecord.instance_id) return "replaced";
}

export type Lifecycle = { kind: "open" | "closed" | "stop" | "resync" }
  | { kind: "hello"; frame: Extract<Frame, { t: "hello" }> }
  | { kind: "owner"; frame: Extract<Frame, { t: "owner" }> };

export function sessionLifecycle(state: SessionState, event: Lifecycle) {
  const readEpoch = state.readEpoch + 1;
  switch (event.kind) {
    case "open":
    case "stop":
    case "resync":
      return { kind: event.kind, state: { ...state, readEpoch } } as const;
    case "closed": {
      // What the hello says of this Studio (`desktop`, `coreManagement`, `releaseNotice`…) stays over a closed socket; whether their actions
      // may run now is the connection's (Studio issue 603). The next hello replaces them.
      const facts = { owner: { state: "unknown" } as const, locations: undefined, desktopDiagnostic: null, launcher: null,
        rescue: null, startupStage: null, startupProgress: null,
        runningCore: currentCore(state.runningCore, { state: "unknown" }, state.launcher) };
      return { kind: "closed", state: { ...state, ...facts, readEpoch } } as const;
    }
    case "hello":
    case "owner": {
      const { frame } = event;
      const owner = frame.owner;
      const restarted = frame.t === "owner" && frame.event === "restarted";
      const dataDir = frame.t === "hello" ? frame.data_dir : state.dataDir;
      // A NUL prefix keeps the team namespace disjoint from filesystem paths.
      const socketOwnerKey = frame.t === "hello"
        ? frame.owner_mark === undefined ? dataDir : `\0${JSON.stringify([frame.owner_mark, dataDir])}`
        : state.socketOwnerKey;
      const identity = ownerIdentityChange(state, owner, socketOwnerKey);
      const moved = identity === "moved";
      const startup = frame.t === "hello" ? {
        desktop: frame.desktop === true, loginStartup: frame.login_startup === true, team: frame.owner_mark !== undefined,
        releaseNotice: frame.release_notice ?? null, localAttachments: frame.local_attachments === true, pathBrowse: frame.path_browse, revealPlatform: frame.reveal_platform ?? undefined,
        enrolledOwner: frame.enrolled_owner,
        coreManagement: frame.core_management === true, bridgeVersion: frame.bridge_version,
        bundledServicesVersion: frame.bundled_services_version, dataDir,
        listen: typeof frame.listen === "string" ? frame.listen : undefined,
      } : {};
      const ownerRecord = owner.state === "connected" ? owner.info : moved ? undefined : state.ownerRecord;
      // A Studio without a launcher knows no Core it started.
      const kept = state.runningCore && frame.t === "hello" && frame.desktop !== true ? { instance_id: state.runningCore.instance_id } : state.runningCore;
      const runningCore = currentCore(moved ? undefined : kept, owner, moved ? null : state.launcher);
      const ownerDataDir = owner.state === "connected" ? dataDir : moved ? undefined : state.ownerDataDir;
      const ownerKey = owner.state === "connected" || moved ? socketOwnerKey : state.ownerKey;
      const locations = owner.state === "connected" ? owner.info.locations : undefined;
      const connectionGeneration = state.connectionGeneration + Number(moved || owner.state === "connected" &&
        (frame.t === "hello" || state.owner.state !== "connected" || restarted || identity === "replaced"));
      return { kind: "announcement", state: { ...state, ...startup, owner, locations, ownerRecord, runningCore, ownerDataDir, ownerKey, socketOwnerKey, readEpoch, connectionGeneration }, identity, restarted,
        unavailable: owner.state !== "connected", refreshTracked: owner.state === "connected" } as const;
    }
  }
}
