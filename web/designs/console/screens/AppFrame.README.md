# App frame and Sidebar

`AppFrame` is the existing Console shell container. `AppSidebar` uses the
existing WorkSheet dialog binding for the narrow modal drawer and an aside for
the desktop dock. It places NavItem destinations above the Thread list heading,
except while selecting Threads in the drawer. Do not use it for the Conversation
side panel or another modal. Leave focus measurement and return in the binding.

`AppSidebarBand` follows the Console ThreadGroup section disclosure and
SidebarTree navigation patterns. `AppSidebarOccurrence` maps an accepted Index
occurrence and its live row onto ThreadItem. These views do not load children,
select Threads, mark them read, or persist folds. The binding passes the existing
reveals, commands, and selection/menu slots. `AppSidebarListStatus` uses the
existing LoadingRows pattern only for the first list load.

Once the connected managed shell has been shown, Core startup during recovery
keeps the shell mounted. First startup still uses the startup and Quit controls.
The local owner's connection prompt is shown alongside accepted sidebar groups;
it does not replace their rows. The scoped Index cut owns displayed membership
until qualified replacement facts arrive or the scope is retired.

The header opens application Settings; neither the header nor its quick settings popover offers a theme shortcut. Theme selection lives in Settings > Appearance.
