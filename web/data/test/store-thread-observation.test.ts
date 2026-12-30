import { fixtureSource, fixtureThread } from "./read-session";
import { describe, expect, it } from "vitest";
import { HistoryWindowInput } from "../src/history-input";
import { advancesLiveEpoch, beginDefinition, beginDetail, currentDetail, definitionsNeeded, initObservation, retireObservation,
  qualifyObservedSettings, settleDefinition, settleDetail, settleWindow, threadRefresh, transitionObservation, windowRefusal } from "../src/store-thread-observation";
import { details } from "./harness";

const scope = { owner: { endpoint: "test" }, hint: 0, ownerEpoch: 2, cancellation: {}, attached: true, cancelled: false, readable: true };
const detail = { ok: true, value: details("a") } as const;
const refusal = { ok: false, error: { kind: "owner", code: "not_found", diagnosticText: "not found" } } as const;
const opened = () => transitionObservation(initObservation(), "attach");

describe("Thread observation transitions", () => {
  it("keeps a shared entry until the last handle releases and preserves detail on pause", () => {
    const initial = transitionObservation(opened(), "attach");
    const accepted = settleDetail(initial, scope, scope, detail)!.state;
    const paused = transitionObservation(accepted, "pause");
    expect(paused).toMatchObject({ lifetime: "paused", refs: 2, detail: accepted.detail });
    expect(transitionObservation(paused, "pause")).toBe(paused);
    expect(windowRefusal(paused, true, true)).toMatchObject({ ok: false, error: { kind: "cancelled" } });
    const resumed = transitionObservation(paused, "resume");
    const sibling = transitionObservation(resumed, "release");
    expect(sibling).toMatchObject({ refs: 1, lifetime: "reading" });
    const closed = transitionObservation(sibling, "release");
    expect(transitionObservation(closed, "resume")).toBe(closed);
    expect(retireObservation(closed)).toMatchObject({ refs: 0, lifetime: "closed", detail: { value: undefined, stale: true } });
  });

  it("distinguishes a current detail refusal from an obsolete receipt and revokes borrowed detail on a hint", () => {
    const state = beginDetail(opened());
    for (const now of [{ ...scope, ownerEpoch: 3 }, { ...scope, cancellation: {} }, { ...scope, attached: false }, { ...scope, cancelled: true }]) {
      expect(settleDetail(state, scope, now, detail)).toBeUndefined();
      expect(settleDetail(state, scope, now, refusal)).toBeUndefined();
    }
    const result = settleDetail(state, scope, scope, detail)!;
    expect(result).toMatchObject({ display: true, state: { detail: { value: detail.value, loading: false, stale: false } } });
    expect(currentDetail(result.state, scope, scope, true)).toBe(true);
    expect(currentDetail(transitionObservation(result.state, "changed"), scope, scope, true)).toBe(false);
    expect(settleDetail(beginDetail(result.state), scope, scope, refusal)).toMatchObject({ display: false,
      state: { detail: { value: detail.value, loading: false, stale: true, error: refusal.error } } });
  });

  it("does not label the execution reply with the summary revision or adopt its settings before that revision is authorized", () => {
    const initial = qualifyObservedSettings(settleDetail(opened(), scope, scope, detail)!.state, scope.ownerEpoch, 0);
    const moved = { ok: true, value: details("a", { detail_revision: 2, model: "successor", run_id: "run-b", effective_max_tokens: 200 }) } as const;
    const mismatch = qualifyObservedSettings(settleDetail(initial, scope, scope, moved)!.state, scope.ownerEpoch, 1);
    expect(mismatch.detail.value).toBe(moved.value);
    expect(mismatch.savedSettings?.source).toMatchObject({ model: detail.value.model, detail_revision: 0 });
    expect(qualifyObservedSettings(mismatch, scope.ownerEpoch, 1)).toBe(mismatch);
    expect(qualifyObservedSettings(mismatch, scope.ownerEpoch, 2).savedSettings?.source).toMatchObject({ model: "successor", detail_revision: 2 });
    expect(settleDetail(initial, scope, scope, moved)?.state.savedSettings).toBe(initial.savedSettings);
    const missing = { ok: true, value: { ...moved.value, detail_revision: undefined } } as const;
    expect(qualifyObservedSettings(settleDetail(initial, scope, scope, missing)!.state, scope.ownerEpoch, 2).savedSettings).toBe(initial.savedSettings);
  });

  it("keeps the displayed settings on a failed new-epoch read and ignores a late old-epoch read (#642)", () => {
    const initial = qualifyObservedSettings(settleDetail(opened(), scope, scope, detail)!.state, scope.ownerEpoch, 0);
    const successor = { ...scope, ownerEpoch: scope.ownerEpoch + 1 };
    const reading = beginDetail(initial);
    expect(settleDetail(reading, scope, successor, detail)).toBeUndefined();
    const failed = settleDetail(reading, successor, successor, refusal)!.state;
    const retained = qualifyObservedSettings(failed, successor.ownerEpoch, 0);
    expect(retained.savedSettings).toBe(initial.savedSettings);
    expect(retained.savedSettingsCurrent).toBe(false);
  });

  it("cannot settle a successor's pending definition with the retired demand's success or refusal", () => {
    const observing = transitionObservation(opened(), "observeDefinitions");
    expect(definitionsNeeded(observing)).toEqual(["schedule", "service"]);
    const old = beginDefinition(observing, "schedule", scope)!;
    const released = transitionObservation(old.state, "releaseDefinitions");
    expect(released.definitions.schedule.loading).toBe(false);
    const reattached = transitionObservation(released, "observeDefinitions");
    const successor = beginDefinition(reattached, "schedule", scope)!;
    const response = { ok: true, value: new Map() } as const;
    expect(settleDefinition(released, old.receipt, scope, response)).toBeUndefined();
    expect(settleDefinition(successor.state, old.receipt, scope, response)).toBeUndefined();
    expect(settleDefinition(successor.state, old.receipt, scope, refusal)).toBeUndefined();
    expect(successor.state.definitions.schedule).toMatchObject({ loading: true, value: undefined, error: undefined });
    expect(settleDefinition(successor.state, successor.receipt, { ...scope, ownerEpoch: 3 }, response)).toBeUndefined();
    const settled = settleDefinition(successor.state, successor.receipt, scope, response)!;
    expect(settled).toMatchObject({ display: true, state: { definitions: { schedule: { loading: false, value: response.value } } } });
    expect(settled.state.definitions.service).toEqual(successor.state.definitions.service);
    expect(definitionsNeeded(settled.state)).toEqual(["service"]);
  });

  it("keeps demanded definitions readable when Conversation History is parked", () => {
    const paused = transitionObservation(opened(), "pause");
    expect(beginDefinition(paused, "schedule", scope)).toBeUndefined();
    const wanted = transitionObservation(paused, "observeDefinitions");
    const reading = beginDefinition(wanted, "schedule", scope)!;
    expect(windowRefusal(reading.state, true, true)).toMatchObject({ ok: false });
    expect(settleDefinition(reading.state, reading.receipt, scope, { ok: true, value: new Map() })?.display).toBe(true);
    const stopped = transitionObservation(reading.state, "releaseDefinitions");
    expect(settleDefinition(stopped, reading.receipt, scope, { ok: true, value: new Map() })).toBeUndefined();
  });

  it("admits a held nonempty definition for display but keeps actions stale until a fresh successor", () => {
    const observing = transitionObservation(opened(), "observeDefinitions");
    const issued = beginDefinition(observing, "service", scope)!;
    const hinted = transitionObservation(issued.state, "invalidateReads");
    const row = { id: "held", enabled: true, cwd: "/fixture", command: "echo test" };
    const held = new Map([[row.id, row]]);
    const interim = settleDefinition(hinted, issued.receipt, scope, { ok: true, value: held })!;
    expect(interim.display).toBe(true);
    expect(interim.state.definitions.service).toMatchObject({ value: held, stale: true });
    const followup = beginDefinition(interim.state, "service", scope)!;
    expect(followup.state.definitions.service.stale).toBe(true);
    const fresh = new Map([[row.id, { ...row, enabled: false }]]);
    const settled = settleDefinition(followup.state, followup.receipt, scope, { ok: true, value: fresh })!;
    expect(settled.display).toBe(true);
    expect(settled.state.definitions.service).toMatchObject({ value: fresh, stale: false });
  });

  it("preserves refresh order and distinguishes resync from live epoch retirement", () => {
    const observing = transitionObservation(opened(), "observeDefinitions");
    expect(threadRefresh(observing, true, true)).toEqual(["thread", "history", "work", "schedule", "service"]);
    expect(threadRefresh(observing, false, false)).toEqual(["thread", "schedule", "service"]);
    expect(threadRefresh(transitionObservation(opened(), "pause"), true, true)).toEqual([]);
    expect(advancesLiveEpoch("resync")).toBe(false);
    expect(advancesLiveEpoch("owner_restarted")).toBe(true);
  });

  it("preserves the typed History result until the handle, owner, live epoch or a History hint retires it", () => {
    const state = opened();
    const receipt = { ownerEpoch: 2, liveEpoch: 4, hint: state.historyHint };
    const now = { ownerEpoch: 2, liveEpoch: 4, handleOpen: true, attached: true, cancelled: false, readable: true };
    const response = { ...HistoryWindowInput.decode({ thread_id: "a", revision: 1, total: 0, items: [] }), source: { ...fixtureSource, thread: fixtureThread("a") } };
    expect(response.ok).toBe(true);
    expect(settleWindow(state, receipt, now, response)).toMatchObject({ ok: true });
    for (const change of [{ ownerEpoch: 3 }, { liveEpoch: 5 }, { handleOpen: false }, { attached: false }, { cancelled: true }, { readable: false }]) {
      expect(settleWindow(state, receipt, { ...now, ...change }, response)).toMatchObject({ ok: false, error: { kind: "cancelled" } });
    }
    const hinted = transitionObservation(state, "invalidateReads");
    expect(hinted.historyTick).toBe(state.historyTick);
    expect(transitionObservation(hinted, "historyNotification").historyTick).toBe(1);
    // A change that left the selected path unmoved invalidates details only; the cut stays current (#554).
    expect(settleWindow(hinted, receipt, now, response)).toMatchObject({ ok: true });
    expect(settleWindow(transitionObservation(hinted, "invalidateHistory"), receipt, now, response)).toMatchObject({ ok: false, error: { kind: "cancelled" } });
    const malformed = { ok: false, error: { kind: "invalid_response", diagnosticText: "fixture" }, source: response.source } as const;
    expect(settleWindow(state, receipt, now, malformed)).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
  });
});
