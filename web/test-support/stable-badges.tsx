import { ThreadGroup } from "../designs/console/system/components/ThreadGroup";
import { OverlayHost } from "../designs/console/system/components/OverlayHost";
import { countFact } from "../designs/console/system/components/StableValue";
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { HUMAN_RETAINED } from "../data/src/human-inbox";
import { RetainedBudget } from "../data/src/retained-budget";
import { ShellboyData } from "../data/src";
import { ConversationHeader } from "../designs/console/system/components/ConversationHeader";
import { FilterMenu } from "../designs/console/system/components/FilterMenu";
import { StatusMark } from "../designs/console/system/components/StatusMark";
import { AppSidebarBand } from "../designs/console/screens/AppFrame";
import { ThreadItem, ThreadItemContinuation, ThreadItemLoadingRows } from "../designs/console/system/components/ThreadItem";
import { ListDivider } from "../designs/console/system/components/ListDivider";
import { Notice } from "../designs/console/system/components/Notice";
import { NavItem } from "../designs/console/system/components/NavItem";
import { PageHeader } from "../designs/console/system/components/PageHeader";
import { QuestionItem } from "../designs/console/system/components/QuestionItem";
import { StudioStorageView } from "../designs/console/screens/StudioStorageView";
import { initStudioStorage } from "../designs/console/screens/studio-storage-state";
import { SectionPages } from "../designs/console/system/section/navigation";
import { SectionLanguage } from "../designs/console/system/section/language";
import type { ListRowSpec } from "../designs/console/system/section/spec";
import { Section } from "../designs/console/system/section/Section";
import { ExecutionLine } from "../designs/console/system/components/WorkElementRow";
import { translator } from "../ui-core/src/i18n";
import { render, type ComponentChildren } from "preact";
import { PanelTabs, type PanelTabItem } from "../designs/console/system/components/PanelTabs";
import "../designs/console/system/tokens/console.css";
import "../designs/console/system/tokens/light.css";
import "../designs/console/system/components.css";
import "../designs/console/system/layout.css";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.ds = params.get("theme") === "dark" ? "console" : "light";
const root = document.getElementById("root")!;
const items: readonly PanelTabItem[] = [
  { id: "decisions", label: "Decisions", icon: "panel.reply_needed" },
  { id: "work", label: "Work", icon: "panel.work" },
  { id: "outputs", label: "Outputs", icon: "panel.information" },
  { id: "thread", label: "Thread", icon: "panel.awaiting_reply" },
];
const box = (node: Element): [number, number, number, number] => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height]; };
const countText = (node: Element) => {
  const range = document.createRange();
  range.selectNodeContents(node);
  const text = range.getBoundingClientRect();
  const bounds = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  const fits = text.left >= bounds.left && text.right <= bounds.right && node.scrollWidth <= node.clientWidth;
  return { text: node.textContent, fits, ellipsis: style.textOverflow === "ellipsis" };
};
const t = translator("en");
const noop = () => {};
// The badge does not need an owner connection or any network traffic.
const filterData = new ShellboyData({
  ownerContext: { endpoint: "fixture" },
  retainedBudget: new RetainedBudget(),
  connect: () => ({ start: noop, send: () => false, stop: noop }),
});
const longStatus = "Stopped because the owner is waiting for a recovery decision";
const statusText: typeof t = (key, args) => key === "status.completed" ? longStatus : t(key, args);

// A content update is sampled immediately after Preact publishes it. The fit mode
// is a public visible outcome; no frame count is assumed for ResizeObserver.
async function fitted(tabs: Element, expected: string) {
  if (tabs.getAttribute("data-labels") === expected) return;
  await new Promise<void>((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (tabs.getAttribute("data-labels") !== expected) return;
      clearTimeout(watchdog); observer.disconnect(); resolve();
    });
    const watchdog = setTimeout(() => { observer.disconnect(); reject(Error(`Tab bar never showed ${expected} labels`)); }, 3000);
    observer.observe(tabs, { attributes: true, attributeFilter: ["data-labels"] });
  });
}

