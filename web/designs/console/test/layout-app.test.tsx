// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "../../../test/mounted-render";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import type { LayoutApp } from "../../../ui-core/src/layout";
import { DESIGNS } from "../../registry";
import { details, summary } from "../../../data/test/harness";
import { admitConsoleLayout } from "../layout";
import defaultLayout from "../layout/default.json";
import { createLayoutFiles } from "../../../app/layout-files";
import { ArrangementRecord } from "../../../ui-core/src/arrangement-record";
import { oneColumn } from "../../../ui-core/src/arrangement";
import { App } from "../screens/App";
import { EmbeddedAppHost } from "../screens/LayoutApp";

const spec: LayoutApp = { part: "app", name: "usage-monitor", threadId: "lead", height: "compact", params: {period: "week"} };
const url = `/a/${"a".repeat(32)}/index.html`;

it.each(["lead", "other"])("mounts only the accepted App in its exact Thread (%s)", async returnedThread => {
  const {model, data, t} = await fixtureModel({ownerResponds: call => !call.command.startsWith("apps.")});
  const prefs = signal<Prefs>({design: "console", theme: "console", lang: "en", weights: {cached: 0.1, output: 5}});
  const context: DesignContext = {model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false};
  const host = document.body.appendChild(document.createElement("div"));
  const request = t.request("apps.open", call => (call.args as {embedded_thread?: string}).embedded_thread === spec.threadId);
  try {
    act(() => render(<EmbeddedAppHost context={context} launch={spec} slot={spec.height}/>, host));
    const call = await request;
    expect(call.args).toMatchObject({ name: spec.name, params: spec.params });
    expect(host.querySelector('iframe')).toBeNull();
    const presented = domPublication(host, () => returnedThread === "lead"
      ? !!host.querySelector('iframe[title="Usage monitor"]') : host.textContent!.includes(model.t.value("layout.appUnavailable")));
    try {
      act(() => t.ok(call.id, {name: spec.name, title: "Usage monitor", thread: returnedThread, url, params: spec.params, page: false}));
      await presented.promise;
    } finally { presented.dispose(); }
    const frame = host.querySelector('iframe[title="Usage monitor"]');
    if (returnedThread === "lead") {
      expect(frame?.getAttribute("src")).toBe(url);
      expect(frame?.getAttribute("sandbox")).not.toContain("allow-same-origin");
      // A layout slot launches its App again by itself with the next connection (Studio issue 743 keeps this).
      const again = t.request("apps.open", call => (call.args as {embedded_thread?: string}).embedded_thread === spec.threadId);
      act(() => t.push({t: "hello", enrolled_owner: null, bridge_version: "test", owner: {state: "connected", info: {instance_id: "successor", protocol_version: 5, capabilities: []}}}));
      expect(host.querySelector("iframe")).toBeNull();
      expect((await again).args).toMatchObject({ name: spec.name, params: spec.params });
    } else {
      expect(frame).toBeNull();
      expect(host.textContent).toContain(model.t.value("layout.appUnavailable"));
    }
  } finally {
    act(() => render(null, host)); host.remove(); model.dispose(); data.stop();
  }
});

