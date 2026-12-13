import type { ComponentChildren } from "preact";

export function PropertyRow({ label, read, control, feedback, description, settingId, highlighted }: { label: string; read?: ComponentChildren; control?: ComponentChildren; feedback?: ComponentChildren; description?: string; settingId?: string; highlighted?: boolean }) {
  return <div class="property-row" data-setting-id={settingId} data-highlighted={highlighted || undefined}>
    <span>{label}</span><span title={description}>{read}</span>{control}{feedback}
  </div>;
}
