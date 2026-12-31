// @vitest-environment happy-dom
import "@preact/signals";
import { computed, signal } from "@preact/signals-core";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { beginDefinition, initObservation, settleDefinition, transitionObservation } from "../../../data/src/store-thread-observation";
import type { ShellDefinition } from "../../../data/src/schedules";
import { translator } from "../../../ui-core/src/i18n";
import { SchedulePanel } from "../screens/SchedulePanel";

it.each(["service", "schedule"] as const)("renders accepted %s facts without calling a local cancellation a failure", kind => {
  const scope = { owner: { endpoint: "test" }, ownerEpoch: 1, cancellation: {}, attached: true, cancelled: false, readable: true };
  const observation = signal(transitionObservation(transitionObservation(initObservation(), "attach"), "observeDefinitions"));
  const issue = () => {
    const { receipt, state } = beginDefinition(observation.peek(), kind, scope)!;
    act(() => { observation.value = state; });
    return (out: Parameters<typeof settleDefinition>[3]) => act(() => {
      observation.value = settleDefinition(observation.peek(), receipt, scope, out)!.state;
    });
  };
  const t = translator("ja");
  const handle = { threadId: "lead", definitions: {
    service: computed(() => observation.value.definitions.service), schedule: computed(() => observation.value.definitions.schedule),
  }, retryRead: () => {} };
  const model = {
    t: signal(t), lang: signal("ja" as const), connection: signal("connected" as const),
    definitionActionReason: () => "activity.actionRefused" as const, runDefinitionAction: async () => ({ ok: false, refused: true } as const),
  };
  const root = document.createElement("div");
  const status = () => root.querySelector('[data-section-slot="status"]')?.textContent;
  try {
    act(() => render(<SchedulePanel model={model} observation={handle} kind={kind} open={() => {}} />, root));
    const first = issue();
    expect(status()).toBe(t("common.loading"));
    act(() => { observation.value = transitionObservation(observation.peek(), "invalidateReads"); });
    // An answer from before that change says nothing about the list now.
    first({ ok: true, value: new Map() });
    expect(root.textContent).not.toContain(t("panel.emptyList"));
    issue()({ ok: true, value: new Map() });
    expect(root.textContent).toContain(t("panel.emptyList"));
    expect(status()).toBeUndefined();
    issue()({ ok: false, error: { kind: "cancelled", diagnosticText: "retired locally" } });
    expect(root.textContent).toContain(t("panel.emptyList"));
    expect(status()).toBeUndefined();
    const row: ShellDefinition = { id: "new", enabled: false, cwd: "/fixture", command: "echo test", description: "New definition" };
    issue()({ ok: true, value: new Map([[row.id, row]]) });
    expect(root.querySelector('[data-panel-row-id="new"] button')?.textContent).toContain("New definition");
    issue()({ ok: false, error: { kind: "owner", code: "internal", diagnosticText: "refused" } });
    expect(root.textContent).toContain("New definition");
    expect(status()).toBe(t("activity.refreshFailed"));
  } finally { act(() => render(null, root)); }
});
