import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const source = await readFile(new URL("../../docs/guides/viewers/viewer.js", import.meta.url));
const { viewDecision } = await import(`data:text/javascript;base64,${source.toString("base64")}`);

describe("viewer starters", () => {
  it("selects Markdown, inert text, or supported raster for the file viewer", () => {
    expect(viewDecision("file", "auto", "Notes.MD")).toEqual({ kind: "markdown" });
    expect(viewDecision("file", "text", "picture.jpg")).toEqual({ kind: "text" });
    expect(viewDecision("file", "auto", "picture.webp")).toEqual({ kind: "image", mime: "image/webp" });
    expect(() => viewDecision("file", "image", "picture.svg")).toThrow();
  });
  it("treats a saved diff as a snapshot regardless of extension", () => {
    expect(viewDecision("diff", "auto", "changes.json")).toEqual({ kind: "diff" });
  });
  it("selects an explicit table parser or refuses an unsupported input", () => {
    expect(viewDecision("table", "auto", "results.csv")).toEqual({ kind: "csv" });
    expect(viewDecision("table", "json", "file.data")).toEqual({ kind: "json" });
    expect(() => viewDecision("table", "auto", "file.data")).toThrow();
  });
});