it("retires exactly the removed slot, including its late replacement, while another frame stays usable", async () => {
  const {model, data, t} = await fixtureModel({ownerResponds: call => !call.command.startsWith("apps.")});
  const prefs = signal<Prefs>({design: "console", theme: "console", lang: "en", weights: {cached: 0.1, output: 5}});
  const context: DesignContext = {model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false};
  const other = {...spec, name: "other-app"};
  const replacement = {...spec, name: "late-app"};
  const host = document.body.appendChild(document.createElement("div"));
  const present = (first?: LayoutApp) => act(() => render(<>
    {first && <EmbeddedAppHost key="first" context={context} launch={first} slot={first.height} />}
    <EmbeddedAppHost key="other" context={context} launch={other} slot={other.height} />
  </>, host));
  const callFor = (command: string, name: string) => t.request(command, call => (call.args as {name?: string})?.name === name);
  const sessionUrl = (letter: string) => `/a/${letter.repeat(32)}/index.html`;
  const response = (app: LayoutApp, letter: string) => ({name: app.name, title: app.name, thread: app.threadId, url: sessionUrl(letter), params: app.params, page: false});
  const visible = (name: string) => host.querySelector<HTMLIFrameElement>(`iframe[title="${name}"]`);
  try {
    const opening = callFor("apps.open", spec.name), sibling = callFor("apps.open", other.name);
    present(spec);
    const [one, two] = await Promise.all([opening, sibling]);
    const admitted = domPublication(host, () => !!visible(spec.name) && !!visible(other.name));
    try {
      act(() => { t.ok(one.id, response(spec, "a")); t.ok(two.id, response(other, "b")); });
      await admitted.promise;
    } finally { admitted.dispose(); }
    const retire = callFor("apps.embedded.retire", spec.name), late = callFor("apps.open", replacement.name);
    present(replacement);
    const retired = await retire;
    expect(retired.args).toEqual({name: spec.name, thread: "lead", session: "a".repeat(32)});
    t.ok(retired.id, {});
    const lateOpen = await late;
    const discard = callFor("apps.embedded.retire", replacement.name);
    present();
    t.ok(lateOpen.id, response(replacement, "c"));
    const lateRetired = await discard;
    expect(lateRetired.args).toEqual({name: replacement.name, thread: "lead", session: "c".repeat(32)});
    t.ok(lateRetired.id, {});
    expect(visible(replacement.name)).toBeNull();
    const frame = visible(other.name)!;
    const dispatch = callFor("apps.call", other.name);
    window.dispatchEvent(new MessageEvent("message", {origin: "null", source: frame.contentWindow, data: {shellboy: true, type: "call", id: 7, op: "app.info"}}));
    const relayed = await dispatch;
    expect(relayed.args).toMatchObject({op: "app.info", embedded_session: "b".repeat(32)});
    t.ok(relayed.id, {ok: true, result: {}});
  } finally {
    act(() => render(null, host)); host.remove(); model.dispose(); data.stop();
  }
});

