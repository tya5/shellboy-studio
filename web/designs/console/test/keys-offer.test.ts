import { expect, it } from "vitest";
import { createRenderer } from "../system/components/Message/markdown";

const digest = "a".repeat(64);
const href = `shellboy-keys:morning-2?rev=${digest}`;
const link = `[Daily review](${href})`;
const render = createRenderer();

it("projects the last saved link once, with its plain label, without duplicating it in prose", () => {
  const offers: unknown[] = [];
  expect(render(`Here is your page.\n\n${link}\n`, false, offer => offers.push(offer))).toBe("<p>Here is your page.</p>\n");
  expect(offers).toEqual([{ slug: "morning-2", digest, label: "Daily review" }]);
});

it("renders the same link as inert text when the caller has not admitted the answer", () => {
  expect(render(link)).toBe("<p>Daily review</p>\n");
});

it.each([
  `Use ${link}`, `${link}\n\nMore text`, `> ${link}`, `- ${link}`, `\`\`\`\n${link}\n\`\`\``,
  `<div>\n${link}\n</div>`, `![Image](${href})`, `[<b>Label</b>](${href})`,
  `[**Bold**](${href})`, `[First\nsecond](${href})`, `[${"a".repeat(65)}](${href})`,
  `[<https://example.test>](${href})`, `<${href}>`,
  `[![Remote](https://example.test/p.png)](${href})`,
  `[![Local](image.png)](${href}&extra=1)`,
  `[Label](${href.replace("morning-2", "morning\\-2")})`,
  `[Label](${href.replace("morning-2", "morning%2D2")})`,
  `[Label](${href}&other=1)`, `[Label](${href}#next)`, `[Label](${href.toUpperCase()})`,
  `[Daily review][offer]\n\n[offer]: ${href}`,
])("leaves ineligible Markdown inert: %s", text => {
  const offers: unknown[] = [];
  const html = render(text, true, offer => offers.push(offer));
  expect(offers).toEqual([]);
  expect(html).not.toMatch(/<(?:a|img)\b|\bdata-studio-(?:file|local-image|app)=/i);
});

it("renders only the label text even without an offer callback", () => {
  expect(render(`[Before ![Photo](https://example.test/p.png) after](${href})`))
    .toBe("<p>Before Photo after</p>\n");
});

it("shows a link to a Home proposal as the text it is", () => {
  const text = link.replace("shellboy-keys:", "shellboy-home:");
  const offers: unknown[] = [];
  expect(render(text, false, offer => offers.push(offer))).toBe(`<p>${text}</p>\n`);
  expect(offers).toEqual([]);
});
