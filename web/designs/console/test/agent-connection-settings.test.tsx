// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { translator } from "../../../ui-core/src/i18n";
import { AgentConnectionCheck, AgentConnectionFields, type AgentConnectionCheckState } from "../screens/AgentConnectionSettings";

const host = document.createElement("div");
afterEach(() => { act(() => { render(null, host); }); });

function button(label: string) {
  const match = [...host.querySelectorAll("button")].find((el) => el.textContent === label);
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}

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
  expect(input.value).toBe("shellboy-acp-client claude-agent-acp");
  choose("gemini");
  expect(input.value).toBe("shellboy-acp-client gemini --acp");
  choose("custom");
  expect(input.value).toBe("");
  act(() => { input.value = 'my-handler --flag "two words"'; input.dispatchEvent(new Event("input")); });
  expect(command.value).toBe('my-handler --flag "two words"');
  expect(host.querySelector("input")).toBe(input);
});

it("renders check facts from supplied state and calls the quota action only on click", () => {
  const state = signal<AgentConnectionCheckState>({ kind: "idle" });
  const check = vi.fn();
  const tryReply = vi.fn();
  const Checks = () => <AgentConnectionCheck t={translator("en")} state={state.value} onCheck={check} onTryReply={tryReply} />;
  act(() => { render(<Checks />, host); });
  expect(check).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("Try a reply");
  const checkButton = button("Check connection");
  act(() => { checkButton.click(); });
  expect(check).toHaveBeenCalledOnce();
  act(() => { state.value = { kind: "checking" }; });
  expect(checkButton.disabled).toBe(true);
  act(() => { state.value = { kind: "result", launch: { kind: "ready", login: "unknown", canResume: true } }; });
  expect(host.textContent).toContain("Unknown");
  expect(host.textContent).toContain("Resume a previous conversation");
  expect(host.textContent).not.toContain("protocol version");
  expect(button("Check connection")).toBe(checkButton);
  expect(tryReply).not.toHaveBeenCalled();
  act(() => { button("Try a reply").click(); });
  expect(tryReply).toHaveBeenCalledOnce();
  act(() => { state.value = { kind: "result", launch: { kind: "ready", login: "unknown" }, reply: "uncertain" }; });
  expect(host.textContent).toContain("will not retry automatically");
  expect(tryReply).toHaveBeenCalledOnce();
});

it("shows a missing command as a check failure and does not offer a quota action", () => {
  const onCheck = vi.fn();
  const onTryReply = vi.fn();
  const state: AgentConnectionCheckState = { kind: "result", launch: { kind: "cannotStart", explanation: "shellboy-acp-client not found. Install Shellboy Services." } };
  act(() => { render(<AgentConnectionCheck t={translator("en")} state={state} onCheck={onCheck} onTryReply={onTryReply} />, host); });
  expect(host.textContent).toContain("Cannot start: shellboy-acp-client not found. Install Shellboy Services.");
  expect(host.textContent).not.toContain("Try a reply");
  act(() => { render(<AgentConnectionCheck t={translator("ja")} state={{ kind: "result", launch: { kind: "incompatible", version: 2 } }} onCheck={onCheck} onTryReply={onTryReply} />, host); });
  expect(host.textContent).toContain("プロトコルバージョン（2）");
  expect(host.textContent).not.toContain("応答を試す");
  expect(onCheck).not.toHaveBeenCalled();
  expect(onTryReply).not.toHaveBeenCalled();
});
