// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { translator } from "../../../ui-core/src/i18n";
import { AgentConnectionFields, agentLaunchExplanation } from "../screens/AgentConnectionSettings";

const host = document.createElement("div");
afterEach(() => { act(() => { render(null, host); }); });

it("uses templates only to prefill one full command and passes edits through intact", () => {
  type Props = Parameters<typeof AgentConnectionFields>[0];
  const template = signal<Props["template"]>("");
  const command = signal("");
  const Form = () => <AgentConnectionFields t={translator("en")} template={template.value} command={command.value}
    onTemplate={(choice, prefill) => { template.value = choice; command.value = prefill; }} onCommand={(value) => { command.value = value; }} />;
  act(() => { render(<Form />, host); });
  const select = host.querySelector("select")!;
  const input = host.querySelector("input")!;
  expect(host.querySelectorAll("input")).toHaveLength(1);
  const choose = (value: string) => act(() => { select.value = value; select.dispatchEvent(new Event("change")); });
  choose("claude");
  expect(input.value).toBe("shellboy-acp-client -- claude-agent-acp");
  choose("gemini");
  expect(input.value).toBe("shellboy-acp-client -- gemini --acp");
  choose("custom");
  expect(input.value).toBe("");
  act(() => { input.value = 'my-handler --flag "two words"'; input.dispatchEvent(new Event("input")); });
  expect(command.value).toBe('my-handler --flag "two words"');
  expect(host.querySelector("input")).toBe(input);
});

it.each([
  ["shellboy-acp-client", "agentConnection.launchMissingServices"],
  ["/opt/tools/shellboy-acp-client", "agentConnection.launchMissing"],
  ["C:\\tools\\shellboy-acp-client.exe", "agentConnection.launchMissing"],
] as const)("explains a missing executable (%s)", (command, key) => {
  const t = translator("en");
  expect(agentLaunchExplanation(t, [command], { kind: "not_found" })).toBe(t(key));
});
