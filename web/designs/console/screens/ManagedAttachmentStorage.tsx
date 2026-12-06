import { useSignal } from "@preact/signals";
import { useId, useRef } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src";
import { ManagedAttachmentStorageView } from "./ManagedAttachmentStorageView";
import { initManagedStorage, transitionManagedStorage, type ManagedEvent } from "./managed-attachment-state";

type ManagedStorageInput = Pick<AppModel, "t" | "connection"> & {
  data: Pick<AppModel["data"], "owner" | "coreManagement">;
  insights: Pick<AppModel["insights"], "storage"> & Partial<Pick<AppModel["insights"], "refreshRead">>;
  ops: Pick<AppModel["ops"], "collectManagedImages">;
};

export function ManagedAttachmentStorage({ model, inline = false }: { model: ManagedStorageInput; inline?: boolean }) {
  const state = useSignal(initManagedStorage());
  const opener = useRef<HTMLButtonElement>(null);
  const description = useId();
  const facts = () => {
    const owner = model.data.owner.value;
    const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
    const storage = model.insights.storage.value;
    return { instance, allowed: model.data.coreManagement.value && !!instance && model.connection.value === "connected",
      bytes: storage.value?.managedFileBytes, loading: storage.loading, error: storage.error?.message };
  };
  function advance(event: ManagedEvent) {
    const next = transitionManagedStorage(state.peek(), facts(), event);
    state.value = next;
    return next;
  }
  return <ManagedAttachmentStorageView inline={inline} view={{ state: state.value, facts: facts(), t: model.t.value }} opener={opener}
    description={description} returnFocus={() => opener.current} onIntent={intent => {
      const previous = state.peek().request;
      const { request } = advance(intent);
      if (intent.type !== "reclaim" || !request || request.id === previous?.id) return;
      const acceptedOwner = model.data.owner.peek();
      const canSend = () => {
        const owner = model.data.owner.peek();
        return owner === acceptedOwner && model.data.coreManagement.peek() && model.connection.peek() === "connected" && owner.state === "connected" && owner.info.instance_id === request.instance;
      };
      void model.ops.collectManagedImages({ selectedInstance: request.instance, canSend, onSent() {} })
        .then(result => {
          if (!canSend()) { state.value = initManagedStorage(); return; }
          advance({ type: "result", request, result });
          if (result.ok) model.insights.refreshRead?.("storage");
        });
    }} />;
}
