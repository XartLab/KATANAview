# Brief

## Goal

Make the current frontend a more credible ATAS-style operator workbench by delivering truthful source lanes, a basic external-data settings interface, compact desktop chrome, and conventional settings interaction fixes.

## Audience

Quant researchers and operators who use TradingView for broad chart watching but need KATANAview to inspect robot actions, replay/order-flow evidence, and backtest services through one trustworthy workspace.

## Acceptance Checks

- A-share activation is labeled `PARTIAL`; Quote is explicit, Tape/DOM are on-demand TDX paths, Footprint remains Fixture, and Liquidity is panel-level Binance L2 or Fixture.
- Replay suspends every live consumer and visibly identifies its underlying source as Fixture.
- The footer never claims `0ms` or global live data without measured evidence.
- Global Settings lists fixed connection profiles, capabilities, health, configuration boundaries, and a working refresh action.
- The A-share adapter profile can be activated/deactivated from Settings without exposing secrets or arbitrary server URLs.
- At 1600px the command bar remains a compact single row; narrower supported desktop widths stay contained.
- Shared panel settings close with Escape, return focus, reposition on resize/scroll, render disabled options, and do not turn an empty number edit into zero.

## Constraints

- Reuse the current dense Material terminal: design variance 3, motion intensity 2, visual density 9.
- No new dependency, workspace schema, credential storage, execution authority, or invented live capability.
- Test first; run Vitest, TypeScript, build, strict OpenSpec, and HTTP smoke checks.
