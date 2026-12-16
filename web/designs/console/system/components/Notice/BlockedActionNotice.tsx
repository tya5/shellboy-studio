import type { ComponentChildren } from "preact";
import { Notice } from "./index";

export function BlockedActionNotice({ id, reason, section = false }: { section?: boolean; id: string; reason: ComponentChildren }) {
  return reason ? <div id={id} data-section-slot={section ? "blocked-notice" : undefined}><Notice tone="wait" icon="status.waiting">{reason}</Notice></div> : null;
}
