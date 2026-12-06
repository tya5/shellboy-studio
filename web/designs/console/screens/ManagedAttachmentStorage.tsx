import { useSignal } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src";
import { ManagedAttachmentStorageView } from "./ManagedAttachmentStorageView";
import { initManagedStorage, transitionManagedStorage, type ManagedEvent } from "./managed-attachment-state";

type ManagedStorageInput = Pick<AppModel, "t" | "connection"> & {
  data: Pick<AppModel["data"], "owner" | "coreManagement">;
  insights: Pick<AppModel["insights"], "storage">;
  ops: Pick<AppModel["ops"], "collectManagedImages">;
};

export function ManagedAttachmentStorage({ model }: { model: ManagedStorageInput }) {
  const state = useSignal(initManagedStorage());
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const facts = () => {
    const owner = model.data.owner.value;
    const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
    const storage = model.insights.storage.value;
    return { instance, owner, allowed: model.data.coreManagement.value && !!instance && model.connection.value === "connected",
      bytes: storage.value?.managedFileBytes, loading: storage.loading, error: storage.error?.message };
  };
  function advance(event: ManagedEvent) {
    const next = transitionManagedStorage(state.peek(), facts(), event);
    state.value = next;
    return next;
  }
  const published = facts();
  const open = published.allowed && state.value.selected === published.instance && state.value.selectedOwner === published.owner;
  useLayoutEffect(() => {
    if (wasOpen.current && !open) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);
  return <ManagedAttachmentStorageView view={{ state: state.value, facts: facts(), t: model.t.value }} opener={opener}
    onIntent={intent => {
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
          advance({ type: "result", request, result });
        });
    }} />;
}
