import { useShellExtent } from "../system/shell-extent";
// One contiguous loaded history run. Unknown edges have indicators, never estimated space.
import { batch } from "@preact/signals-core";
import type { ComponentChildren, VNode } from "preact";
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { materializeHistoryPresentation, type AppModel, type ConversationRow, type ConversationWindow } from "../../../ui-core/src";
import { SchedulerContext } from "../system/scheduler-context";
import { Button } from "../system/components/Button";
import { EmptyState } from "../system/components/EmptyState";
import { LoadingRows } from "../system/components/LoadingRows";
import { Notice } from "../system/components/Notice";

import { scrollTarget } from "../../../ui-core/src/scroll-intent";
import { conversationViewport, type MountedViewport } from "./conversationViewport";
import type { WindowAcceptedSnapshot } from "../../../ui-core/src/window";
import { CurrentScrollSync, type ScrollViewPort } from "./scrollTransaction";
import { HeadingAnchor, ReadingAnchor, ScrollIntent, type ReadingContext } from "./scrollIntent";

type ScrollReveal = { current: ((node: HTMLElement) => void) | undefined };

function scrollCorrection(box: HTMLElement, target: number): number | undefined {
  return scrollTarget(box, target, 1 / (box.ownerDocument.defaultView?.devicePixelRatio || 1));
}

function writeScrollPosition(box: HTMLElement, target: number | undefined): void {
  const offset = target === undefined ? undefined : scrollCorrection(box, target);
  if (offset !== undefined) box.scrollTop = offset;
}

function revealPosition(box: HTMLElement, node: HTMLElement): number {
  const viewportTop = box.getBoundingClientRect().top + box.clientTop;
  const rect = node.getBoundingClientRect();
  const start = rect.top - viewportTop, end = rect.bottom - viewportTop - box.clientHeight;
  // Match nearest-edge reveal: a row spanning both edges is already visible.
  if (start < 0 && end > 0) return box.scrollTop;
  return box.scrollTop + (start < 0 ? Math.max(start, end) : end > 0 ? Math.min(start, end) : 0);
}

export function heldRange(visible: { first: number; last: number }, total: number, held: (index: number) => boolean): { first: number; last: number } {
  const range = { ...visible };
  while (range.first > 0 && held(range.first - 1)) range.first--;
  while (range.last + 1 < total && held(range.last + 1)) range.last++;
  return range;
}

type HeldRef<T> = { current: T };

/** Context can outlive a render; none of these functions closes over its reader or scroll port. */
function useMountedViewport(inputs: Omit<import("./conversationViewport").ConversationViewport, "commit" | "mount">,
  active: HeldRef<MountedViewport | undefined>, mounted: HeldRef<Map<Element, string>>,
  byKey: HeldRef<Map<string, HTMLElement>>, dirty: HeldRef<Set<HTMLElement>>, resize: HeldRef<ResizeObserver | undefined>) {
  const mount = useCallback((key: string, element: HTMLElement | null) => {
    const old = byKey.current.get(key);
    if (old) { resize.current?.unobserve(old); mounted.current.delete(old); dirty.current.delete(old); byKey.current.delete(key); }
    if (element) {
      mounted.current.set(element, key); byKey.current.set(key, element); dirty.current.add(element);
      resize.current?.observe(element);
    }
  }, []);
  const commit = useCallback((viewport: MountedViewport | undefined) => { active.current = viewport; }, []);
  return useMemo(() => ({ ...inputs, mount, commit }), [inputs.planner, inputs.scope, inputs.measurementContext, inputs.publication, inputs.fallback, inputs.focusedKey, inputs.anchor]);
}

export type WindowScrollModel = Pick<AppModel,'t'|'shells'|'handle'|'senderPageSelected'|'bodyState'>;

