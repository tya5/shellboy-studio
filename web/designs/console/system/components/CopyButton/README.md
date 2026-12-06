# CopyButton

Pass the exact text to copy and a target-specific accessible action label. Success is marked with a check icon and a polite announcement after clipboard completion, for 1.5 seconds. No successful copy is announced when the clipboard rejects the write.

Styles: style.css in this directory

Use `emptyReason` for a retained Copy action whose source text is unavailable. The shared icon tooltip replaces the ordinary hint and the control remains focusable without writing to the clipboard. Do not use it for clipboard failures; those belong to the live status.

Use `treatment="text"` for a labelled Settings action such as Locations. When an action is scoped to a publication, `canCopy` revalidates it before writing and before reporting. An unavailable clipboard uses the same failure announcement as a rejected write.
