import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { effect, useComputed, useSignal, type ReadonlySignal } from "@preact/signals";
import type { AppModel } from "../../../ui-core/src";
import { documentTabGap, documentTabBody } from "../system/components/DocumentTabs";
import { focusConversationTab } from "./conversation-arrangement-menu";

type Lease = NonNullable<ReturnType<AppModel["captureTabMove"]>>;
type Box = { left: number; top: number; width: number; height: number };
type Drop = { act: Parameters<Lease["commit"]>[0]; box: Box; line?: true };
type Point = { x: number; y: number };

function target(root: HTMLElement, model: AppModel, lease: Lease, id: string, { x, y }: Point): Drop | undefined {
  const hit = root.ownerDocument.elementFromPoint(x, y);
  const pane = hit?.closest<HTMLElement>("[data-conversation-thread]");
  if (!pane || pane.parentElement !== root) return;
  const view = model.conversationProjection.peek();
  const group = view?.panes.find(group => group.selected.selected === pane.dataset.conversationThread);
  if (!group) return;
  const lane = hit?.closest<HTMLElement>("[data-document-tab-lane]");
  if (lane) {
    const gap = documentTabGap(lane, id, x);
    if (!gap) return;
    const act = { kind: "move", id, target: gap.target, side: gap.side } as const;
    if (lease.can(act)) return { act, line: true, box: gap.box };
    return;
  }
  const body = documentTabBody(pane, hit);
  if (!body) return;
  const { left, width, top, height, right, bottom } = body;
  const toRight = right - x, toBottom = bottom - y;
  const rightThird = toRight < width / 3, lowerThird = toBottom < height / 3;
  const kind = rightThird && (!lowerThird || toRight <= toBottom) ? "right" : lowerThird ? "below" : undefined;
  if (kind) {
    const act = { kind, id, anchor: group.selected.key } as const;
    if (lease.can(act)) return { act, box: kind === "right"
      ? { left: left + width / 2, top, width: width / 2, height }
      : { left, top: top + height / 2, width, height: height / 2 } };
  }
  if (group.tabs.includes(id)) return;
  const last = group.tabs.at(-1);
  if (!last) return;
  const act = { kind: "move", id, target: last, side: "after" } as const;
  if (lease.can(act)) return { act, box: { left, top, width, height } };
}

type Paint = Point & { id: string; name: string; drop?: Drop };

/** One desktop gesture owner for all strips; the Page lease remains the only writer. */
export function useConversationTabDrag(root: RefObject<HTMLDivElement>, model: AppModel, enabled: boolean) {
  const paint = useSignal<Paint>();
  const draggedTab = useComputed(() => paint.value?.id);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || !enabled) return;
    const win = node.ownerDocument.defaultView!;
    const scope = new AbortController();
    const listen = { capture: true, signal: scope.signal };
    let drag: { id: string; name: string; pointer: number; start: Point; lease: Lease; active: boolean } | undefined;
    let ignoreClick = false;
    let stopWatching: (() => void) | undefined;
    const end = () => {
      const held = drag;
      drag = undefined;
      stopWatching?.();
      stopWatching = undefined;
      if (!held?.active) return;
      ignoreClick = true;
      if (node.hasPointerCapture(held.pointer)) node.releasePointerCapture(held.pointer);
      paint.value = undefined;
    };
    win.addEventListener("pointerdown", event => {
      if (drag) { end(); return; }
      ignoreClick = false;
      if (event.button !== 0 || !event.isPrimary || (event.pointerType !== "mouse" && event.pointerType !== "pen")) return;
      const tab = (event.target as Element | null)?.closest?.<HTMLElement>("[role=tab][data-conversation-tab]");
      const id = tab?.dataset.conversationTab, name = tab?.querySelector("[data-truncatable]")?.textContent;
      if (!tab || !node.contains(tab) || !id || !name) return;
      const lease = model.captureTabMove(id);
      if (!lease) return;
      drag = { id, name, pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, lease, active: false };
      stopWatching = effect(() => { if (!lease.valid()) end(); });
    }, listen);
    win.addEventListener("mousedown", event => { if (drag && event.button !== 0) end(); }, listen);
    win.addEventListener("pointermove", event => {
      const held = drag;
      if (!held || event.pointerId !== held.pointer) return;
      if (event.buttons !== 1 || !held.lease.valid()) { end(); return; }
      const point = { x: event.clientX, y: event.clientY };
      if (!held.active) {
        if (Math.hypot(point.x - held.start.x, point.y - held.start.y) < 5) return;
        held.active = true;
        node.setPointerCapture(event.pointerId);
      }
      event.preventDefault();
      paint.value = { ...point, id: held.id, name: held.name, drop: target(node, model, held.lease, held.id, point) };
    }, listen);
    win.addEventListener("pointerup", event => {
      const held = drag;
      if (!held || event.pointerId !== held.pointer) return;
      const drop = held.active && target(node, model, held.lease, held.id, { x: event.clientX, y: event.clientY });
      end();
      if (drop && held.lease.commit(drop.act) && drop.act.kind === "move") focusConversationTab(held.id);
    }, listen);
    const lost = (event: PointerEvent) => { if (drag?.pointer === event.pointerId) end(); };
    win.addEventListener("pointercancel", lost, listen);
    node.addEventListener("lostpointercapture", lost, listen);
    win.addEventListener("blur", event => { if (event.target === win) end(); }, listen);
    win.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !drag?.active) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      end();
    }, listen);
    win.addEventListener("click", event => {
      if (!ignoreClick || event.detail === 0) return;
      ignoreClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, listen);
    win.addEventListener("dragstart", event => { if (drag) event.preventDefault(); }, listen);
    return () => { end(); scope.abort(); };
  }, [enabled, model, paint, root]);
  return { paint, draggedTab };
}

export function ConversationTabDragPaint({ state }: { state: ReadonlySignal<Paint | undefined> }) {
  const paint = state.value;
  return paint ? <>
    {paint.drop && <div aria-hidden="true" class={paint.drop.line ? "conversation-tab-insertion" : "conversation-tab-drop"} style={paint.drop.box} />}
    <div aria-hidden="true" class="conversation-tab-copy" style={{ left: paint.x, top: paint.y }}>{paint.name}</div>
  </> : null;
}
