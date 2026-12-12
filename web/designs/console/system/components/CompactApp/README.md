# Compact App

A host-owned fixed slot below the scrolling thread list or in the main footer.
It takes only the Console compact/regular size steps and uses the existing opaque
AppFrame. The sidebar slot is hidden in the desktop rail and remains reachable
in the phone thread drawer. When multiple slots need more room, the shell
scrolls the slot region without shrinking the individual App heights. Use the Apps view for full-page Apps or file viewers.
Pattern: Console's fixed ShellFooter and AppFrame, with named layout slots from
[VS Code custom layout](https://code.visualstudio.com/docs/configure/custom-layout).

Styles: style.css in this directory.
