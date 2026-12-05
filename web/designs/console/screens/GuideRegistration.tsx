import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { GuideSource } from "../../../data/src";
import type { AppModel, DesignContext } from "../../../ui-core/src";
import { errorMessage } from "../../../ui-core/src/model";
import { CorePathPicker, pathPickerOwner, type PathPickerModel } from "./CorePathPicker";
import { settingSearch } from "./setting-search";
import { GuideRegistrationContent, GuideServeContent, GuideSourcesView } from "./GuideRegistrationContent";
import { initGuideSources, transitionGuideServe, transitionGuideSources, type GuideSourceEvent, type GuideServeEvent, type GuideServeState } from "./guide-registration-state";

export function guideSearchRows(context: DesignContext) {
  const t = context.model.t.value;
  return [
    ...(context.model.guidePreference.value ? [settingSearch(t, "guide.registration", "guide.registration", ["guide.enable", "guide.disable"])] : []),
    ...(configuredInstructions(context).length ? [settingSearch(t, "guide.configured", "guide.configured", ["guide.configuredSource", "guide.configuredRemove"])] : []),
    settingSearch(t, "guide.sources", "guide.sources", ["guide.addSource", "guide.removeSource"]),
    settingSearch(t, "guide.manual", "guide.title", ["guide.note"]),
  ];
}

function configuredInstructions(context: DesignContext): string[] {
  const { value, error } = context.model.config.read.value;
  const paths = !error && value?.file.valid ? value.file.values?.extra_instructions : undefined;
  return Array.isArray(paths) ? paths.filter((path): path is string => typeof path === "string") : [];
}

function AttachedServeLine({ context, instance }: { context: DesignContext; instance: string }) {
  const { model, readGuideServeLine } = context;
  const state = useSignal<GuideServeState>({ sequence: 0 });
  function advance(event: GuideServeEvent) {
    const next = transitionGuideServe(state.peek(), event);
    state.value = next;
    return next;
  }
  useEffect(() => {
    if (!readGuideServeLine) return;
    const { request } = advance({ type: "read", instance });
    const controller = new AbortController();
    void readGuideServeLine(controller.signal).then(value => advance({ type: "result", request: request!, value }),
      () => advance({ type: "result", request: request! }));
    return () => { advance({ type: "retire" }); controller.abort(); };
  }, [instance, readGuideServeLine]);
  return <GuideServeContent view={{ t: model.t.value, line: state.value.line }} />;
}

export function GuideRegistrationView({ context, collapsed = false }: { context: DesignContext; collapsed?: boolean }) {
  const { model, setGuideEnabled } = context;
  const owner = model.data.owner.value;
  const launcher = model.data.launcher.value;
  const instance = model.data.connection.value === "open" && owner.state === "connected" ? owner.info.instance_id : undefined;
  return <GuideRegistrationContent view={{ t: model.t.value, collapsed, preference: model.guidePreference.value,
    paths: collapsed ? [] : configuredInstructions(context), canSetGuideEnabled: !!setGuideEnabled }} onToggle={enabled => setGuideEnabled?.(enabled)}
    sources={collapsed ? undefined : <Sources context={context} />}
    serve={!collapsed && !context.teamSession?.confirmed && instance
      ? <AttachedServeLine key={`${instance}/${launcher?.phase}/${launcher?.instance_id}`} context={context} instance={instance} /> : undefined} />;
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
  return <GuideSourcesView view={{ state: current, t: model.t.value, rows, readError, canBrowse: !!pathPickerOwner(model) }}
    add={add} browseButton={browseButton} returnFocus={() => opener.current?.isConnected ? opener.current : add.current}
    onIntent={(intent, target) => { if (target) opener.current = target; advance(intent); }}
    picker={current.browse && <CorePathPicker model={model} kind="folder" initial={current.path} returnFocus={() => browseButton.current}
      onClose={() => advance({ type: "browse", open: false })} onChoose={selected => advance({ type: "path", value: selected.path })} />} />;
}
