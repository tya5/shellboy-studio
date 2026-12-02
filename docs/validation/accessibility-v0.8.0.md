# Studio accessibility audit (v0.8.0)

Issue: [#266](https://github.com/tya5/shellboy-studio/issues/266).

Status: incomplete; no keyboard or screen-reader blocker has been verified yet. No fix issues are open from this audit.

Cut under test: `1abe1f89369ac9948c57d732917a06110f5be5d5`. The production frontend built successfully. The first connected walkthrough could not start because the shared Studio bridge binary was no longer available. An exact-cut bridge build with Rust 1.99.1 is in progress. Do not treat source inspection, the frontend build, or the failed connection attempt as a browser pass.

| Screen | Widget | Expected behavior / pattern | Observed so far | Severity / who is blocked |
| --- | --- | --- | --- | --- |
| Conversation | Composer, Send, Copy message | Native labeled textbox and [buttons](https://www.w3.org/WAI/ARIA/apg/patterns/button/); predictable editing, Enter/Space activation where applicable, no loss of focus when sending or copying | Connected composer, send enablement and complete saved-body Copy not exercised | Unknown |
| Thread list | Thread tree and row actions | [Treeview](https://www.w3.org/WAI/ARIA/apg/patterns/treeview/): arrow navigation, level, expanded state, operable disclosure; [menu button](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/): open, focus menu, Escape to opener | Source has a roving tree and separate row controls. Verify actual keyboard reach, folded parent behavior, and AX state before assigning severity | Unknown |
| Requests | Recipient and request navigation, reply | Named native controls with understandable selection and reply labels; apply [listbox](https://www.w3.org/WAI/ARIA/apg/patterns/listbox/) only to actual listbox widgets, not grouped links or buttons | Empty and populated states not audited in a connected run | Unknown |
| Apps | Scope picker, list, creation dialog | If a [listbox](https://www.w3.org/WAI/ARIA/apg/patterns/listbox/) is exposed, arrows and selection must agree with AX state. [Dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) needs a name, contained focus and return to opener | Scope change, app opening and creation not exercised | Unknown |
| Branches | History navigation and comparison | Named links/buttons for graph operations; a [modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) if comparison takes modal focus | No keyboard traversal of populated graph | Unknown |
| Analytics | Section navigation, bucket controls, ranking | Native navigation or [tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) as actually exposed; chart values available without pointer or color alone | Section navigation, populated buckets and rankings pending | Unknown |
| Settings | Section navigation, fields, chooser and confirmation | Labeled controls, visible focus, appropriate selection state, and [modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) focus and recovery; do not dispatch native Quit during the audit | Control and modal checks pending | Unknown |
| Right drawer | Conversation tabs and tab panels | [Tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/): one tab stop, arrows per orientation, selected state and named linked panels | Source has a shared `PanelTabs` component with separate dock/rail modes; AX and keyboard check pending | Unknown |
| Phone drawers | Thread drawer and right-panel sheet | [Modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/): named, focus inside, Escape and restoration; size or spacing per [WCAG 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) | Phone-width focus containment, restoration and target measurements pending | Unknown |

For each connected screen, record Tab/Shift+Tab and the applicable Enter/Space/arrow/Escape behavior plus the Chrome Accessibility tree. Check visible focus, light/dark text and control contrast, and 390 CSS px target sizes/spacing. The shared Chrome harness uses `--use-mock-keychain --password-store=basic`; Chrome AX output is not a VoiceOver, NVDA or physical-phone test.

Non-goals: no code or visual change, restyle, new component, or audit/fix for unreleased #259. Open separate fix issues only for reproducible keyboard or screen-reader blockers, naming the existing shared owner where applicable.
