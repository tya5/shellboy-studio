# SignOut

Use this shared Button for a verified Studio-managed OIDC session in the
application panel or a signed-in team entry state. The caller supplies the
same-origin sign-out action and localized labels. The control disables while
sign-out is pending and is usable again if the request is refused.

Supply `pendingReason` as the localized reason shown below the focusable Sign Out Button until the request settles. Do not reuse it for a refusal; the Retry action remains available after refusal.
