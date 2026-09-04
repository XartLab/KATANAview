# Brief

## Goal

Make the promised ATAS Smart DOM controls operationally honest: the configured order must be the rendered order, each advertised mode must expose a distinct operator signal, and one keyboard gesture must have one owner.

## Audience

Discretionary and quantitative operators using a dense desktop workbench under time pressure, with PAPER safety and source truth always visible.

## Surface

- Smart DOM fixture ladder and settings popover.
- Smart DOM / Trade Ticket shared trading lock and order-mode projection.
- Global trading hotkey dispatch.
- Desktop workbench widths; narrow panels may scroll horizontally inside the ladder but must not widen the page.

## Constraints

- Next.js 16.2.9, React 19, strict TypeScript, Vitest node environment.
- No new dependencies or vendor assets.
- PAPER-only execution through Execution Gateway and RiskGate.
- Existing terminal tokens and reduced-motion policy.
- Live TDX ladder remains a truthful two-column snapshot and is not expanded with fixture-only data.

## Non-goals

See `proposal.md`; especially no broker connectivity, true queue data, embedded Footprint renderer, template CRUD, or TDX depth validation.

## Acceptance Checks

- Reordering visible columns changes header and every fixture row in the same order.
- Mode selection adds a real Liquidity Map or Orderflow signal column; Only DOM adds neither.
- Footprint / Rolling Footprint choices are visibly unavailable and cannot be enabled.
- Trade Ticket registers no global keyboard listener; the terminal listener updates shared lock/mode state and routes each actionable trading key once.
- Targeted tests, full tests, TypeScript, production build, strict OpenSpec validation, and HTTP smoke pass; visual tooling gaps are explicit.
