#595: before (left, main 4495be1) | after (right, ea83501). Real Studio mount on the fixture owner, driven with real mouse and key events (CDP), dark theme.
document.activeElement after the action (before -> after; e11ee1b in brackets):
a1 composer model picker, click outside: body -> model button (composer focus outline shows)
a2 composer attach menu, click outside: body -> attach button (composer focus outline shows)
b  message menu at 390, click outside: body -> message menu button (no visible change)
c  Settings default-model chooser, mouse choice: body -> chooser trigger (no focus ring after a mouse choice)
d  sidebar, unselected row, click its menu button, Escape: menu button -> menu button [e11ee1b: body; d-...-at-e11ee1b.png]
