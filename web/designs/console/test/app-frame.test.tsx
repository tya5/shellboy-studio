// @vitest-environment happy-dom
import { render } from "preact";
import { useReducer, useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { AppFrame, AppSidebar, AppSidebarBand, AppSidebarListStatus } from "../screens/AppFrame";
import { initialFrame, projectFrame, transitionFrame } from "../screens/app-frame-state";
import { Button } from "../system/components/Button";
import { NavItem } from "../system/components/NavItem";
import { OverlayHost } from "../system/components/OverlayHost";
import { ThreadItem } from "../system/components/ThreadItem";
import { useWorkSheetDialog } from "../system/components/WorkSheet";

const t = translator("en");
const row = (title: string) => <ThreadItem title={title} href="#/conversation/lead" status={undefined} statusLabel="" depth={0} current={false} pending={0} sidebar />;

it("hides phone destinations during selection and restores them on Close; drawer Close returns focus", () => {
  function Frame() {
    const [state, send] = useReducer(transitionFrame, transitionFrame(initialFrame, { type: "measure", narrow: true }));
    const [selecting, select] = useState(false);
    const shellRef = useRef<HTMLDivElement>(null);
    const opener = useRef<HTMLButtonElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const view = projectFrame(state, false, selecting);
    const onClose = () => send({ type: "drawer", open: false });
    const dialog = useWorkSheetDialog({ open: view.drawerOpen, onClose, getReturnFocusTarget: () => opener.current, focusOnOpen: () => closeRef.current?.focus() });
    return <AppFrame shellRef={shellRef} style={undefined}>
      <AppSidebar {...view} dialog={dialog} t={t} closeRef={closeRef} onClose={onClose}
        destinations={<NavItem href="#/inbox" role="nav.inbox" label={t("view.inbox")} current={false} />}
        selection={<Button onClick={() => select(!selecting)}>{selecting ? t("common.close") : "Select Threads"}</Button>} footer={null}>{null}</AppSidebar>
      <Button buttonRef={opener} onClick={() => send({ type: "drawer", open: true })}>{t("threads.open")}</Button>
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
    act(() => button("Select Threads").click());
    expect(destinations()).toBeNull();
    act(() => button(t("common.close")).click());
    expect(destinations()).not.toBeNull();
    act(() => drawerClose.click());
    expect(sidebar.hasAttribute("open")).toBe(false);
    expect(document.activeElement).toBe(opener);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("renders the approved section disclosure and emits the exact fold without changing the pinned band", () => {
  const host = document.createElement("div");
  const folds: [string, boolean][] = [];
  function draw(open: boolean) {
    act(() => render(<div class="side-list">
      <AppSidebarBand label="All" count="2" loading={false} open={open} t={t} onFold={add => folds.push(["all", add])} rows={<>{row("Lead")}{row("Other")}</>} />
      <AppSidebarBand label="Pinned" count="1" loading={false} open t={t} onFold={add => folds.push(["pins", add])} rows={row("Other")} />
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
    expect(toggle.getAttribute("aria-label")).toBe("Collapse All");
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
    expect(toggle.getAttribute("aria-label")).toBe("Expand All");
    expect(group.querySelectorAll("[data-thread-row]")).toHaveLength(0);
    expect(pinned.querySelectorAll("[data-thread-row]")).toHaveLength(1);
  } finally { act(() => render(null, host)); }
});

it("renders a busy band and skeletons from initial Index loading facts", () => {
  const host = document.createElement("div");
  try {
    act(() => render(<div class="side-list">
      <AppSidebarBand label="All" count="" loading open t={t} onFold={() => {}} />
      <AppSidebarListStatus loading empty={false} filtered={false} t={t} />
    </div>, host));
    const toggle = host.querySelector(".tgroup .tgroup-toggle")!;
    expect(toggle.getAttribute("aria-busy")).toBe("true");
    expect(toggle.querySelector(".tgroup-name .i,.tgroup-toggle > .i")).toBeNull();
    expect(host.querySelector(".side-list .loadrows")).not.toBeNull();
  } finally { act(() => render(null, host)); }
});
