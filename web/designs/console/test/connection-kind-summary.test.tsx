// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

let host: HTMLElement | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; });

// Core's own summary applies only to an http connection; an agent's or an unknown kind shows neither the ring nor its settings (#601).
it.each([
  { kind: "http", shown: true },
  { kind: "agent", shown: false },
  { kind: undefined, shown: false },
] as const)("shows the context ring and the summary settings only on an http connection: $kind", async ({ kind, shown }) => {
  const f = await fixtureModel({ capabilities: ["thread.settings"], ...kind && { connectionKind: kind } });
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, setPrefs() {}, submitToken: async () => true };
  host = document.body.appendChild(document.createElement("div"));
  act(() => render(<App context={context} />, host!));
  act(() => f.model.setPanelTab("thread"));
  const row = (field: string) => host!.querySelector(`[data-setting-id="thread.${field}"]`);
  expect(row("max_tokens")).not.toBeNull();
  expect(row("summary_max_chars")).not.toBeNull();
  expect(!!host.querySelector(".composer-row .context-ring")).toBe(shown);
  expect(!!row("auto_compact_at")).toBe(shown);
  expect(!!row("auto_compact_target_percent")).toBe(shown);
});
