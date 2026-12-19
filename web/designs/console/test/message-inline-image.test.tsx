// @vitest-environment happy-dom
// Inline Markdown images (#582): outside a grid every image, and every state of a local image, is drawn in the fixed inline box, so a row's
// first committed frame is its final size. The box geometry itself is asserted on the stylesheet in design-system.test.ts.
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { Markdown, MessageFileLinks } from "../system/components/Message";

type Links = NonNullable<Parameters<typeof MessageFileLinks.Provider>[0]["value"]>;
const links = (image: Links["image"]): Links => ({ render: (_href, label) => <>{label}</>, image, unavailable: "Image unavailable", inertImageReason: "Local images need a local Core" });
const draw = (text: string, value?: Links) => {
  const host = document.createElement("div");
  document.body.append(host);
  act(() => render(<MessageFileLinks.Provider value={value}><Markdown text={text} copyLabel="Copy" copiedLabel="Copied" /></MessageFileLinks.Provider>, host));
  return { host, done() { act(() => render(null, host)); host.remove(); } };
};

it("draws an external inline image as an img outside the grid thumbnail, in the box the stylesheet sizes", () => {
  const { host, done } = draw("Chart: ![Build chart](https://images.example/chart.png)");
  try {
    const image = host.querySelector<HTMLImageElement>(".message-markdown img")!;
    expect(image.alt).toBe("Build chart");
    expect(image.closest(".message-image-thumb"), "an inline image is not a grid thumbnail").toBeNull();
    expect(image.parentElement?.tagName).toBe("A");
    // The load fails: the same box shows the muted alt text and no native image remains.
    act(() => { image.dispatchEvent(new Event("error")); });
    const failed = host.querySelector(".message-markdown .message-image-box");
    expect(failed?.textContent).toBe("Build chart");
    expect(host.querySelector(".message-markdown img")).toBeNull();
  } finally { done(); }
});

it("keeps every state of a local inline image in the same box: inert, pending, loaded, failed", () => {
  const states: Record<string, Links["image"]> = {
    inert: () => undefined,
    pending: () => ({ key: "a", fallback: <code>/work/a.png</code> }),
    loaded: () => ({ key: "b", href: "/markdown-image/i/e/a.png", read: { url: "/markdown-image/i/e/a.png", generation: 1 }, fallback: <code>/work/a.png</code> }),
  };
  for (const [name, image] of Object.entries(states)) {
    const { host, done } = draw("![Diagram](/work/a.png)", links(image));
    try {
      const boxes = host.querySelectorAll(".message-markdown .message-image-box");
      const img = host.querySelector(".message-markdown img");
      expect(boxes.length + (img ? 1 : 0), `${name}: exactly one box or image`).toBe(1);
      if (name === "loaded") {
        expect(img?.closest(".message-image-thumb")).toBeNull();
        // The load fails: the empty box replaces the image and shows the alt text and the fixed line.
        act(() => { img!.dispatchEvent(new Event("error")); });
        const failed = host.querySelector(".message-markdown .message-image-box");
        expect(failed, "failed: the box stays").not.toBeNull();
        expect(failed!.textContent).toContain("Diagram");
        expect(failed!.textContent).toContain("Image unavailable");
        expect(host.querySelector(".message-markdown img")).toBeNull();
      } else expect(boxes[0]!.textContent).toContain("Diagram");
    } finally { done(); }
  }
});

it("leaves a grid thumbnail's states as they were", () => {
  const { host, done } = draw("![One](/work/1.png)\n![Two](/work/2.png)", links(() => ({ key: "g", fallback: <code>/work/1.png</code> })));
  try {
    expect(host.querySelector(".message-markdown .message-image-grid")?.textContent).toContain("One");
    expect(host.querySelector(".message-markdown .message-image-box")).toBeNull();
  } finally { done(); }
});
