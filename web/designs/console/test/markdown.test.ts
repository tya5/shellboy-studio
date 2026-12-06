import { describe, expect, it } from "vitest";
import { createRenderer } from "../system/components/Message/markdown";

const render = createRenderer();

describe("Markdown", () => {
  it("renders the common cases", () => {
    expect(render("**b** `c`")).toContain("<strong>b</strong>");
    expect(render("**b** `c`")).toContain("<code>c</code>");
    expect(render("| a |\n|---|\n| b |")).toContain("<table>");
  });
  it("model text can't inject markup", () => {
    const html = render('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
  });
  it("web and mail destinations become links, and they open safely", () => {
    expect(render("[x](javascript:alert(1))")).not.toContain("href");
    expect(render("[x](data:text/html,hi)")).not.toContain("href");
    const ok = render("[x](https://example.com)");
    expect(ok).toContain('href="https://example.com"');
    expect(ok).toContain('rel="noopener noreferrer"');
    expect(render("<mailto:docs@example.com>")).toContain('href="mailto:docs@example.com"');
  });
  it("emits no anchor for portable destinations", () => {
    const app = render('[**Open**](<shellboy-app:board?view=checks> "Board")');
    expect(app).toContain("<strong>Open</strong>");
    expect(app).not.toContain("href");
    expect(render("[<https://example.com>](shellboy-app:board)")).not.toContain("href");
    for (const source of ["shellboy-app:board", "<shellboy-app:board>", "`[Open](shellboy-app:board)`", '<a href="shellboy-app:board">Open</a>']) {
      const html = render(source);
      expect(html).toContain("shellboy-app:board");
      expect(html).not.toContain("<img");
      expect(html).not.toContain("<a ");
    }
  });
  it.each(["shellboy-app:board", "mailto:docs@example.com"])("shows formatted alt content without loading %s", (destination) => {
    const html = render(`![**Cover** <https://example.com>](${destination})`);
    expect(html).toContain("<strong>Cover</strong> https://example.com");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<a ");
  });
  it("retains ordinary web images and rejects hash images", () => {
    const source = "![**Cover**](https://example.com/cover.png)";
    const image = render(source);
    expect(image).toContain('<img src="https://example.com/cover.png" alt="Cover" loading="lazy" referrerpolicy="no-referrer">');
    expect(image).toContain('href="https://example.com/cover.png" target="_blank"');
    expect(render(source, false)).toContain('<strong>Cover</strong></a>');
    expect(render(source, false)).not.toContain('<img');
    expect(render("![Cover](http://example.com/cover.png)")).not.toContain('<img');
    for (const external of [true, false]) {
      const linked = render(`[**before ${source} after**](https://example.com/destination)`, external);
      expect(linked).toMatch(/destination[^>]*><strong>before <\/strong><\/a><a href="https:\/\/example.com\/cover.png"/);
      expect(linked).toMatch(/<\/a><a href="https:\/\/example.com\/destination"[^>]*><strong> after<\/strong><\/a>/);
      expect(render(`[${source}](https://example.com/destination)`, external)).not.toContain("destination");
    }
    const hash = render("![**Cover**](#/apps/board)");
    expect(hash).toContain("![<strong>Cover</strong>](#/apps/board)");
    expect(hash).not.toContain("<img");
  });
  it("code blocks escape their text and carry a copy button", () => {
    const html = render("```sh\necho '<b>'\n```");
    expect(html).toContain("&lt;b&gt;");
    expect(html).toContain("data-copy");
  });
});
