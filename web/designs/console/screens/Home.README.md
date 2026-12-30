# Home (#720, presentation)

Pass the admitted source list in profile order, with its state, localized titles
and action labels from the caller. One and two sources read down a single
column. On a wide pane with three sources, the first takes the leading column
and the others stack at the end. A narrow pane uses the same order in one column.
This is the layout approved in #714 r2, using the shared PageHeader and Section.

Use `ready` with the accepted lower-bound count or token amounts when coverage
is incomplete but there are known facts. Use `partial` where the readable cut
cannot prove emptiness and has no classified rows, `empty` only with complete
evidence, and `stale` for a failed read with retained facts. Section shows the
existing failure notice and Retry. The usage as-of label names the captured UTC
offset. Neither the metric nor its time is a link.

Questions take the exact Inbox request destination; a schedule takes the
caller's existing open action (or has no target). Phone question titles use
the shared two-line ListRow; the full question is available in the Inbox.
Do not run, answer or edit anything here. Trial actions belong to the host,
and kept navigation uses `nav.home`. This view owns no readers, routes or state.
