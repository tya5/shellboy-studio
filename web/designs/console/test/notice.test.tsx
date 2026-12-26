// @vitest-environment happy-dom
import { render } from "preact";
import { expect, it } from "vitest";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";

it.each(["section", "tree"] as const)("keeps the %s lane metadata off the Notice message", lane => {
  const host = document.createElement("div");
  const treeAction = lane === "tree";
  try {
    render(<Notice tone="bad" lane={lane} treeAction={treeAction} title="Read failed"
      actions={<Button variant="retry">Retry</Button>}>Could not load more.</Notice>, host);
    const box = host.firstElementChild!;
    expect(box.hasAttribute("data-failed")).toBe(true);
    expect(box.getAttribute("role")).toBe(treeAction ? "presentation" : "alert");
    expect(box.hasAttribute("data-tree-continuation")).toBe(treeAction);
    expect(box.getAttribute("data-section-slot")).toBe(treeAction ? null : "continuation-lane");
    const text = box.querySelector(".notice-text")!;
    expect(text.getAttributeNames().sort()).toEqual(treeAction ? ["class", "role"] : ["class"]);
    expect(text.getAttribute("role")).toBe(treeAction ? "alert" : null);
    expect(text.textContent).toContain("Could not load more.");
  } finally { render(null, host); }
});
