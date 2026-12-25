import { useLayoutEffect } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src";
import { Inbox } from "../screens/Inbox";

/** The Inbox screen alone, holding the human questions' named demand as the App does while it is mounted. */
export function HeldInbox({ model }: { model: AppModel }) {
  useLayoutEffect(() => model.pending.observe?.(), [model]);
  return <Inbox model={model} owners={undefined} />;
}
