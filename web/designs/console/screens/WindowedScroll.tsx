import { commands, invokeCommand } from "../../../ui-core/src/commands";
import { refusalWords } from "../../../ui-core/src/refusal-words";
import { historyViewportRange } from "./historyViewportRange";
import type { HistoryViewportRange } from "../../../ui-core/src/history-branch-marks";
import { useShellExtent } from "../system/shell-extent";
// One contiguous loaded history run. Unknown edges have indicators, never estimated space.
import { batch } from "@preact/signals-core";
import type { ComponentChildren, JSX, Ref } from "preact";
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type AppModel, type ConversationWindow } from "../../../ui-core/src";
import { SchedulerContext } from "../system/scheduler-context";
import { PlaybackOwner } from "../system/playback";
import { Button, IconButton } from "../system/components/Button";
import { EmptyState } from "../system/components/EmptyState";
import { LoadingRows } from "../system/components/LoadingRows";
import { Notice } from "../system/components/Notice";

import { scrollTarget } from "../../../ui-core/src/scroll-intent";
import { conversationViewport, type MountedViewport } from "./conversationViewport";
import type { WindowAcceptedSnapshot } from "../../../ui-core/src/window";
import { CurrentScrollSync, type ScrollViewPort } from "./scrollTransaction";
import { HeadingAnchor, ReadingAnchor, type ReadingContext } from "./scrollIntent";

import type { ViewportCorrection } from "../../../ui-core/src/viewport-planner";
import { viewportTrace } from "./viewportTrace";

type ScrollReveal = { current: ((node: HTMLElement) => void) | undefined };

function scrollCorrection(box: HTMLElement, target: number): number | undefined {
  return scrollTarget(box, target, 1 / (box.ownerDocument.defaultView?.devicePixelRatio || 1));
}

function writeScrollPosition(box: HTMLElement, target: number | undefined, diagnostic?: { path: string; trigger: string; readingAnchor: ReturnType<ReadingAnchor["diagnosticAnchor"]> }): void {
  const offset = target === undefined ? undefined : scrollCorrection(box, target);
  if (offset === undefined) return;
  const before = viewportTrace && box.scrollTop;
  box.scrollTop = offset;
  viewportTrace?.record(box, "write", { ...diagnostic, before, target, offset });
}

function revealPosition(box: HTMLElement, node: HTMLElement): number {
  const viewportTop = box.getBoundingClientRect().top + box.clientTop;
  const rect = node.getBoundingClientRect();
  const start = rect.top - viewportTop, end = rect.bottom - viewportTop - box.clientHeight;
  // Match nearest-edge reveal: a row spanning both edges is already visible.
  if (start < 0 && end > 0) return box.scrollTop;
  return box.scrollTop + (start < 0 ? Math.max(start, end) : end > 0 ? Math.min(start, end) : 0);
}

type SlotMeasurement = import("./conversationViewport").SlotMeasurement;
type MountedRow = { key: string; measurement?: SlotMeasurement };

type HeldRef<T> = { current: T };

/** Context can outlive a render; none of these functions closes over its reader or scroll port. */
function useMountedViewport(inputs: Omit<import("./conversationViewport").ConversationViewport, "commit" | "mount">,
  active: HeldRef<MountedViewport | undefined>, mounted: HeldRef<Map<Element, MountedRow>>,
  byKey: HeldRef<Map<string, HTMLElement>>, dirty: HeldRef<Set<HTMLElement>>, resize: HeldRef<ResizeObserver | undefined>, boundaries: HeldRef<Map<Element, HTMLElement>>) {
  const mount = useCallback((key: string, element: HTMLElement | null, measurement?: SlotMeasurement) => {
    const old = byKey.current.get(key);
    if (old) {
      for (const boundary of mounted.current.get(old)?.measurement?.boundaries ?? []) {
        resize.current?.unobserve(boundary);
        boundaries.current.delete(boundary);
      }
      resize.current?.unobserve(old);
      mounted.current.delete(old); dirty.current.delete(old); byKey.current.delete(key);
    }
    if (element) {
      mounted.current.set(element, { key, measurement }); byKey.current.set(key, element); dirty.current.add(element);
      resize.current?.observe(element);
      for (const boundary of measurement?.boundaries ?? []) {
        boundaries.current.set(boundary, element);
        resize.current?.observe(boundary);
      }
    }
  }, []);
  const commit = useCallback((viewport: MountedViewport | undefined) => { active.current = viewport; }, []);
  return useMemo(() => ({ ...inputs, mount, commit }), [inputs.planner, inputs.scope, inputs.measurementContext, inputs.publication, inputs.fallback, inputs.focusedKey, inputs.playingKey, inputs.anchor]);
}

