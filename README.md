# Studio #283: remove a connection (mock only)

Base: Studio main `322b891854131da9624715bcc4baa8b0ec056120`, Settings > Connections, rendered through its existing browser fixture with synthetic `local` data. The before captures are unmodified; the proposals use a temporary browser overlay. No real owner, credentials, or configuration writes were used.

| Language | Before | Proposed action | Confirm | Refusal | Phone |
|---|---|---|---|---|---|
| English | [Before](en-before.png) | [After](en-after.png) | [Confirm](en-desktop-confirm.png) | [Refusal](en-desktop-refusal.png) | [Confirm](en-phone-confirm.png) / [Refusal](en-phone-refusal.png) |
| Japanese | [Before](ja-before.png) | [After](ja-after.png) | [Confirm](ja-desktop-confirm.png) | [Refusal](ja-desktop-refusal.png) | [Confirm](ja-phone-confirm.png) / [Refusal](ja-phone-refusal.png) |

Pattern: [WAI-ARIA APG alert dialog](https://www.w3.org/WAI/ARIA/apg/patterns/alertdialog/) for a destructive action with confirmation. Add a named action to the existing connection actions; start confirmation with focus on Cancel. On refusal, keep the connection and show the reason with Close as the only action in the dialog. Closing returns focus to the trigger.

Core v0.22.0 [refuses before writing](https://github.com/tya5/shellboy/blob/5e8fdd1d4addd8d731bd5a8dbc7a751c6a58f63c/src/config_edit.rs#L874-L887) when removal would drop the running default or embedding connection. The [configuration guide](https://github.com/tya5/shellboy/blob/5e8fdd1d4addd8d731bd5a8dbc7a751c6a58f63c/docs/guides/configuration.md#L170-L174) documents `shellboy config set --unset connections.NAME`.
