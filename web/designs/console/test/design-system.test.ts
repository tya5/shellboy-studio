import { describe, expect, it } from "vitest";
// @ts-expect-error Node builtins are intentionally used for source and directory inspection in this Node test.
import { existsSync, readFileSync, readdirSync } from "node:fs";

const screenSources = import.meta.glob("../screens/**/*.tsx", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
const productionSources = import.meta.glob("../**/*.{ts,tsx}", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
const systemSources = {
  ...import.meta.glob("../system/*.{css,html,js,mjs,ts,tsx}", { eager: true, query: "?raw", import: "default" }),
  ...import.meta.glob("../system/**/*.{css,html,js,mjs,ts,tsx}", { eager: true, query: "?raw", import: "default" }),
} as Record<string, string>;
const componentStyleFiles = import.meta.glob("../system/components/*/style.css", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
const sharedStyleFiles = import.meta.glob("../system/shared/*.css", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
for (const path of Object.keys(systemSources).filter((path) => path.endsWith(".css"))) {
  // Vitest's CSS module transform returns an empty export for ?raw.
  systemSources[path] = readFileSync(new URL(path, import.meta.url), "utf8");
}
for (const styles of [componentStyleFiles, sharedStyleFiles]) {
  for (const path of Object.keys(styles)) styles[path] = readFileSync(new URL(path, import.meta.url), "utf8");
}
const componentsUrl = new URL("../system/components/", import.meta.url);
const componentEntries: { name: string; isDirectory: () => boolean }[] = readdirSync(componentsUrl, { withFileTypes: true });
const componentDirs = componentEntries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
function inlineStyleBodies(source: string): string[] {
  const bodies: string[] = [];
  const attribute = /\bstyle\s*=\s*/g;
  for (let match; (match = attribute.exec(source));) {
    const start = attribute.lastIndex;
    if (source[start] === "{") {
      let depth = 0;
      let quote = "";
      for (let i = start; i < source.length; i++) {
        const c = source[i]!;
        if (quote) {
          if (c === "\\") i++;
          else if (c === quote) quote = "";
        } else if (c === "\"" || c === "'" || c === "`") quote = c;
        else if (c === "{") depth++;
        else if (c === "}" && --depth === 0) {
          bodies.push(source.slice(start, i + 1));
          break;
        }
      }
    } else if (source[start] === "\"" || source[start] === "'") {
      const quote = source[start]!;
      const end = source.indexOf(quote, start + 1);
      if (end >= 0) bodies.push(source.slice(start + 1, end));
    }
  }
  return bodies;
}

const rawColor = /#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\s*\(/i;
const inlineUnitOrColor = /\b\d+(?:\.\d+)?\s*px\b|\$\{\s*\d+(?:\.\d+)?\s*\}\s*px\b|#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\s*\(/i;


function containsWholeToken(source: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9_-])${escaped}($|[^A-Za-z0-9_-])`).test(source);
}

function declaredClasses(css: string): string[] {
  const classes: string[] = [];
  for (const match of css.matchAll(/([^{}]+)\{/g)) {
    const selector = match[1]!.trim();
    if (selector.startsWith("@")) continue;
    for (const part of selector.split(",")) {
      for (const match of part.matchAll(/\.([_a-zA-Z][\w-]*)/g)) classes.push(match[1]!);
    }
  }
  return classes;
}

describe("design-system source boundaries", () => {
  it("screens have no inline style values containing px or raw colors", () => {
    const violations = Object.entries(screenSources).flatMap(([path, source]) =>
      inlineStyleBodies(source).filter((body) => inlineUnitOrColor.test(body)).map(() => path));
    expect(violations).toEqual([]);
  });

  it("draws every sidebar Thread list through the one owner list, never a Section card (Studio issue 654)", () => {
    // Sidebar composition and the owners' adapters supply data; OwnerThreadList alone writes bands and rows.
    const composition = Object.entries(productionSources).filter(([path]) => /^\.\.\/(layout\/sidebar[^/]*|screens\/(Awaiting|OwnerSwitch|App))\.tsx$/.test(path));
    expect(composition.length).toBeGreaterThan(0);
    const imports = (source: string) => [...source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"([^"]+)"/g)]
      .flatMap(([, names, from]) => names!.split(",").map(name => `${name.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]} from ${from}`));
    const forbidden = /^(Section|AppSidebarBand|AppSidebarOccurrence|ThreadItem|SidebarOccurrenceNode) from |from [^ ]*\/section\/Section$/;
    expect(composition.flatMap(([path, source]) => imports(source).filter(entry => forbidden.test(entry)).map(entry => `${path}: ${entry}`))).toEqual([]);
  });

  it("writes byte sizes only through the shared size", () => {
    // No byte arithmetic in the design outside StableValue's ByteSizeValue (Studio issue 658).
    const violations = Object.entries(productionSources).filter(([path, source]) =>
      !path.startsWith("./") && !path.startsWith("../system/components/StableValue/") && /\b1024\b/.test(source)).map(([path]) => path);
    expect(violations).toEqual([]);
  });

  it("system source outside tokens has no raw colors", () => {
    const violations = Object.entries(systemSources).filter(([path, source]) => {
      const rel = path.replace("../system/", "").split("/");
      return rel[0] !== "tokens" && rel[0] !== "tokens.json" && rawColor.test(source);
    }).map(([path]) => path);
    expect(violations).toEqual([]);
  });

  it("documents the colocated stylesheet for every styled component", () => {
    const missing = Object.keys(componentStyleFiles).flatMap((path) => {
      const component = path.match(/\/components\/([^/]+)\/style\.css$/)?.[1];
      if (!component) return [path];
      const readme = new URL(`../system/components/${component}/README.md`, import.meta.url);
      return existsSync(readme) && readFileSync(readme, "utf8").includes("Styles: style.css in this directory") ? [] : [component];
    });
    expect(missing).toEqual([]);
  });

  it("every component directory has a README and exports from its own entry", () => {
    const missing = componentDirs.filter((name) =>
      !existsSync(new URL(`../system/components/${name}/README.md`, import.meta.url)) ||
      !/^export\s+(?:function|const|class|\{)/m.test(systemSources[`../system/components/${name}/index.tsx`] ?? ""));
    expect(missing).toEqual([]);
  });
});

describe("structural component CSS ownership", () => {
  it("checks whole-file tokens, including comments and classes anywhere in source", () => {
    expect(containsWholeToken('// class from a comment: .button-owner', "button-owner")).toBe(true);
    expect(containsWholeToken('const className = computedClass; class={className}', "computedClass")).toBe(true);
    expect(containsWholeToken('const longer = "select-row-tagged";', "select-row-tag")).toBe(false);
  });

  it("defines each component class in its owner file and only uses it there", () => {
    const legacyEntry = readFileSync(new URL("../system/components.css", import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "").replace(/@import\s+["'][^"']+["']\s*;/g, "").trim();
    expect(legacyEntry.length).toBe(0);

    const owners = new Map<string, Set<string>>();
    const sharedClasses = new Set<string>();
    for (const [path, css] of Object.entries({ ...componentStyleFiles, ...sharedStyleFiles })) {
      const component = path.match(/\/components\/([^/]+)\/style\.css$/)?.[1];
      for (const name of declaredClasses(css)) {
        if (!component) {
          sharedClasses.add(name);
          continue;
        }
        const definedBy = owners.get(name) ?? new Set<string>();
        definedBy.add(component);
        owners.set(name, definedBy);
      }
    }
    const duplicateOwners = [...owners.entries()].filter(([name, definitions]) => !sharedClasses.has(name) && definitions.size > 1).map(([name]) => name);
    const testDirectory = new URL("./", import.meta.url).pathname;
    const sources = Object.entries(productionSources).filter(([path]) => !new URL(path, import.meta.url).pathname.startsWith(testDirectory));
    const borrowed = [...owners.entries()].flatMap(([name, definitions]) => {
      if (sharedClasses.has(name)) return [];
      return sources.flatMap(([path, source]) => {
        const component = path.match(/\/system\/components\/([^/]+)\//)?.[1];
        if (component && definitions.has(component)) return [];
        return containsWholeToken(source, name) ? [`${[...definitions].join(",")}:${name} -> ${path}`] : [];
      });
    });
    expect(duplicateOwners).toEqual([]);
    expect(borrowed).toEqual([]);
  });
});


describe("shell footer toggles", () => {
  it("keeps edge-aligned icon columns and fixed 36px footer rows", () => {
    const layout = systemSources["../system/layout.css"] ?? "";
    const footer = componentStyleFiles["../system/components/ShellToggle/style.css"] ?? "";
    const rail = componentStyleFiles["../system/components/PanelTabs/style.css"] ?? "";
    expect(layout).toContain("grid-template-columns:var(--size-shell-rail) minmax(0,1fr)");
    expect(layout).toContain(".details.details-collapsed{width:var(--size-shell-rail)");
    const { layout: { tokens } } = JSON.parse(readFileSync(new URL("../system/tokens.json", import.meta.url), "utf8"));
    expect(Object.fromEntries(tokens.map(({ name, value }: { name: string; value: number }) => [name, value]))).toMatchObject({ "size-shell-column": 50, "size-shell-rail": 51 });
    const collapsedNavRule = ".nav-collapsed .nav{padding-inline:0}";
    const collapsedItemRule = ".nav-collapsed .nav-item{box-sizing:border-box;width:var(--size-shell-column);justify-content:center;padding-inline:0}";
    expect(layout.match(/\.nav-collapsed \.nav\{/g)).toHaveLength(1);
    expect(layout.match(/\.nav-collapsed \.nav-item\{/g)).toHaveLength(1);
    expect(layout.indexOf(collapsedNavRule)).toBeGreaterThan(layout.indexOf("@container app (min-width:900px){"));
    expect(layout.indexOf(collapsedItemRule)).toBeGreaterThan(layout.indexOf("@container app (min-width:900px){"));
    // #544: one bottom band; the right panel has no footer row and the band reserves the right toggle column.
    expect(layout).not.toContain(".details>.shell-footer-right");
    expect(layout).toContain(".side-body{flex:1;min-height:0;display:flex;flex-direction:column;border-right:1px solid var(--line)}");
    expect(layout).toContain("min-block-size:var(--size-shell-footer)");
    expect(footer).toContain(".shell-toggle-slot{flex:none;align-self:stretch;display:flex;width:var(--size-shell-column)}");
    expect(layout).not.toContain("margin-bottom:var(--space-16)}");
    expect(footer).not.toContain("transform-origin");
    expect(layout).toContain(".side-middle{flex:1;min-height:0;overflow:auto");
    expect(footer).toContain("height:var(--size-shell-footer)");
    expect(footer).toContain(".shell-footer-left{justify-content:flex-start}");
    expect(footer).toContain(".shell-footer .shell-toggle{width:var(--size-shell-column);height:var(--size-shell-footer)}");
    expect(rail).toContain(".panel-tab-count { display:grid; place-items:center;");
    expect(rail).toContain("border-radius:calc(var(--size-icon-small) / 2); background:var(--wait); color:var(--on-wait)");
    expect(rail).toContain('[data-labels="icons"] .panel-tab-label');
    expect(rail).toContain(".panel-tabs-rail .panel-tab-count { position:absolute; inset-block-start:var(--space-2); inset-inline-end:var(--space-2); }");
    expect(rail).not.toContain(".panel-tabs-rail .panel-tab-count { background:");
  });
});

describe("approved list section and status rules", () => {
  it("keeps the reusable section band and trailing action column in ThreadGroup", () => {
    const css = componentStyleFiles["../system/components/ThreadGroup/style.css"] ?? "";
    expect(css).toMatch(/\.tgroup\[data-group-heading="section"\]>header\{[^}]*position:sticky;[^}]*background:var\(--inset\)/);
    expect(css).not.toMatch(/\.tgroup\[data-group-heading="section"\]>header\{[^}]*padding/);
    expect(css).not.toMatch(/\.tgroup-chevron[^}]*width:var\(--size-(?:row-action-touch|touch)\)/);
    expect(css).not.toMatch(/margin-inline:|width:calc\(/);
    expect(css).toContain("text-overflow:ellipsis;white-space:nowrap");
    const source = systemSources["../system/components/ThreadGroup/index.tsx"] ?? "";
    expect(source).toContain('data-group-heading={fold ? "section" : undefined}');
    expect(source).toContain('class="tgroup-toggle"');
    expect(source).toContain("onSelect(e.currentTarget.checked)");
    expect(source).not.toContain("labelContent");
    expect(source).toContain("aria-busy={countLoading || undefined}");
    const select = componentStyleFiles["../system/components/SelectRow/style.css"] ?? "";
    expect(select).toContain(".srow-status{flex:none;display:inline-grid;place-items:center;width:var(--size-icon)}");
    const app = screenSources["../screens/App.tsx"] ?? "";
    expect(app).toContain("ThreadMovePicker");
    expect(app).toContain("ThreadTagEditor");
    expect(app).toContain('leading={<Icon role="thread.search" size="small" />}');
    expect(source).toContain('class="tgroup-chevron"');
  });

  it("keeps full-width rows, urgency chips, and equal-diameter semantic status shapes", () => {
    const row = componentStyleFiles["../system/components/ThreadItem/style.css"] ?? "";
    expect(row).toContain("width:100%");
    expect(row).not.toMatch(/margin-inline:|width:calc\(/);
    expect(row).toContain("border-radius:0");
    const selectSource = systemSources["../system/components/SelectRow/index.tsx"] ?? "";
    expect(selectSource).toContain("<div class=\"srow-title\"><a id={linkId} href={href}>{title}</a>{moveAction}</div>");
    const select = componentStyleFiles["../system/components/SelectRow/style.css"] ?? "";
    expect(select).toContain("width:100%");
    // The checkbox fills the band's leading column, so a top-level row has no leading inset.
    expect(select).toContain("padding:0 var(--space-row-inset) 0 0");
    expect(select).not.toMatch(/margin-inline:|width:calc\(/);
    const chip = componentStyleFiles["../system/components/ChildrenChip/style.css"] ?? "";
    expect(chip).toContain("height:var(--size-chip-height)");
    expect(chip).toContain("inline-size:var(--size-icon-small);block-size:var(--size-icon-small)");
    const tokens = JSON.parse(readFileSync(new URL("../system/tokens.json", import.meta.url), "utf8")) as { layout: { tokens: { name: string; value: string }[] } };
    expect(Object.fromEntries(tokens.layout.tokens.map(token => [token.name, token.value]))).toMatchObject({
      "size-chip-height": 20, "size-chip-icon": 10, "size-chip-text": 11, "space-chip-inline": 7, "size-row-action": 24,
    });
    const icon = systemSources["../system/components/Icon/index.tsx"] ?? "";
    expect(icon).toContain('"status.idle": "circle"');
    expect(icon).toContain('"status.waiting": "circleWait"');
    expect(icon).toContain('"status.error": "circleAlert"');
    expect(icon).toContain('circle: [2, () => <circle cx="12" cy="12" r="10" />');
    expect(icon).toContain('circleCheck: [2, () => <><circle cx="12" cy="12" r="10" />');
    const mark = sharedStyleFiles["../system/shared/status.css"] ?? "";
    expect(mark).not.toMatch(/\.st\.run \.i\{[^}]*transform:scale/);
    expect(mark).toContain(".st.idle .i{width:var(--size-icon-small);height:var(--size-icon-small)}");
    expect(mark).toContain(".st.halt .dot{background:var(--muted);border-radius:2px");
  });
});

describe("solid status foreground contrast", () => {
  it("does not put normal foreground text on a solid status fill in a component or shared rule", () => {
    for (const [path, source] of Object.entries({ ...componentStyleFiles, ...sharedStyleFiles })) {
      for (const rule of source.matchAll(/[^{}]+\{([^{}]+)\}/g)) {
        if (/background:\s*var\(--(?:accent|wait|bad|ok)\)/.test(rule[1]!)) {
          expect(rule[1], path).not.toMatch(/color:\s*var\(--fg\)/);
        }
      }
    }
  });
});

it("makes both ConversationRow rows size-touch under coarse pointers with a size-touch hit area on row buttons (#548)", () => {
  const css = readFileSync(new URL("../system/components/ConversationRow/style.css", import.meta.url), "utf8").split(/\r?\n/).join("");
  const block = css.match(/@media \(any-pointer:coarse\)\{(.*?)\n?\}(?=\/\*|$)/)?.[1] ?? "";
  expect(block).toMatch(/\.conversation-line\{height:var\(--size-touch\);min-height:var\(--size-touch\);max-height:var\(--size-touch\)\}/);
  expect(block).toMatch(/\.conversation-line \.btn\{[^}]*flex:none;min-width:var\(--size-touch\)\}/);
  expect(block).toMatch(/\.conversation-line \.btn::after\{[^}]*inset:calc\(\(var\(--size-control\) - var\(--size-touch\)\) \/ 2\) 0\}/);
  expect(block).toMatch(/\.conversation-line \.btn-icon\{width:var\(--size-touch\)\}/);
});

it("makes Menu items size-touch under coarse pointers, owned by Menu style.css and nowhere else (#559)", () => {
  const menu = "../system/components/Menu/style.css";
  expect(systemSources[menu]).toContain("@media (any-pointer:coarse){.menu-item:is(button,a){min-height:var(--size-touch)}}");
  const owners = Object.entries(systemSources).filter(([path, source]) => path.endsWith(".css") && /\.menu-item[^{}]*\{[^{}]*--size-touch/.test(source)).map(([path]) => path);
  expect(owners).toEqual([menu]);
});

it("keeps the shell layout bounds in step with the docking breakpoint written in layout.css", async () => {
  const { DOCK_MIN_APP_WIDTH } = await import("../system/layout");
  expect(systemSources["../system/layout.css"]).toContain(`@container app (width < ${DOCK_MIN_APP_WIDTH}px)`);
});

it("gives a Metric value's note its own row-wide, end-aligned line so the label never narrows for it (#580)", () => {
  const css = systemSources["../system/section/list-section.css"] ?? "";
  const rules = new Map(css.split(/\r?\n/).map(line => line.match(/^([^{@/]+)\{(.*)\}$/)).filter(m => m !== null).map(m => [m[1]!, m[2]!]));
  expect(rules.get('.section-value-row[data-row-family="metric"]')).toBe("grid-template-columns:minmax(0,1fr) auto");
  expect(rules.get(".section-value-row > dd.section-value-note")).toBe("grid-column:1 / -1;justify-self:end;margin-inline-start:0;white-space:normal;text-align:end");
});

describe("Section heading lanes (issue 551)", () => {
  it("ends every heading count in one trailing lane before the always-reserved action lane", () => {
    const css = systemSources["../system/section/list-section.css"] ?? "";
    const rules = new Map(css.split(/\r?\n/).map(line => line.match(/^([^{@/]+)\{(.*)\}$/)).filter(m => m !== null).map(m => [m[1]!, m[2]!]));
    expect(rules.get(".section-heading")).toContain("display:grid;grid-template-columns:minmax(0,1fr) minmax(var(--section-action-lane),max-content)");
    expect(rules.get(".section-title > :is(h2,h3)")).toContain("display:grid;grid-template-columns:minmax(0,1fr) var(--size-stable-numeral)");
    expect(css).toMatch(/@container app \(max-width:899px\)\{\.section-heading\{--section-action-lane:var\(--size-row-action-touch\)\}\}/);
  });
});

it("hides the collapsed rail by the left sidebar's region container, never by part class (#581)", () => {
  const css = systemSources["../system/layout.css"]!;
  const rail = [...css.matchAll(/([^{}]*\.nav-collapsed[^{}]*)\{([^{}]*)\}/g)].map(match => match[1]!.trim());
  expect(rail.some(selector => /\.nav-collapsed \.side-region\b/.test(selector))).toBe(true);
  const partClasses = /\.(sidehead|side-search|sidebar-owner-section|side-list|side-note|compact-app|layout-container|layout-tabs|shell-app-slots)\b/;
  expect(rail.filter(selector => partClasses.test(selector)), "no part class in a collapsed selector").toEqual([]);
});

it("sizes the narrow list row title and status slot only in ListRow style.css, and keeps two title lines for stacked rows (#568)", () => {
  const row = "../system/components/ListRow/style.css";
  const css = systemSources[row]!;
  const narrow = css.match(/@container section-list \(max-width:20rem\) \{(.*)\n\}/s)?.[1] ?? "";
  expect(narrow).toContain(':not([data-panel-row-stacked]) > .panel-list-main:has(> .panel-list-value):not(:has(> [data-execution-line])){grid-template-columns:var(--size-icon) minmax(0,1fr) max-content}');
  expect(narrow).toContain(':not([data-panel-row-stacked]) .panel-list-value{inline-size:auto}');
  // The two-line title belongs to stacked rows only: no narrow title rule reaches a non-stacked row.
  const titleRules = narrow.split("\n").filter(line => /\.panel-list-title/.test(line) && /-webkit-line-clamp/.test(line));
  expect(titleRules).toHaveLength(1);
  expect(titleRules[0]).toContain("[data-panel-row-stacked] > .panel-list-main > .panel-list-title");
  expect(titleRules[0]).toContain("-webkit-line-clamp:2");
  // Nothing else narrows a list row's status track or title lines.
  const others = Object.entries(systemSources).filter(([path, source]) => path.endsWith(".css") && path !== row
    && /section-list[^{]*\{[^]*(?:panel-list-value|panel-list-title)/.test(source)).map(([path]) => path);
  expect(others).toEqual([]);
});

it("gives an inline Markdown image a fixed 16:9 box, never its natural size (#582)", () => {
  const css = systemSources["../system/components/Message/style.css"]!.replace(/\/\*[^]*?\*\//g, "");
  const rule = (selector: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(match => match[1]!.split(",").map(part => part.trim()).includes(selector)).map(match => match[2]!).join(";");
  const inline = rule(".message-markdown :not(.message-image-thumb)>img");
  expect(inline).toContain("inline-size:min(100%,var(--size-image-inline))");
  expect(inline).toContain("aspect-ratio:16 / 9");
  expect(rule(".message-markdown :not(.message-image-thumb)>img")).toContain("object-fit:scale-down");
  // The states of a local inline image share that box.
  const box = rule(".message-markdown .message-image-box");
  expect(box).toContain("inline-size:min(100%,var(--size-image-inline))");
  expect(box).toContain("aspect-ratio:16 / 9");
  // No rule sizes a Markdown image by its natural size any more.
  expect(css).not.toMatch(/\.message-markdown img\{[^}]*block-size:auto/);
  // The width is the token, defined once for every theme; no literal width.
  expect(systemSources["../system/tokens/console.css"]).toMatch(/--size-image-inline:\s*480px/);
  expect(inline).not.toMatch(/(?:inline|block)-size:[^;]*\d+px/);
});

it("keeps the inspector's outline place in one owner: PanelTabs renders no heading of its own (#564)", () => {
  const source = systemSources["../system/components/PanelTabs/index.tsx"]!;
  expect(source, "the selected tab's name is text beside the tab strip, not a second heading").not.toMatch(/<h[1-6][\s>]/);
  const section = systemSources["../system/section/Section.tsx"]!;
  expect(section, "a Section heading takes its level from HeadingLevel").toContain("<Heading ");
  expect(section).not.toMatch(/<h[1-6][\s>]/);
});

it("keeps a menu trigger's touch hit area inside the inset its container leaves, so a narrow sidebar never scrolls sideways (#583)", () => {
  const css = (path: string) => systemSources[`../system/${path}`]!;
  const token = (name: string) => Number(new RegExp(`--${name}:\\s*(-?[\\d.]+)px`).exec(css("tokens/console.css"))![1]);
  // Evaluate a calc() of px tokens from the stylesheet source.
  const px = (expression: string, extra: Record<string, number> = {}): number => {
    const substituted = expression.replace(/calc|var\(--([\w-]+)\)/g, (match, name?: string) => name === undefined ? "" : String(name in extra ? extra[name] : token(name)));
    return Function(`return (${substituted})`)() as number;
  };
  const rowActions = css("shared/row-actions.css");
  const narrow = /@container app \(max-width:899px\)\{\s*:where\([^)]*\)[^{]*\{([^}]*)\}/.exec(rowActions)![1]!;
  const declared = (block: string, name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(block)![1]!;
  const button = token("size-row-action-touch");
  const inset = px(declared(narrow, "row-action-hit-inset"), { "row-action-button-size": button });
  const reach = -inset;
  const target = (token("size-touch") - button) / 2;
  expect(reach, "the hit area reaches the size-touch target and no further").toBeLessThanOrEqual(target);
  // The Threads heading row (and every fixed-inset row holding a trigger) leaves at least that reach beside the trigger.
  const heading = /\.sidehead\{[^}]*padding-inline:var\(--([\w-]+)\)/.exec(css("layout.css"))![1]!;
  expect(reach, "the heading's inline inset contains the hit area").toBeLessThanOrEqual(token(heading));
});

it("gives an App the sidebar section-heading look from the one Studio rule, so the two cannot drift (#577)", () => {
  const strip = (css: string) => css.replace(/\/\*[^]*?\*\//g, "");
  const declarations = (css: string, selector: string) => [...strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(match => match[1]!.trim() === selector).map(match => match[2]!.trim());
  const studio = systemSources["../system/shared/navigation.css"]!;
  const apps = readFileSync(new URL("../../../../src/apps/ui.css", import.meta.url), "utf8");
  const group = (css: string, prefix: string) => ({
    base: declarations(css, `.${prefix}group-label`),
    english: declarations(css, `:lang(en) .${prefix}group-label`),
  });
  const own = group(studio, ""), app = group(apps, "sb-");
  expect(own.base).toHaveLength(1);
  // The same type, weight, colour and spacing as Studio's group label, and the same English caps.
  expect(app.base).toEqual(own.base);
  expect(app.english).toEqual(own.english);
  // Only the heading that is first in its container differs: it takes no space above.
  expect(declarations(apps, ".sb-group-label:first-child")).toEqual(["margin-block-start:0"]);
  // The left edge is the App's own: the guide's example starts it with the token that starts the Threads heading (#767).
  const guide = readFileSync(new URL("../../../../src/apps/README.md", import.meta.url), "utf8");
  const example = guide.split("```").find((block: string) => block.startsWith("html") && block.includes("sb-group-label"))!;
  // The body's own declarations, in its style attribute or in a rule.
  const body = (/<body\b[^>]*\sstyle="([^"]*)"/.exec(example) ?? /(?:^|[\s}>])body\s*\{([^}]*)\}/.exec(example))![1]!;
  const sides = /(?:^|[;\s])padding\s*:\s*([^;]+)/.exec(body)![1]!.trim().split(/\s+/);
  const heading = /\.sidehead\{[^}]*padding-inline:(var\(--[\w-]+\))/.exec(systemSources["../system/layout.css"]!)![1];
  expect(sides[3] ?? sides[1] ?? sides[0]).toBe(heading);
});
