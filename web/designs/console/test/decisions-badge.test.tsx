// @vitest-environment happy-dom
import "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { PanelTabs } from "../system/components/PanelTabs";
import { countFact, sumCounts, type CountFact } from "../system/components/StableValue";

// The Decisions tab badge is the for-you count plus the owed_by count (#546); asked_by is not an input.
async function badge(forYou: CountFact | undefined, owed: CountFact | undefined) {
  const host = document.createElement("div");
  const items = [{ id: "decisions", label: "判断", icon: "panel.reply_needed" as const, count: sumCounts(forYou, owed) }];
  await act(async () => render(<PanelTabs placement="dock" label="Panel" items={items} selected="decisions" onSelect={() => {}} />, host));
  const text = host.querySelector('[role="tab"] .panel-tab-count')?.textContent;
  render(null, host);
  return text;
}

it("sums for-you and owed_by into one badge count", async () => {
  expect(await badge(countFact(0), countFact(2))).toBe("2");
  expect(await badge(countFact(1), countFact(1))).toBe("2");
  expect(await badge(countFact(0), countFact(0))).toBeUndefined();
});

it("marks a partial part as a lower bound and shows no badge when both are unknown", async () => {
  expect(await badge(countFact(2, false), countFact(0))).toBe("2+");
  expect(await badge(undefined, countFact(2))).toBe("2+");
  expect(await badge(undefined, undefined)).toBeUndefined();
});
