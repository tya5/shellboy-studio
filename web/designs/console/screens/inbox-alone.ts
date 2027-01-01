import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { visibleFocusTarget } from "../system/focus";
import { ownedScrollport } from "../system/owned-scrollport";
import type { InboxOpener } from "../../../ui-core/src/route";

/** A row's place in its list: the rows ahead of it when the list last held it, so a row that leaves before it moves the place. */
type Place = InboxOpener & { ahead: readonly string[] | undefined };
export type InboxList = { key: string; ids: readonly string[] };
/** The open question while it shows: the row that opened it, and its own place. */
type Turn = { visit: object | undefined; alone: boolean; opener: InboxOpener | undefined; place: Place };

const unfocused = () => !document.activeElement || document.activeElement === document.body;
const name = ({ list, id }: InboxOpener) => JSON.stringify([list, id]);

/**
 * Focus and scroll of the phone's Inbox, where a question and the list take turns. Two rules, kept apart:
 * - Return, when the list takes over from a question. Back: the row that opened it. The accepted answer or withdrawal that
 *   was pressed on a question standing alone, at whatever width it arrives: the row now at exactly its place. Else the heading.
 * - Recovery, when a control goes with the focus on it: Back on a question; in the list, the row now in its place or the
 *   one before.
 * A focus the person holds elsewhere never moves.
 */
export function useInboxTurns({ root, narrow, open, visit, lists, leave }: {
  root: RefObject<HTMLElement>; narrow: boolean;
  /** The open question, at any width. */
  open: InboxOpener & { alone: boolean; opener: InboxOpener | undefined } | undefined;
  visit: object | undefined;
  lists: readonly InboxList[];
  /** To the list, if this visit still shows. */
  leave(visit: object): void;
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>()).current;
  const turn = useRef<Turn>();
  /** The visit whose own answer or withdrawal was accepted. */
  const accepted = useRef<object>();
  /** The control that holds the focus, and its place if it is a row. */
  const held = useRef<HTMLElement>(), place = useRef<Place>();
  const scroll = useRef(0);
  const idsOf = (list: string) => lists.find(({ key }) => key === list)?.ids ?? [];
  const placeOf = ({ list, id }: InboxOpener, last?: Place): Place => {
    const ids = idsOf(list), index = ids.indexOf(id);
    return { list, id, ahead: index < 0 ? last?.ahead : ids.slice(0, index) };
  };
  /** The rows at a place and before it, now, without the row that had it. */
  const around = ({ list, id, ahead }: Place) => {
    const ids = idsOf(list).filter(other => other !== id), at = ahead?.filter(other => ids.includes(other)).length;
    return { now: at === undefined ? undefined : ids[at], before: at ? ids[at - 1] : undefined };
  };
  useLayoutEffect(() => {
    const was = turn.current, page = root.current;
    turn.current = open && { visit, alone: open.alone, opener: open.opener, place: placeOf(open, was && name(was.place) === name(open) ? was.place : undefined) };
    if (!page) return;
    const lost = !!held.current && !held.current.isConnected;
    if (open) {
      if (!open.alone) return;
      if (!was?.alone || was.visit !== visit) ownedScrollport("inbox", page)?.setTop(0);
      if (lost && unfocused()) page.querySelector<HTMLElement>("[data-panel-back]")?.focus();
      return;
    }
    const focus = (...rows: (InboxOpener | undefined)[]) => {
      const heading = page.querySelector<HTMLElement>("header h2");
      if (heading) heading.tabIndex = -1;
      (rows.map(row => visibleFocusTarget(row && buttons.get(name(row)))).find(Boolean) ?? heading)?.focus();
    };
    const answered = !!was?.visit && accepted.current === was.visit;
    if (was && (answered || narrow && was.alone)) {
      if (narrow) ownedScrollport("inbox", page)?.setTop(scroll.current);
      // At desktop width the answered card may stand until the next one is read; a focus in it goes with it.
      if (!unfocused() && !(answered && page.querySelector(".qdetail")?.contains(document.activeElement))) return;
      const { list } = was.place, now = answered ? around(was.place).now : undefined;
      focus(answered ? now === undefined ? undefined : { list, id: now } : was.opener);
      return;
    }
    if (!narrow) return;
    const at = place.current && (place.current = placeOf(place.current, place.current));
    if (!lost || !unfocused()) return;
    const { now, before } = at ? around(at) : {};
    focus(at, ...[now, before].map(id => at && id !== undefined ? { list: at.list, id } : undefined));
  });
  return {
    register: (list: string, id: string) => (node: HTMLButtonElement | null) => { if (node) buttons.set(name({ list, id }), node); else buttons.delete(name({ list, id })); },
    focusRow: (list: string, id: string) => buttons.get(name({ list, id }))?.focus(),
    /** An answer or withdrawal was pressed; from a question that stood alone, its acceptance leads back to the list. */
    press: (outcome: Promise<boolean | void> | void) => {
      if (!outcome || !open?.alone || !visit) return;
      void outcome.then(ok => { if (ok) { accepted.current = visit; leave(visit); } });
    },
    handlers: {
      onScroll: () => { if (!open && root.current) scroll.current = root.current.scrollTop; },
      onFocusIn: (event: FocusEvent) => {
        held.current = event.target as HTMLElement;
        const row = lists.flatMap(({ key, ids }) => ids.map(id => ({ list: key, id }))).find(row => buttons.get(name(row)) === held.current);
        place.current = row && placeOf(row);
      },
      onFocusOut: (event: FocusEvent) => {
        const node = event.target as HTMLElement;
        // Left by the person, not with its control.
        queueMicrotask(() => { if (held.current === node && node.isConnected && document.activeElement !== node) held.current = undefined; });
      },
    },
  };
}
