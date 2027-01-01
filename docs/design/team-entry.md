# Team entry over Unix sockets (Studio #221, branch 1)

This mode requires Unix; ordinary personal startup and the desktop launchers keep
using their existing listener and authentication. OIDC is not included.

When upgrading a team deployment, update the Studio front and all team backends
together: an updated backend refuses WebSocket upgrades from an older front.

Run the frontend behind an HTTPS identity-aware proxy:

```sh
shellboy-studio --team-config /etc/studio/team.json
```

```json
{
  "listen_socket": "/run/studio-front/gateway.sock",
  "public_host": "studio.example.test",
  "gateway_url": "https://gateway.example.test/",
  "trusted_proxy": {"uid": 1201, "identity_header": "X-Team-Identity"},
  "owner_routes": "/etc/studio/owners.json"
}
```

The proxy preserves the configured public Host, strips incoming copies of the
identity header, and sets its own verified stable principal on every request and
upgrade. It must not cache owner responses or rewrite the status pages. Give the
proxy exclusive connect access via the front socket's group and the parent
directory. Studio also checks the configured peer UID at accept. No TCP origin
listener or shared loopback trust is available in this mode.

The admin writes `owners.json` and changes it by atomic replacement, in a
protected directory. Give each principal its own backend socket; declare the
backend's actual UID, not the proxy or front UID. Keep each backend socket dedicated
to the same Core data; use a different socket if you assign different data:

```json
[
  {"identity":"alice", "backend":{"socket":"/run/studio-alice/backend.sock", "uid":1202}}
]
```

Run the backend under Alice's OS identity, next to her Core owner:

```sh
shellboy-studio --team-backend-socket /run/studio-alice/backend.sock \
  --data-dir /srv/studio-alice/owner --allow-host studio.example.test
```

Provision the socket parent under protected ancestors, owned by the service UID,
with the intended peer group and mode `2750` (setgid on Linux). Only the peer
needs group traversal. Studio creates the socket with mode `0660`; it never
unlinks a pre-existing path to claim it. The backend uses permissions on this
socket instead of the token. Test using the real front UID before deploying. Do
not give models or unrelated users the front service group. The backend uses the
usual per-owner Core IPC and existing setup flow. `GET /_team/backend-status` on
the backend socket returns 204 for a connected owner, 503 while its first read is pending or it reports a startup stage, and 502 when no owner is reachable. The
front does not expose the endpoint. No Core transport or credentials change.

No Studio user or session database. A native filesystem watcher observes admin
changes to the route file. A changed or invalid map retires and drains the old
HTTP forwards and WebSocket tunnels before the new map admits requests. The
front reads the current file after draining and rejects admission to any
revision already invalidated by the watcher. The
front stores only the admin map and active transport state. The 256 KiB file
bound limits parsing work. Forward leases reuse Studio's 64-session budget to
bound concurrent transport drivers. The local-service deadline also bounds
waiting for upstream handshake and headers so stalled owners do not hold
admission indefinitely. It does not renew healthy WebSockets. A broken socket returns Unreachable; an unknown verified
principal returns Not ready. No owner picker. Model setup uses the normal
personal flow through the assigned backend.

## Resolve each new request with a local authorizer

To use a local authorizer instead of the file, replace `owner_routes` with:

```json
"owner_resolver": {"socket": "/run/studio-resolver/lookup.sock", "uid": 1203}
```

Configure exactly one routing source. Give the authorizer its own protected Unix
socket directory and let only the intended front connect. `uid` is the authorizer's
OS UID, not the proxy, front, or backend UID. The front checks the connected
peer before sending the verified principal. Configure the authorizer to check
its caller's front UID as well. The front separately checks the backend UID from
the resolution before forwarding any owner traffic.

