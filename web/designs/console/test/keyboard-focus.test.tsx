// @vitest-environment happy-dom
import { waitForCondition } from "../../../test-support/wait-for-condition.mjs";
import { render as drawFixture, type ComponentChildren } from "preact";
import { OverlayHost } from "../system/components/OverlayHost";

const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Composer } from "../system/components/Composer";
import { ListRow } from "../system/components/ListRow";
import { PanelPage } from "../system/components/PanelTabs/PanelPage";
import { StepRow } from "../system/components/StepRow";
// @ts-expect-error The CSS contract is checked against the shipped source in happy-dom.
import { readFileSync } from "node:fs";

const host = document.createElement("div");
const show = (node: Parameters<typeof render>[0]) => {
  if (!host.isConnected) document.body.append(host);
  act(() => render(node, host));
};
afterEach(() => { act(() => render(null, host)); host.remove(); });

it.each([false, true])("continues the row's Tab order (backward=%s)", async backward => {
  show(<><button id="before">Before</button><ListRow id="sample" title="Sample" onSelect={() => {}}
    actions={[{ key: "action", label: "Action", icon: "thread.rename", run() {} }]} />
    <button disabled>Disabled</button><div hidden><button>Hidden</button></div><button id="after">After</button></>);
  const row = host.querySelector<HTMLButtonElement>(".panel-list-main")!;
  row.focus();
  await act(async () => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  const item = document.querySelector<HTMLButtonElement>("[role=menuitem]")!;
  expect(document.activeElement).toBe(item);
  const tab = new KeyboardEvent("keydown", { key: "Tab", shiftKey: backward, bubbles: true, cancelable: true });
  act(() => { item.dispatchEvent(tab); });
  expect(tab.defaultPrevented).toBe(true);
  expect(document.querySelector("[role=menu]")).toBeNull();
  expect(document.activeElement).toBe(host.querySelector(backward ? "#before" : "#after"));
});

it("makes only an active panel without a tab stop focusable itself", async () => {
  const panel = () => host.querySelector<HTMLElement>("[role=tabpanel]")!;
  show(<PanelPage id="work" hidden={false}><p>Nothing to do</p><button hidden>Hidden</button></PanelPage>);
  expect(panel().getAttribute("tabindex")).toBe("0");
  panel().focus();
  expect(document.activeElement).toBe(panel());
  show(<PanelPage id="work" hidden={false}><button>Open detail</button></PanelPage>);
  await waitForCondition("temporary fallback tab stop is removed", () => !panel().hasAttribute("tabindex"));
  show(<PanelPage id="work" hidden><p>Hidden panel</p></PanelPage>);
  expect(panel().hasAttribute("tabindex")).toBe(false);
});

it("keeps the base outline for a focused collapsed Work row", () => {
  show(<div class="step-group-list"><StepRow open={false} command="Example" status={null} onToggle={() => {}}>Output</StepRow></div>);
  const summary = host.querySelector<HTMLElement>("summary")!;
  summary.focus();
  expect(document.activeElement).toBe(summary);
  expect(summary.closest("details")?.open).toBe(false);
  const base = readFileSync("designs/console/system/shared/base.css", "utf8");
  const work = readFileSync("designs/console/system/shared/work.css", "utf8");
  expect(base).toMatch(/:focus-visible\{outline:var\(--focus-stroke\) solid var\(--accent\)/);
  for (const match of work.matchAll(/\.step-group-list>\.step>summary:focus-visible\{([^}]*)\}/g)) {
    expect(match[1]).not.toMatch(/(?:^|;)\s*outline:/);
  }
});

it("keeps focus on Stop when the Turn ends without admitting another Stop", () => {
  let calls = 0;
  const draw = (running: boolean) => show(<Composer label="Draft" placeholder="" sendLabel="Send" canSend busy={false}
    stop={{ label: "Stop", disabledReason: "Nothing is running.", run: running ? () => { calls++; } : undefined }}
    onSend={async () => false} />);
  draw(true);
  const stop = host.querySelector<HTMLButtonElement>('[aria-label="Stop"]')!;
  stop.focus();
  stop.click();
  expect(calls).toBe(1);
  expect(document.activeElement).toBe(stop);
  draw(false);
  expect(host.querySelector('[aria-label="Stop"]')).toBe(stop);
  expect(document.activeElement).toBe(stop);
  expect(stop.getAttribute("aria-disabled")).toBe("true");
  const reason = document.getElementById(stop.getAttribute("aria-describedby")!);
  expect(reason?.getAttribute("role")).toBe("tooltip");
  expect(reason?.textContent).toBe("Nothing is running.");
  stop.click();
  expect(calls).toBe(1);
});
