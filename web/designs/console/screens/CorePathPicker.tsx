import { useSignal } from "@preact/signals";
import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { refusalWords } from "../../../ui-core/src/refusal-words";
import { isImeKeydown, type AppModel } from "../../../ui-core/src";
import { focusByPrefix } from "../system/typeahead";
import { pathBrowseOwner, type OwnerSource, type ScreenData } from "../../../ui-core/src/owner-connection";
import { CorePathPickerView } from "./CorePathPickerView";
import { choosePath, initCorePathPicker, transitionCorePathPicker, type CorePathEvent, type CorePathIntent, type PickerKind, type Selection } from "./core-path-picker-state";

export type PathPickerModel = Pick<AppModel, "t" | "lang" | "details"> & {
  data: OwnerSource & Pick<ScreenData, "pathBrowse" | "availability">;
  ops: Pick<AppModel["ops"], "browsePath">;
  guideSources: Pick<AppModel["guideSources"], "watchPicker"> & { value: Pick<AppModel["guideSources"]["value"], "rows" | "error"> };
};

export function CorePathPicker({ model, kind, initial, onClose, canChoose, onChoose, returnFocus, chooseLabel, choiceNote }: {
  model: PathPickerModel; kind: PickerKind; initial?: string; onClose(): void; canChoose?(): boolean; onChoose(selected: Selection): void;
  returnFocus(): HTMLElement | null; chooseLabel?: string; choiceNote?: string;
}) {
  const owner = pathBrowseOwner(model.data);
  const state = useSignal(initCorePathPicker(kind, owner));
  const typeAhead = useRef({ value: "", at: 0 });
  const advance = (event: CorePathEvent) => {
    const next = transitionCorePathPicker(state.peek(), event);
    state.value = next;
    return next;
  };
  const intent = (action: CorePathIntent) => {
    if (action.type === "close") { onClose(); return; }
    if (action.type !== "choose" && action.type !== "browse") { advance(action); return; }
    const liveOwner = pathBrowseOwner(model.data);
    const previous = state.peek();
    if (action.type === "choose") {
      const selected = choosePath(previous, liveOwner, action.selected);
      if (selected && (!canChoose || canChoose())) {
        onChoose(selected);
        onClose();
      }
      return;
    }
    const { request } = advance({ ...action, owner: liveOwner });
    if (!request || request === previous.request) return;
    void model.ops.browsePath(request.owner, request.path, request.hidden).then(result => {
      const owner = pathBrowseOwner(model.data);
      advance(result.ok ? { type: "listed", request, owner, listing: result.value }
        : { type: "refused", request, owner, error: refusalWords(model.t.peek(), "read", result.error) });
    });
  };
  useEffect(() => { if (owner !== state.peek().owner) onClose(); }, [owner]);
  useEffect(() => {
    const unwatch = model.guideSources.watchPicker();
    intent({ type: "browse", path: initial || undefined });
    return () => { advance({ type: "retire" }); unwatch(); };
  }, []);

  const onResultKeyDown: JSX.KeyboardEventHandler<HTMLDivElement> = event => {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-picker-result]")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0 || isImeKeydown(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    const to = event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1 : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : undefined;
    if (to !== undefined) { if (event.shiftKey) return; event.preventDefault(); buttons[Math.max(0, Math.min(buttons.length - 1, to))]?.focus({ preventScroll: true }); return; }
    if (event.key.length !== 1 || event.key === " ") return;
    focusByPrefix(typeAhead.current, event.key, buttons, index);
  };
  return <CorePathPickerView view={{ state: state.value, t: model.t.value, locale: model.lang.value,
    initial, chooseLabel, choiceNote, chooseBlocked: canChoose ? !canChoose() : false, workingFolder: model.details.value?.cwd, guidePlaces: model.guideSources.value.rows,
    placesOpen: typeof matchMedia !== "undefined" && matchMedia("(min-width: 601px)").matches }}
    onIntent={intent} returnFocus={returnFocus} onResultKeyDown={onResultKeyDown} />;
}
