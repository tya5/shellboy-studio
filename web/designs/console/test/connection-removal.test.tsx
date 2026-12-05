import { buttonAccessibleName } from "./fixtures/accessible-name";
import { openConnection } from "./connection-navigation";
// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";
import type { Prefs } from "../../../ui-core/src";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

function focusAt(node: HTMLElement) {
  if (document.activeElement === node) return Promise.resolve();
  return new Promise<void>(resolve => node.addEventListener("focus", () => resolve(), { once: true }));
}

it.each(["refused", "error", "lost receipt", "removed", "close while pending", "escape while pending"] as const)("unsets only the confirmed connection and honors the owner result: %s", async (outcome) => {
  const name = "my.proxy";
  let removed = false;
  const hint = () => ({ t: "changed" as const, thread_ids: [], list: false, config_changed: true });
  const { model, t, data } = await fixtureModel({ route: "settings", section: "connections", capabilities: ["config.edit"], ownerResponds: call => call.command === "config.get", configure(db) {
    const original = db.answer.bind(db);
    db.answer = (call) => {
      if (call.command === "config.get") {
        const side = { present: true, valid: true, content_hash: removed ? "after" : "before", values: { connections: removed ? {} : { [name]: {} } } };
        return { ok: true, result: { loaded: side, file: side } };
      }
      return original(call);
    };
  } });
  const root = document.createElement("div");
  document.body.append(root);
  const dialog = () => root.querySelector('[role="alertdialog"]');
  const tr = model.t.value;
  const button = (parent: ParentNode, key: "config.removeConnection" | "core.cancel" | "common.close") =>
    [...parent.querySelectorAll("button")].find(b => b.textContent?.trim() === tr(key));
  try {
    await signalArrival(() => model.config.read.value.value).promise;
    act(() => { render(<App context={{ model, designs: DESIGNS, prefs: signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } }), setPrefs: () => {}, submitToken: async () => true }} />, root); });
    openConnection(root, name);
    const trigger = [...root.querySelectorAll("button")].find(button => buttonAccessibleName(button) === tr("config.connectionActions", { name }))!;
    const openRemove = () => { act(() => trigger.click()); act(() => button(root, "config.removeConnection")!.click()); };
    openRemove();
    expect(t.calls("config.set").at(0)).toBeUndefined();
    expect(document.activeElement).toBe(button(dialog()!, "core.cancel"));
    const canceled = focusAt(trigger);
    act(() => { button(dialog()!, "core.cancel")!.click(); });
    await canceled;
    expect(document.activeElement).toBe(trigger);
    expect(t.calls("config.set").at(0)).toBeUndefined();
    openRemove();
    const opened = dialog();
    const outsideFocus = vi.fn();
    trigger.addEventListener("focus", outsideFocus);
    const readsBefore = t.calls("config.get").map(call => call.id);
    act(() => { button(opened!, "config.removeConnection")!.click(); });
    const write = t.calls("config.set").at(-1)!;
    expect(t.calls("config.set").map(call => call.args)).toEqual([{ expected_hash: "before", changes: [{ field: 'connections."my.proxy"' }] }]);
    const survivingControl = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === tr("panel.backToTab", { tab: tr("set.section.connections") }));
    expect(survivingControl).toBeDefined();

    if (outcome === "close while pending" || outcome === "escape while pending") {
      expect(button(opened!, "config.removeConnection")?.getAttribute("aria-disabled")).toBe("true");
      const close = button(opened!, "common.close")!;
      expect(document.activeElement).toBe(close);
      const closed = focusAt(survivingControl!);
      act(() => {
        if (outcome === "close while pending") close.click();
        else opened!.dispatchEvent(new Event("cancel", { cancelable: true }));
      });
      await closed;
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(survivingControl);
      const settled = signalArrival(() => !model.config.fieldSaving.value ? true : undefined);
      t.ok(write.id, { written: true });
      await settled.promise;
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(survivingControl);
    } else {
      const heading = opened!.querySelector("h2")!;
      heading.tabIndex = -1;
      heading.focus();
      expect(document.activeElement).toBe(heading);
      const removedFocus = outcome === "removed" ? focusAt(survivingControl!) : undefined;
      const published = domPublication(root, () => outcome === "removed" ? !dialog() : !!opened?.querySelector('[role="alert"]'));
      if (outcome === "lost receipt") t.drop();
      else if (outcome === "refused") t.ownerError(write.id, "config_invalid", "Cannot remove the default or embedding connection", { written: false });
      else if (outcome === "error") t.ownerError(write.id, "internal_error");
      else { removed = true; t.ok(write.id, { written: true }); }
      await published.promise;
      if (outcome === "removed") {
        await removedFocus;
        expect(dialog()).toBeNull();
        expect(document.activeElement).toBe(survivingControl);
      } else {
        expect(dialog()).toBe(opened);
        expect(outsideFocus).not.toHaveBeenCalled();
        expect(opened?.querySelector('[role="alert"]')).not.toBeNull();
        const title = tr(outcome === "lost receipt" ? "config.connectionRemovalUnconfirmed" : "config.connectionNotRemoved");
        const namedHeading = [...opened!.querySelectorAll("h2")].find(heading => heading.textContent?.trim() === title);
        expect(namedHeading).toBe(document.getElementById(opened!.getAttribute("aria-labelledby")!));
        expect(button(opened!, "config.removeConnection")).toBeUndefined();
        const close = button(opened!, "common.close")!;
        expect(document.activeElement).toBe(close);
        const target = outcome === "lost receipt" ? root.querySelector<HTMLButtonElement>('button[data-setting-id="connections.add"]')! : trigger;
        const closed = focusAt(target);
        act(() => { close.click(); });
        await closed;
        expect(dialog()).toBeNull();
        expect(document.activeElement).toBe(outcome === "lost receipt" ? root.querySelector('button[data-setting-id="connections.add"]') : trigger);
      }
    }
    if (outcome !== "lost receipt") expect(root.contains(trigger)).toBe(true);
    expect(t.calls("config.get").map(call => call.id)).toEqual(readsBefore);
    expect(t.calls("config.set").map(call => call.id)).toEqual([write.id]);
    if (outcome === "removed") {
      const published = domPublication(root, () => !root.contains(trigger));
      const restored = new Promise<void>(resolve => {
        const focused = (event: FocusEvent) => {
          if (!(event.target instanceof HTMLButtonElement) || event.target.dataset.settingId !== "connections.add") return;
          root.removeEventListener("focusin", focused);
          resolve();
        };
        root.addEventListener("focusin", focused);
      });
      t.push(hint());
      await published.promise;
      await restored;
      expect(root.contains(trigger)).toBe(false);
      expect(document.activeElement).toBe(root.querySelector('button[data-setting-id="connections.add"]'));
    }
  } finally {
    render(null, root);
    model.dispose();
    data.stop();
    root.remove();
  }
});
