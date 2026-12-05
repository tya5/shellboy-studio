import { useSignal } from "@preact/signals";
import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { errorMessage } from "../../../ui-core/src/model";
import { isImeKeydown, type AppModel } from "../../../ui-core/src";
import { focusByPrefix } from "../system/typeahead";
import { CorePathPickerView } from "./CorePathPickerView";
import { choosePath, initCorePathPicker, transitionCorePathPicker, type CorePathEvent, type CorePathIntent, type PickerKind, type Selection } from "./core-path-picker-state";

export type PathPickerModel = Pick<AppModel, "t" | "lang" | "details"> & {
  data: Pick<AppModel["data"], "owner" | "pathBrowse" | "connection">;
  ops: Pick<AppModel["ops"], "browsePath">;
  guideSources: Pick<AppModel["guideSources"], "value" | "watchPicker">;
};

export function pathPickerOwner(model: Pick<PathPickerModel, "data">) {
  const owner = model.data.owner.value;
  return model.data.pathBrowse.value === "available" && model.data.connection.value === "open" && owner.state === "connected"
    ? owner.info.instance_id ?? undefined : undefined;
}

export function pathPickerUnavailable(model: Pick<PathPickerModel, "data">) {
  if (model.data.connection.value === "open") {
    switch (model.data.pathBrowse.value) {
      case "remote_owner": return "picker.remote";
      case "rescue_session": return "picker.rescue";
    }
  }
  return "picker.unavailable";
}

export function CorePathPicker({ model, kind, initial, onClose, onChoose, returnFocus, chooseLabel, choiceNote }: {
  model: PathPickerModel; kind: PickerKind; initial?: string; onClose(): void; onChoose(selected: Selection): void;
  returnFocus(): HTMLElement | null; chooseLabel?: string; choiceNote?: string;
}) {
  const owner = pathPickerOwner(model);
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
    const liveOwner = pathPickerOwner(model);
    const previous = state.peek();
    if (action.type === "choose") {
      const selected = choosePath(previous, liveOwner, action.selected);
      if (selected) {
        onChoose(selected);
        onClose();
      }
      return;
    }
    const { request } = advance({ ...action, owner: liveOwner });
    if (!request || request === previous.request) return;
    void model.ops.browsePath(request.owner, request.path, request.hidden).then(result => {
      const owner = pathPickerOwner(model);
      advance(result.ok ? { type: "listed", request, owner, listing: result.value }
        : { type: "refused", request, owner, error: errorMessage(result.error) });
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
    initial, chooseLabel, choiceNote, workingFolder: model.details.value?.cwd, guidePlaces: model.guideSources.value.rows,
    placesOpen: typeof matchMedia !== "undefined" && matchMedia("(min-width: 601px)").matches }}
    onIntent={intent} returnFocus={returnFocus} onResultKeyDown={onResultKeyDown} />;
}