export function WindowedScroll({ model, win, renderRow, live, liveBoundary, statusLine, scrollPort, renderAcceptedView, onVisibleNodes, reveal }: { model: WindowScrollModel; win: ConversationWindow; renderRow: (row: ConversationRow) => VNode; live: ComponentChildren; liveBoundary?: number; statusLine?: ComponentChildren; scrollPort?: ScrollViewPort<object>; renderAcceptedView?: (ref: WindowAcceptedSnapshot) => ComponentChildren; reveal?: ScrollReveal | undefined; onVisibleNodes?: (snapshot: WindowAcceptedSnapshot, ids: readonly string[]) => void }) {
  const scheduler = useContext(SchedulerContext);
  const port: ScrollViewPort<object> = scrollPort ?? win;
  const t = model.t.value;
  win.version.value; // redraw on every change the window reports
  const status = win.status.value;
  const error = win.error.value;
  const shells = model.shells.value;
  const [, invalidateAccepted] = useState(0);
  useLayoutEffect(() => {
    if (!renderAcceptedView) return;
    return win.acceptedView.subscribe(() => invalidateAccepted(value => value + 1));
  }, [win, !!renderAcceptedView]);
  const accepted = renderAcceptedView ? win.acceptedView.peek() : undefined;
  const total = accepted?.total ?? win.total;
  const el = useRef<HTMLDivElement>(null);
  const viewportExtent = useShellExtent<HTMLDivElement>("block");
  const visible = renderAcceptedView ? undefined : win.renderRange();
  const range = accepted?.range ?? (visible && heldRange(visible, win.total, (index) => win.itemAt(index) !== undefined));
  // Non-keyed ordinal surface only; accepted views use the Window planner even before mounting.
  const tailProgress = accepted && win.acceptedView.isCurrent(accepted) ? accepted.displayPlan?.tailProgressTurn : undefined;
  const legacy = useMemo(() => renderAcceptedView ? undefined : new ScrollIntent(), [win, !!renderAcceptedView]);
  const writer = useRef(new CurrentScrollSync());
  useLayoutEffect(() => () => { writer.current.dispose(); headingAnchor.current.clear(); }, []);
  const headingAnchor = useRef(new HeadingAnchor());
  const touchY = useRef<number | undefined>(undefined);
  const readingAnchor = useRef(new ReadingAnchor());

  const active = useRef<MountedViewport>();
  const [focusedKey, setFocusedKey] = useState<string>();
  const planner = win.viewportPlanner;
  const measurementContext = accepted ? win.acceptedView.currentCapability : win;
  const fallbackProbe = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(0);
  const mounted = useRef(new Map<Element, string>());
  const byKey = useRef(new Map<string, HTMLElement>());
  const dirty = useRef(new Set<HTMLElement>());
  const resize = useRef<ResizeObserver>();
  // Use the mounted cut: its DOM can move before the next geometry publication.
  const anchor = useCallback(() => {
    const cut = active.current?.cut;
    if (cut?.measurementContext !== measurementContext || planner.following) return;
    const box = el.current;
    if (!box) return;
    const top = box.getBoundingClientRect().top + box.clientTop;
    const bottom = top + box.clientHeight;
    for (const key of cut.keys) {
      const row = byKey.current.get(key);
      if (!row || !box.contains(row)) continue;
      const rect = row.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > top && rect.top < bottom) return { key, viewportOffset: rect.top - top };
    }
  }, [planner, measurementContext]);
  const viewport = useMountedViewport({ planner, scope: win, measurementContext, anchor,
    publication: accepted ?? win, fallback, focusedKey }, active, mounted, byKey, dirty, resize);
  const tellWindow = (box: HTMLElement, start: number, following: boolean, previousFollowing?: boolean) => {
    const top = box.scrollTop - start;
    const current = active.current;
    const plan = previousFollowing === undefined ? undefined : planner.result.peek();
    const index = plan?.cut === current?.cut ? plan?.topIndex : undefined;
    const ordinal = index === undefined ? undefined : current?.ordinals[index];
    win.view(top, box.clientHeight, following, previousFollowing === undefined ? undefined : { ordinal, totalHeight: plan?.extent ?? Math.max(0, box.scrollHeight - start), range: accepted?.range, previousFollowing });
    if (renderAcceptedView) setFallback(fallbackProbe.current?.getBoundingClientRect().height ?? 0);
    if (onVisibleNodes && accepted && win.acceptedView.isCurrent(accepted)) {
      const ids = current && plan?.cut === current.cut ? plan.visibleMeasuredKeys.flatMap(key => {
        const id = current.nodeIds[current.cut.keys.indexOf(key)];
        return id === undefined || !byKey.current.has(key) ? [] : [id];
      }) : [];
      onVisibleNodes(accepted, ids);
    }
  };
  const readingIndex = useMemo(() => ({
    nodes: new Set(accepted?.rows.flatMap(row => row.node_id ? [row.node_id] : [])),
    assistantAttempts: new Map(accepted?.rows.flatMap(row => row.kind === "assistant_response" && row.node_id && row.provenance?.attempt_id ? [[row.node_id, row.provenance.attempt_id] as const] : [])),
    entries: new Map(accepted?.displayPlan?.entries.map(entry => [entry.item.key, entry])),
    groups: new Map(accepted?.displayPlan?.workGroups.map(group => [group.key, { first: group.firstMemberKey, members: new Set(group.memberKeys) }])),
  }), [accepted?.rows, accepted?.displayPlan?.entries]);
  const readingContext = (snapshot: WindowAcceptedSnapshot, isCurrent: () => boolean): ReadingContext => ({
    revision: snapshot.revision, epoch: snapshot.epoch, capability: win.acceptedView.currentCapability,
    nodes: readingIndex.nodes,
    assistantAttempts: readingIndex.assistantAttempts,
    groupMember: (group, item, node, firstOnly) => {
      const scope = readingIndex.groups.get(group);
      return readingIndex.entries.get(item)?.item.source.nodeId === node && !!scope && (firstOnly ? scope.first === item : scope.members.has(item));
    },
    previewText: (key, attempt) => {
      const tail = snapshot.displayPlan?.localRegion.tailRows.find(row => row.kind === "live" && row.item.key === key);
      return tail?.kind === "live" && tail.item.source.kind === "text" && tail.item.source.attemptId === attempt ? tail.item.source.text : undefined;
    },
    savedText: (key, node) => {
      const entry = readingIndex.entries.get(key);
      if (entry?.item.source.nodeId !== node || entry.item.source.kind !== "text" || entry.body.kind !== "typed-canonical") return;
      // Do not transfer on stale plan text if a full-body result has overridden it.
      const canonical = entry.body.text;
      if ([model.bodyState(node)?.text, model.bodyState(node, entry.item.source.itemIdentity)?.text].some(text => text !== undefined && text !== canonical)) return;
      return canonical;
    },
    isCurrent,
  });

  const origin = useRef<number | undefined>(undefined);
  const rowOrigin = (box: HTMLElement): number => {
    const rows = box.querySelector<HTMLElement>(".vspace");
    return rows ? rows.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - box.clientTop : 0;
  };
  // Model coordinates start at the measured rows, excluding captions and edge indicators.
  const sync = (revealNode?: HTMLElement) => {
    const box = el.current;
    if (!box || win.status.peek() === "loading" || (renderAcceptedView && !win.acceptedView.isCurrent(accepted!))) return;
    let start = 0;
    let measurements: [string, number][] = [];
    let previousFollowing = win.following.peek();
    const transact = () => writer.current.run(port, {
        measure: (ref) => {
          if (renderAcceptedView && ref !== accepted) return;
          start = rowOrigin(box);
          // Read native motion before measurements and tail correction can overwrite it.
          legacy?.observe(box, () => {
            win.pathChanged.value = false;
            readingAnchor.current.capture(box);
          });
          const current = active.current;
          if (current) {
            measurements = [];
            for (const node of dirty.current) {
              const key = mounted.current.get(node);
              if (key !== undefined) measurements.push([key, node.getBoundingClientRect().height]);
            }
            dirty.current.clear();
          } else if (legacy) {
            const changes: [number, number][] = [];
            for (const child of box.querySelectorAll<HTMLElement>("[data-o]")) {
              changes.push([Number(child.dataset.o), child.getBoundingClientRect().height]);
            }
            if (changes.length) win.measure(changes);
          }
        },
        plan: (_ref, request) => {
          const context = accepted ? readingContext(accepted, () => port.acceptedView.isCurrent(_ref) && win.acceptedView.isCurrent(accepted)) : undefined;

          const heading = headingAnchor.current.peek();
          const current = active.current;
          const delta = heading?.delta ?? readingAnchor.current.correction(box, context);
          let revealed = false;
          return {
            ownsScrollRequest: false,
            consume: () => { if (heading) headingAnchor.current.consume(heading); },
            write: () => {
              if (accepted) {
                previousFollowing = planner.following;
                const observation = { kind: "native" as const, sample: box, origin: start, mayFollow: win.viewportMayFollow(accepted) };
                const correction = {
                  heading: heading ? box.scrollTop + heading.delta : undefined,
                  reading: !heading && delta !== undefined ? box.scrollTop + delta : undefined,
                  request: request === undefined ? undefined : request.target + start,
                  origin: origin.current === undefined || origin.current === start ? undefined : box.scrollTop + start - origin.current,
                };
                const moved = current ? planner.accept(current.cut, { measurements, observation, correction,
                  ...(current.anchor && planner.result.peek()?.cut !== current.cut ? { anchor: current.anchor } : {}),
                })
                  : planner.observeUnbound(box, observation.mayFollow);
                if (moved) {
                  win.pathChanged.value = false;
                  if (!planner.following) readingAnchor.current.capture(box, context);
                }
                if (!context?.isCurrent()) return;
                const plan = current && planner.result.peek();
                if (current && plan) for (const { from, to, node } of current.spacers) {
                  const height = `${plan.offsets[to]! - plan.offsets[from]!}px`;
                  if (node.style.height !== height) node.style.height = height;
                }
                // This is the only writer. Merely reading the final position must not arm an echo.
                // Spacer writes can move the reading anchor or clamp the native offset.
                // Resolve the DOM correction against that geometry, not the pre-write sample.
                const committedReading = current && !heading ? readingAnchor.current.correction(box, context) : undefined;
                const target = committedReading === undefined
                  ? current ? plan?.nativeTarget : planner.correctionTarget(correction)
                  : planner.correctionTarget({ ...correction, reading: box.scrollTop + committedReading });
                const revealTarget = revealNode && box.contains(revealNode) ? revealPosition(box, revealNode) : undefined;
                revealed = revealTarget !== undefined && scrollCorrection(box, revealTarget) !== undefined;
                if (revealed) planner.submit("detach");
                writeScrollPosition(box, revealed ? revealTarget : target === "end" ? box.scrollHeight : target);
                // Native events and later layout samples both start at the achieved offset.
                if (current) planner.update(current.cut, { observation: { kind: "measured", sample: box, origin: start }, anchor: null });
                else planner.observePosition(box);
                tellWindow(box, start, planner.following, previousFollowing);
              } else if (legacy) {
                const target = legacy.following && win.following.peek() ? box.scrollHeight
                  : delta !== undefined ? box.scrollTop + delta
                  : request ? request.target + start
                  : origin.current !== undefined && start !== origin.current ? box.scrollTop + start - origin.current
                  : undefined;
                writeScrollPosition(box, target);
                legacy.measure(box);
                tellWindow(box, start, legacy.following);
              }
              origin.current = start;
            },
            capture: () => {
              readingAnchor.current.capture(box, context, !!accepted && !planner.following && !heading && !request && !revealed);
            },
          };
        },
    });
    if (active.current) batch(transact);
    else transact();
  };

  // One frame belongs to this mounted scroll root; RO delivery only invalidates it.
  const observed = useRef(new Set<Element>());
  const frame = useRef<(() => void) | undefined>(undefined);
  const latest = useRef<{ sync: () => void; port: ScrollViewPort<object> }>();
  useLayoutEffect(() => {
    if (!reveal) return;
    reveal.current = sync;
    return () => { reveal.current = undefined; };
  });
  const cancelFrame = () => {
    frame.current?.();
    frame.current = undefined;
  };
  // Navigation retires this binding. Invalidate scroll work even without ResizeObserver.
  useLayoutEffect(() => () => {
    latest.current = undefined;
    active.current = undefined;
    cancelFrame();
    writer.current.cancel();
    if (!legacy) planner.release();
  }, [win]);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    let observing = true;
    const observer = new ResizeObserver(entries => {
      if (!observing) return;
      for (const entry of entries) if (mounted.current.has(entry.target)) dirty.current.add(entry.target as HTMLElement);
      if (frame.current !== undefined) return;
      const owner = latest.current?.port;
      if (!owner) return;
      const ref = owner.acceptedView.peek();
      frame.current = scheduler.frame(() => {
        frame.current = undefined;
        if (latest.current?.port === owner && owner.acceptedView.isCurrent(ref)) latest.current.sync();
      });
    });
    resize.current = observer;
    for (const node of mounted.current.keys()) observer.observe(node);
    return () => {
      observing = false;
      cancelFrame();
      observer.disconnect();
      observed.current.clear();
      resize.current = undefined;
    };
  }, [scheduler]);
  useLayoutEffect(() => {
    // A rendered generation already has its own sync; do not drain old RO work.
    cancelFrame();
    latest.current = { sync, port };
    sync();
    const box = el.current;
    const observer = resize.current;
    if (!box || !observer) return;
    if (active.current) { if (!observed.current.has(box)) { observer.observe(box); observed.current.add(box); } return; }
    const next = new Set<Element>([box, ...box.querySelectorAll("[data-o], .vspace, .live-tail, .conversation-items > *")]);
    for (const node of observed.current) if (!next.has(node)) observer.unobserve(node);
    for (const node of next) if (!observed.current.has(node)) observer.observe(node);
    observed.current = next;
  });

  const parts: VNode[] = [];
  if (!renderAcceptedView && range) {
    for (let i = range.first; i <= range.last; ) {
      const item = win.itemAt(i);
      if (item === undefined) break;
      // Project a contiguous loaded run together. Unloaded gaps are hard boundaries:
      // once the adjacent window loads, the next render joins the two groups.
      let end = i;
      const items = [item];
      while (end + 1 <= range.last) {
        const next = win.itemAt(end + 1);
        if (next === undefined) break;
        items.push(next);
        end++;
      }
      const { rows, nodeIdByRowId } = materializeHistoryPresentation(items, shells);
      const positions = new Map(items.map((entry, index) => [entry.node_id, i + index]));
      const rowAt = new Map<number, typeof rows>();
      for (const row of rows) {
        const nodeId = nodeIdByRowId.get(row.id);
        const position = nodeId === undefined ? undefined : positions.get(nodeId);
        if (position !== undefined) rowAt.set(position, [...(rowAt.get(position) ?? []), row]);
      }
      for (let position = i; position <= end; position++) {
        if (position === liveBoundary) parts.push(<div class="live-tail" key="live">{live}</div>);
        const grouped = rowAt.get(position);
        parts.push(grouped ? <div key={win.itemAt(position)?.node_id ?? position} data-o={position} data-node={win.itemAt(position)?.node_id} data-members={JSON.stringify(grouped.flatMap((row) => row.type === "steps" ? row.steps.map((step) => step.executionId) : []))} class="vrow">{grouped.map(renderRow)}</div>
          : <div key={`empty${position}`} data-o={position} />);
      }
      i = end + 1;
    }
  }

  // One parent/list owns the live slot whether its ordinal is inside or past the window.
  if (!renderAcceptedView && !parts.some(part => part.key === "live")) parts.push(<div class="live-tail" key="live">{live}</div>);

  return (
    <div class="scroll-frame">
    <div
      class="scroll"
      ref={el}
      tabIndex={0}
      onFocusIn={event => {
        const row = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-viewport-key]") : null;
        setFocusedKey(row && event.currentTarget.contains(row) ? row.dataset.viewportKey : undefined);
      }}
      onFocusOut={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFocusedKey(undefined);
      }}
      onClickCapture={(e) => {
        const heading = (e.target as Element).closest<HTMLElement>(".step summary");
        if (heading && !(legacy?.following ?? planner.following)) headingAnchor.current.capture(heading);
      }}
      onWheel={(e) => {
        if (e.deltaY < 0 && e.currentTarget.scrollHeight <= e.currentTarget.clientHeight) win.requestOlder();
        if (legacy) legacy.wheel(e.deltaY);
        else planner.gesture({ kind: "upward", upward: e.deltaY < 0 });
      }}
      onTouchStart={(e) => {
        if (!e.touches[0]) return;
        const y = e.touches[0].clientY;
        touchY.current = y;
        if (legacy) legacy.touchStart(y);
        else planner.gesture({ kind: "touch-start", y });
      }}
      onTouchMove={(e) => {
        if (!e.touches[0]) return;
        const y = e.touches[0].clientY;
        if (touchY.current !== undefined && y > touchY.current && e.currentTarget.scrollHeight <= e.currentTarget.clientHeight) win.requestOlder();
        touchY.current = y;
        if (legacy) legacy.touchMove(y);
        else planner.gesture({ kind: "touch-move", y });
      }}
      onKeyDown={(e) => {
        const upward = ["PageUp", "Home", "ArrowUp"].includes(e.key);
        if (upward && e.currentTarget.scrollHeight <= e.currentTarget.clientHeight) win.requestOlder();
        if (legacy) legacy.key(e.key);
        else planner.gesture({ kind: "upward", upward });
      }}
      onScroll={(e) => batch(() => {
        if (win.status.peek() === "loading") return;
        const b = e.currentTarget;
        const start = rowOrigin(b);
        const current = active.current;
        if (accepted) {
          const previous = planner.following;
          const mayFollow = win.viewportMayFollow(win.acceptedView.peek());
          const moved = current ? planner.accept(current.cut, { observation: { kind: "native", sample: b, origin: start, mayFollow } })
            : planner.observeUnbound(b, mayFollow);
          if (moved) {
            win.pathChanged.value = false;
            readingAnchor.current.capture(b, readingContext(accepted, () => win.acceptedView.isCurrent(accepted)));
          }
          tellWindow(b, start, planner.following, previous);
        } else if (legacy) {
          legacy.observe(b, () => {
            win.pathChanged.value = false;
            readingAnchor.current.capture(b);
          });
          tellWindow(b, start, legacy.following);
        }
      })}
    >
      {win.pathChanged.value ? <Notice tone="wait" actions={<Button variant="ghost" onClick={() => { win.pathChanged.value = false; }}>{t("common.close")}</Button>}>{t("convo.pathChanged")}</Notice> : null}
      {error !== undefined ? (
        <Notice tone="bad" actions={<Button onClick={() => { win.retry(); if (win.pendingNavigation && legacy) legacy.following = true; }}>{t("convo.retryLoad")}</Button>}>
          {t("convo.loadError", { message: error })}
        </Notice>
      ) : null}
      {total > 0 ? <div class="muted caption">{t("convo.total", { n: total })}</div> : null}
      {range && range.first > 0 && !win.isLoaded(range.first - 1) ? <div class="history-older"><Button variant="ghost" onClick={() => win.requestOlder()}>{t("convo.loadEarlier")}</Button></div> : null}
      <div class="vspace">{renderAcceptedView ? <conversationViewport.Provider value={viewport}>{renderAcceptedView(accepted!)}</conversationViewport.Provider> : parts}</div>
      <div ref={viewportExtent} class="conversation-viewport-minimum" aria-hidden="true" />
      {renderAcceptedView ? <div ref={fallbackProbe} class="conversation-height-token" aria-hidden="true" /> : null}
      {range && range.last + 1 < total ? <LoadingRows label={t("convo.loading")} rows={1} /> : null}
      {tailProgress ? <div key={tailProgress} data-tail-progress={tailProgress} class="caption muted" role="status">{t("convo.turnWorking")}</div> : null}
      {statusLine}
      {total === 0 && status === "loading" ? <LoadingRows label={t("convo.loading")} rows={5} /> : null}
      {total === 0 && !tailProgress && !accepted?.replyRows?.length && status === "ready" ? <EmptyState role="empty.conversation" title={t("convo.empty")} body={t("convo.emptyBody")} /> : null}
    </div>
      {!win.following.value ? (
        <div class="jump-newest">
          <Button variant="primary" onClick={() => { model.senderPageSelected(); if (legacy) legacy.following = true; win.jumpToEnd(); }}>{t("convo.newer")}</Button>
        </div>
      ) : null}
    </div>
  );
}