Object.assign(window, {
  enrolledRetention: HUMAN_RETAINED,
  sidebarRow(selected: boolean, mask: number, title = "Studio delivery", depth = 0) {
    const fact = countFact(Number.MAX_SAFE_INTEGER, false);
    render(<OverlayHost key={`${depth}:${mask}`}><main style={{ container: "app / inline-size" }}><div class="side-list" style={{ inlineSize: innerWidth < 500 ? "100%" : "var(--size-sidebar)" }}><ThreadItem
      sidebar unread current={selected} href="#thread" title={title} depth={depth} age="12m" status={mask & 4 ? "running" : "idle"} statusLabel={mask & 4 ? "Running" : "Idle"}
      pending={mask & 2 ? fact : undefined} childrenFold={mask & 1 ? { label: "Child Threads", count: fact, awaiting: mask & 8 ? fact : undefined, running: mask & 4 ? fact : undefined, urgency: mask & 8 ? "awaiting" : mask & 4 ? "running" : undefined, open: false, onToggle: noop } : undefined}
      menu={{ label: "Thread actions", entries: [{ key: "archive", label: "Archive", icon: "action.archive", onSelect: noop }] }} />
      <AppSidebarBand label="This Studio" count={countFact(99)} t={t} loading={false} open={false} onFold={noop} />
    </div></main></OverlayHost>, root);
  },
  populatedBandLayout(width: number) {
    render(<main style={{ container: "app / inline-size" }}><div class="side-list" style={{ inlineSize: width }}>
      <ThreadGroup label="This Studio" count={countFact(99)}
        fold={{ open: true, show: "Show", hide: "Hide", onToggle: noop }}
        refresh={{ label: "Refresh", run: noop }} />
    </div></main>, root);
    const header = root.querySelector(".tgroup > header")!;
    const [x, y] = box(header);
    const relative = (node: Element) => {
      const [left, top, w, h] = box(node);
      return [left - x, top - y, w, h];
    };
    const count = header.querySelector('.tgroup-count')!;
    const refresh = header.querySelector('button[aria-label="Refresh"]')!;
    const chevron = header.querySelector('.tgroup-chevron')!;
    return { count: relative(count), refresh: relative(refresh), chevron: relative(chevron),
      countShown: countText(count).text === '99', refreshEnabled: !(refresh as HTMLButtonElement).disabled };
  },
  cappedTree() {
    const childrenFold = { label: "Child Threads", count: undefined, awaiting: undefined, running: undefined, urgency: undefined, open: true, onToggle: noop };
    const node = (depth: number, group?: ComponentChildren) => <ThreadItem sidebar current={false} href="#thread" linkId={`deep-${depth}`} title={`Thread ${depth}`} depth={depth} treePosition={{setsize: 1, posinset: 1}} status={undefined} statusLabel="" childrenFold={childrenFold} group={group}/>;
    render(<div class="side-list" style={{ inlineSize: "var(--size-sidebar)" }}>{node(0)}{node(2, <div role="group">{node(3)}</div>)}{node(4, <div role="group">{node(5)}<ThreadItemLoadingRows rows={1}/><Notice lane="tree" treeAction actions={<ThreadItemContinuation t={t} retry={false} aria-level={6}>More</ThreadItemContinuation>} /></div>)}</div>, root);
    const parent = root.querySelector('[aria-level="5"]')!;
    const group = parent.querySelector(':scope > [role="group"]')!;
    const lane = (el: Element) => el.querySelector('.thread-item-disclosure')!.getBoundingClientRect();
    const parentLane = lane(parent), childLane = lane(group);
    // The guide under a parent whose depth is not capped: the reference for where a capped parent's guide stops.
    const shallow = root.querySelector('[aria-level="3"]')!;
    const shallowGroup = shallow.querySelector(':scope > [role="group"]')!;
    const guideAt = (el: Element) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el, '::before').insetInlineStart);
    const loading = group.querySelector('.thread-loading-skeleton')!;
    const more = group.querySelector('button[aria-level="6"]')!;
    return {
      guide: guideAt(group),
      disclosure: parentLane.left + parentLane.width / 2,
      shallowGuide: guideAt(shallowGroup),
      shallowDisclosure: lane(shallow).left + lane(shallow).width / 2,
      column: parseFloat(getComputedStyle(more).getPropertyValue('--size-row-action')),
      childLane: childLane.left,
      loadingInset: loading.getBoundingClientRect().left + parseFloat(getComputedStyle(loading).paddingInlineStart),
      // The continuation's lane starts its words at the child titles' x: one row-action column past the capped indent (#654).
      continuedOffset: parseFloat(getComputedStyle(more.closest('[data-tree-continuation]')!).marginInlineStart) - parseFloat(getComputedStyle(more).getPropertyValue('--size-row-action')),
      laneOffset: childLane.left - lane(root.querySelector('[aria-level="1"]')!).left,
      level: group.querySelector('[aria-level="6"]')!.getAttribute('aria-level'),
    };
  },
  sidebarRowLayout() {
    const row = root.querySelector('[data-sidebar-row]')!;
    const title = row.querySelector('.thread-item-name')!;
    const action = row.querySelector('[aria-label="Thread actions"]')!;
    const age = row.querySelector('.thread-item-age')!;
    const range = document.createRange();
    range.selectNodeContents(title);
    const text = range.getBoundingClientRect();
    const firstWord = /^\S+/.exec(title.textContent ?? "")?.[0];
    if (!firstWord || !title.firstChild) throw new Error("Expected a nonempty sidebar title");
    range.setEnd(title.firstChild, firstWord.length);
    const titleRoom = box(title)[2] - range.getBoundingClientRect().width;
    const pending = row.querySelector('.thread-item-pending')!;
    const badge = pending.querySelector('[data-count-badge]');
    const disclosure = row.querySelector('.thread-item-disclosure')!;
    const status = row.querySelector('.tree-link > .st')!;
    const slots = [disclosure, title, pending, status, age, action].map(box);
    const badgeBox = badge && box(badge);
    const pendingBox = box(pending);
    const caption = document.createElement('canvas').getContext('2d')!;
    caption.font = getComputedStyle(title).font;
    const hits = (x: number, y: number) => action.contains(document.elementFromPoint(x, y));
    const [x, y, width, height] = box(action);
    const inset = 1;
    const edges = [hits(x + inset, y + height / 2), hits(x + width - inset, y + height / 2),
      hits(x + width / 2, y + inset), hits(x + width / 2, y + height - inset)];
    const outside = [hits(x - inset, y + height / 2), hits(x + width + inset, y + height / 2),
      hits(x + width / 2, y - inset), hits(x + width / 2, y + height + inset)];
    return { urgencyColor: getComputedStyle(disclosure.querySelector("button") ?? disclosure).color, status: box(status), disclosure: box(disclosure), edges, outside, coarse: matchMedia('(any-pointer:coarse)').matches, slots, badgeBox, pendingBox, titleRoom, ellipsis: getComputedStyle(title).textOverflow === 'ellipsis', ellipsisWidth: caption.measureText('\u2026').width, age: box(age), ageFits: countText(age).fits, row: box(row), title: box(title), needed: text.width, fits: countText(title).fits,
      action: box(action), visible: getComputedStyle(action).visibility === 'visible',
      hovered: row.matches(':hover'), open: action.getAttribute("aria-expanded") === "true" && !!document.getElementById(action.getAttribute("aria-controls")!),
      counts: [...row.querySelectorAll('[data-stable-value="count"][title], [data-count-badge]')].map(countText) };
  },
  // Which mode the tab bar shows follows the width of its labels, and that follows the runner's fonts, so no width
  // names a mode: walk the real bar down once and report the widths each mode covers.
  badgeModes: async (placement: "dock" | "sheet") => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    render(<main style={{ container: "app / inline-size", padding: "16px" }}>
      <div style={{ inlineSize: "700px" }}><PanelTabs label="Inspector" placement={placement} items={items} selected="work" onSelect={noop} /></div>
      <p>Inspector content</p>
    </main>, root);
    await document.fonts.ready;
    const tabs = root.querySelector('[role="tablist"]')!;
    const wrapper = tabs.closest<HTMLElement>(".panel-tabs-control")!.parentElement!;
    const runs: { mode: string; widest: number; narrowest: number }[] = [];
    for (let width = 700; width >= 96; width -= 16) {
      wrapper.style.inlineSize = `${width}px`;
      // The bar's ResizeObserver reports in the frame that lays the new width out; the next frame has its rerender.
      await frame();
      await frame();
      const mode = tabs.getAttribute("data-labels")!;
      const last = runs.at(-1);
      if (last?.mode === mode) last.narrowest = width;
      else runs.push({ mode, widest: width, narrowest: width });
    }
    return runs;
  },
  badgeVariant: async (value?: number | `${number}+`, width = 330, placement: "dock" | "sheet" = "dock", selected = "work", expected?: string) => {
    const count = value === undefined ? undefined : countFact(Number.parseInt(String(value), 10), typeof value === "number");
    render(<main style={{ container: "app / inline-size", padding: "16px" }}>
      <div style={{ inlineSize: `${width}px` }}><PanelTabs label="Inspector" placement={placement}
        items={items.map((item, i) => i === 0 ? { ...item, count } : i === 1 ? { ...item, count } : item)} selected={selected} onSelect={noop} /></div>
      <p>Inspector content</p>
    </main>, root);
    await document.fonts.ready;
    const tabs = root.querySelector('[role="tablist"]')!;
    const sample = () => {
      return { boxes: [box(tabs), ...Array.from(tabs.children, box), box(root.querySelector("p")!)],
        mode: tabs.getAttribute("data-labels"),
        badges: Array.from(tabs.querySelectorAll('[role="tab"]')).slice(0, 2).map(tab => {
          const visible = [...tab.querySelectorAll(".panel-tab-count")].find(node => node.getBoundingClientRect().height > 0);
          return { count: visible?.textContent ?? null, textLayout: visible && countText(visible), badge: visible && box(visible), icon: box(tab.querySelector("svg")!), tab: box(tab), labelShown: tab.querySelector('.panel-tab-label')!.getBoundingClientRect().width > 0 };
        }) };
    };
    const immediate = sample();
    if (expected) await fitted(tabs, expected);
    return { ...sample(), immediate };
  },
  sectionCounts: async (large: boolean, locale: "en" | "ja" = "en") => {
    const local = translator(locale);
    const row: ListRowSpec = { family: "list", id: "output", title: "Published output", mark: { kind: "icon", icon: "artifact.unknown" }, target: { kind: "none" } };
    const total = { count: 12_345, bytes: 256 };
    render(<main style={{ container: "app / inline-size", padding: "16px", maxInlineSize: "500px" }}>
      <SectionLanguage.Provider value={signal(locale)}>
        <StudioStorageView view={{ state: initStudioStorage(), t: local, language: locale, totals: large ? { reports: total, rescue: total, logs: total, guides: { ...total, bytes: Number.MAX_SAFE_INTEGER } } : null }}
          onIntent={noop} returnFocus={() => null} />
        <Section t={local} subject="paged" spec={{ title: "Paged outputs", state: "ready", rows: [row],
          more: { hidden: "unknown", open: noop } }} />
        <SectionPages tabLabel="Outputs"><Section t={local} subject="preview" spec={{ title: "Output preview", state: "ready", rows: [row],
          count: large ? countFact(12_346) : undefined }} /></SectionPages>
      </SectionLanguage.Provider>
    </main>, root);
    await document.fonts.ready;
    // A Storage row is a typed size/disclosure row (#655): the title takes the space before the intrinsic size and the
    // reserved disclosure lane; an optional fact has its own line below them (Section and ListRow READMEs).
    const storage = root.querySelector('.panel-storage-fact');
    const size = root.querySelector('[data-stable-value="size"]');
    const storageRows = Array.from(root.querySelector('[data-storage-row]')!.closest('section')!.querySelectorAll(':scope > [data-section-body] > [data-row-family="list"]'), row => {
      const trigger = row.querySelector('.panel-list-main')!;
      const title = row.querySelector('[data-row-title]')!;
      const rowSize = row.querySelector('.panel-storage-size')!;
      const disclosure = row.querySelector('.panel-storage-disclosure')!;
      const fact = row.querySelector('.panel-storage-fact');
      const titleAvailable = rowSize.getBoundingClientRect().left - parseFloat(getComputedStyle(trigger).columnGap) - title.getBoundingClientRect().left;
      const noPrematureEllipsis = (node: Element, available: number) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().width > available + 1 || countText(node).fits;
      };
      return { fits: noPrematureEllipsis(title, titleAvailable) && countText(rowSize.firstElementChild!).fits
        && (!fact || (noPrematureEllipsis(fact, trigger.getBoundingClientRect().right - fact.getBoundingClientRect().left)
          && fact.getBoundingClientRect().top >= title.getBoundingClientRect().bottom - 1)),
        // What must not move across when facts arrive: the columns. Where the title starts, where the size ends and the
        // disclosure lane (reserved even when the row cannot open). Heights follow wrapping and the optional fact line.
        boxes: [title.getBoundingClientRect().left, rowSize.getBoundingClientRect().right, disclosure.getBoundingClientRect().left, disclosure.getBoundingClientRect().width] };
    });
    const paged = root.querySelector('[data-section-slot="continuation"]');
    const capped = root.querySelector('[data-section-slot="show-all"]');
    return { storage: storage?.textContent, size: size?.textContent, storageRows, paged: paged?.textContent, capped: capped?.textContent,
      storageFull: storage?.querySelector("[title]")?.getAttribute("title") };
  },
  otherSlots: async (value?: number | `${number}+`, wideStatus = false, locale: "en" | "ja" = "en") => {
    const fact = value === undefined ? undefined : countFact(Number.parseInt(String(value), 10), typeof value === "number");
    const n = value === undefined ? 0 : Number.parseInt(String(value), 10);
    const local = translator(locale);
    const phone = innerWidth < 500;
    const settingsSlot = `.conversation-header-actions${phone ? "[data-settings-only]" : ""}`;
    const execution = { icon: "panel.work" as const, title: "Execution title", command: "A command alongside elapsed time",
      status: wideStatus ? "completed" as const : undefined, time: value ? { kind: "duration" as const, ms: Math.min(n, 999) * 1234567 } : undefined };
    render(<main style={{ container: "app / inline-size", padding: "16px", maxInlineSize: "570px" }}>
      <div data-case="section"><Section t={t} language={locale} subject="fixture" spec={{ title: "A constrained owner heading with a deliberately long Thread name", state: "ready", count: fact,
        headingAction: { kind: "icon", icon: "action.refresh", compact: true, label: "Refresh", run: noop }, rows: [{ family: "list", id: "fact", title: "Row title", mark: { kind: "icon", icon: "panel.work" },
          target: { kind: "none" }, value: wideStatus ? { kind: "thread-status", state: "running" } : undefined,
          line2: { left: { kind: "scope", name: "Owner scope" }, right: value ? { kind: "duration", ms: Math.min(n, 999) * 1234567 } : undefined } },
          { family: "list", id: "secondary", title: "Secondary status row", mark: { kind: "icon", icon: "panel.work" }, target: { kind: "none" }, valuePlacement: "secondary", value: wideStatus ? { kind: "guide-config-owned" } : undefined }] }} /></div>
      <div data-case="divider"><ListDivider locale={locale} label="Recipient" count={fact} action={<button>Show all</button>} /></div>
      <div data-case="page"><PageHeader title="Page title" metadata={{ kind: "count", fact, locale }} actions={<button>Back</button>} /></div>
      <div data-case="band" style={{ inlineSize: innerWidth < 500 ? "100%" : "var(--size-sidebar)" }}><AppSidebarBand label={local("owners.local")} count={fact} lang={locale} t={local} loading={false} open={false} onFold={noop} /></div>
      <div data-case="nav"><NavItem href="#inbox" role="panel.reply_needed" label="Inbox" current={false} count={fact} /></div>
      <div data-case="thread"><ThreadItem title="Unread stays bold" href="#thread" depth={0} current={false} sidebar unread pending={fact}
        status="running" statusLabel="Running" age="12m" childrenFold={{ locale, label: "Child Threads", count: fact, awaiting: fact, running: fact, urgency: "awaiting", open: false, onToggle: noop }} /></div>
      <div data-case="question"><QuestionItem locale={locale} title="Question title" question="Question text" count={fact} age="15m" current={false} onClick={noop} /></div>
      <div data-case="header"><ConversationHeader title={<button>Conversation title</button>} label="Actions" entries={[]}
        status={wideStatus ? <StatusMark shell status="completed" label={longStatus} word={innerWidth > 500} /> : undefined} settings={{ label: local("view.settings"), expanded: false, toggle: noop }} /></div>
      <div data-case="filter"><div style={{ display: "flex" }}><FilterMenu label="Filters" count={countFact(n)} data={filterData} canTag={false} canCwd={false} entries={() => []} /><button>Neighbour</button></div></div>
      <div data-case="history"><ExecutionLine facts={execution} t={statusText} /></div>
      <div data-case="inspector"><ExecutionLine facts={execution} t={statusText} statusWord={false} /></div>
      <p>Content below the slots</p>
    </main>, root);
    await document.fonts.ready;
    const selectors = { section: ['h3 > span:first-child', 'button', '[data-row-title]', '.panel-list-fact-left', '[data-panel-row-id=secondary]', '[data-panel-row-id=secondary] [data-row-title]'], divider: ['h3 > span:first-child', 'button'], page: ['h2', 'button'],
      nav: ['svg', '.nav-label'], thread: ['.tree-link', '.thread-item-name', '.children-chip button', '.thread-item-age'], question: ['b', '.mono'],
      header: ['.conversation-header-name > button', settingsSlot, `${settingsSlot} button[data-settings-toggle]`], filter: ['button svg', 'button + button'],
      history: ['.work-element-row__icon', '[data-row-title]', '.execution-line__facts code'], inspector: ['.work-element-row__icon', '[data-row-title]', '.execution-line__facts code'] };
    const boxes = Object.fromEntries([...Object.entries(selectors).map(([name, list]) => {
      const group = root.querySelector(`[data-case="${name}"]`)!;
      return [name, [box(group), ...list.map(selector => { const el = group.querySelector(selector); if (!el) throw new Error(`MISSING ${name} ${selector}`); return box(el); })]];
    }), ['below', box(root.querySelector('p')!)]]);
    const gear = boxes.header![3]!;
    if (gear[2] === 0 || gear[3] === 0) throw new Error("Hidden Conversation Settings gear");
    const badges = Object.fromEntries(["nav", "thread", "filter"].map(name => {
      const node = root.querySelector(`[data-case="${name}"] [data-count-badge]`);
      return [name, node ? countText(node) : null];
    }));
    const counts = Array.from(root.querySelectorAll('[data-stable-value="count"]')).filter(node => node.textContent).map(node => ({ ...countText(node), full: node.getAttribute("title") }));
    const threadTitle = root.querySelector<HTMLElement>(".thread-item-name")!;
    const firstWord = document.createRange();
    firstWord.setStart(threadTitle.firstChild!, 0);
    firstWord.setEnd(threadTitle.firstChild!, threadTitle.textContent!.indexOf(" "));
    const titleRoom = threadTitle.getBoundingClientRect().width - firstWord.getBoundingClientRect().width;
    const threadCounts = Array.from(root.querySelectorAll<HTMLElement>('.children-chip [data-stable-value="count"][title]'), node => ({ text: node.textContent, title: node.title }));
    const bandLabel = root.querySelector('[data-case="band"] .tgroup-name')!;
    const bandCount = root.querySelector('[data-case="band"] .tgroup-count')!;
    const band = { width: root.querySelector('[data-case="band"]')!.getBoundingClientRect().width,
      label: bandLabel.textContent, labelFits: countText(bandLabel).fits,
      count: countText(bandCount), caption: bandCount.querySelector("[title]")?.getAttribute("title") };
    return { boxes, badges, counts, band, titleRoom, threadCounts, foldName: root.querySelector(".tgroup-toggle")?.getAttribute("aria-label") };
  },
});
