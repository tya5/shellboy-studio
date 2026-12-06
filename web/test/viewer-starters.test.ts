// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { renderTextView, viewDecision } from "../../docs/guides/viewers/viewer-content.js";

const display = (kind: string, path: string, text: string) => renderTextView(viewDecision(kind, "auto", path), text, document);

it("renders Markdown headings and text without interpreting file HTML", () => {
  const markdown = display("file", "notes.md", "# Heading\n\n<img src=bad>");
  expect(markdown.querySelector("h2")?.textContent).toBe("Heading");
  expect(markdown.querySelector("p")?.textContent).toBe("<img src=bad>");
  expect(markdown.querySelector("img")).toBeNull();
  expect(display("file", "notes.txt", "<b>literal</b>").querySelector("pre")?.textContent).toBe("<b>literal</b>");
});

it("renders an inert saved diff snapshot regardless of extension", () => {
  const patch = "-before\n+<script>after</script>";
  const diff = display("diff", "changes.json", patch);
  expect(diff.querySelector("pre")?.textContent).toBe(patch);
  expect(diff.querySelector("script")).toBeNull();
});

it.each([
  ["table.csv", 'name,value\n"Ada, Jr.",<b>x</b>'],
  ["table.json", '[{"name":"Ada, Jr.","value":"<b>x</b>"}]'],
])("renders headers and inert data cells from %s", (file, contents) => {
  const table = display("table", file, contents);
  expect([...table.querySelectorAll("th")].map(cell => cell.textContent)).toEqual(["name", "value"]);
  expect([...table.querySelectorAll("td")].map(cell => cell.textContent)).toEqual(["Ada, Jr.", "<b>x</b>"]);
  expect(table.querySelector("b")).toBeNull();
});

it("refuses malformed or unsupported table files", () => {
  expect(() => display("table", "table.csv", 'name\n"unterminated')).toThrow();
  expect(() => display("table", "table.json", "{\"name\":1}")).toThrow();
  expect(() => display("table", "table.txt", "not a table")).toThrow();
});
