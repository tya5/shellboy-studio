import type { LinkEvent } from "./link";
import type { OwnerState, LauncherState, RescueState, ReleaseNoticeState, StartupStage } from "./protocol";
import type { StartupProgressRecord } from "./startup-progress";

export type OwnerView = { state: "unknown" } | OwnerState;
type Frame = Extract<LinkEvent, { kind: "frame" }>["frame"];
export const MAX_WATCHED_THREADS = 64;

export type WatchDemand = {
  open: readonly string[];
  unpaused: readonly string[];
  hints: readonly { id: string; active: boolean }[];
  list: boolean;
};

type Watch = { threadIds: string[]; list: boolean };

export function admitSessionWatch(demand: WatchDemand, id: string): "admit" | "refuse" | { evict: string } {
  const ids = new Set([...demand.open, ...demand.hints.map(hint => hint.id)]);
  if (ids.has(id) || ids.size < MAX_WATCHED_THREADS) return "admit";
  const cold = demand.hints.find(hint => !hint.active && !demand.open.includes(hint.id));
  return cold ? { evict: cold.id } : "refuse";
}

export type SessionState = {
  owner: OwnerView;
  sidebarOwner?: string | null;
  desktop: boolean;
  desktopDiagnostic: string | null;
  rescue: RescueState | null;
  releaseNotice: ReleaseNoticeState | null;
  launcher: LauncherState | null;
  startupProgress: StartupProgressRecord | null;
  startupStage: StartupStage | null;
  pathBrowse: boolean;
  coreManagement: boolean;
  bundledServicesVersion?: string;
  bridgeVersion?: string;
  dataDir?: string;
  listen?: string;
  invalidFrames: { count: number; last: string | undefined };
  bridgeError?: { code: string; message: string };
  readEpoch: number;
  watchQueued: boolean;
  watchKey?: string;
};

export function initSession(): SessionState {
  return {
    owner: { state: "unknown" }, desktop: false, desktopDiagnostic: null, rescue: null,
    releaseNotice: null, launcher: null, startupProgress: null, startupStage: null,
    pathBrowse: false, coreManagement: false, invalidFrames: { count: 0, last: undefined },
    readEpoch: 0, watchQueued: false,
  };
}

export type SessionEvent =
  | { kind: "frame"; frame: Extract<Frame, { t: "hello" | "startup_stage" | "rescue_state" | "release_notice" | "launcher_state" | "launcher_diagnostic" | "error" }> }
  | { kind: "owner"; owner: OwnerState }
  | { kind: "sidebarOwner"; instance: string | null }
  | { kind: "invalidFrame"; reason: string }
  | { kind: "revokeReads" }
  | { kind: "close" }
  | { kind: "queueWatch" }
  | { kind: "flushWatch" | "open"; demand: WatchDemand };

type SessionCommand = { kind: "deferWatch" } | ({ kind: "watch" } & Watch);

export function transitionSession(state: SessionState, event: SessionEvent): { state: SessionState; command?: SessionCommand } {
  switch (event.kind) {
    case "owner": return { state: { ...state, owner: event.owner } };
    case "sidebarOwner": return { state: { ...state, sidebarOwner: event.instance } };
    case "invalidFrame": return { state: { ...state, invalidFrames: { count: state.invalidFrames.count + 1, last: event.reason } } };
    case "revokeReads": return { state: { ...state, readEpoch: state.readEpoch + 1 } };
    case "close": return { state: { ...state, owner: { state: "unknown" }, desktop: false,
      desktopDiagnostic: null, launcher: null, rescue: null, releaseNotice: null, startupStage: null,
      startupProgress: null, coreManagement: false } };
    case "queueWatch": return state.watchQueued ? { state }
      : { state: { ...state, watchQueued: true }, command: { kind: "deferWatch" } };
    case "open":
    case "flushWatch": {
      const { demand } = event;
      const threadIds = [...new Set([...demand.unpaused, ...demand.hints.map(hint => hint.id)])];
      const key = JSON.stringify([threadIds, demand.list]);
      const watchQueued = event.kind === "open" && state.watchQueued;
      const next = { ...state, watchKey: key, watchQueued };
      // Reopening the bridge always writes the current shape, even with a flush queued.
      return event.kind === "open" || key !== state.watchKey
        ? { state: next, command: { kind: "watch", threadIds, list: demand.list } }
        : { state: next };
    }
    case "frame": {
      const f = event.frame;
      switch (f.t) {
        case "hello": return { state: { ...state, desktop: f.desktop === true, pathBrowse: f.path_browse === true,
          coreManagement: f.core_management === true, bridgeVersion: f.bridge_version,
          bundledServicesVersion: f.bundled_services_version, dataDir: f.data_dir,
          listen: typeof f.listen === "string" ? f.listen : undefined } };
        case "startup_stage": return { state: { ...state, startupStage: f.stage, startupProgress: f.progress ?? null } };
        case "rescue_state": return { state: { ...state, rescue: f.state } };
        case "release_notice": return { state: { ...state, releaseNotice: f.state } };
        case "launcher_state": return { state: { ...state, launcher: f.state } };
        case "launcher_diagnostic": return { state: { ...state, desktopDiagnostic: f.message } };
        case "error": return { state: { ...state, bridgeError: { code: f.error.code, message: f.error.message } } };
      }
    }
  }
}

