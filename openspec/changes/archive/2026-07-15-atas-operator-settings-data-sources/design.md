# Design

## Information architecture

The top command row keeps Desk/Lab, GO, panel selection, Settings, clock, and theme. The source strip is shortened to three operational facts: overall state, quote lane, and flow lane. Protocol, sequence, playback speed, quality, and case remain exposed in the strip's accessible description rather than consuming permanent width.

The global Settings dialog opens on Data Sources. Each connection row contains:

- connection label and honest state;
- runtime/adapter ownership;
- supported capabilities;
- server configuration boundary;
- health detail and last check time;
- an activation control only where the current product has a real activation path.

## State model

`deriveFeedProjection` maps the existing `FeedStatus` into an explicit projection:

- normal fixture: overall/quote `FIXTURE` and flow `MIXED`, because a supported crypto Liquidity panel may independently consume Binance L2 while the canonical kd-feed lanes remain Fixture;
- replay: overall/quote/flow `REPLAY`, with playing/paused detail;
- A-share live or stale: quote reflects the quote quality, flow is `MIXED` because Tape/DOM can read TDX on demand while Footprint remains Fixture, and overall is `PARTIAL` (or `STALE` when the quote lane is stale).
- replay: underlying Quote/Flow source is Fixture and all live adapters are suspended until replay exits.

No UI component may infer that every order-flow lane is live from the A-share activation flag. Tape/DOM and Binance L2 keep their own panel badges; Replay overrides and suspends all live consumers.

## Connection boundary

The browser calls same-origin `/api/connections` and fixed `/api/vbt/{health,backtest,sweep}` operations. The routes test or proxy only known server-owned profiles. They accept no URL or credential input. Backtest bars are constrained to 30–10,000 and parameter sweeps to 400 combinations at the proxy; the Python request models repeat the bars bound as defense in depth. `TDX_SERVE_URL` and `VBT_API_URL` remain process configuration; no secret or token is returned. `NEXT_PUBLIC_VBT_API` is honored server-side only as a migration fallback.

## Interaction and accessibility

The Settings dialog uses an accessible modal dialog surface with inert background content, an explicit close control, Escape behavior, focus trapping, initial focus, and focus return. Refresh exposes busy state through `aria-live`. Connection rows use real buttons and status text.

Shared panel settings recompute placement on resize/capture-scroll, close with Escape, focus the first control, return focus to the invoker, and contain vertical overflow. Disabled select choices use actual `disabled` options. Number fields hold a local text draft so clearing a value does not commit `0`.

## Visual system

Existing Material tokens, square/low-radius controls, mono telemetry, and semantic status colors remain authoritative. No second token system or decorative gradients are introduced. The 1600px breakpoint is moved out of the two-row branch; compact labels and bounded flex widths handle the row.

## Rust boundary

This frontend projects current TypeScript/server adapters honestly. The planned Rust core should later own provider normalization, replay/event storage, order-flow reconstruction, and execution telemetry through a language-neutral event envelope. The settings API is shaped so its fixed profiles can later be backed by that runtime without changing browser credential policy.
