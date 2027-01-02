# App frame and Sidebar

`AppFrame` is the existing Console shell container. `AppSidebar` uses the
existing WorkSheet dialog binding for the narrow modal drawer and an aside for
the desktop dock. It places NavItem destinations above the arrangeable sidebar region,
except while selecting Threads in the drawer. It does not render the Threads
heading: the layout owner renders `ThreadsHeading` (the h2 and the selection menu)
inside the Threads section ([layout README](../layout/README.md#app-placement-575)).
Everything after the destinations sits in one `.side-region` container, which the collapsed
rail hides as a whole ([layout README](../layout/README.md#collapsed-rail-581)). Do not use it for the Conversation
side panel or another modal. Leave focus measurement and return in the binding.

`AppSidebarBand` follows the Console ThreadGroup section disclosure and
SidebarTree navigation patterns. `AppSidebarOccurrence` maps an accepted Index
occurrence and its live row onto ThreadItem. These views do not load children,
select Threads, mark them read, or persist folds. The binding passes the existing
reveals, commands, and selection/menu slots. `AppSidebarListStatus` uses the
existing LoadingRows pattern only for the first list load.

Once the connected managed shell has been shown, Core startup during recovery
keeps the shell mounted. First startup still uses the startup and Quit controls.
The status bar reports connection loss while accepted local sidebar groups are
shown. A sidebar connection prompt may stand in for an unavailable list, but
never inserts a row above accepted groups. The scoped Index cut owns displayed membership
until qualified replacement facts arrive or the scope is retired.

The header opens application Settings; neither the header nor its quick settings popover offers a theme shortcut. Theme selection lives in Settings > Appearance.

The narrow drawer's close is the shared `IconButton` with the `settings.close` icon, the same close icon as every sheet's (#640).

The App pane keeps Reload and Send errors to Thread results in separate notices. Dismissing either notice leaves the other in place.
