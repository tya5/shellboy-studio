import { describe, expect, it } from "vitest";
import { admitSessionWatch, initSession, MAX_WATCHED_THREADS, ownerIdentityChange, sessionLifecycle, shouldRequalifyRead,
  transitionSession, type Lifecycle, type LifecycleStep, type SessionEvent, type SessionState, type WatchDemand } from "../src/store-session";
import type { OwnerState } from "../src/protocol";

function owner(instance_id: string | null): Extract<OwnerState, { state: "connected" }> {
  return { state: "connected", info: { protocol_version: 5, instance_id, capabilities: ["live_text"] } };
}

function after(...events: SessionEvent[]) {
  return events.reduce((state, event) => transitionSession(state, event).state, initSession());
}

const demand: WatchDemand = {
  open: ["a", "paused"], unpaused: ["a"], hints: [{ id: "a", active: true }, { id: "cached", active: false }], list: true,
};

describe("store session transitions", () => {
  it("keeps durable bridge facts and retained Sidebar identity across a socket gap, not session status", () => {
    const prior = after(
      { kind: "frame", frame: { t: "hello", bridge_version: "test", listen: "fixture", data_dir: "/fixture",
        desktop: true, core_management: true, path_browse: true, owner: owner("i1") } },
      { kind: "sidebarOwner", instance: "i1" }, { kind: "owner", owner: owner("i1") },
      { kind: "frame", frame: { t: "launcher_diagnostic", message: "setup failed" } },
      { kind: "frame", frame: { t: "error", error: { code: "invalid_watch", message: "too many" } } },
      { kind: "invalidFrame", reason: "unknown frame" },
    );
    expect(prior).toMatchObject({ owner: owner("i1"), desktop: true, desktopDiagnostic: "setup failed" });
    const closed = transitionSession(prior, { kind: "close" }).state;
    expect(closed).toMatchObject({ owner: { state: "unknown" }, sidebarOwner: "i1", desktop: false,
      coreManagement: false, desktopDiagnostic: null, bridgeVersion: "test", listen: "fixture", dataDir: "/fixture",
      pathBrowse: true, bridgeError: { code: "invalid_watch", message: "too many" },
      invalidFrames: { count: 1, last: "unknown frame" } });
    expect(ownerIdentityChange(closed, owner("i1"))).toBeUndefined();
    expect(ownerIdentityChange(closed, owner("i2"))).toBe("replaced");
    expect(ownerIdentityChange(initSession(), owner(null))).toBe("first");
  });

  it("retires prior qualification on actual lifecycle events", () => {
    function apply(state: SessionState, event: Lifecycle) {
      const steps = sessionLifecycle(state, event);
      function run(plan: readonly LifecycleStep[]) {
        for (const step of plan) {
          if (step.kind === "batch") run(step.steps);
          if (step.kind === "retireReads") state = transitionSession(state, { kind: "revokeReads" }).state;
          if (step.kind === "publish") state = transitionSession(state, step.event).state;
        }
      }
      run(steps);
      return state;
    }
    const first = apply(initSession(), { kind: "hello", frame: { t: "hello", bridge_version: "test", owner: owner("a") } });
    expect(first.sidebarOwner).toBe("a");
    const restarted = apply(first, { kind: "owner", frame: { t: "owner", event: "restarted", owner: owner("b") } });
    expect(restarted.sidebarOwner).toBe("b");
    expect(shouldRequalifyRead(restarted, first.readEpoch, true)).toBe(true);
    const resynced = apply(restarted, { kind: "resync" });
    expect(shouldRequalifyRead(resynced, restarted.readEpoch, true)).toBe(true);
    expect(shouldRequalifyRead(resynced, resynced.readEpoch, true)).toBe(false);
    const closed = apply(resynced, { kind: "closed" });
    expect(closed.readEpoch).toBeGreaterThan(resynced.readEpoch);
    expect(closed.sidebarOwner).toBe("b");
    expect(shouldRequalifyRead(closed, resynced.readEpoch, true)).toBe(false);
    const opened = apply(closed, { kind: "open" });
    expect(opened.readEpoch).toBeGreaterThan(closed.readEpoch);
    expect(apply(opened, { kind: "stop" }).readEpoch).toBeGreaterThan(opened.readEpoch);
  });

  it("coalesces the current demand, but does not suppress replay on a new socket", () => {
    const pending = transitionSession(initSession(), { kind: "queueWatch" });
    expect(pending.command).toEqual({ kind: "deferWatch" });
    expect(transitionSession(pending.state, { kind: "queueWatch" }).command).toBeUndefined();
    const expected = { kind: "watch", threadIds: ["a", "cached"], list: true };
    const written = transitionSession(pending.state, { kind: "flushWatch", demand });
    expect(written.command).toEqual(expected);
    const queued = transitionSession(written.state, { kind: "queueWatch" });
    const reopened = transitionSession(queued.state, { kind: "open", demand });
    expect(reopened.command).toEqual(expected);
    expect(transitionSession(reopened.state, { kind: "queueWatch" }).command).toBeUndefined();
    expect(transitionSession(reopened.state, { kind: "flushWatch", demand }).command).toBeUndefined();
    expect(transitionSession(reopened.state, { kind: "flushWatch", demand: { ...demand, list: false } }).command)
      .toEqual({ ...expected, list: false });
  });

  it("spends slots on unique IDs and can evict only a cold hint without an open entry", () => {
    const open = Array.from({ length: MAX_WATCHED_THREADS - 1 }, (_, i) => `thread-${i}`);
    const full = { ...demand, open, hints: [{ id: open[0]!, active: false }, { id: "cold", active: false }] };
    expect(admitSessionWatch(full, open[0]!)).toBe("admit");
    expect(admitSessionWatch(full, "next")).toEqual({ evict: "cold" });
    expect(admitSessionWatch({ ...full, hints: [{ id: "warm", active: true }] }, "next")).toBe("refuse");
    expect(admitSessionWatch({ ...full, hints: [{ id: open[0]!, active: false }] }, "next")).toBe("admit");
  });
});