/** The Refresher owns coalescing; the session decides whether an old read needs requalification. */
export function shouldRequalifyRead(state: SessionState, receipt: number, bridgeOpen: boolean): boolean {
  return receipt !== state.readEpoch && bridgeOpen && state.owner.state === "connected";
}

export function ownerIdentityChange(state: SessionState, owner: OwnerState): "first" | "replaced" | undefined {
  if (owner.state === "connected" && owner.info.instance_id !== state.sidebarOwner) {
    return state.sidebarOwner === undefined ? "first" : "replaced";
  }
}

export type Lifecycle = { kind: "open" | "closed" | "stop" | "resync" }
  | { kind: "hello"; frame: Extract<Frame, { t: "hello" }> }
  | { kind: "owner"; frame: Extract<Frame, { t: "owner" }> };

type DiscardReason = "connection_closed" | "owner_restarted" | "owner_unreachable" | "resync";
export type LifecycleStep =
  | { kind: "retireReads"; retireActive?: boolean }
  | { kind: "batch"; steps: LifecycleStep[] }
  | { kind: "publish"; event: Extract<SessionEvent, { kind: "owner" | "sidebarOwner" | "close" | "frame" }> }
  | { kind: "discard"; reason: DiscardReason }
  | { kind: "prepareCoreWork"; instance: string | null }
  | { kind: "stale"; children: boolean }
  | { kind: "stopLink" | "replayWatch" | "invalidateDeletePreviews" | "newActionScope" | "resetActiveCoverage"
    | "retireOwnerFacts" | "prepareResync" | "publishListHint" | "refreshTracked" };

function discard(reason: DiscardReason): LifecycleStep {
  return { kind: "batch", steps: [{ kind: "retireReads", retireActive: true }, { kind: "discard", reason }] };
}

/** Describe ordered publication and invalidation without touching a lease, signal, or Link. */
export function sessionLifecycle(state: SessionState, event: Lifecycle): LifecycleStep[] {
  switch (event.kind) {
    case "open": return [{ kind: "retireReads" }, { kind: "replayWatch" }];
    case "stop": return [{ kind: "retireReads", retireActive: true }, { kind: "stopLink" }];
    case "closed": return [{ kind: "retireReads" }, { kind: "batch", steps: [
      { kind: "publish", event: { kind: "close" } }, { kind: "stale", children: true }, discard("connection_closed"),
    ] }];
    case "resync": return [{ kind: "prepareResync" }, discard("resync"), { kind: "publishListHint" }, { kind: "refreshTracked" }];
    case "hello":
    case "owner": {
      const { frame } = event;
      const owner = frame.owner;
      const restarted = frame.t === "owner" && frame.event === "restarted";
      const steps: LifecycleStep[] = [{ kind: "retireReads", retireActive: true }];
      if (owner.state === "connected") {
        const instance = owner.info.instance_id;
        steps.push({ kind: "prepareCoreWork", instance });
        const change = ownerIdentityChange(state, owner);
        if (change) steps.push({ kind: "newActionScope" }, { kind: "publish", event: { kind: "sidebarOwner", instance } }, { kind: "resetActiveCoverage" });
        if (change === "replaced") steps.push(discard("owner_restarted"), { kind: "retireOwnerFacts" });
      }
      steps.push({ kind: "publish", event: { kind: "owner", owner } });
      if (owner.state !== "connected") steps.push({ kind: "stale", children: false }, discard("owner_unreachable"));
      if (restarted) steps.push(discard("owner_restarted"));
      return [
        { kind: "invalidateDeletePreviews" },
        ...(frame.t === "hello" ? [{ kind: "publish", event: { kind: "frame", frame } } as const] : []),
        { kind: "batch", steps },
        ...(restarted || frame.t === "hello" && owner.state === "connected" ? [{ kind: "refreshTracked" } as const] : []),
      ];
    }
  }
}
