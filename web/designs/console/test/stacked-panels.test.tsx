// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
// @ts-expect-error The CSS contract is checked against the shipped source in happy-dom.
import { readFileSync } from "node:fs";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import type { Translate } from "../../../ui-core/src/i18n";
import type { RightPanelDetail, RightPanelTab } from "../../../ui-core/src/model";
import { SidePanelBinding } from "../screens/SidePanelBinding";

it("keeps stacked panels at their own height and scrolls the sidebar (#733)", async () => {
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = readFileSync("designs/console/system/layout.css", "utf8");
  const host = document.body.appendChild(document.createElement("div"));
  const parts = ["decisions", "activity", "outputs", "thread"] as const;
  try {
    await act(async () => render(<SidePanelBinding root={{ current: null }} t={((key: string) => key) as Translate}
      tabs={["decisions", "work", "outputs", "thread"].map(id => ({ id, label: id }))} selected={"work" as RightPanelTab}
      tab={signal("work" as RightPanelTab)} detailInput={signal<RightPanelDetail | undefined>(undefined)} panelCollapsed={false}
      onSelect={() => {}} onCloseDetail={() => {}} layout={parts.map(part => part)}
      renderList={id => <p>{id}</p>} renderDetail={() => null} />, host));
    const frames = [...host.querySelectorAll(".panel-list-frame")];
    expect(frames.map(frame => frame.textContent)).toEqual(["decisions", "work", "outputs", "thread"]);
    for (const frame of frames) expect(getComputedStyle(frame).flex).toBe("0 0 auto");
    expect(getComputedStyle(host.querySelector(".inspector-region")!).overflow).toBe("auto");
  } finally { host.remove(); style.remove(); }
});
