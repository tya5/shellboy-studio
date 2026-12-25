import { historyBoundaries } from "./historyViewportRange";
import { useContext, useLayoutEffect, useMemo } from "preact/hooks";
import { conversationViewport, type SlotMeasurement } from "./conversationViewport";
import type { ViewportCut } from "../../../ui-core/src/viewport-planner";
import { Fragment, type ComponentChildren, type RefCallback } from 'preact';
import { canonicalSavedItemKey, type WorkGroup } from "../../../ui-core/src/conversation-items";
import type { OwnSend } from '../../../ui-core/src/model';
import type { PositionedOwnSendRow } from '../../../ui-core/src/own-send-presentation';

/** Internal normalized presentation input, not a Core wire DTO or a body proof. */
export type ConversationItemSource = import("../../../ui-core/src/conversation-items").NormalizedSavedItem;
export interface ConversationItem {
  readonly placedReply?: import("../../../ui-core/src/conversation-items").ProjectedSavedItem["placedReply"];
  readonly classification?: import("../../../ui-core/src/conversation-items").CanonicalCase;
  key: string;
  source: ConversationItemSource;
  readonly presentationContainer?: string;
}
export interface ConversationToolSummary {
  anchorKey: string;
  memberKeys: readonly string[];
  executionIds: readonly string[];
}
export interface WindowedWorkGroup {
  readonly headingRef: RefCallback<HTMLElement>;
  readonly membersRef: RefCallback<HTMLDivElement>;
}
interface Props<Group extends WorkGroup> {
  savedById?: ReadonlyMap<string, import("../../../data/src/protocol").HistoryItem>;
  sequence?: readonly ({ kind: "conversation"; itemKey: string } | { kind: "work"; groupKey: string })[];
  workGroups?: readonly Group[];
  renderWorkGroup?: (group: Group, children: ComponentChildren, window?: WindowedWorkGroup) => ComponentChildren;
  groupOpen?: ReadonlyMap<string, boolean>;
  items: readonly ConversationItem[];
  toolSummaries?: readonly ConversationToolSummary[];
  partitionUnknownKeys?: readonly string[];
  renderItem: (item: ConversationItem) => ComponentChildren;
  renderBefore?: (item: ConversationItem) => ComponentChildren;
  trailing?: ComponentChildren;
  localRegion?: { readonly kind: "unqualified"; readonly tailRows: readonly PositionedOwnSendRow[]; readonly deferredInputs?: ReadonlyMap<string, OwnSend | undefined>; readonly renderRow: (row: OwnSend | Extract<PositionedOwnSendRow, { kind: "live" }>) => ComponentChildren };
  paintsBranchMark?: (item: ConversationItem) => boolean;
  isItemAbsent?: (item: ConversationItem) => boolean;
  isItemHidden?: (item: ConversationItem) => boolean;
  renderHeading?: (summary: ConversationToolSummary) => ComponentChildren;
}

function localKey(tail: PositionedOwnSendRow): string {
  if (tail.kind === "live") return tail.item.key;
  const id = tail.row.messageId;
  return id === undefined ? `own:${tail.row.operationId}` : canonicalSavedItemKey(id, JSON.stringify([id, "/content/0"]));
}

