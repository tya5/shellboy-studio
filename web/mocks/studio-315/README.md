# Studio #315: Apps section-navigation mock

This is historical comparison evidence. Run it at `f94af0346bf4adbd0fb50faeefa04e0523329cf3`; its fail-fast transforms target the pre-implementation Console.

The new direction replaces both previous options. The current product remains the
before comparison; the after mock places All apps and open apps in a secondary
column inside Apps. The global navigation stays flat. The column has no “+”;
existing named instances open from the app library. AppsHost still owns the app
frames and lifecycle. The status slot and Close action do not navigate.

Apps and Settings share the same proposed SectionNav collapse. Desktop collapse
is remembered separately per view on this browser; phone uses a transient
WorkSheet. See the [shared SectionNav contract](../../designs/console/system/components/SectionNav/README.md#proposed-shared-disclosure-studio-315-mock)
for tokens and Material 3, VS Code and APG references.

The app pages, error, and named instance are synthetic. No production runtime or
app API changes. Run `npm exec -- vite --config vite.config.mjs --host 127.0.0.1 --port 4315 --strictPort` from this directory. Use isolated Chrome on CDP 9397 with `--use-mock-keychain --password-store=basic`, then `node capture.mjs OUTPUT_DIRECTORY`.

[Token redline](https://github.com/tya5/shellboy-studio/blob/3367892c3be60d446fdc07af664dde03dbc964dc/en-1440-apps-redline.png).
