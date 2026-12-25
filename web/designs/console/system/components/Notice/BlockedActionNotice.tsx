import type { ComponentChildren } from "preact";
import { Notice } from "./index";

export function BlockedActionNotice({ id, reason }: { id: string; reason: ComponentChildren }) {
  return reason ? <div id={id}><Notice tone="wait" icon="status.waiting">{reason}</Notice></div> : null;
}
