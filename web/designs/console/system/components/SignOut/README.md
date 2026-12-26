# SignOut

Use this shared Button for a verified Studio-managed OIDC session in the
application panel or a signed-in team entry state. The caller supplies the
same-origin sign-out action and localized labels. The control is busy while
sign-out is pending and is usable again if the request is refused.

Supply `pendingReason` as the localized words of the Button's `running` state, its accessible description until the request settles; nothing is shown under it (Button, #624). Do not reuse it for a refusal; after a refusal the action is a `retry` Button that draws its own fixed Retry key, `team.retrySignOut`, through `t`, a translator narrowed to that key, so the team entry page can pass its own copy (Button, Studio issue 658).
