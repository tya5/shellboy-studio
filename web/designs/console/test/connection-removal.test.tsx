// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Prefs } from "../../../ui-core/src";
import { fixtureModel, settle } from "../../../ui-core/test/fixture";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

it.each([true, false])("unsets only the confirmed connection and honors the owner result (refused: %s)", async (refused) => {
  const name = "my.proxy";
  let removed = false;
  const { model, t, db } = await fixtureModel({ route: "settings", section: "connections", capabilities: ["config.edit"], configure(db) {
    const original = db.answer.bind(db);
    db.answer = (call) => {
      if (call.command === "config.get") {
        const side = { present: true, valid: true, content_hash: removed ? "after" : "before", values: { connections: removed ? {} : { [name]: {} } } };
        return { ok: true, result: { loaded: side, file: side } };
      }
      if (call.command === "config.set") {
        if (refused) return { ok: false, code: "config_invalid", message: "Cannot remove the default or embedding connection", details: { written: false } };
        removed = true;
        return { ok: true, result: { written: true, content_hash: "after" } };
      }
      return original(call);
    };
  } });
  const root = document.createElement("div");
  document.body.append(root);
  const dialog = () => root.querySelector('[role="alertdialog"]');
  const button = (parent: ParentNode, text: string) => [...parent.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  try {
    await act(async () => { render(<App context={{ model, designs: DESIGNS, prefs: signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } }), setPrefs: () => {}, submitToken: async () => true }} />, root); await settle(t, db); });
    const trigger = button(root, "Remove connection");
    act(() => trigger.click());
    expect(t.calls("config.set")).toHaveLength(0);
    expect(document.activeElement).toBe(button(dialog()!, "Cancel"));
    await act(async () => { button(dialog()!, "Cancel").click(); });
    expect(document.activeElement).toBe(trigger);
    expect(t.calls("config.set")).toHaveLength(0);
    act(() => trigger.click());
    const opened = dialog();
    const outsideFocus = vi.fn();
    trigger.addEventListener("focus", outsideFocus);
    await act(async () => { button(opened!, "Remove connection").click(); await settle(t, db); });
    expect(dialog()).toBe(opened);
    expect(outsideFocus).not.toHaveBeenCalled();
    expect(t.calls("config.set").map(call => call.args)).toEqual([{ expected_hash: "before", changes: [{ field: 'connections."my.proxy"' }] }]);
    if (refused) {
      expect(dialog()?.querySelector('[role="alert"]')).not.toBeNull();
      expect(dialog()?.querySelectorAll("button")).toHaveLength(1);
      const close = button(dialog()!, "Close");
      expect(document.activeElement).toBe(close);
      await act(async () => { close.click(); });
      expect(document.activeElement).toBe(trigger);
      expect(root.contains(trigger)).toBe(true);
    } else {
      expect(root.contains(trigger)).toBe(true);
      expect(opened?.contains(document.activeElement)).toBe(true);
      act(() => button(opened!, "Cancel").click());
      expect(dialog()).toBe(opened);
      const survivingControl = root.querySelector('[data-setting-id="connections.add"] a');
      expect(survivingControl).not.toBeNull();
      t.push({ t: "changed", thread_ids: [], list: false, config_changed: true });
      await act(async () => { await settle(t, db); });
      expect(root.contains(trigger)).toBe(false);
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(survivingControl);
    }
  } finally {
    render(null, root);
    model.dispose();
    root.remove();
  }
});