it.each(["single", "split", "sheet"] as const)("keeps the inspector App and its screen subscription across %s selection", async mode => {
  const split = mode === "split";
  const title = "Usage monitor";
  let saved: string | null = null;
  const arrangementRecord = new ArrangementRecord(() => ({getItem: () => saved, setItem: (_, value) => { saved = value; }, removeItem: () => { saved = null; }}));
  arrangementRecord.write("/temp/owner-a", oneColumn(["lead", "spare"], "lead"));
  const idOf = (args: unknown) => (args as {thread_id?: string})?.thread_id;
  const lead = details("lead", { title: "Attendance" });
  const {model, data, t} = await fixtureModel({ route: "conversation", threadId: "lead", arrangementRecord,
    ownerResponds: call => call.command !== "apps.open" && !(call.command === "thread.get" && ["lead", "other"].includes(idOf(call.args) ?? "")), configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => call.command === "apps.availability" ? {ok: true, result: {installed: true}} : answer(call);
      db.threads = { lead: summary("lead", { title: "Attendance" }), other: summary("other", { title: "Lunch order" }), spare: summary("spare", {title: "Venue"}) };
      db.details = { lead, other: details("other", { title: "Lunch order" }), spare: details("spare") };
    } });
  const host = document.body.appendChild(document.createElement("div"));
  const style = mode === "sheet" ? document.head.appendChild(document.createElement("style")) : undefined;
  if (style) {
    host.dataset.inspectorSheetFixture = "";
    style.textContent = "[data-inspector-sheet-fixture] .shell { --thread-sidebar-mode: drawer; }";
  }
  const prefs = signal<Prefs>({design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: {cached: 0.1, output: 5}});
  const updatePrefs: DesignContext["updatePrefs"] = change => { prefs.value = {...prefs.value, ...change(prefs.value)}; };
  const layoutFiles = createLayoutFiles(undefined, layoutFile => updatePrefs(() => ({layoutFile})), admitConsoleLayout);
  const context: DesignContext = {model, prefs, designs: DESIGNS, updatePrefs, layoutFiles, submitToken: async () => false};
  const revision = "a".repeat(64);
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async input => input === "/layout-files/work"
    ? Response.json({...defaultLayout, regions: {...defaultLayout.regions, rightSidebar: [spec, ...defaultLayout.regions.rightSidebar]}}, {headers: {etag: `"${revision}"`}})
    : Response.json({}));
  const frame = () => host.querySelector<HTMLIFrameElement>(`iframe[title="${title}"]`);
  const pane = (id: string) => host.querySelector<HTMLElement>(`[data-conversation-thread="${id}"]`);
  const composer = (id: string) => pane(id)?.querySelector("[data-conversation-composer]");
  const when = async (visible: () => boolean, action?: () => void) => {
    const publication = domPublication(host, visible);
    try { if (action) act(action); await publication.promise; } finally { publication.dispose(); }
  };
  let channel: MessageChannel | undefined;
  try {
    await layoutFiles.select("work", revision);
    model.setConversationSize({width: 1100, height: 700});
    const firstRead = t.calls("thread.get").find(call => idOf(call.args) === "lead")!;
    const request = t.request("apps.open", call => (call.args as {name?: string})?.name === spec.name);
    const words = model.t.value;
    await when(() => !!pane("lead")?.querySelector(`[aria-label="${words("convo.loading")}"]`), () => render(<App context={context} />, host));
    const call = await request;
    await when(() => !!frame(), () => t.ok(call.id, {name: spec.name, title, thread: spec.threadId, url, params: spec.params, page: false}));
    const mounted = frame()!;
    const appWindow = mounted.contentWindow!;
    channel = new MessageChannel();
    const nextScreen = (id: string, state = "ready") => new Promise<void>(resolve => {
      channel!.port1.onmessage = event => {
        channel!.port1.postMessage("ack");
        if (event.data?.state === state && event.data.thread_id === id) resolve();
      };
    });
    const initial = nextScreen("lead", "opening");
    act(() => { window.dispatchEvent(new MessageEvent("message", {origin: "null", source: appWindow,
      data: {shellboy: true, type: "screen"}, ports: [channel!.port2]})); });
    await initial;
    const sameFrame = () => {
      expect(frame()).toBe(mounted);
      expect(frame()?.contentWindow).toBe(appWindow);
    };
    const ready = nextScreen("lead");
    await when(() => !!composer("lead"), () => t.ok(firstRead.id, lead));
    sameFrame();
    await ready;
    if (mode === "sheet") {
      const opener = [...host.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === words("panel.expand"))!;
      const dialog = () => host.querySelector<HTMLDialogElement>("dialog[open]");
      await when(() => !!dialog(), () => opener.click());
      sameFrame();
      await when(() => !dialog(), () => { dialog()!.dispatchEvent(new Event("cancel", { cancelable: true })); });
      expect(document.activeElement).toBe(opener);
      sameFrame();
      await when(() => !!dialog(), () => opener.click());
      sameFrame();
    }
    const otherRead = () => t.request("thread.get", call => (call.args as {thread_id?: string})?.thread_id === "other");
    const openingScreen = nextScreen("other", "opening");
    const requestOther = otherRead();
    await when(() => !!pane("other")?.querySelector(`[aria-label="${words("convo.loading")}"]`), () => {
      if (split) expect(model.conversationTabAct({kind: "right", id: "other"})).toBe(true);
      else expect(model.conversationTabAct({kind: "place", id: "other"})).toBe(true);
    });
    sameFrame();
    await openingScreen;
    if (mode === "sheet") expect(host.querySelector("dialog[open]")).toBeNull();
    const read = await requestOther;
    const refused = nextScreen("other", "unavailable");
    await when(() => pane("other")?.textContent?.includes(words("convo.openFailed")) === true, () =>
      t.ownerError(read.id, "invalid_state", "Cannot open the lunch order"));
    sameFrame();
    await refused;
    const admitted = nextScreen("other");
    const retry = otherRead();
    act(() => { [...pane("other")!.querySelectorAll("button")].find(button => button.textContent === words("action.retry"))!.click(); });
    const retried = await retry;
    await when(() => !!composer("other"), () => t.ok(retried.id, details("other", { title: "Lunch order" })));
    sameFrame();
    await admitted;
    if (split) {
      const focused = nextScreen("lead");
      await when(() => !!pane("lead")?.querySelector('[data-current-strip="true"]'), () => {
        pane("lead")!.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true}));
      });
      sameFrame();
      await focused;
    }
    const deletedId = split ? "lead" : "other";
    const deleted = nextScreen(deletedId, "unavailable");
    await when(() => pane(deletedId)?.textContent?.includes(words("convo.deletedTab")) === true, () => model.onThreadSetDeleted([deletedId]));
    sameFrame();
    await deleted;
  } finally {
    channel?.port1.close(); channel?.port2.close();
    fetch.mockRestore(); style?.remove();
    act(() => render(null, host)); host.remove(); model.dispose(); data.stop();
  }
});
