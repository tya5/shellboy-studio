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
  it("only web and mail links become links, and they open safely", () => {
    expect(render("[x](javascript:alert(1))")).not.toContain("href");
    expect(render("[x](data:text/html,hi)")).not.toContain("href");
    const ok = render("[x](https://example.com)");
    expect(ok).toContain('href="https://example.com"');
    expect(ok).toContain('rel="noopener noreferrer"');
  });
  it("emits no anchor for portable destinations", () => {
    const app = render('[**Open**](<#/apps/board?view=checks> "Board")');
    expect(app).toContain("<strong>Open</strong>");
    expect(app).not.toContain("href");
    expect(render("[<https://example.com>](#/apps/board)")).not.toContain("href");
    for (const source of ["#/apps/board", "<#/apps/board>", "`[Open](#/apps/board)`", '<a href="#/apps/board">Open</a>']) {
      const html = render(source);
      expect(html).toContain("#/apps/board");
      expect(html).not.toContain("<img");
      expect(html).not.toContain("<a ");
    }
  });
  it("renders a portable destination in an image as an ordinary image", () => {
    const html = render("![Cover](#/apps/board)");
    expect(html).toContain('<img src="#/apps/board" alt="Cover">');
    expect(html).not.toContain("<a ");
  });
  it("code blocks escape their text and carry a copy button", () => {
    const html = render("```sh\necho '<b>'\n```");
    expect(html).toContain("&lt;b&gt;");
    expect(html).toContain("data-copy");
  });
});
