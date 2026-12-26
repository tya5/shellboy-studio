import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src";
import { bridgeOpen, type OwnerSource, type ScreenData } from "../../../ui-core/src/owner-connection";
import { visibleFocusTarget } from "../system/focus";
import { StudioStorageView } from "./StudioStorageView";
import { initStudioStorage, studioStorageReturnToOpener, transitionStudioStorage, type StudioStorageEvent } from "./studio-storage-state";

type StudioStorageInput = Pick<AppModel, "t"> & Partial<Pick<AppModel, "lang">> & {
  data: OwnerSource & Pick<ScreenData, "rescue"> & { bridge: Pick<ScreenData["bridge"], "studioStorage"> };
};

export function StudioStorage({ model }: { model: StudioStorageInput }) {
  const open = bridgeOpen(model.data);
  const totals = () => model.data.rescue.value?.totals;
  const state = useSignal(initStudioStorage());
  const opener = useRef<HTMLButtonElement>();
  const heading = useRef<HTMLHeadingElement>(null);
  function advance(event: StudioStorageEvent) {
    const previous = state.peek();
    const next = transitionStudioStorage(previous, totals(), event);
    state.value = next;
    const request = next.list?.id !== previous.list?.id && next.list
      || next.deletion?.id !== previous.deletion?.id && next.deletion;
    if (!request) return;
    void model.data.bridge.studioStorage(request.kind === "delete" ? { action: "delete", group: request.selection.group } : { action: "list" })
      .then(reply => advance({ type: "result", request, error: reply.ok ? undefined : reply.error }));
  }
  useEffect(() => {
    advance({ type: "connection", open });
    return () => { advance({ type: "connection", open: false }); };
  }, [open, model]);

  return <StudioStorageView view={{ state: state.value, totals: totals(), t: model.t.value, language: model.lang?.value }} heading={heading}
    returnFocus={group => studioStorageReturnToOpener(totals()?.[group]) ? visibleFocusTarget(opener.current) ?? heading.current : heading.current}
    onIntent={(intent, target) => { if (target) opener.current = target; advance(intent); }} />;
}
