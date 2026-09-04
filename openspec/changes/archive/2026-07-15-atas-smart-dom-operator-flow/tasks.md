## 1. Regression Contracts

- [x] 1.1 Add failing tests for persisted DOM column sanitization and exact ordered projection.
- [x] 1.2 Add failing tests for mode-required Liquidity Map / Orderflow columns and Only DOM behavior.
- [x] 1.3 Add failing tests for shared trading hotkey mode reduction and single-owner panel adapter wiring.

## 2. Smart DOM Projection

- [x] 2.1 Implement supported-column metadata, config sanitization, mode projection, and grid template helpers.
- [x] 2.2 Render fixture DOM headers and rows from one ordered definition array.
- [x] 2.3 Implement distinct liquidity, orderflow eclipse, and orderflow block cells with truthful fixture labeling.
- [x] 2.4 Disable unimplemented embedded Footprint columns and contain wide layouts within the panel.

## 3. Trading Runtime Ownership

- [x] 3.1 Add pure hotkey-to-mode / hotkey-to-intent helpers.
- [x] 3.2 Lift the PAPER lock and mode flags to Terminal and project explicit actions through PanelContext.
- [x] 3.3 Rewire Smart DOM and Trade Ticket to shared state and remove Trade Ticket global keyboard listeners.

## 4. Verification

- [x] 4.1 Run targeted DOM, hotkey, RiskGate, and panel registry tests.
- [x] 4.2 Run the full Vitest suite and strict TypeScript check.
- [x] 4.3 Run the production build, strict OpenSpec validation, Code Intel/static checks, and HTTP smoke.
- [x] 4.4 Record responsive/browser evidence or the exact tooling gap in `qa.md`.
- [x] 4.5 Update `state.json`, `events.jsonl`, and `handoff.md`; archive only when all required QA evidence exists.
