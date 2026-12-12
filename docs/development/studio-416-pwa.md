# Studio as an installed web app (#416)

Studio already ships a standalone manifest and app icons (192/512 px, including
maskable variants, plus an Apple touch icon). The Console now advertises that
manifest before authentication, with a stable origin-relative app ID, start URL,
and scope of `/`. Launch never requires a token or pairing code in the URL.
Standalone Apps still advertise their own manifests. No service worker is needed
for the tested Chrome install, so Studio does not register one.

## What it gives you

Chrome can open the installed Studio in a separate window and reopen it at a
stable address. Chrome documents [installation from the browser menu][chrome]
without a service worker, but we did not verify whether the normal install
control appears for Studio. macOS denied System Events automation for the
browser menu, and the OS window probe did not return a new visible window owned
by the disposable Chrome process. We did not obtain a native window or Dock
icon capture. This is a limitation of the test, not evidence that the menu or
icon is absent. The screenshots below show only the contents of the app windows
launched by DevTools.

Keep the same origin (scheme, host, and port), and keep Studio and Core running.
[Edge's app controls][edge] offer installation and taskbar pinning. [Safari on
macOS Sonoma or later][safari] offers **File > Add to Dock**, with separate
web-app storage; be prepared to pair/sign in from that app. Edge, Safari, and
the Windows taskbar were not tested.

On a tailnet, use the [private HTTPS setup][guide] with the exact allowed host;
raw HTTP at a tailnet address is not the loopback secure-context exception. Do
not expose Studio using Funnel. Keep authentication enabled for normal use:
installation grants no Studio access, and a clean app context must authenticate
at the same origin. Explicit `--no-auth` is only for deliberately trusted
private development: any client that can reach it can operate Studio, whether
installed or not. Neither the tunnel nor installation replaces authentication.
Private HTTPS was blocked for this fixture: Tailscale was online and supported
HTTPS, but its existing Serve configuration already had a root proxy and there
was no dedicated fixture endpoint. We did not redirect the existing endpoint
or expose the disposable `--no-auth` instance to that tailnet. Authenticated
and `--no-auth` installation/reopen over Tailscale therefore remain unverified;
the results below are loopback only.

## Local evidence

Chrome 158 on macOS, disposable profile, embedded Studio assets, and a fresh
loopback Studio/Core v0.26.0 pair with no user data. Used Chrome's DevTools PWA
installation and launch commands, then selected standalone window mode. The
launched app had a different browser window ID from the install tab, matched
`display-mode: standalone`, and reopened at `/` without a fragment after its
first window closed. The manifest was reachable and the profile had zero service
worker registrations. This validates installation and reopen, not the browser's
install promotion or a physical Dock icon. Screenshots capture the app content.

1. **Authenticated, before sign-in:** installation does not bypass Studio's token prompt.

   ![Chrome installed Studio showing the token prompt](studio-416-pwa/chrome-auth-launch.png)

2. **Authenticated, reopened:** after the usual token exchange, the same profile
   reopened connected with its existing session. Restarting Studio still revokes
   its in-memory sessions.

   ![Reopened authenticated Studio app connected to a disposable owner](studio-416-pwa/chrome-auth-reopen.png)

3. **No auth, reopened over loopback:** opens directly with the existing warning.

   ![Reopened Studio app showing the no-auth warning](studio-416-pwa/chrome-no-auth-reopen.png)

## What it does not give you

Installation only changes how you open the browser client. It does not start
Core or Studio, add notifications or push, provide a tray app or global shortcut,
or work offline. It adds no conversation cache, background sync, or new
permissions. Existing Studio access controls still apply.

[guide]: ../guides/user-guide.md#open-on-another-device
[edge]: https://support.microsoft.com/en-us/microsoft-edge/install-manage-or-uninstall-apps-in-microsoft-edge-0c156575-a94a-45e4-a54f-3a84846f6113
[safari]: https://support.apple.com/en-us/104996
[chrome]: https://developer.chrome.com/blog/update-install-criteria
