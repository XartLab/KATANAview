## Why

Smart DOM currently exposes column reordering and four trader modes without applying those choices to the rendered ladder, while Trade Ticket also owns a second global keyboard listener. This creates misleading controls and can dispatch one operator gesture through more than one path, so the next ATAS-alignment slice must make the presentation and command ownership truthful.

## What Changes

- Render Smart DOM headers and row cells from the same ordered column projection so visibility and reordering change the actual ladder.
- Give Liquidity Map and Orderflow modes distinct data-bearing columns instead of background-only skins.
- Mark DOM-embedded Footprint variants as unavailable until their renderer exists rather than allowing a no-op selection.
- Make the terminal hotkey registry the only `window` keyboard listener for trading actions, with shared lock and order-mode state projected into Smart DOM and Trade Ticket.
- Preserve PAPER-only execution, replay suppression, the Execution Gateway boundary, existing workspace persistence, and the dense operator visual language.

Non-goals: real broker connectivity, true exchange queue position, DOM-embedded Footprint rendering, TDX depth correctness work, new market-data providers, template CRUD, a new hotkey focus runtime, or a decorative redesign.

## Capabilities

### New Capabilities

- `smart-dom-operator-flow`: truthful ordered DOM columns, data-bearing trader modes, unavailable-column disclosure, and single-owner trading hotkey projection.

### Modified Capabilities

None.

## Impact

The primary surfaces are `lib/dom-columns.ts`, `lib/dom-ladder.ts`, `lib/risk-gate.ts`, Smart DOM and Trade Ticket panels, the panel registry context, terminal hotkey dispatch, terminal CSS, and Vitest coverage. No dependency, API, persisted execution record, or live-trading boundary changes.
