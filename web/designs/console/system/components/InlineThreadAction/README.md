# InlineThreadAction

Wrap an inline Thread action such as Set parent or Edit tags. Pass its owner action controller, its own opener key, and the Console's visible fallback. Wire the supplied dismiss callback to the Close control. Dismissal returns focus to the visible opener or the fallback. Owner retirement returns focus only if it was inside this surface. Use WorkSheet instead for dialogs; they own their own return target.
