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
const countText = (node: Element) => {
  const range = document.createRange();
  range.selectNodeContents(node);
  const text = range.getBoundingClientRect();
  const bounds = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  const fits = text.left >= bounds.left && text.right <= bounds.right && node.scrollWidth <= node.clientWidth;
  return { text: node.textContent, fits, ellipsis: style.textOverflow === "ellipsis" };
};
const noop = () => {};

// A content update is sampled immediately after Preact publishes it. The fit mode
// is a public visible outcome; no frame count is assumed for ResizeObserver.
async function fitted(tabs: Element, expected: string) {
  if (tabs.getAttribute("data-labels") === expected) return;
  await new Promise<void>((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (tabs.getAttribute("data-labels") !== expected) return;
      clearTimeout(watchdog); observer.disconnect(); resolve();
    });
    const watchdog = setTimeout(() => { observer.disconnect(); reject(Error(`Tab bar never showed ${expected} labels`)); }, 3000);
    observer.observe(tabs, { attributes: true, attributeFilter: ["data-labels"] });
  });
}

Object.assign(window, {
  badgeVariant: async (count?: PanelTabItem["count"], width = 330, placement: "dock" | "sheet" = "dock", selected = "work", expected?: string) => {
    render(<main style={{ container: "app / inline-size", padding: "16px" }}>
      <div style={{ inlineSize: `${width}px` }}><PanelTabs label="Inspector" placement={placement}
        items={items.map((item, i) => i === 0 ? { ...item, count } : i === 1 ? { ...item, count } : item)} selected={selected} onSelect={noop} /></div>
      <p>Inspector content</p>
    </main>, root);
    await document.fonts.ready;
    const tabs = root.querySelector('[role="tablist"]')!;
    const sample = () => {
      return { boxes: [box(tabs), ...Array.from(tabs.children, box), box(root.querySelector("p")!)],
        mode: tabs.getAttribute("data-labels"),
        badges: Array.from(tabs.querySelectorAll('[role="tab"]')).slice(0, 2).map(tab => {
          const visible = [...tab.querySelectorAll(".panel-tab-count")].find(node => node.getBoundingClientRect().height > 0);
          return { count: visible?.textContent ?? null, textLayout: visible && countText(visible), badge: visible && box(visible), icon: box(tab.querySelector("svg")!), tab: box(tab), labelShown: tab.querySelector('.panel-tab-label')!.getBoundingClientRect().width > 0 };
        }) };
    };
    const immediate = sample();
    if (expected) await fitted(tabs, expected);
    return { ...sample(), immediate };
  },
});
