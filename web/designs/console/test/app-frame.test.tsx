import { countFact } from "../system/components/StableValue";
// @vitest-environment happy-dom
import { render } from "preact";
import { useReducer, useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { AppFrame, AppSidebar, AppSidebarBand, AppSidebarListStatus } from "../screens/AppFrame";
import { initialFrame, projectFrame, transitionFrame } from "../screens/app-frame-state";
import { Button } from "../system/components/Button";
import { formatRoute, parseRoute, type Route } from "../../../ui-core/src/route";
import { OverlayHost } from "../system/components/OverlayHost";
import { accessibleDescription } from "./fixtures/accessible-name";
import { ThreadItem } from "../system/components/ThreadItem";
import { useWorkSheetDialog } from "../system/components/WorkSheet";

const t = translator("en");
const row = (title: string) => <ThreadItem title={title} href="#/conversation/lead" status={undefined} statusLabel="" depth={0} current={false} sidebar />;

it("opens the phone drawer and returns focus to its opener on Close", () => {
  function Frame() {
    const [state, send] = useReducer(transitionFrame, transitionFrame(initialFrame, { type: "measure", narrow: true }));
    const shellRef = useRef<HTMLDivElement>(null);
    const opener = useRef<HTMLButtonElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const view = projectFrame(state, false, false);
    const onClose = () => send({ type: "drawer", open: false });
    const dialog = useWorkSheetDialog({ open: view.drawerOpen, onClose, getReturnFocusTarget: () => opener.current, focusOnOpen: () => closeRef.current?.focus() });
    return <AppFrame shellRef={shellRef} style={undefined}>
      <AppSidebar {...view} dialog={dialog} t={t} closeRef={closeRef} onClose={onClose}
        destinations={[{ key: "inbox", href: "#/inbox", role: "nav.inbox", label: t("view.inbox"), current: false }]}
        footer={null}>{null}</AppSidebar>
      <Button variant="outline" buttonRef={opener} onClick={() => send({ type: "drawer", open: true })}>{t("threads.open")}</Button>
    </AppFrame>;
  }
  const host = document.createElement("div"); document.body.append(host);
  const button = (name: string) => [...host.querySelectorAll("button")].find(element => (element.getAttribute("aria-label") ?? element.textContent?.trim()) === name)!;
  try {
    act(() => render(<OverlayHost><Frame /></OverlayHost>, host));
    const opener = button(t("threads.open"));
    opener.focus();
    act(() => opener.click());
    const sidebar = host.querySelector("dialog#thread-sidebar")!;
    const destinations = () => sidebar.querySelector(`nav[aria-label="${t("nav.views")}"]`);
    const drawerClose = button(t("threads.close"));
    expect(sidebar.hasAttribute("open")).toBe(true);
    expect(document.activeElement).toBe(drawerClose);
    expect(destinations()?.querySelector("a")?.getAttribute("href")).toBe("#/inbox");
    act(() => drawerClose.click());
    expect(sidebar.hasAttribute("open")).toBe(false);
    expect(document.activeElement).toBe(opener);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("selects the destination and closes the phone drawer without consuming native link gestures", async () => {
  const previousUrl = location.href;
  history.replaceState(null, "", "#/conversation");
  const host = document.body.appendChild(document.createElement("div"));
  let applyRoute: (route: Route) => void;
  const applyHash = () => applyRoute(parseRoute(location.hash));
  addEventListener("hashchange", applyHash);
  function Frame() {
    const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
    applyRoute = setRoute;
    const [state, send] = useReducer(transitionFrame, transitionFrame(initialFrame, { type: "measure", narrow: true }));
    const view = projectFrame(state, false, false);
    const closeRef = useRef<HTMLButtonElement>(null);
    const onClose = () => send({ type: "drawer", open: false });
    const dialog = useWorkSheetDialog({ open: view.drawerOpen, onClose, getReturnFocusTarget: () => null });
    return <>
      <Button variant="outline" onClick={() => send({ type: "drawer", open: true })}>{t("threads.open")}</Button>
      <AppSidebar {...view} dialog={dialog} t={t} closeRef={closeRef} onClose={onClose}
        destinations={[{ key: "settings", href: formatRoute({ view: "settings" }), role: "nav.settings", label: t("view.settings"), current: route.view === "settings" }]}
        footer={null}>{null}</AppSidebar>
      <h1>{t(`view.${route.view === "enrolled" ? "conversation" : route.view}`)}</h1>
    </>;
  }
  try {
    act(() => render(<OverlayHost><Frame /></OverlayHost>, host));
    act(() => host.querySelector("button")!.click());
    const drawer = host.querySelector<HTMLDialogElement>("dialog")!;
    const link = drawer.querySelector<HTMLAnchorElement>("nav a")!;
    expect(drawer.open).toBe(true);
    // Inspect the gesture before browser default; happy-dom does not emulate new tabs.
    for (const gesture of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      const click = new MouseEvent("click", { bubbles: true, cancelable: true, ...gesture });
      let blocked: boolean | undefined;
      const intercept = (event: Event) => { blocked = event.defaultPrevented; event.preventDefault(); };
      host.addEventListener("click", intercept, { once: true });
      act(() => { link.dispatchEvent(click); });
      expect(blocked).toBe(false);
      expect(drawer.open).toBe(true);
      expect(host.querySelector("h1")?.textContent).toBe(t("view.conversation"));
    }
    const cancelled = new MouseEvent("click", { bubbles: true, cancelable: true });
    cancelled.preventDefault();
    act(() => { link.dispatchEvent(cancelled); });
    expect(drawer.open).toBe(true);
    const changed = new Promise<void>(resolve => addEventListener("hashchange", () => resolve(), { once: true }));
    act(() => link.click());
    expect(drawer.open).toBe(false);
    await changed;
    expect(location.hash).toBe(formatRoute({ view: "settings" }));
    expect(host.querySelector("h1")?.textContent).toBe(t("view.settings"));
  } finally {
    removeEventListener("hashchange", applyHash);
    act(() => render(null, host)); host.remove();
    history.replaceState(null, "", previousUrl);
  }
});

it("renders the approved section disclosure and emits the exact fold without changing the pinned band", () => {
  const host = document.createElement("div");
  const folds: [string, boolean][] = [];
  function draw(open: boolean) {
    act(() => render(<div class="side-list">
      <AppSidebarBand label="All" count={countFact(2)} loading={false} open={open} t={t} onFold={add => folds.push(["all", add])} rows={<>{row("Lead")}{row("Other")}</>} />
      <AppSidebarBand label="Pinned" count={countFact(1)} loading={false} open t={t} onFold={add => folds.push(["pins", add])} rows={row("Other")} />
    </div>, host));
  }
  try {
    draw(true);
    const group = host.querySelector('.tgroup[data-group-heading="section"][aria-label="All"]')!;
    const pinned = host.querySelector('.tgroup[data-group-heading="section"][aria-label="Pinned"]')!;
    const name = group.querySelector(".tgroup-name")!;
    const toggle = group.querySelector<HTMLButtonElement>(".tgroup-toggle")!;
    expect(toggle.classList.contains("btn")).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-label")).toBe("All, Threads: 2");
    expect(accessibleDescription(toggle)).toBe("Collapse");
    expect(toggle.querySelector(".tgroup-chevron .i")?.getAttribute("aria-hidden")).toBe("true");
    expect(group.querySelector(".tgroup-leading,.tcheck-gap,.tgroup-name .i,.tgroup-toggle > .i,.tgroup-fold,header a")).toBeNull();
    expect([...pinned.querySelectorAll(".tgroup-toggle .i")].every(icon => icon.closest(".tgroup-chevron"))).toBe(true);
    expect(pinned.querySelector(".tgroup-toggle .tgroup-chevron")).not.toBeNull();
    expect(name.textContent).toBe("All");
    expect(toggle.firstElementChild).toBe(name);
    expect(pinned.querySelector(".tgroup-toggle")?.firstElementChild?.classList.contains("tgroup-name")).toBe(true);
    act(() => toggle.click());
    expect(folds).toEqual([["all", true]]);
    draw(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-label")).toBe("All, Threads: 2");
    expect(accessibleDescription(toggle)).toBe("Expand");
    expect(group.querySelectorAll("[data-thread-row]")).toHaveLength(0);
    expect(pinned.querySelectorAll("[data-thread-row]")).toHaveLength(1);
  } finally { act(() => render(null, host)); }
});

it("renders a busy band and skeletons from initial Index loading facts", () => {
  const host = document.createElement("div");
  try {
    act(() => render(<div class="side-list">
      <AppSidebarBand label="All" loading open t={t} onFold={() => {}} />
      <AppSidebarListStatus loading empty={false} filtered={false} t={t} />
    </div>, host));
    const toggle = host.querySelector(".tgroup .tgroup-toggle")!;
    // The group's count is being read: the group region is busy, not its toggle, which stays an ordinary disclosure.
    expect([host.querySelector(".tgroup")!.getAttribute("aria-busy"), toggle.hasAttribute("aria-busy")]).toEqual(["true", false]);
    expect(toggle.querySelector(".tgroup-name .i,.tgroup-toggle > .i")).toBeNull();
    expect(host.querySelector(".side-list .loadrows")).not.toBeNull();
  } finally { act(() => render(null, host)); }
});
