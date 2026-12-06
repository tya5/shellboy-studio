# ShellToggle

- **Use for:** Show or hide a desktop shell panel from its shell footer, or open the right panel as a sheet from the compact desktop footer or phone Conversation header, or open the SectionNav sheet from the first phone pane toolbar (`size-touch` at phone width), with `aria-expanded` and an action label.
- **Do not use for:** Use LayoutSeparator to resize, and the phone menu button for the drawer. Set `placement="phone-header"` only in the phone Conversation header or the shared SectionNav phone toolbar. It gives the button a `size-touch` hit target regardless of pointer type without resizing the glyph.
- **Why:** A fixed edge anchor and filled/outline side strip communicate state without color or a moving target.
- **Source:** [Studio shell panels (VS Code, Orca, GitHub)](../../README.md#shell-panels)

The reusable shell footer row and stable control for showing and hiding one shell panel. Use within a `ShellFooter` row of height `size-shell-footer` (36px) on fine-pointer desktop layouts and `size-touch` (44px) when any pointer is coarse or the right panel is shown at phone width; report state with `aria-expanded`, an action label and optional keyboard shortcut in `title`. The side strip is filled while its panel is shown and outline-only while hidden; color never indicates state.

Place sidebar toggles on the navigation icon column and panel toggles on the panel rail icon column. The right panel footer reserves its flex-growing middle even while collapsed, keeping the footer at the bottom; both states share the same zero-inset bottom anchor. Mirror the VS Code side strip for the right panel control. Both columns use `size-shell-column`; keep their screen-edge anchors fixed across expanded and rail layouts. Do not use this control for the global phone drawer (which remains the mobile menu button).

References: VS Code `layoutSidebarLeft` / `layoutSidebarLeftOff`, Orca `SidebarToggleIcon`, and GitHub sidebar footer disclosure.


Styles: style.css in this directory

SectionNav uses the left panel glyph on its in-page disclosure (including its phone sheet trigger). Only a collapsed Apps disclosure supplies an error mark; shell sidebar toggles and Settings do not. The same button retains focus when the desktop disclosure toggles.
