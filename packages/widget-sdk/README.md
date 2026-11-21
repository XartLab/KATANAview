# @katana/widget-sdk

Cross-origin iframe sandbox and SDK for extension code widgets (KatanaConsole #2061, ADR 0053).

- `@katana/widget-sdk` — protocol types, manifest schemas (`contributes.widgets`, zod 4), and the sandbox page builder (CSP, HTML). No DOM, so the local service uses it too.
- `@katana/widget-sdk/host` — `createWidgetRealm`: the host side (sandbox iframe, heartbeat, flood gate). App code only.
- `@katana/widget-sdk/client` — `connectHost`: runs inside the widget; `@katana/widget-sdk/client/react` has `useWidgetContext`.

The page is served by the local service from its own `w-<random>.localhost` origin (one per realm, so the browser puts each widget in its own process). It runs with `sandbox="allow-scripts"` (opaque origin), a per-request nonce CSP sent as a header, and can only call the host API in the protocol.

Widget API (protocol version 2): `query` (typed after `katana-pack types`), `call('closes' | 'bars', …)`, `setParams`, `setLinkedSymbol`, `openPanel`, `askAgent`, `resize`.
`@katana/widget-sdk/client/katana-ui.css` brings KatanaUI's tokens, styles and fonts into the iframe; see `docs/contributing/packs.md` (writing a widget).
