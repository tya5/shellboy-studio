// @vitest-environment happy-dom
import { render } from "preact";
import { expect, it, vi } from "vitest";
import { Button } from "../system/components/Button";

it("keeps navigation a native link and actions native buttons", () => {
  const host = document.createElement("div");
  const destination = { href: "https://gateway.example.test/access?team=example" };
  const retry = vi.fn();
  try {
    render(<><Button variant="primary" {...destination}>Open team sign-in page</Button><Button variant="outline" onClick={retry}>Retry</Button></>, host);
    const link = host.querySelector("a[href]");
    expect(link?.textContent).toBe("Open team sign-in page");
    expect(link?.getAttribute("href")).toBe(destination.href);
    const button = host.querySelector("button");
    expect(button?.textContent).toBe("Retry");
    expect(button?.type).toBe("button");
    button?.click();
    expect(retry).toHaveBeenCalledOnce();
  } finally {
    render(null, host);
  }
});

it("renders continuation as one text action without a separate glyph", () => {
  const host = document.createElement("div");
  const more = vi.fn();
  try {
    render(<Button variant="list-action" onClick={more}>Show 12 more</Button>, host);
    const button = host.querySelector("button");
    expect(button?.textContent).toBe("Show 12 more");
    expect(button?.children.length).toBe(0);
    button?.click();
    expect(more).toHaveBeenCalledOnce();
  } finally {
    render(null, host);
  }
});