export type WindowScrollModel = Pick<AppModel,'t'>;

/** The shared History scrollport; only a measured window supplies viewport handlers. */
export function HistoryViewport({ scrollRef, bindings, footer, children }: {
  scrollRef?: Ref<HTMLDivElement>; bindings?: JSX.HTMLAttributes<HTMLDivElement>;
  footer?: ComponentChildren; children: ComponentChildren;
}) {
  return <div class="scroll-frame"><div class="scroll" data-conversation-history tabIndex={0} ref={scrollRef} {...bindings}>{children}</div>{footer}</div>;
}

export function HistoryTotal({ t, total }: { t: AppModel["t"]["value"]; total: number | undefined }) {
  return total !== undefined && total > 0 ? <div class="muted caption">{t("convo.total", { n: total })}</div> : null;
}

export function EmptyHistory({ t, send }: { t: AppModel["t"]["value"]; send?: boolean }) {
  return <EmptyState role="empty.conversation" title={t("convo.empty")} body={send ? t("convo.emptyBody") : undefined} />;
}

export function WindowedScroll({ model, win, hasOwnSend, renderAcceptedView, onVisibleNodes, onVisibleHistoryRange, onViewportCommitted, reveal }: { model: WindowScrollModel; win: ConversationWindow; hasOwnSend?: boolean; renderAcceptedView: (ref: WindowAcceptedSnapshot) => ComponentChildren; reveal?: ScrollReveal | undefined; onViewportCommitted?: (snapshot: WindowAcceptedSnapshot) => void; onVisibleNodes?: (snapshot: WindowAcceptedSnapshot, ids: readonly string[]) => void; onVisibleHistoryRange?: (snapshot: WindowAcceptedSnapshot, demand: HistoryViewportRange | undefined) => void }) {
  const scheduler = useContext(SchedulerContext);
  const port: ScrollViewPort<object> = win;
  const t = model.t.value;
  win.version.value; // redraw on every change the window reports
  const status = win.status.value;
  const error = win.error.value;
  const [, invalidateAccepted] = useState(0);
  useLayoutEffect(() => {
    return win.acceptedView.subscribe(() => invalidateAccepted(value => value + 1));
  }, [win]);
  const accepted = win.acceptedView.peek();
  const total = accepted.total;
  const el = useRef<HTMLDivElement>(null);
  const viewportExtent = useShellExtent<HTMLDivElement>("block");
  const range = accepted.range;
  const writer = useRef(new CurrentScrollSync());
  useLayoutEffect(() => () => { writer.current.dispose(); headingAnchor.current.clear(); }, []);
  const headingAnchor = useRef(new HeadingAnchor());
  const touchY = useRef<number | undefined>(undefined);
  const readingAnchor = useRef(new ReadingAnchor());

  const active = useRef<MountedViewport>();
  const [focusedKey, setFocusedKey] = useState<string>();
  const playing = useContext(PlaybackOwner).playing.value;
  const playingKey = playing && el.current?.contains(playing) ? playing.closest<HTMLElement>("[data-viewport-key]")?.dataset.viewportKey : undefined;
  const planner = win.viewportPlanner;
  const measurementContext = win.acceptedView.currentCapability;
  const fallbackProbe = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(0);
  const mounted = useRef(new Map<Element, MountedRow>());
  const byKey = useRef(new Map<string, HTMLElement>());
  const dirty = useRef(new Set<HTMLElement>());
  const resize = useRef<ResizeObserver>();
  const boundaries = useRef(new Map<Element, HTMLElement>());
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
    publication: accepted, fallback, focusedKey, playingKey }, active, mounted, byKey, dirty, resize, boundaries);
  const tellWindow = (box: HTMLElement, start: number, following: boolean, previousFollowing?: boolean) => {
    const top = box.scrollTop - start;
    const current = active.current;
    const plan = previousFollowing === undefined ? undefined : planner.result.peek();
    const index = plan?.cut === current?.cut ? plan?.topIndex : undefined;
    const ordinal = index === undefined ? undefined : current?.ordinals[index];
    win.view(top, box.clientHeight, following, previousFollowing === undefined ? undefined : { ordinal, totalHeight: plan?.extent ?? Math.max(0, box.scrollHeight - start), range: accepted?.range, previousFollowing });
    setFallback(fallbackProbe.current?.getBoundingClientRect().height ?? 0);
    if ((onVisibleNodes || onVisibleHistoryRange) && accepted && win.acceptedView.isCurrent(accepted)) {
      const measured = current && plan?.cut === current.cut ? plan.visibleMeasuredKeys.filter(key => byKey.current.has(key)) : [];
      if (onVisibleNodes) {
        const ids = current ? measured.flatMap(key => {
          const id = current.nodeIds[current.cut.keys.indexOf(key)];
          return id === undefined ? [] : [id];
        }) : [];
        onVisibleNodes(accepted, ids);
      }
      if (onVisibleHistoryRange) onVisibleHistoryRange(accepted, current && accepted.range ? historyViewportRange(accepted.revision, accepted.range,
        current.branchBoundaries, measured.map(key => current.historyStarts[current.cut.keys.indexOf(key)])) : undefined);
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
      if ([win.bodies.get(node)?.text, win.bodies.get(node, entry.item.source.itemIdentity)?.text].some(text => text !== undefined && text !== canonical)) return;
      return canonical;
    },
    isCurrent,
  });

  const origin = useRef<number | undefined>(undefined);
  const rowOrigin = (box: HTMLElement): number => {
    const rows = box.querySelector<HTMLElement>(".vspace");
    return rows ? rows.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - box.clientTop : 0;
  };
  // Pointers held down inside this Conversation (Studio issue 752): while one is held, Studio does not move the
  // Conversation; the pass waits and runs once at the release, from the state the person left. A reveal asked
  // meanwhile waits with it (the latest one) and is applied then, if its row is still here.
  const held = useRef(new Set<number>());
  const waited = useRef<{ reveal?: HTMLElement }>();
  // Model coordinates start at the measured rows, excluding captions and edge indicators.
  const sync = (revealNode?: HTMLElement, trigger = "commit") => {
    const box = el.current;
    if (!box || win.status.peek() === "loading" || !win.acceptedView.isCurrent(accepted)) return;
    if (held.current.size) { waited.current = { reveal: revealNode ?? waited.current?.reveal }; return; }
    let start = 0;
    let measurements: [string, number][] = [];
    let previousFollowing = win.following.peek();
    const transact = () => writer.current.run(port, {
        measure: (ref) => {
          if (ref !== accepted) return;
          start = rowOrigin(box);
          const current = active.current;
          viewportTrace?.record(box, trigger, { origin: start, range: accepted.range, total: accepted.total,
            readingAnchor: readingAnchor.current.diagnosticAnchor(), olderControl: !!box.querySelector(".history-older"), overflowAnchor: getComputedStyle(box).overflowAnchor });
          if (current) {
            measurements = [];
            for (const node of dirty.current) {
              const row = mounted.current.get(node);
              if (row) {
                const { key } = row;
                const height = row.measurement ? row.measurement.height() : node.getBoundingClientRect().height;
                if (height === undefined) continue;
                measurements.push([key, height]);
                if (viewportTrace) {
                  const beforeHeight = viewportTrace.height(node, height);
                  if (beforeHeight !== height) viewportTrace.recordData("row-measure", { trigger, row: key, beforeHeight, height });
                }
              }
            }
            dirty.current.clear();
          }
        },
        plan: (_ref, request) => {
          const context = readingContext(accepted, () => port.acceptedView.isCurrent(_ref) && win.acceptedView.isCurrent(accepted));

          const heading = headingAnchor.current.peek();
          const current = active.current;
          const revealed = revealNode !== undefined && box.contains(revealNode);
          const delta = revealed || heading ? undefined : readingAnchor.current.correction(box, context);
          let movedToReveal = false;
          return {
            ownsScrollRequest: revealed,
            consume: () => {
              // Reveal supersedes only the request qualified to this accepted view.
              if (revealed && request && !port.consumeScroll(_ref, request.id)) return false;
              if (heading) headingAnchor.current.consume(heading);
            },
            write: () => {
              previousFollowing = planner.following;
              const observation = { kind: revealed ? "measured" as const : "native" as const, sample: box, origin: start, mayFollow: win.viewportMayFollow(accepted) };
              const correction = revealed ? {} : {
                heading: heading ? box.scrollTop + heading.delta : undefined,
                reading: !heading && delta !== undefined ? box.scrollTop + delta : undefined,
                request: request === undefined ? undefined : request.target + start,
                origin: origin.current === undefined || origin.current === start ? undefined : box.scrollTop + start - origin.current,
              };
              const replacementAnchor = current && planner.result.peek()?.cut !== current.cut ? current.anchor : undefined;
              // The correction is this pass's argument; its target comes back from the pass, never from the published plan.
              const pass = current ? planner.accept(current.cut, { measurements, observation, correction,
                ...(replacementAnchor ? { anchor: replacementAnchor } : {}),
              }) : undefined;
              const moved = pass ? pass.moved
                : revealed ? (planner.observePosition(box), false) : planner.observeUnbound(box, observation.mayFollow);
              if (moved) {
                win.pathChanged.value = false;
                if (!planner.following) readingAnchor.current.capture(box, context);
              }
              if (!context.isCurrent()) return;
              const plan = current && planner.result.peek();
              if (current && plan) for (const { from, to, node } of current.spacers) {
                const height = `${plan.offsets[to]! - plan.offsets[from]!}px`;
                if (node.style.height !== height) {
                  const beforeHeight = viewportTrace && node.style.height;
                  node.style.height = height;
                  viewportTrace?.recordData("spacer", { trigger, from, to, beforeHeight, height });
                }
              }
              // This is the only writer. Merely reading the final position must not arm an echo.
              // Spacer writes can move the reading anchor or clamp the native offset.
              // Resolve the DOM correction against that geometry, not the pre-write sample.
              let selected: ViewportCorrection | undefined;
              if (revealed) {
                const target = revealPosition(box, revealNode);
                selected = { target, source: "reveal" };
                movedToReveal = scrollCorrection(box, target) !== undefined;
                if (movedToReveal) planner.submit("detach");
              } else {
                const committedReading = current && !heading ? readingAnchor.current.correction(box, context) : undefined;
                if (committedReading !== undefined) {
                  selected = planner.correctionTarget({ ...correction, reading: box.scrollTop + committedReading }, "reading-after-spacers");
                } else {
                  selected = pass ? pass.target : planner.correctionTarget(correction);
                  if (selected?.source === "keyed-anchor" && replacementAnchor) {
                    const row = byKey.current.get(replacementAnchor.key);
                    const rect = row && box.contains(row) ? row.getBoundingClientRect() : undefined;
                    if (rect && rect.height > 0) {
                      const top = box.getBoundingClientRect().top + box.clientTop;
                      selected = { source: "keyed-anchor", target: box.scrollTop + rect.top - top + (replacementAnchor.insideRow ?? 0) - replacementAnchor.viewportOffset };
                    }
                  }
                }
              }
              const target = selected?.target;
              writeScrollPosition(box, target === "end" ? box.scrollHeight : target, viewportTrace && selected ? {
                path: selected.source, trigger: revealed ? "reveal" : trigger, readingAnchor: readingAnchor.current.diagnosticAnchor(),
              } : undefined);
              // Native events and later layout samples both start at the achieved offset.
              if (current) planner.update(current.cut, { observation: { kind: "measured", sample: box, origin: start }, anchor: null });
              else planner.observePosition(box);
              tellWindow(box, start, planner.following, previousFollowing);
              origin.current = start;
            },
            capture: () => {
              readingAnchor.current.capture(box, context, !planner.following && (revealed ? !movedToReveal : !heading && !request));
            },
          };
        },
    });
    const cut = active.current?.cut;
    const result = cut ? batch(transact) : transact();
    if (result === "committed" && cut && planner.result.peek()?.cut === cut && win.acceptedView.isCurrent(accepted)) {
      onViewportCommitted?.(accepted);
    }
  };

  // One frame belongs to this mounted scroll root; RO delivery only invalidates it.
  const observed = useRef(new Set<Element>());
  const frame = useRef<(() => void) | undefined>(undefined);
  const latest = useRef<{ sync: (node?: HTMLElement, trigger?: string) => void; port: ScrollViewPort<object> }>();
  useLayoutEffect(() => {
    if (!reveal) return;
    reveal.current = sync;
    return () => { reveal.current = undefined; };
  });
  const cancelFrame = () => {
    frame.current?.();
    frame.current = undefined;
  };
  // Navigation retires this binding. Invalidate scroll work even without ResizeObserver. The held pointers and the
  // waiting reveal belong to this reader: they are dropped with it, so the next reader follows from its first pass.
  useLayoutEffect(() => () => {
    latest.current = undefined;
    active.current = undefined;
    held.current.clear();
    waited.current = undefined;
    cancelFrame();
    writer.current.cancel();
    planner.release();
  }, [win]);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    let observing = true;
    const observer = new ResizeObserver(entries => {
      if (!observing) return;
      for (const { target } of entries) {
        const row = boundaries.current.get(target) ?? (mounted.current.has(target) ? target as HTMLElement : undefined);
        if (row) dirty.current.add(row);
      }
      if (frame.current !== undefined) return;
      const owner = latest.current?.port;
      if (!owner) return;
      const ref = owner.acceptedView.peek();
      frame.current = scheduler.frame(() => {
        frame.current = undefined;
        if (latest.current?.port === owner && owner.acceptedView.isCurrent(ref)) latest.current.sync(undefined, "resize");
      });
    });
    resize.current = observer;
    for (const node of mounted.current.keys()) observer.observe(node);
    for (const node of boundaries.current.keys()) observer.observe(node);
    return () => {
      observing = false;
      cancelFrame();
      observer.disconnect();
      observed.current.clear();
      resize.current = undefined;
    };
  }, [scheduler]);
  useLayoutEffect(() => {
    const view = el.current?.ownerDocument.defaultView;
    if (!view) return;
    // Every way a press can end releases it, so the wait can never stay held.
    const release = (event: Event) => {
      if (event.type === "blur") {
        // Only the window's own blur ends a press (its target is the window this listens on); an element's blur
        // inside the page, which reaches this capture listener too, does not.
        if (event.target !== event.currentTarget) return;
        held.current.clear();
      } else if (!held.current.delete((event as PointerEvent).pointerId)) return;
      const pending = waited.current;
      if (held.current.size || !pending) return;
      waited.current = undefined;
      latest.current?.sync(pending.reveal, "release");
    };
    const ends = ["pointerup", "pointercancel", "lostpointercapture", "blur"] as const;
    for (const type of ends) view.addEventListener(type, release, true);
    return () => { for (const type of ends) view.removeEventListener(type, release, true); };
  }, []);
  useLayoutEffect(() => {
    // A rendered generation already has its own sync; do not drain old RO work.
    cancelFrame();
    latest.current = { sync, port };
    sync();
    const box = el.current;
    const observer = resize.current;
    if (!box || !observer) return;
    if (!observed.current.has(box)) { observer.observe(box); observed.current.add(box); }
  });

  return (
    <HistoryViewport scrollRef={el} bindings={{
      onPointerDownCapture: event => { if (event.button === 0) held.current.add(event.pointerId); },
      onFocusIn: event => {
        const row = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-viewport-key]") : null;
        setFocusedKey(row && event.currentTarget.contains(row) ? row.dataset.viewportKey : undefined);
      },
      onFocusOut: event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFocusedKey(undefined);
      },
      onClickCapture: (e) => {
        const heading = (e.target as Element).closest<HTMLElement>(".step summary");
        if (heading && !planner.following) headingAnchor.current.capture(heading);
      },
      onWheel: (e) => {
        viewportTrace?.record(e.currentTarget, "wheel", { deltaY: e.deltaY, deltaMode: e.deltaMode });
        if (e.deltaY < 0 && e.currentTarget.scrollHeight <= e.currentTarget.clientHeight) win.requestOlder();
        planner.gesture({ kind: "upward", upward: e.deltaY < 0 });
      },
      onTouchStart: (e) => {
        if (!e.touches[0]) return;
        const y = e.touches[0].clientY;
        touchY.current = y;
        viewportTrace?.record(e.currentTarget, "touch-start", { y });
        planner.gesture({ kind: "touch-start", y });
      },
      onTouchMove: (e) => {
        if (!e.touches[0]) return;
        const y = e.touches[0].clientY;
        if (touchY.current !== undefined && y > touchY.current && e.currentTarget.scrollHeight <= e.currentTarget.clientHeight) win.requestOlder();
        touchY.current = y;
        viewportTrace?.record(e.currentTarget, "touch-move", { y });
        planner.gesture({ kind: "touch-move", y });
      },
      onKeyDown: (e) => {
        const upward = ["PageUp", "Home", "ArrowUp"].includes(e.key);
        if (upward || ["PageDown", "End", "ArrowDown", " "].includes(e.key)) viewportTrace?.record(e.currentTarget, "keyboard", { key: e.key });
        if (upward && e.currentTarget.scrollHeight <= e.currentTarget.clientHeight) win.requestOlder();
        planner.gesture({ kind: "upward", upward });
      },
      onScroll: (e) => batch(() => {
        const b = e.currentTarget;
        viewportTrace?.record(b, "native-scroll");
        if (win.status.peek() === "loading") return;
        const start = rowOrigin(b);
        const current = active.current;
        const previous = planner.following;
        const mayFollow = win.viewportMayFollow(win.acceptedView.peek());
        const moved = current ? planner.accept(current.cut, { observation: { kind: "native", sample: b, origin: start, mayFollow } }).moved
          : planner.observeUnbound(b, mayFollow);
        if (moved) {
          win.pathChanged.value = false;
          readingAnchor.current.capture(b, readingContext(accepted, () => win.acceptedView.isCurrent(accepted)));
        }
        tellWindow(b, start, planner.following, previous);
      }),
    }} footer={!win.following.value ? <div class="jump-newest">
      <IconButton floating glyph="conversation.newest" label={t(commands["conversation.newest"].name)} onClick={() => invokeCommand("conversation.newest", { newest: () => win.jumpToEnd() })} />
    </div> : null}>
      {win.pathChanged.value ? <Notice tone="wait" actions={<IconButton glyph="settings.close" label={t("common.close")} onClick={() => { win.pathChanged.value = false; }} />}>{t("convo.pathChanged")}</Notice> : null}
      {error !== undefined ? (
        <Notice tone="bad" actions={<Button variant="retry" onClick={() => win.retry()}>{t("action.retry")}</Button>}>
          {typeof error === "string" ? t("refusal.read") : refusalWords(t, "read", error)}
        </Notice>
      ) : null}
      <HistoryTotal t={t} total={total} />
      {range && range.first > 0 && !win.isLoaded(range.first - 1) ? <div class="history-older"><Button variant="ghost" onClick={() => win.requestOlder()}>{t("convo.loadEarlier")}</Button></div> : null}
      <div class="vspace"><conversationViewport.Provider value={viewport}>{renderAcceptedView(accepted)}</conversationViewport.Provider></div>
      <div ref={viewportExtent} class="conversation-viewport-minimum" aria-hidden="true" />
      <div ref={fallbackProbe} class="conversation-height-token" aria-hidden="true" />
      {range && range.last + 1 < total ? <LoadingRows label={t("convo.loading")} rows={1} /> : null}
      {total === 0 && status === "loading" ? <LoadingRows label={t("convo.loading")} rows={5} /> : null}
      {total === 0 && !accepted?.replyRows?.length && status === "ready" && !hasOwnSend ? <EmptyHistory t={t} send /> : null}
    </HistoryViewport>
  );
}
