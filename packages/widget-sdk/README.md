# @katana/widget-sdk

Cross-origin iframe sandbox and SDK for extension code widgets (KatanaConsole #2061, ADR 0053).

- `@katana/widget-sdk` — protocol types, manifest schemas (`contributes.widgets`, `permissions.network`).
- `@katana/widget-sdk/host` — `createWidgetRealm`: the host side (sandbox iframe, CSP, heartbeat, flood gate). App code only.
- `@katana/widget-sdk/client` — `connectHost`: runs inside the widget; `@katana/widget-sdk/client/react` has `useWidgetContext`.

Widgets run with `sandbox="allow-scripts"` (opaque origin), a per-load nonce CSP, and can only call the host API in the protocol.
