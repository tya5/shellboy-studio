// @vitest-environment happy-dom
// Inline Markdown images (#582) and files (#769): outside a grid a web image has the fixed inline box and a file has the media frame, so a
// row's first committed frame is its final size. The box geometry itself is asserted on the stylesheet in design-system.test.ts.
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { Markdown, MessageFileLinks } from "../system/components/Message";

type Links = NonNullable<Parameters<typeof MessageFileLinks.Provider>[0]["value"]>;
const links = (image: Links["image"]): Links => ({ render: (_href, label) => <>{label}</>, image, frame: () => null, unavailable: "Image unavailable", inertImageReason: "Local images need a local Core" });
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

it("gives a local file one frame before anything is known of it: a body for an image and a film, a bar for a sound, a foot for any file", () => {
  for (const [text, name, body] of [
    ["![Diagram](/work/a.png)", "Diagram", 1], ["![](/work/a.PNG)", "a.PNG", 1],
    ["![Plan](/work/plan.pdf)", "Plan", 0], ["![](/work/操作の紹介.mp4)", "操作の紹介.mp4", 1], ["![Voice](/work/a.mp3)", "Voice", 0],
  ] as const) {
    const { host, done } = draw(text);
    try {
      const frames = host.querySelectorAll(".media-frame");
      expect(frames.length, text).toBe(1);
      expect(frames[0]!.querySelector(".media-name")?.textContent).toBe(name);
      expect(frames[0]!.querySelectorAll(".media-body").length, text).toBe(body);
      expect(frames[0]!.querySelector("button"), "no file was found, so there is nothing to press").toBeNull();
    } finally { done(); }
  }
});

it("keeps the grid for images: another file between them has its own frame", () => {
  const { host, done } = draw("![One](/work/1.png)\n![Film](/work/film.mp4)\n![Two](/work/2.png)");
  try {
    expect(host.querySelector(".message-image-grid")).toBeNull();
    expect([...host.querySelectorAll(".media-name")].map(name => name.textContent)).toEqual(["One", "Film", "Two"]);
  } finally { done(); }
});

it("leaves a grid thumbnail's states as they were", () => {
  const { host, done } = draw("![One](/work/1.png)\n![Two](/work/2.png)", links(() => ({ key: "g", fallback: <code>/work/1.png</code> })));
  try {
    expect(host.querySelector(".message-markdown .message-image-grid")?.textContent).toContain("One");
    expect(host.querySelector(".message-markdown .message-image-box")).toBeNull();
  } finally { done(); }
});
