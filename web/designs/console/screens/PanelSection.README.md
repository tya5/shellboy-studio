# PanelSection

Use for list sections in Conversation's Possessions, Activity, Reply needed,
and Awaiting reply tabs. The screen owns ordering and decides which sections
are available. Place the section inside the tab's list, not in a detail view.
Pass eligible rows and their resource facts, not placeholder rows.

`empty` is required: a semantic `empty.*` icon role, localized title, and
optional localized body. Supply facts, not markup. PanelSection places the
shared [compact EmptyState](../system/components/EmptyState/README.md) at the
list's content edge inside the section body. Do not put another empty state
in the children. For Schedule or Service detail, use ScheduleDetailLayout.

An initial pending read shows Loading; an initial failure shows the unavailable
notice, not an empty state. For a paged list, pass the lifecycle
projection as `emptyAllowed`. A complete empty cut does not render an empty
caption during replacement, on refusal, or while disconnected. Keep retained
rows visible. Non-paged sections provide their own empty eligibility. Groups that share a
resource can have just one section announce the warning.