/** Projection owns classification and membership; presentation only follows its sequence. */
export function ConversationItems<Group extends WorkGroup>({ items, toolSummaries = [], renderItem, renderHeading, renderBefore, trailing, paintsBranchMark, isItemAbsent, isItemHidden, sequence, workGroups, renderWorkGroup,localRegion, savedById, groupOpen }: Props<Group>) {
  const normalizedSequence = sequence ?? (localRegion ? items.map(item => ({ kind: "conversation" as const, itemKey: item.key })) : undefined);
  const normalizedGroups = workGroups ?? [];
  const normalizedRenderWorkGroup = renderWorkGroup ?? ((_group: Group, children: ComponentChildren) => children);
  const viewport = useContext(conversationViewport);
  const indexed = useMemo(() => {
    if (!normalizedSequence) return undefined;
    const byKey = new Map(items.map(item => [item.key, item]));
    const containerAt = (position: number): string | undefined => {
      const entry = normalizedSequence[position];
      if (!entry || entry.kind !== "conversation") return undefined;
      return byKey.get(entry.itemKey)?.presentationContainer;
    };
    // A span may cross only work entries. Any unowned conversation or crossing
    // association invalidates every intersecting span, leaving canonical order intact.
    const candidates = new Map<string, { start: number; end: number }>();
    for (let index = 0; index < normalizedSequence.length; index++) {
      const container = containerAt(index);
      if (!container) continue;
      const candidate = candidates.get(container);
      candidates.set(container, { start: candidate?.start ?? index, end: index });
    }
    const invalidContainers = new Set<string>();
    for (const [container, span] of candidates) {
      if (!normalizedSequence.slice(span.start, span.end + 1).every((entry, offset) => entry.kind === "work" || containerAt(span.start + offset) === container)) invalidContainers.add(container);
      for (const [other, otherSpan] of candidates) {
        if (other !== container && span.start <= otherSpan.end && otherSpan.start <= span.end) {
          invalidContainers.add(container); invalidContainers.add(other);
        }
      }
    }
    const spans = new Map<number, { end: number; container: string }>();
    for (const [container, span] of candidates) if (!invalidContainers.has(container)) spans.set(span.start, { end: span.end, container });
    const units: { key: string; start: number; end: number; container?: string }[] = [];
    for (let index = 0; index < normalizedSequence.length; index++) {
      const entry = normalizedSequence[index]!;
      const span = spans.get(index);
      units.push({ key: span ? `answer:${span.container}` : entry.kind === "work" ? `work:${entry.groupKey}` : `item:${entry.itemKey}`,
        start: index, end: span?.end ?? index, container: span?.container ?? (entry.kind === "conversation" && !invalidContainers.has(containerAt(index) ?? "") ? containerAt(index) : undefined) });
      if (span) index = span.end;
    }
    return { byKey, units };
  }, [normalizedSequence, items]);
  const grouped = useMemo(() => new Map(normalizedGroups.map(group => [group.key, group])), [workGroups]);
  const tailRows = localRegion?.tailRows;
  const deferredInputs = localRegion?.deferredInputs;
  const localByPosition = useMemo(() => {
    const positions = new Map<number, PositionedOwnSendRow[]>();
    for (const tail of tailRows ?? []) {
      const rows = positions.get(tail.afterSequenceIndex) ?? [];
      rows.push(tail);
      positions.set(tail.afterSequenceIndex, rows);
    }
    return positions;
  }, [tailRows]);
  type Slot = { key: string; item?: ConversationItem; group?: Group; container?: string; heading?: boolean; headingIndex?: number; local?: PositionedOwnSendRow };
  const standalone = viewport === undefined;
  const slots = useMemo(() => {
    if (!indexed || !normalizedSequence) return [];
    const result: Slot[] = [];
    const appendLocal = (position: number, container?: string) => {
      for (const local of localByPosition.get(position) ?? []) result.push({ key: `item:${localKey(local)}`, local, container });
    };
    appendLocal(-1);
    for (const unit of indexed.units) for (let position = unit.start; position <= unit.end; position++) {
      const entry = normalizedSequence[position]!;
      const container = unit.key.startsWith("answer:") ? unit.container : undefined;
      if (entry.kind === "conversation") {
        const item = indexed.byKey.get(entry.itemKey);
        if (item && !isItemAbsent?.(item)) result.push({ key: `item:${entry.itemKey}`, item, container });
        appendLocal(position, container);
        continue;
      }
      const group = grouped.get(entry.groupKey);
      if (!group) { appendLocal(position, container); continue; }
      // Matched deferred inputs are not Work items while Studio still owns their text.
      const members = deferredInputs ? group.memberKeys.filter(key => !deferredInputs.has(key)) : group.memberKeys;
      for (const key of group.memberKeys) {
        const item = deferredInputs?.get(key) && indexed.byKey.get(key);
        if (item) result.push({ key: `item:${key}`, item, container });
      }
      if (members.length !== group.memberKeys.length && !members.length) { appendLocal(position, container); continue; }
      const open = groupOpen?.get(group.key) ?? standalone;
      const first = indexed.byKey.get(deferredInputs?.has(group.firstMemberKey) ? members[0]! : group.firstMemberKey);
      const headingIndex = result.length;
      result.push({ key: `heading:${group.key}`, group, container, item: first, heading: true });
      if (open || standalone) for (const key of members) {
        const item = indexed.byKey.get(key);
        if (item && isItemAbsent?.(item)) continue;
        result.push({ key: `item:${key}`, item, group, container, headingIndex });
      }
      appendLocal(position, container);
    }
    return result;
  }, [indexed, normalizedSequence, grouped, groupOpen, localByPosition, standalone, isItemAbsent, deferredInputs]);
  const acceptedCount = Math.max(items.length, savedById?.size ?? 0);
  const cut = useMemo<ViewportCut | undefined>(() => !viewport || !indexed ? undefined : ({
    keys: slots.map(slot => slot.key), scope: viewport.scope, measurementContext: viewport.measurementContext ?? viewport.scope,
    estimate: viewport.fallback, windowed: acceptedCount > 8,
  }), [slots, !!indexed, viewport?.scope, viewport?.measurementContext, viewport?.publication, viewport?.fallback, acceptedCount]);
  const anchor = cut?.windowed ? viewport?.anchor?.() : undefined;
  const plan = cut && viewport?.planner.project(cut, anchor);
  const nodeIds = useMemo(() => slots.map(slot => slot.heading ? undefined : (slot.item?.placedReply?.nodeId ?? slot.item?.source.nodeId)), [slots]);
  const ordinals = useMemo(() => slots.map(slot => slot.item?.placedReply?.ordinal ?? savedById?.get(slot.item?.source.nodeId ?? "")?.selection?.ordinal), [slots, savedById]);
  const historyStarts = useMemo(() => slots.map((slot, index) => {
    if (!slot.heading) return slot.item?.source.nodeId === undefined ? undefined : ordinals[index];
    if (slot.group && groupOpen?.get(slot.group.key)) return undefined;
    return savedById?.get(slot.item?.source.nodeId ?? "")?.selection?.ordinal;
  }), [slots, ordinals, groupOpen, savedById]);
  const branchBoundaries = useMemo(() => historyBoundaries(slots.map((slot, index) => ({
    key: slot.key, ordinal: historyStarts[index], paintsMark: !slot.heading && slot.item !== undefined && paintsBranchMark?.(slot.item) === true,
  }))), [slots, historyStarts, paintsBranchMark]);
  const mount = viewport?.mount;
  const mountedRefs = useMemo(() => new Map((mount ? slots : []).map(slot => [slot.key, (node: HTMLElement | null) => mount?.(slot.key, node)])), [slots, mount]);
  // A Work group registers its frame, heading and members through refs with the same lifetime as an ordinary row's.
  const workRefs = useMemo(() => new Map(mount ? slots.flatMap(slot => slot.heading ? [[slot.key, workGroupRefs(slot.key, mount)] as const] : []) : []), [slots, mount]);
  const spacers: { from: number; to: number; node: HTMLDivElement }[] = [];
  const [first, end] = plan?.range ?? [0, slots.length];
  const activeControl = viewport?.focusedKey && document.activeElement instanceof HTMLElement
    && document.activeElement.closest<HTMLElement>("[data-viewport-key]")?.dataset.viewportKey === viewport.focusedKey
    ? document.activeElement : undefined;
  useLayoutEffect(() => {
    // A keyed DOM move can blur its control in a browser. Never override real focus elsewhere.
    if (activeControl?.isConnected && document.activeElement === document.body) activeControl.focus({ preventScroll: true });
    if (!cut || !viewport) return;
    viewport.commit({ cut, anchor, ordinals, nodeIds, historyStarts, branchBoundaries, spacers });
    return () => viewport.commit(undefined);
  });
  if (normalizedSequence) {
    const row = (key: string, children: ComponentChildren, item?: ConversationItem, work = false, hosted = false, measure?: RefCallback<HTMLElement>) =>
      <div ref={measure} data-viewport-key={measure ? `item:${key}` : undefined} class={`conversation-row${hosted ? " conversation-answer-child" : ""}`} key={`item:${key}`} data-item-key={item?.key} data-key={item?.key} data-node={item?.placedReply?.nodeId ?? item?.source.nodeId} data-work-item-key={work ? item?.key : undefined}
        data-anchor-local={!item?.placedReply && !item?.source.nodeId ? "" : undefined}
        data-handoff-attempt={item?.source.kind === "text" && "domain" in item.source && item.source.domain === "live" && item.source.namespace === "handoff" ? item.source.attemptId : undefined}
        data-own-presentation={item ? undefined : ""} data-own-placement={item ? undefined : "suffix"}>{children}</div>;
    const renderLocal = (tail: PositionedOwnSendRow, measure?: RefCallback<HTMLElement>) => {
      const key = localKey(tail);
      return <Fragment key={`conversation:${key}`}>
        {tail.kind === "live" ? row(key, <>{renderItem(tail.item)}{localRegion!.renderRow(tail)}</>, tail.item, false, false, measure)
          : row(key, localRegion!.renderRow(tail.row), undefined, false, false, measure)}
      </Fragment>;
    };
    const measure = (key: string) => mountedRefs.get(key);
    const shown = Array.from({ length: end - first }, (_, offset) => first + offset);
    // Keep at most one extra slot, in its original keyed wrapper and DOM order.
    const focusedIndex = viewport?.focusedKey === undefined ? -1 : cut?.keys.indexOf(viewport.focusedKey) ?? -1;
    const focused = focusedIndex < 0 ? undefined : focusedIndex;
    if (focused !== undefined && focused < first) shown.unshift(focused);
    if (focused !== undefined && focused >= end) shown.push(focused);
    // Keep the disclosure heading with any mounted member. Its original
    // position and the measured gap to the slice remain in the scroll flow.
    const headings = new Set(shown.flatMap(index => {
      const heading = slots[index]?.headingIndex;
      return heading === undefined || (heading >= first && heading < end) || heading === focused ? [] : [heading];
    }));
    shown.push(...headings);
    shown.sort((a, b) => a - b);
    const spacer = (from: number, to: number) => plan && from < to ? <div key={`viewport:${from}:${to}`} aria-hidden="true"
      ref={node => {
        if (!node) return;
        node.style.height = `${plan.offsets[to]! - plan.offsets[from]!}px`;
        spacers.push({ from, to, node });
      }} /> : null;
    const renderSlice = (from: number, to: number): ComponentChildren[] => {
      const slice: ComponentChildren[] = [];
      for (let i = from; i < to;) {
        const index = shown[i++]!;
        if (i - 1 > from) slice.push(spacer(shown[i - 2]! + 1, index));
        const slot = slots[index]!;
        if (slot.local) { slice.push(renderLocal(slot.local, measure(slot.key))); continue; }
        if (slot.group) {
          const group = slot.group;
          const children: ComponentChildren[] = [];
          const groupRow = (member: Slot) => {
            if (!member.heading && member.item) children.push(row(member.item.key, renderItem(member.item), member.item, true, false, measure(member.key)));
          };
          groupRow(slot);
          while (i < to && slots[shown[i]!]?.group === group) {
            const previous = shown[i - 1]!, next = shown[i++]!;
            const member = slots[next]!;
            children.push(spacer(previous + 1, next));
            groupRow(member);
          }
          const windowed = workRefs.get(slot.key);
          slice.push(<div key={`work:${group.key}`} class="conversation-row steps" ref={windowed?.frameRef}>
            {normalizedRenderWorkGroup(group, children, windowed)}
          </div>);
          continue;
        }
        const item = slot.item;
        if (item) slice.push(<Fragment key={`conversation:${item.key}`}>{renderBefore?.(item)}{row(item.key, renderItem(item), item, false, !!slot.container, measure(slot.key))}</Fragment>);
      }
      return slice;
    };
    const views: ComponentChildren[] = [];
    for (let i = 0; i < shown.length;) {
      const start = shown[i]!;
      views.push(spacer(i === 0 ? 0 : shown[i - 1]! + 1, start));
      const container = slots[start]?.container;
      let next = i + 1;
      while (next < shown.length && slots[shown[next]!]?.container === container) next++;
      const slice = renderSlice(i, next);
      if (container) views.push(<div class="conversation-row answer-container" key={`answer:${container}`} data-answer-container={container}>{slice}</div>);
      else views.push(...slice);
      i = next;
    }
    const mountedEnd = (shown.at(-1) ?? -1) + 1;
    views.push(spacer(mountedEnd, slots.length), mountedEnd === slots.length ? trailing : null);
    return <div class="conversation-items">{views}</div>;


  }
  const rows: ComponentChildren[] = [];
  for (const item of items) {
    if(isItemAbsent?.(item))continue;
    if (renderBefore) rows.push(renderBefore(item));
    for (const summary of toolSummaries) {
      if (summary.memberKeys[0] === item.key && renderHeading) rows.push(
        <div key={`heading:${summary.anchorKey}`} data-item-heading="" data-key={summary.anchorKey} data-heading-anchor-key={summary.anchorKey} data-heading-member-keys={JSON.stringify(summary.memberKeys)}>
          {renderHeading(summary)}
        </div>,
      );
    }
    rows.push(<div hidden={isItemHidden?.(item)} class={`conversation-row${item.presentationContainer ? " conversation-answer-child" : ""}`} key={`item:${item.key}`} data-item-key={item.key} data-key={item.key}
      data-node={item.source.nodeId} data-execution-id={item.source.kind === 'tool' && !item.source.executionIds ? item.source.executionId : undefined}>
      {renderItem(item)}
    </div>);
  }
  return <div class="conversation-items">{rows}{trailing}</div>;
}

/** One Work group's registration: the heading slot owns the frame minus its members, measured through both boundaries. */
function workGroupRefs(key: string, mount: (key: string, element: HTMLElement | null, measurement?: SlotMeasurement) => void) {
  let frame: HTMLDivElement | null = null;
  let heading: HTMLElement | null = null;
  let members: HTMLDivElement | null = null;
  const register = () => {
    const outer = frame, list = members;
    mount(key, heading, {
      boundaries: outer && list ? [outer, list] : [],
      // The heading owns the Work frame, but not the members or their spacers.
      height: () => outer?.isConnected && list?.isConnected
        ? outer.getBoundingClientRect().height - list.getBoundingClientRect().height : undefined,
    });
  };
  return {
    frameRef: (node: HTMLDivElement | null) => { frame = node; register(); },
    headingRef: (node: HTMLElement | null) => { heading = node; register(); },
    membersRef: (node: HTMLDivElement | null) => { members = node; register(); },
  };
}