Each authenticated, owner-bound HTTP request or WebSocket handshake opens one
Unix stream. Studio writes one UTF-8 JSON object, `{"identity":"alice"}`, and
shuts down its write half. The authorizer writes one object and closes. Each
direction is capped at 4,096 bytes. The only replies are
`{"backend":{"socket":"/run/studio-alice/backend.sock","uid":1202}}` and
`{"denied":true}`. A deny returns HTTP 403. An unreachable authorizer, wrong peer
UID, or missing or invalid reply returns HTTP 503. Studio does not contact a
backend in either case. A successful answer applies only to that request.
Lookup, landing-page readiness, and forward setup share one local-service
deadline. If the lookup expires, Studio closes it and returns HTTP 503 without
connecting to a backend. If backend setup expires, Studio closes that connection
and returns HTTP 502. Either expiry releases the forward permit. On success,
response headers end the deadline, but the stream holds the same permit until
it closes.
No file watcher, fallback, cached decisions, or retries run in resolver mode.
Changing a member's access affects their next request; it does not close an
already-open stream. Public assets and local authentication metadata do not
read owner data and do not need an authorizer lookup.

## Studio-managed OIDC sign-in

Use this mode when Studio, rather than the HTTPS proxy, signs the browser in.
Keep the front on the protected Unix socket: `peer_uid` is the reverse proxy's
actual UID and does not identify a user. Do not set `gateway_url` or
`trusted_proxy` when `oidc` is present. Keep the origin inaccessible on TCP.

```json
{
  "listen_socket": "/run/studio-front/gateway.sock",
  "public_host": "studio.example.test",
  "owner_routes": "/etc/studio/owners.json",
  "oidc": {
    "peer_uid": 1201,
    "issuer": "https://identity.example.test",
    "client_id": "studio",
    "callback": "https://studio.example.test/_team/callback"
  }
}
```

The callback rejects raw queries over 8 KiB before percent-decoding, including
parameter names, separators, and any provider-supplied fields. The separate
decoded limits for code and state do not guarantee that every percent-encoded
response within those field limits fits the aggregate query budget.

Register that exact HTTPS callback for authorization code with S256 PKCE.
For confidential clients, set `client_secret_env` to the name of an environment
variable populated by the front service manager. Do not put the secret in the
route/config files or proxy logs. Configure the HTTPS proxy not to log callback
queries, cookie headers or token-bearing request/response data.

The route file maps the exact OIDC issuer and subject, never email or an
identity supplied in an HTTP header:

```json
[
  {
    "identity": {"issuer":"https://identity.example.test", "subject":"person-42"},
    "backend": {"socket":"/run/studio-alice/backend.sock", "uid":1202}
  }
]
```

Alternatively replace `owner_routes` with `owner_resolver`. The resolver
receives the verified subject as the existing `identity` string on each
request, never a cookie ID, email, or an HTTP header. Dedicate the resolver
to this configured issuer: its directory maps this issuer's subjects to
members (for example via SCIM `externalId`). No multi-issuer federation or
resolver wire changes are introduced. The resolver chooses the owner each
time; a Studio session is not a cached route.

Missing assignment means Not ready with the route file; resolver denials
and failures retain the resolver status contract. Invalid auth configuration, discovery,
or an invalid route file at startup prevents the front from serving. Use
provider metadata with HTTPS endpoints and asymmetric ID-token signing.
Studio pins `openidconnect` for discovery, PKCE and signing-key/claim validation,
using the already locked `reqwest` TLS stack. HTTP responses from the provider
are capped at 256 KiB each, have a 10-second deadline, and do not follow
redirects. The discovery keys are loaded at startup; restart the front following
an issuer signing-key rotation. Restart also signs browsers out.

A single-use login expires after five minutes and is tied to a browser cookie
independent of state and nonce. Session cookies are host-scoped, Secure,
HttpOnly and SameSite=Lax. Each session expires at the earlier of the ID token
expiry and one hour. The front holds at most 256 pending logins, 16 concurrent
code exchanges, and 1,024 sessions. It retains no IdP tokens. Sign-out is a
same-origin POST and revokes this Studio session, not the identity provider's
session or another browser's session. Both sign-out and expiry close this
session's forwards; other browser sessions remain signed in. The Core owner
and its Runs are not stopped by sign-out.
