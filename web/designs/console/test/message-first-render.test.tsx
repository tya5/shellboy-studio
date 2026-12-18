// @vitest-environment happy-dom
// Studio 579: a saved message body has one rendering. Its first committed frame is the final Markdown, so no
// row changes size after load without the person acting (a lazily loaded renderer made every row reflow once,
// and the tail planner planned from the replaced geometry).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { Message } from "../system/components/Message";

let host: HTMLElement | undefined;
afterEach(() => { if (host) { render(null, host); host.remove(); host = undefined; } });

it("commits a saved message's Markdown on its first render and never re-renders the body afterwards", async () => {
  host = document.body.appendChild(document.createElement("div"));
  const text = "First paragraph.\n\nSecond paragraph with `code`.\n\n- one\n- two";
  act(() => render(<Message bot who="Shellboy" text={text} copyLabel="Copy" copiedLabel="Copied" />, host!));
  const body = host.querySelector(".message-markdown")!;
  expect(body.querySelectorAll("p")).toHaveLength(2);
  expect(body.querySelectorAll("li")).toHaveLength(2);
  expect(body.querySelector("code")?.textContent).toBe("code");
  expect(host.querySelector(".message-plain")).toBeNull();
  const first = body.innerHTML;
  const mutations: MutationRecord[] = [];
  const observer = new MutationObserver(records => mutations.push(...records));
  observer.observe(host, { subtree: true, childList: true, characterData: true, attributes: true });
  // act flushes effects and pending renders; the microtask flushes let any promise-driven update land.
  // Nothing may replace or restyle the committed body.
  await act(async () => { for (let i = 0; i < 32; i++) await Promise.resolve(); });
  observer.disconnect();
  expect(mutations).toEqual([]);
  expect(host.querySelector(".message-markdown")).toBe(body);
  expect(body.innerHTML).toBe(first);
});
