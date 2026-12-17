// @vitest-environment happy-dom
import "@preact/signals";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { translator } from "../../../ui-core/src";
import { SavedMessageView } from "../screens/ConversationSurfaceView";
import { OverlayHost } from "../system/components/OverlayHost";

const t = translator("en");
const name = t("branches.fromHere");

function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  act(() => render(<OverlayHost><SavedMessageView t={t} phone={false} threadId="lead" nodeId="n1"
    bot={false} who="Lead" text="Saved answer" copyMessage={t("convo.copyMessage")}
    copyLabel={t("code.copy")} copiedLabel={t("code.copied")} /></OverlayHost>, host));
  return host;
}

it("desktop Branch or rewind is an icon button named for its label, not a text link", () => {
  const host = mount();
  try {
    const action = host.querySelector<HTMLAnchorElement>(`.msg-acts a[aria-label="${name}"]`);
    expect(action).not.toBeNull();
    expect(action!.classList.contains("btn-ghost")).toBe(true);
    expect(action!.classList.contains("btn-icon")).toBe(true);
    expect(action!.querySelector("svg")).not.toBeNull();
    expect(action!.textContent?.trim()).toBe("");
    expect(host.querySelector(".msg-acts a.quiet")).toBeNull();
    const copy = host.querySelector(`.msg-acts button[aria-label="${t("convo.copyMessage")}"]`)!;
    expect(action!.className).toBe(copy.className);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("its Tooltip opens on hover and on focus, and activation targets the same branch route", () => {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  const saved = { show: proto.showPopover, hide: proto.hidePopover };
  const open = new Set<Element>();
  proto.showPopover = function (this: Element) { open.add(this); };
  proto.hidePopover = function (this: Element) { open.delete(this); };
  const host = mount();
  try {
    const action = host.querySelector<HTMLAnchorElement>(`.msg-acts a[aria-label="${name}"]`)!;
    expect(action.getAttribute("href")).toBe("#/branches/lead/n1");
    const anchor = action.closest(".tooltip-anchor")!;
    const bubble = anchor.querySelector(".tooltip-bubble")!;
    expect(bubble.textContent).toBe(name);
    const isOpen = () => [...open].includes(bubble);
    const popoverOpen = () => isOpen();
    const orig = Element.prototype.matches;
    (Element.prototype as unknown as { matches: unknown }).matches = function (this: Element, selector: string) {
      if (selector === ":popover-open") return open.has(this);
      if (selector === ":focus-visible") return true;
      return orig.call(this, selector);
    };
    try {
      expect(popoverOpen()).toBe(false);
      act(() => { anchor.dispatchEvent(new Event("pointerenter", { bubbles: false })); });
      expect(isOpen()).toBe(true);
      act(() => { anchor.dispatchEvent(new Event("pointerleave")); });
      expect(isOpen()).toBe(false);
      act(() => { action.dispatchEvent(new Event("focusin", { bubbles: true })); });
      expect(isOpen()).toBe(true);
    } finally { (Element.prototype as unknown as { matches: unknown }).matches = orig; }
    let navigated = "";
    host.addEventListener("click", event => { navigated = (event.target as Element).closest("a")?.getAttribute("href") ?? ""; event.preventDefault(); });
    act(() => action.click());
    expect(navigated).toBe("#/branches/lead/n1");
  } finally {
    proto.showPopover = saved.show; proto.hidePopover = saved.hide;
    act(() => render(null, host)); host.remove();
  }
});
