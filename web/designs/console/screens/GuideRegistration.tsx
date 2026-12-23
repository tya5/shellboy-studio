import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import type { GuideSource } from "../../../data/src";
import type { AppModel, DesignContext } from "../../../ui-core/src";
import { errorMessage } from "../../../ui-core/src/model";
import { CorePathPicker, type PathPickerModel } from "./CorePathPicker";
import { settingSearch } from "./setting-search";
import { GuideSourcesView } from "./GuideRegistrationContent";
import { initGuideSources, transitionGuideSources, type GuideSourceEvent } from "./guide-registration-state";
import { pathBrowseOwner } from "../../../ui-core/src/owner-connection";

export function guideSearchRows(context: DesignContext) {
  return [settingSearch(context.model.t.value, "guide.sources", "guide.sources", ["guide.addSource", "guide.removeSource"])];
}

export function GuideSourcesSettings({ context }: { context: DesignContext }) {
  return <Sources context={context} />;
}

function Sources({ context }: { context: DesignContext }) {
  const { model } = context;
  const instance = model.guideSources.owner();
  const { rows, error } = model.guideSources.value;
  return instance ? <GuideSourceEditor key={instance} model={model} instance={instance} rows={rows} readError={error && errorMessage(error)} /> : null;
}

type GuideSourceInput = PathPickerModel & {
  guideSources: Pick<AppModel["guideSources"], "owner">;
  ops: Pick<AppModel["ops"], "addGuideSource" | "removeGuideSource">;
};

export function GuideSourceEditor({ model, instance, rows, readError }: { model: GuideSourceInput; instance: string; rows?: readonly GuideSource[]; readError?: string }) {
  const state = useSignal(initGuideSources(instance));
  const add = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const browseButton = useRef<HTMLButtonElement>(null);
  function advance(event: GuideSourceEvent) {
    const previous = state.peek();
    const next = transitionGuideSources(previous, model.guideSources.owner(), event);
    state.value = next;
    const request = next.request;
    if (event.type !== "save" || !request || request.id === previous.request?.id) return;
    const { submission } = request;
    const dispatch = { selectedInstance: request.instance,
      canSend: () => model.guideSources.owner() === request.instance && state.peek().request?.id === request.id, onSent() {} };
    const result = submission.kind === "add" ? model.ops.addGuideSource(submission.name, submission.path, dispatch)
      : model.ops.removeGuideSource(submission.source, dispatch);
    void result.then(result => advance({ type: "result", request, result }));
  }
  const current = state.value;
  return <GuideSourcesView view={{ state: current, t: model.t.value, rows, readError, canBrowse: !!pathBrowseOwner(model.data) }}
    add={add} browseButton={browseButton} returnFocus={() => opener.current?.isConnected ? opener.current : add.current}
    onIntent={(intent, target) => { if (target) opener.current = target; advance(intent); }}
    picker={current.browse && <CorePathPicker model={model} kind="folder" initial={current.path} returnFocus={() => browseButton.current}
      onClose={() => advance({ type: "browse", open: false })} onChoose={selected => advance({ type: "path", value: selected.path })} />} />;
}
