// @vitest-environment happy-dom
import "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { PanelTabs } from "../system/components/PanelTabs";
import { decisionsCount } from "../screens/Conversation";
type Part = { n: number; complete: boolean } | undefined;

// The Decisions tab badge is the for-you count plus the owed_by count (#546); asked_by is not an input.
async function badge(forYou: Part, owed: Part) {
  const host = document.createElement("div");
  const items = [{ id: "decisions", label: "判断", icon: "panel.reply_needed" as const, count: decisionsCount(forYou ?? { n: 0, complete: false }, owed ?? { n: 0, complete: false }) }];
  await act(async () => render(<PanelTabs placement="dock" label="Panel" items={items} selected="decisions" onSelect={() => {}} />, host));
  const text = host.querySelector('[role="tab"] .panel-tab-count')?.textContent;
  render(null, host);
  return text;
}

it("sums for-you and owed_by into one badge count", async () => {
  expect(await badge({ n: 0, complete: true }, { n: 2, complete: true })).toBe("2");
  expect(await badge({ n: 1, complete: true }, { n: 1, complete: true })).toBe("2");
  expect(await badge({ n: 0, complete: true }, { n: 0, complete: true })).toBeUndefined();
});

it("marks a partial part as a lower bound and shows no badge when both are unknown", async () => {
  expect(await badge({ n: 2, complete: false }, { n: 0, complete: true })).toBe("2+");
  expect(await badge(undefined, { n: 2, complete: true })).toBe("2+");
  expect(await badge(undefined, undefined)).toBeUndefined();
});
