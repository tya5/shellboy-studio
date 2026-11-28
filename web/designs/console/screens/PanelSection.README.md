# PanelSection

Use one section for every Activity group, in the order owned by the Activity
screen. Supply eligible rows and their resource facts, not placeholder rows.

The first read, including a retry with no saved snapshot, shows Loading. A
settled failure or stale snapshot suppresses None; keep any saved rows and use
the caller's unavailable notice. Groups that share a resource can supply that
notice to just one section. Partial data also suppresses None. An already loaded,
complete, fresh empty snapshot shows None, even during a routine refresh.

Use PanelSection for Activity lists, including the future Context commands group.
Use ScheduleLayout and ScheduleDetailLayout for an individual Schedule or Service
record: its loading, unavailable, and action feedback are detail behavior.
