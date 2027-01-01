import { describe, expect, it } from "vitest";
import { admitSessionWatch, deliverWatch, initSession, MAX_WATCHED_THREADS, ownerIdentityChange, sessionLifecycle, shouldRequalifyRead,
  transitionSession, type Lifecycle, type SessionEvent, type SessionState, type WatchDemand } from "../src/store-session";
import type { LauncherState, OwnerState } from "../src/protocol";

function owner(instance_id: string | null): Extract<OwnerState, { state: "connected" }> {
  return { state: "connected", info: { protocol_version: 5, instance_id, capabilities: ["live_text"] } };
}

function after(initial: SessionState, ...events: SessionEvent[]) {
  return events.reduce((state, event) => transitionSession(state, event).state, initial);
}

const demand: WatchDemand = {
  unpaused: ["a"], hints: ["a", "cached"], list: true,
};

describe("store session transitions", () => {
  it.each(["reachability", "operation epoch"] as const)("refreshes tracked scopes on a same-instance Connected after %s changes", change => {
    const connected = (operation_epoch: string): OwnerState => ({ ...owner("i1"), info: { ...owner("i1").info, operation_epoch } });
    const initial = sessionLifecycle(initSession(), { kind: "hello", frame: { t: "hello", enrolled_owner: null, bridge_version: "test", owner: connected("old") } }).state;
    const before = change === "reachability" ? sessionLifecycle(initial, { kind: "owner", frame: {
      t: "owner", event: "unreachable", owner: { state: "unreachable" },
    } }).state : initial;
    const next = sessionLifecycle(before, { kind: "owner", frame: { t: "owner", event: "connected",
      owner: connected(change === "operation epoch" ? "new" : "old"),
    } });
    expect(next).toMatchObject({ kind: "announcement", refreshTracked: true, restarted: false });
    expect(next.state.ownerRecord?.instance_id).toBe(initial.ownerRecord?.instance_id);
    expect(next.state.readEpoch).not.toBe(before.readEpoch);
  });

  it("keeps durable bridge facts and retained Sidebar identity across a socket gap, not session status", () => {
    const hello = sessionLifecycle(initSession(), { kind: "hello", frame: { t: "hello", bridge_version: "test", listen: "fixture", data_dir: "/fixture",
      desktop: true, core_management: true, path_browse: "available", enrolled_owner: "https://enrolled.example", owner: owner("i1") } }).state;
    expect(initSession().enrolledOwner).toBeUndefined();
    const admitted = after(hello,
      { kind: "frame", frame: { t: "launcher_diagnostic", message: "setup failed" } },
      { kind: "frame", frame: { t: "error", error: { code: "invalid_watch", message: "too many" } } },
      { kind: "invalidFrame", reason: "unknown frame" },
    );
    expect(admitted).toMatchObject({ owner: owner("i1"), desktop: true, desktopDiagnostic: "setup failed" });
    const closed = sessionLifecycle(admitted, { kind: "closed" }).state;
    // `desktop` and `coreManagement` are facts of the Core record: they stay until the next hello (Studio issue 603).
    expect(closed).toMatchObject({ owner: { state: "unknown" }, ownerRecord: { instance_id: "i1" }, desktop: true,
      coreManagement: true, desktopDiagnostic: null, bridgeVersion: "test", listen: "fixture", dataDir: "/fixture",
      pathBrowse: "available", enrolledOwner: "https://enrolled.example", bridgeError: { code: "invalid_watch", message: "too many" },
      invalidFrames: { count: 1, last: "unknown frame" } });
    expect(ownerIdentityChange(closed, owner("i1"), "/fixture")).toBeUndefined();
    expect(ownerIdentityChange(closed, owner("i2"), "/fixture")).toBe("replaced");
    expect(ownerIdentityChange(closed, owner("i2"), "/other")).toBe("moved");
    expect(ownerIdentityChange(initSession(), owner(null), "/fixture")).toBe("first");
  });

  it("tells another data directory from the last connected owner's, also when the bridge says hello before its owner connects (Studio issue 590)", () => {
    const apply = (state: SessionState, event: Lifecycle) => sessionLifecycle(state, event);
    const first = apply(initSession(), { kind: "hello", frame: { t: "hello", enrolled_owner: null, bridge_version: "test", data_dir: "/a", owner: owner("i1") } }).state;
    const closed = apply(first, { kind: "closed" }).state;
    // The new bridge starts with its Core unreachable; its hello names its directory before any owner.
    const hello = apply(closed, { kind: "hello", frame: { t: "hello", enrolled_owner: null, bridge_version: "test", data_dir: "/b", owner: { state: "unreachable" } } });
    expect(hello.kind === "announcement" && hello.identity).toBe("moved");
    const connected = apply(hello.state, { kind: "owner", frame: { t: "owner", event: "connected", owner: owner("i2") } });
    expect(connected.kind === "announcement" && connected.identity).toBeUndefined();
    const restarted = apply(connected.state, { kind: "owner", frame: { t: "owner", event: "restarted", owner: owner("i3") } });
    expect(restarted.kind === "announcement" && restarted.identity).toBe("replaced");
  });

  it("retires prior qualification on actual lifecycle events", () => {
    const apply = (state: SessionState, event: Lifecycle) => sessionLifecycle(state, event).state;
    const first = apply(initSession(), { kind: "hello", frame: { t: "hello", enrolled_owner: null, bridge_version: "test", owner: owner("a") } });
    expect(first.ownerRecord?.instance_id).toBe("a");
    const restarted = apply(first, { kind: "owner", frame: { t: "owner", event: "restarted", owner: owner("b") } });
    expect(restarted.ownerRecord?.instance_id).toBe("b");
    expect(shouldRequalifyRead(restarted, first.readEpoch, true)).toBe(true);
    const resynced = apply(restarted, { kind: "resync" });
    expect(shouldRequalifyRead(resynced, restarted.readEpoch, true)).toBe(true);
    expect(shouldRequalifyRead(resynced, resynced.readEpoch, true)).toBe(false);
    const closed = apply(resynced, { kind: "closed" });
    expect(closed.readEpoch).toBeGreaterThan(resynced.readEpoch);
    expect(closed.ownerRecord?.instance_id).toBe("b");
    expect(shouldRequalifyRead(closed, resynced.readEpoch, true)).toBe(false);
    const opened = apply(closed, { kind: "open" });
    expect(opened.readEpoch).toBeGreaterThan(closed.readEpoch);
    expect(apply(opened, { kind: "stop" }).readEpoch).toBeGreaterThan(opened.readEpoch);
  });

  it("keeps the running Core over whatever proves nothing, and drops it at its proven end (Studio issue 674)", () => {
    const apply = (state: SessionState, event: Lifecycle) => sessionLifecycle(state, event).state;
    const hello = (state: SessionState, to: OwnerState, desktop = true) => apply(state, { kind: "hello", frame: { t: "hello", enrolled_owner: null, bridge_version: "test", desktop, owner: to } });
    const launcher = (state: SessionState, phase: LauncherState["phase"], instance_id: string | null = null) => after(state, { kind: "frame", frame: { t: "launcher_state",
      state: { phase, instance_id, ready_at_ms: 5, automatic_restart_available: true, restarted_after: null, failure: null } } });
    const outside = { instance_id: "i1" }, managed = { instance_id: "i1", managed: { ready_at_ms: 5, restarted_after: null } };
    const first = hello(initSession(), owner("i1"));
    expect(first.runningCore).toEqual(outside);
    const running = launcher(first, "running", "i1");
    expect(running.runningCore).toEqual(managed);
    const closed = apply(running, { kind: "closed" });
    for (const state of [closed, hello(closed, owner("i1")), hello(closed, { state: "unreachable" }), launcher(running, "stopping", "i1")]) expect(state.runningCore).toEqual(managed);
    // A connected owner is the proof that its Core runs, whatever the launcher says; `external` says who did not start it.
    const reports = ["stopped", "exited", "failed", "starting"] as const;
    for (const phase of reports) {
      const reported = launcher(running, phase);
      expect(reported.runningCore).toEqual(managed);
      expect(apply(reported, { kind: "closed" }).runningCore).toBeUndefined();
      expect(apply(reported, { kind: "owner", frame: { t: "owner", event: "unreachable", owner: { state: "unreachable" } } }).runningCore).toBeUndefined();
    }
    const again = launcher(hello(closed, owner("i1")), "external");
    expect(again.runningCore).toEqual(outside);
    expect(apply(again, { kind: "closed" }).runningCore).toEqual(outside);
    // The owner and the launcher name a new Core in either order.
    const next = launcher(running, "running", "i2");
    expect(next.runningCore).toEqual(managed);
    expect(apply(next, { kind: "owner", frame: { t: "owner", event: "restarted", owner: owner("i2") } }).runningCore).toEqual({ ...managed, instance_id: "i2" });
    // The launcher's channel keeps only its last frame, so a restart may show no `stopped`.
    for (const phase of ["stopped", "exited", "failed", "starting", "external"] as const) {
      expect(launcher(closed, phase).runningCore).toBeUndefined();
      expect(launcher(first, phase).runningCore).toEqual(outside);
    }
    expect(hello(closed, owner("i1"), false).runningCore).toEqual(outside);
    expect(hello(closed, owner("i2")).runningCore).toEqual({ instance_id: "i2" });
    expect(after(first, { kind: "coreEnded", instance: "i0" }).runningCore).toEqual(outside);
    expect(after(first, { kind: "coreEnded", instance: "i1" }).runningCore).toBeUndefined();
  });

  it("coalesces the current demand, but does not suppress replay on a new socket", () => {
    const pending = transitionSession(initSession(), { kind: "queueWatch" });
    expect(pending.command).toEqual({ kind: "deferWatch" });
    expect(transitionSession(pending.state, { kind: "queueWatch" }).command).toBeUndefined();
    const expectWatch = (command: ReturnType<typeof deliverWatch>["command"], list: boolean) => {
      expect(command?.kind).toBe("watch");
      if (command?.kind !== "watch") throw new Error("Expected watch");
      expect(new Set(command.threadIds)).toEqual(new Set(["a", "cached"]));
      expect(command.list).toBe(list);
    };
    const written = transitionSession(pending.state, { kind: "flushWatch", demand });
    expectWatch(written.command, true);
    const permuted = { ...demand, unpaused: [], hints: ["cached", "a"] };
    expect(deliverWatch(written.state, permuted).command).toBeUndefined();
    const queued = transitionSession(written.state, { kind: "queueWatch" });
    const reopened = sessionLifecycle(queued.state, { kind: "open" });
    const replayed = deliverWatch(reopened.state, permuted, true);
    expectWatch(replayed.command, true);
    expect(transitionSession(replayed.state, { kind: "queueWatch" }).command).toBeUndefined();
    expect(transitionSession(replayed.state, { kind: "flushWatch", demand }).command).toBeUndefined();
    expectWatch(transitionSession(replayed.state, { kind: "flushWatch", demand: { ...demand, list: false } }).command, false);
  });

  it("spends slots on unique IDs and can evict only a cold hint without an open entry", () => {
    const open = Array.from({ length: MAX_WATCHED_THREADS - 1 }, (_, i) => `thread-${i}`);
    const full = new Set([...open, "cold"]);
    expect(admitSessionWatch(full, ["cold"], open[0]!)).toBe("admit");
    expect(admitSessionWatch(full, ["cold"], "next")).toEqual({ evict: "cold" });
    expect(admitSessionWatch(new Set([...open, "warm"]), [], "next")).toBe("refuse");
    expect(admitSessionWatch(new Set([...open, open[0]!]), [], "next")).toBe("admit");
  });
});

it("publishes current Locations without retiring the qualification of an existing delete preview", () => {
  const selected = owner("core-a");
  selected.info.operation_epoch = "current";
  const initial = sessionLifecycle(initSession(), { kind: "hello", frame: { t: "hello", enrolled_owner: null, bridge_version: "test", owner: selected } }).state;
  const locations = { data_dir: "/owner/data", config_path: null };
  const facts = { t: "owner_locations", instance_id: "core-a", operation_epoch: "retired", locations } as const;
  expect(after(initial, { kind: "frame", frame: facts })).toBe(initial);
  const result = transitionSession(initial, { kind: "frame", frame: { ...facts, operation_epoch: "current" } });
  expect(result.command).toBeUndefined();
  expect(result.state.locations).toBe(locations);
  expect(result.state.owner).toBe(selected);
  expect(result.state.readEpoch).toBe(initial.readEpoch);
  expect(shouldRequalifyRead(result.state, initial.readEpoch, true)).toBe(false);
});
