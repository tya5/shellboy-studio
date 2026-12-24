// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { translator, type Translate } from "../../../ui-core/src/i18n";
import { AgentConnectionCheck, AgentConnectionFields, agentLaunchExplanation, type AgentConnectionCheckState } from "../screens/AgentConnectionSettings";
import { buttonAccessibleName } from "./fixtures/accessible-name";

const host = document.createElement("div");
afterEach(() => { act(() => { render(null, host); }); });

function button(label: string) {
  const match = [...host.querySelectorAll("button")].find((el) => buttonAccessibleName(el) === label);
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
  expect(input.value).toBe("shellboy-acp-client -- claude-agent-acp");
  choose("gemini");
  expect(input.value).toBe("shellboy-acp-client -- gemini --acp");
  choose("custom");
  expect(input.value).toBe("");
  act(() => { input.value = 'my-handler --flag "two words"'; input.dispatchEvent(new Event("input")); });
  expect(command.value).toBe('my-handler --flag "two words"');
  expect(host.querySelector("input")).toBe(input);
});

it.each(["en", "ja"] as const)("renders the distinct quota outcome after handshake invalidation (%s)", lang => {
  const translate = translator(lang);
  const unconfirmed = `test: unconfirmed reply (${lang})`;
  const t: Translate = (key, params) => key === "agentConnection.reply.uncertain" ? unconfirmed : translate(key, params);
  const state = signal<AgentConnectionCheckState>({ kind: "idle" });
  const check = vi.fn();
  const tryReply = vi.fn();
  const reply = signal<Parameters<typeof AgentConnectionCheck>[0]["reply"]>(undefined);
  const Checks = () => <AgentConnectionCheck t={t} state={state.value} reply={reply.value} onCheck={check} onTryReply={tryReply} />;
  act(() => { render(<Checks />, host); });
  expect(check).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain(t("agentConnection.tryReply"));
  const checkButton = button(t("agentConnection.check"));
  act(() => { checkButton.click(); });
  expect(check).toHaveBeenCalledOnce();
  act(() => { state.value = { kind: "checking" }; });
  expect([checkButton.getAttribute("aria-disabled"), checkButton.getAttribute("aria-busy")]).toEqual(["true", "true"]);
  act(() => { state.value = { kind: "result", launch: { kind: "ready", login: "unknown", canResume: true } }; });
  expect(host.textContent).toContain(t("agentConnection.login.unknown"));
  expect(host.textContent).toContain(t("agentConnection.resume"));
  expect(host.textContent).not.toContain("protocol version");
  expect(button(t("agentConnection.check"))).toBe(checkButton);
  expect(tryReply).not.toHaveBeenCalled();
  act(() => { button(t("agentConnection.tryReply")).click(); });
  expect(tryReply).toHaveBeenCalledOnce();
  act(() => { state.value = { kind: "idle" }; reply.value = "uncertain"; });
  expect(host.querySelector('dd[data-tone="bad"]')?.textContent).toBe(unconfirmed);
  expect(host.textContent).not.toContain(t("agentConnection.tryReply"));
  expect(tryReply).toHaveBeenCalledOnce();
});

it.each(["en", "ja"] as const)("distinguishes a missing bare adapter from a missing explicit path (%s)", lang => {
  const t = translator(lang), onTryReply = vi.fn();
  for (const [command, key] of [
    ["shellboy-acp-client", "agentConnection.launchMissingServices"],
    ["/opt/tools/shellboy-acp-client", "agentConnection.launchMissing"],
    ["C:\\tools\\shellboy-acp-client.exe", "agentConnection.launchMissing"],
  ] as const) {
    const explanation = agentLaunchExplanation(t, [command], { kind: "not_found" });
    const state: AgentConnectionCheckState = { kind: "result", launch: { kind: "cannotStart", explanation } };
    act(() => { render(<AgentConnectionCheck t={t} state={state} reply="uncertain" onCheck={() => {}} onTryReply={onTryReply} />, host); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(t(key));
    expect(host.textContent).not.toContain(t("agentConnection.tryReply"));
  }
});
