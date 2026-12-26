import { useSignal } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { GuideSource } from "../../../data/src";
import type { AppModel, DesignContext } from "../../../ui-core/src";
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
  return <GuideSourceEditor key={model.guideSources.directory.value} model={model} />;
}

type GuideSourceInput = PathPickerModel & {
  guideSources: Pick<AppModel["guideSources"], "owner" | "proof" | "pickerRows" | "writeConnection" | "retry" | "value">;
  ops: Pick<AppModel["ops"], "addGuideSource" | "removeGuideSource">;
};

export function GuideSourceEditor({ model }: { model: GuideSourceInput }) {
  const registry = model.guideSources;
  const state = useSignal(initGuideSources());
  const proof = registry.proof();
  const connection = registry.writeConnection();
  const liveConnection = useRef(connection);
  const instance = registry.owner();
  const { rows, error, loading } = registry.value;
  useLayoutEffect(() => {
    const previous = state.peek();
    let next = previous;
    if (liveConnection.current !== connection) {
      liveConnection.current = connection;
      next = transitionGuideSources(next, instance, { type: "interrupted", message: model.t.peek()("schedule.unconfirmed") });
    }
    if (next.editor?.kind === "remove" && (!hasSource(proof?.rows, next.editor.source))) next = transitionGuideSources(next, instance, { type: "close" });
    if (next !== previous) state.value = next;
  }, [proof, instance, connection, state.value.editor]);
  const add = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const browseButton = useRef<HTMLButtonElement>(null);
  function advance(event: GuideSourceEvent) {
    const previous = state.peek();
    const currentProof = registry.proof();
    const currentConnection = registry.writeConnection();
    if ((event.type === "save" || event.type === "open") && (!currentProof || !currentConnection || liveConnection.current !== currentConnection)) return;
    const target = event.type === "open" ? event.editor : previous.editor;
    if ((event.type === "open" || event.type === "save") && target?.kind === "remove"
      && !hasSource(currentProof?.rows, target.source)) return;
    if (event.type === "browse" && event.open && !pathBrowseOwner(model.data)) return;
    const next = transitionGuideSources(previous, registry.owner(), event);
    state.value = next;
    const request = next.request;
    if (event.type !== "save" || !request || request.id === previous.request?.id) return;
    const { submission } = request;
    const sentConnection = currentConnection;
    const dispatch = { selectedInstance: request.instance,
      canSend: () => {
        const live = registry.proof();
        return registry.writeConnection() === sentConnection && !!live && live.instance === request.instance
          && (submission.kind === "add" || hasSource(live.rows, submission.source)) && state.peek().request?.id === request.id;
      }, onSent() {} };
    const result = submission.kind === "add" ? model.ops.addGuideSource(submission.name, submission.path, dispatch)
      : model.ops.removeGuideSource(submission.source, dispatch);
    void result.then(result => {
      if (registry.writeConnection() === sentConnection) advance({ type: "result", request, result });
    });
  }
  const current = state.value;
  return <GuideSourcesView view={{ state: current, t: model.t.value, rows, confirmed: !!proof, disconnected: !instance, loading, error, retry: () => registry.retry(), canBrowse: !!pathBrowseOwner(model.data) }}
    add={add} browseButton={browseButton} returnFocus={() => opener.current?.isConnected ? opener.current : add.current}
    onIntent={(intent, target) => { if (target) opener.current = target; advance(intent); }}
    picker={current.browse && <CorePathPicker model={model} kind="folder" initial={current.path} returnFocus={() => browseButton.current}
      canChoose={() => !!registry.pickerRows(registry.owner())} onClose={() => advance({ type: "browse", open: false })} onChoose={selected => advance({ type: "path", value: selected.path })} />} />;
}

function hasSource(rows: readonly GuideSource[] | undefined, source: GuideSource): boolean {
  return rows?.some(row => !row.readOnly && row.name === source.name && row.path === source.path) ?? false;
}
