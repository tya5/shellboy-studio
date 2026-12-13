import "@preact/signals";
import { render } from "preact";
import { PanelTabs, type PanelTabItem } from "../designs/console/system/components/PanelTabs";
import "../designs/console/system/tokens/console.css";
import "../designs/console/system/tokens/light.css";
import "../designs/console/system/components.css";
import "../designs/console/system/layout.css";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.ds = params.get("theme") === "dark" ? "console" : "light";
const root = document.getElementById("root")!;
const items: readonly PanelTabItem[] = [
  { id: "decisions", label: "Decisions", icon: "panel.reply_needed" },
  { id: "work", label: "Work", icon: "panel.work" },
  { id: "outputs", label: "Outputs", icon: "panel.information" },
  { id: "thread", label: "Thread", icon: "panel.awaiting_reply" },
];
const box = (node: Element) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height]; };
Object.assign(window, { badgeVariant: async (count?: PanelTabItem["count"], width = 330, placement: "dock" | "sheet" = "dock") => {
  render(<main style={{ container: "app / inline-size", padding: "16px" }}>
    <div style={{ inlineSize: `${width}px` }}><PanelTabs label="Inspector" placement={placement} items={items.map((item, i) => i === 0 ? { ...item, count } : item)} selected="work" onSelect={() => {}} /></div>
    <p>Inspector content</p>
  </main>, root);
  await document.fonts.ready;
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const tabs = root.querySelector('[role="tablist"]')!;
  const first = tabs.querySelector('[role="tab"]')!;
  const badges = [...first.querySelectorAll(".panel-tab-count")];
  const visible = badges.find(node => node.getBoundingClientRect().height > 0);
  const anchor = visible?.parentElement;
  return { boxes: [box(tabs), ...Array.from(tabs.children, box), box(root.querySelector("p")!)], mode: tabs.getAttribute("data-labels"),
    count: visible?.textContent ?? null, position: anchor && getComputedStyle(visible!.classList.contains("panel-tab-overlay") ? visible! : anchor).position,
    badge: visible && box(visible), icon: box(first.querySelector("svg")!), circle: visible?.getAttribute("data-single") };
} });
