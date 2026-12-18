export function ShellFooter({ side, children }: { side: "left" | "right"; children: preact.ComponentChildren }) {
  return <div class={`shell-footer shell-footer-${side}`}>{children}</div>;
}

// The bottom band's reserved panel-toggle column; it keeps its width while empty.
export function ShellToggleSlot({ children }: { children?: preact.ComponentChildren }) {
  return <div class="shell-toggle-slot">{children}</div>;
}

export function ShellToggle({ panel, expanded, label, title, buttonRef, dialog, placement, errorLabel, onClick }: { panel: boolean; expanded: boolean; label: string; title?: string; buttonRef?: preact.Ref<HTMLButtonElement> | undefined; placement?: "phone-header"; dialog?: boolean; errorLabel?: string; onClick: () => void }) {
  return <button ref={buttonRef} type="button" class={`shell-toggle${panel ? " shell-toggle-panel" : " shell-toggle-sidebar"}${placement === "phone-header" ? " shell-toggle-phone-header" : ""}`} aria-label={label} aria-expanded={expanded} aria-haspopup={dialog ? "dialog" : undefined} title={title ?? label} onClick={onClick}>
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path class={`${expanded ? "shell-toggle-strip filled" : "shell-toggle-strip"}${panel ? " right" : ""}`} d={panel ? "M20 6a1 1 0 0 0-1-1h-3v14h3a1 1 0 0 0 1-1z" : "M4 6a1 1 0 0 1 1-1h3v14H5a1 1 0 0 1-1-1z"} />
    </svg>
    {errorLabel ? <span class="st bad shell-toggle-error" role="img" aria-label={errorLabel}><span class="mark"><span class="dot" /></span></span> : null}
  </button>;
}
