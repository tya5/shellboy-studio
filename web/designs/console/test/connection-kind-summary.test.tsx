// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { respondAsOwner } from "../../../data/test/harness";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

let host: HTMLElement | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; });

// Core's own summary settings apply only to an http connection (#601, #626 point 4; Core 136 refuses them for an agent);
// the ring is there once the kind is known, on an agent Thread with the agent's own occupancy (#626), and not while the
// kind is unknown.
it.each([
  { kind: "http", ring: true, shown: true },
  { kind: "agent", ring: true, shown: false },
  { kind: undefined, ring: false, shown: false },
] as const)("shows the summary settings only on an http connection, and the ring once the kind is known: $kind", async ({ kind, ring, shown }) => {
  const f = await fixtureModel({ capabilities: ["thread.settings"], ...kind && { connectionKind: kind } });
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs() {}, submitToken: async () => true };
  host = document.body.appendChild(document.createElement("div"));
  act(() => render(<App context={context} />, host!));
  act(() => f.model.setPanelTab("thread"));
  const row = (field: string) => host!.querySelector(`[data-setting-id="thread.${field}"]`);
  expect(row("max_tokens")).not.toBeNull();
  expect(!!row("summary_max_chars")).toBe(shown);
  expect(!!host.querySelector(".composer-row .context-ring")).toBe(ring);
  expect(!!row("auto_compact_at")).toBe(shown);
  expect(!!row("auto_compact_target_percent")).toBe(shown);
});

// What is shown comes from the last accepted config read until the next one replaces it: a lost owner, a restarted
// Core whose config.get is still held, and that read failing change none of it (#601 REVISE #1).
it.each([
  { kind: "http", shown: true },
  { kind: "agent", shown: false },
] as const)("keeps the ring, the summary rows and the effort label over a Core restart until a new read: $kind", async ({ kind, shown }) => {
  const f = await fixtureModel({ capabilities: ["thread.settings"], connectionKind: kind });
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs() {}, submitToken: async () => true };
  host = document.body.appendChild(document.createElement("div"));
  act(() => render(<App context={context} />, host!));
  act(() => f.model.setPanelTab("thread"));
  const row = (field: string) => host!.querySelector(`[data-setting-id="thread.${field}"]`);
  const same = () => {
    expect(!!host!.querySelector(".composer-row .context-ring")).toBe(true);
    expect(!!row("auto_compact_at")).toBe(shown);
    expect(!!row("auto_compact_target_percent")).toBe(shown);
    expect(!!row("summary_max_chars")).toBe(shown);
    expect(host!.querySelector(".model-picker-anchor .model-picker-effort")).not.toBeNull();
  };
  same();
  respondAsOwner(f.t, f.db, call => call.command !== "config.get");
  act(() => { f.t.drop(); });
  same();
  const configReads = () => f.t.calls("config.get").filter(call => !f.db.answered.has(call.id) && !f.t.cancels().includes(call.id));
  await act(async () => {
    f.t.open();
    f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: ["history.window", "thread.settings", "config.edit"] } } });
  });
  expect(configReads()).toHaveLength(1);
  same();
  const held = configReads()[0]!;
  f.db.answered.add(held.id);
  await act(async () => { f.t.ownerError(held.id, "io_failed", "config unavailable"); });
  same();
});
