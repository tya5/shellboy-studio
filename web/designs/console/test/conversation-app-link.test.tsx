// @vitest-environment happy-dom
import { scopeOf, screenData } from "./fixtures/screen-data";
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import type { AppLinkOwner, AppLinkResolution, AppLinkTarget, LaunchSettlement, OpenApp } from "../../../ui-core/src/apps";
import type { OwnerState } from "../../../data/src";
import { translator, type Route } from "../../../ui-core/src";
import { ConversationAppLinkBinding } from "../screens/ConversationAppLink";
import { Markdown } from "../system/components/Message";
import { createRenderer } from "../system/components/Message/markdown";

it.each(["unique", "missing", "duplicate", "refused", "expired", "owner-change", "unrelated-focus", "candidate-changed", "candidate-survives", "escaped-bang"] as const)("settles a saved Conversation app action: %s", mode => {
  const host = document.body.appendChild(document.createElement("div"));
  const view = { state: "connected", info: { protocol_version: 95, instance_id: "selected", capabilities: [] } } as const satisfies OwnerState;
  const owner: AppLinkOwner = scopeOf(view);
  const chosen = { name: "new-board", folderKey: "new-folder" };
  const other = { name: "old-board", folderKey: "old-folder" };
  let activated = false;
  let selected: AppLinkTarget | undefined;
  let settle!: (result: LaunchSettlement) => void;
  let resolve!: (result: AppLinkResolution) => void;
  const route = signal<Route>({ view: "conversation", threadId: "lead" });
  const selectedOwner = signal<OwnerState>(view);
  const model = { data: screenData({ owner: selectedOwner }), t: signal(translator("en")), selectedId: signal("lead"),
    captureAppPlacement: () => ({ holds: () => true, place: (tab: OpenApp) => { route.value = { view: "conversation", appName: tab.name, appQuery: tab.query }; } }) };
  const binding = { threadId: "lead", capture: (current: () => boolean) => current };
  const commands: Parameters<typeof ConversationAppLinkBinding>[0]["commands"] = {
    resolve(folder, _cancel, accept) {
      expect(activated).toBe(true);
      expect(folder).toBe("repo-board");
      resolve = accept;
    },
    launch(resolvedOwner, target, values, _cancel, _admit, accept) {
      expect(resolvedOwner).toBe(owner);
      expect(values).toEqual({ view: "checks" });
      selected = target;
      settle = accept;
    },
  };
  const destination = "[Open checks](shellboy-app:repo-board?view=checks)";
  const facts = { text: mode === "escaped-bang" ? `![**Cover**](shellboy-app:repo-board?view=checks) and \\!${destination}` : destination };
  try {
    act(() => render(<ConversationAppLinkBinding model={model} binding={binding} commands={commands}>
      <Markdown {...facts} copyLabel="Copy" copiedLabel="Copied" renderer={createRenderer} />
    <button>Other action</button></ConversationAppLinkBinding>, host));
    const opener = [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Open checks"))!;
    if (mode === "escaped-bang") {
      expect(host.querySelector("img")).toBeNull();
      expect(host.querySelector("strong")?.textContent).toBe("Cover");
      expect([...host.querySelectorAll("button")].map(button => button.textContent?.trim())).not.toContain("Cover");
    }
    expect(opener).toBeInstanceOf(HTMLButtonElement);
    expect(host.querySelector("a")).toBeNull();
    expect(opener.getAttribute("href")).toBeNull();
    const candidate = () => [...host.querySelectorAll("button")].find(item => item.textContent?.includes("Preferred candidate"));
    activated = true;
    act(() => opener.click());
    expect(opener.getAttribute("aria-disabled")).toBe("true");
    const heldLookup = resolve;
    act(() => opener.click());
    expect(resolve).toBe(heldLookup);
    expect(selected).toBeUndefined();
    act(() => resolve(mode === "missing" ? { kind: "missing" } : mode === "unique" || mode === "escaped-bang" ? { kind: "unique", target: chosen, owner }
      : { kind: "duplicate", owner, candidates: [
        { ...other, title: "First candidate", thread: "elsewhere" }, { ...chosen, title: "Preferred candidate", thread: "lead" },
      ] }));
    if (mode === "missing") {
      expect(host.querySelector('[role="status"]')).not.toBeNull();
      expect(selected).toBeUndefined();
      expect(route.value.view).toBe("conversation");
      return;
    }
    if (mode === "candidate-changed" || mode === "candidate-survives") {
      const focused = candidate()!;
      act(() => opener.click());
      expect(opener.getAttribute("aria-disabled")).toBe("true");
      focused.focus();
      act(() => resolve({ kind: "duplicate", owner, candidates: [
        { ...chosen, folderKey: mode === "candidate-changed" ? "moved" : chosen.folderKey, title: "Preferred candidate", thread: "lead" },
        { ...other, title: "First candidate", thread: "elsewhere" },
      ] }));
      expect(document.activeElement).toBe(mode === "candidate-changed" ? opener : focused);
      expect(selected).toBeUndefined();
      return;
    }
    if (mode !== "unique" && mode !== "escaped-bang") {
      expect(selected).toBeUndefined();
      candidate()!.focus();
      act(() => candidate()!.click());
      expect(document.activeElement).toBe(candidate());
    }
    if (mode === "owner-change" || mode === "unrelated-focus") {
      const unrelated = [...host.querySelectorAll("button")].find(node => node.textContent === "Other action")!;
      if (mode === "unrelated-focus") unrelated.focus();
      act(() => { selectedOwner.value = { ...view, info: { ...view.info, instance_id: "replacement" } }; });
      expect(candidate()).toBeUndefined();
      expect(document.activeElement).toBe(mode === "owner-change" ? opener : unrelated);
    } else if (mode === "refused" || mode === "expired") {
      act(() => settle({ kind: "refused", refusal: { message: "Typed launch refusal", expiredLink: mode === "expired" } }));
      expect(host.querySelector('[role="alert"]')).not.toBeNull();
      expect(document.activeElement).toBe(mode === "expired" ? opener : candidate());
      expect(!!candidate()).toBe(mode !== "expired");
      expect(route.value.view).toBe("conversation");
    } else {
      act(() => settle({ kind: "accepted", tab: { id: 1, name: chosen.name, title: "Board", query: "view=checks", params: { view: "checks" }, labels: ["Checks"],
        url: "/a/accepted/index.html", session: "accepted", thread: undefined, threadTitle: undefined, threadState: "unbound", errors: [], send: { kind: "idle" } } }));
      expect(route.value).toEqual({ view: "conversation", appName: chosen.name, appQuery: "view=checks" });
    }
    expect(selected).toMatchObject(chosen);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("keeps a streaming reply's app button, focus, selection and pending open while the reply grows (#749)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const view = { state: "connected", info: { protocol_version: 95, instance_id: "selected", capabilities: [] } } as const satisfies OwnerState;
  const owner: AppLinkOwner = scopeOf(view);
  const route = signal<Route>({ view: "conversation", threadId: "lead" });
  const model = { data: screenData({ owner: signal<OwnerState>(view) }), t: signal(translator("en")), selectedId: signal("lead"),
    captureAppPlacement: () => ({ holds: () => true, place: (tab: OpenApp) => { route.value = { view: "conversation", appName: tab.name, appQuery: tab.query }; } }) };
  let resolve: ((result: AppLinkResolution) => void) | undefined;
  let settle: ((result: LaunchSettlement) => void) | undefined;
  const commands: Parameters<typeof ConversationAppLinkBinding>[0]["commands"] = {
    resolve(_folder, _cancel, accept) { resolve = accept; },
    launch(_owner, _target, _values, _cancel, _admit, accept) { settle = accept; },
  };
  const binding = { threadId: "lead", capture: (current: () => boolean) => current };
  const frame = (text: string) => act(() => render(<ConversationAppLinkBinding model={model} binding={binding} commands={commands}>
    <Markdown text={text} live copyLabel="Copy" copiedLabel="Copied" renderer={createRenderer} /></ConversationAppLinkBinding>, host));
  const reply = "[Open checks](shellboy-app:repo-board?view=checks)\n\nRemaining work is";
  try {
    frame(reply);
    const opener = host.querySelector("button")!, said = host.querySelectorAll("p")[1]!.firstChild!;
    opener.focus();
    getSelection()!.selectAllChildren(said.parentNode!);
    act(() => opener.click());
    frame(`${reply} eleven items.\n\nThe release is`);
    expect(host.querySelector("button")).toBe(opener);
    expect(document.activeElement).toBe(opener);
    expect(said.isConnected).toBe(true);
    expect(getSelection()!.anchorNode).toBe(said.parentNode);
    expect(opener.getAttribute("aria-disabled")).toBe("true");
    act(() => resolve!({ kind: "unique", owner, target: { name: "board", folderKey: "folder" } }));
    frame(`${reply} eleven items.\n\nThe release is on time.`);
    act(() => settle!({ kind: "accepted", tab: { id: 1, name: "board", title: "Board", query: "view=checks", params: { view: "checks" }, labels: ["Checks"],
      url: "/a/accepted/index.html", session: "accepted", thread: undefined, threadTitle: undefined, threadState: "unbound", errors: [], send: { kind: "idle" } } }));
    expect(route.value).toEqual({ view: "conversation", appName: "board", appQuery: "view=checks" });
  } finally { act(() => render(null, host)); host.remove(); }
});
