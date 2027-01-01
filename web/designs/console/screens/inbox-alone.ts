import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { visibleFocusTarget } from "../system/focus";
import { ownedScrollport } from "../system/owned-scrollport";
import type { InboxOpener } from "../../../ui-core/src/route";

/** Where a row stands: its list, its question and its place among that list's rows. */
type Place = InboxOpener & { index: number };
export type InboxList = { key: string; ids: readonly string[] };

const unfocused = () => !document.activeElement || document.activeElement === document.body;

/**
 * Focus and scroll of the phone's Inbox, where a question and the list take turns. The list comes back at its old
 * position with the focus on the row that opened the question, after the person's own answer on the row now in the place
 * of the answered one, or on the heading. A focus that goes with a retired control goes to Back, or to the row now in its place; a
 * focus the person holds elsewhere never moves.
 */
export function useInboxTurns({ root, narrow, open, visit, returnsTo, lists }: {
  root: RefObject<HTMLElement>; narrow: boolean;
  /** The question that stands alone; undefined while the list shows. */
  open: InboxOpener | undefined;
  visit: object | undefined;
  /** Where the focus goes when the list takes over from a visit: the row now in the question's place, the row that opened it, or the heading. */
  returnsTo(visit: object | undefined): "place" | InboxOpener | undefined;
  lists: readonly InboxList[];
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>()).current;
  const place = useRef<Place>();
  const held = useRef<HTMLElement>();
  const scroll = useRef(0);
  const before = useRef<{ alone: boolean; visit: object | undefined }>();
  const name = (list: string, id: string) => JSON.stringify([list, id]);
  const find = ({ list, id }: InboxOpener): Place => ({ list, id, index: lists.find(({ key }) => key === list)?.ids.indexOf(id) ?? -1 });
  useLayoutEffect(() => {
    const was = before.current, page = root.current;
    before.current = narrow ? { alone: !!open, visit } : undefined;
    if (!narrow || !page) return;
    if (open) {
      if (!was?.alone || was.visit !== visit) ownedScrollport("inbox", page)?.setTop(0);
      // Its last place in the list stays known after its row has gone.
      const now = find(open);
      if (now.index >= 0 || place.current?.list !== open.list || place.current.id !== open.id) place.current = now;
      if (held.current && !held.current.isConnected && unfocused()) page.querySelector<HTMLElement>("[data-panel-back]")?.focus();
      return;
    }
    const returning = was?.alone ? { to: returnsTo(was.visit) } : undefined;
    if (returning) ownedScrollport("inbox", page)?.setTop(scroll.current);
    if (returning && returning.to !== "place") place.current = returning.to && find(returning.to);
    const at = place.current;
    if (at) { const now = find(at); if (now.index >= 0) place.current = now; }
    if (!unfocused() || !returning && !(held.current && !held.current.isConnected)) return;
    const row = at ? buttons.get(name(at.list, at.id)) : undefined;
    const ids = lists.find(list => list.key === at?.list)?.ids ?? [];
    const next = at && at.index >= 0 && (!returning || returning.to === "place") ? ids[Math.min(at.index, ids.length - 1)] : undefined;
    const heading = page.querySelector<HTMLElement>("header h2");
    if (heading) heading.tabIndex = -1;
    (visibleFocusTarget(row) ?? visibleFocusTarget(next === undefined ? undefined : buttons.get(name(at!.list, next))) ?? heading)?.focus();
  });
  return {
    register: (list: string, id: string) => (node: HTMLButtonElement | null) => { if (node) buttons.set(name(list, id), node); else buttons.delete(name(list, id)); },
    focusRow: (list: string, id: string) => buttons.get(name(list, id))?.focus(),
    handlers: {
      onScroll: () => { if (!open && root.current) scroll.current = root.current.scrollTop; },
      onFocusIn: (event: FocusEvent) => {
        held.current = event.target as HTMLElement;
        if (open) return;
        const row = lists.flatMap(({ key, ids }) => ids.map((id, index) => ({ list: key, id, index }))).find(row => buttons.get(name(row.list, row.id)) === held.current);
        place.current = row;
      },
      onFocusOut: (event: FocusEvent) => {
        const node = event.target as HTMLElement;
        // Left by the person, not with its control.
        queueMicrotask(() => { if (held.current === node && node.isConnected && document.activeElement !== node) held.current = undefined; });
      },
    },
  };
}
