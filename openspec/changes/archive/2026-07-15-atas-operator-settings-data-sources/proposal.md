## Why

The terminal currently presents a partially connected quote feed as global `LIVE`, while the order-flow lanes remain fixtures and the footer always claims zero latency. It also has no global place to inspect or activate external data services. That breaks operator trust and diverges from the dense, source-aware ATAS workbench behavior promised for KATANAview.

## What Changes

- Add a global operator settings center with a Data Sources view and fixed, server-managed connection profiles.
- Expose same-origin connection health for the built-in fixture runtime, the A-share TDX/Sina quote path, and the vectorbt backtest service.
- Show Quote, mixed order-flow adapters, and Replay truth separately; A-share activation is globally `PARTIAL`, never blanket `LIVE`.
- Prevent live quote, Tape, all-market, and Binance L2 caches from crossing into Replay.
- Bound vectorbt request work at the same-origin proxy and again in the Python service model.
- Compact the desktop command chrome and replace the hard-coded footer latency claim with current feed evidence.
- Harden the shared panel settings popover and its number/select controls.
- Keep external credentials and arbitrary URLs out of browser storage and workspace documents.

## Non-goals

- This slice does not claim a Rust-native provider runtime, historical event store, broker execution, true TDX depth, or robot order overlays.
- It does not add user-supplied arbitrary upstream URLs, credentials, or secrets to the browser.
- It does not replace the existing Material Web design system or introduce a marketing-style visual language.

## Capabilities

### Added Capabilities

- `data-source-settings`: truthful lane status, fixed provider health, and operator activation for the existing quote connection.

### Modified Capabilities

- `execution-gateway`: connection visibility remains observational and cannot broaden trading authority.

## Impact

The change is limited to terminal chrome, a global settings dialog, same-origin health/backtest routes, source-transition isolation, pure connection/status models, shared settings controls, tests, and specification evidence.
