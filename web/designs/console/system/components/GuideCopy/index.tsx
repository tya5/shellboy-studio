import { CopyButton } from "../CopyButton";

export function GuideCopy({ title, line, note, copy, copied, failed, collapsed = false }: { title: string; line: string; note: string; copy: string; copied: string; failed: string; collapsed?: boolean }) {
  const content = <div role="group" aria-label={title} class="stack">{!collapsed && <h3>{title}</h3>}<p class="muted caption">{note}</p><div class="work-row"><code>{line}</code><CopyButton text={line} label={copy} copiedLabel={copied} failedLabel={failed} /></div></div>;
  return collapsed ? <details><summary>{title}</summary>{content}</details> : content;
}
