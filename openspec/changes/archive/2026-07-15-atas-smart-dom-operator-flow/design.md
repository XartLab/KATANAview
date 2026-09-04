## Context

The fixture Smart DOM stores a `DomColumnConfig`, but its header and rows branch on `isColumnVisible()` in a fixed JSX order. Reordering therefore changes storage only. `DomTraderMode` adds CSS background classes but no mode-specific information. Separately, Terminal owns the canonical `HotkeyRegistry` listener while Trade Ticket installs a second raw `window` listener based on default keys, bypassing rebinding, replay suppression, and single-dispatch guarantees.

The live TDX ladder is intentionally a separate two-column projection because its upstream snapshot does not supply fixture-only fields. This change must preserve that truth boundary and PAPER-only execution.

## Goals / Non-Goals

**Goals:**

- Project one ordered list of renderable DOM column definitions into both header and fixture rows.
- Give `liquidityMap`, `orderflowEclipses`, and `orderflowBlocks` observable, data-bearing output.
- Prevent no-op embedded Footprint columns from being enabled.
- Share lock and trade-mode flags across Terminal, Smart DOM, and Trade Ticket.
- Keep `useHotkeys` as the only global keyboard event owner and preserve registry rebinding/replay rules.
- Contain wide column sets inside the DOM ladder surface.

**Non-Goals:**

- Live broker execution, provider changes, true exchange queue priority, embedded Footprint rendering, TDX depth validation, panel-focus routing, or DOM template CRUD.

## Decisions

### 1. One render track per configured column

`resolveDomColumnDefinitions(config, mode)` will sanitize the persisted order, filter unsupported columns, and inject the signal column required by the active mode. `domGridTemplateColumns()` will derive stable min/default widths from the same definitions. Header and every fixture row will map this exact array.

This replaces the current physical eight-slot layout where a single logical id controls multiple fixed cells. A bid or ask cell will carry size as its primary value and today volume as secondary text, preserving useful information while making one settings row equal one visible track.

Alternative considered: reorder only groups of the existing physical slots. Rejected because `depthChanges` currently straddles Price and cannot be moved as one truthful unit.

### 2. Modes inject explicit signal columns

- `onlyDom`: no implicit signal column.
- `liquidityMap`: ensures `liquidityMap` is visible and renders row-relative liquidity intensity.
- `orderflowEclipses`: ensures `orderFlow` is visible and renders the latest fixture trade as a signed bubble.
- `orderflowBlocks`: ensures `orderFlow` is visible and renders the same signed evidence as a directional block.

Mode columns use existing fixture ladder/profile/current-trade data and remain under the fixture source badge. No mode claims real order flow in live TDX mode.

Alternative considered: keep modes as background skins. Rejected because the selector would continue advertising behavior it does not provide.

### 3. Unsupported columns remain discoverable but disabled

`footprint` and `rollingFootprint` stay in the schema for ATAS compatibility and future migration, but the editor disables their checkboxes and labels them `未接线`. Sanitization also removes them from old persisted visible arrays.

Alternative considered: delete the ids. Rejected because that would break persisted schemas and erase the intended compatibility surface.

### 4. Terminal owns global keys; panels consume shared trading state

Terminal will own `TradingLockState` and `TradeModeFlags`, update mode flags through pure reducer helpers, and pass a small trading runtime through `PanelContext`. Smart DOM and Trade Ticket render and mutate that shared state through explicit actions. Trade Ticket removes its raw `window` listeners.

Each actionable trading binding is executed once by Terminal through Execution Gateway. Panel buttons continue to use their local order form inputs but the same shared lock and flags. Replay and typing suppression remain in `useHotkeys` / `HotkeyRegistry`.

Alternative considered: broadcast hotkey events to panels. Rejected because multiple Trade Ticket instances could each submit the same gesture.

### 5. No new animation system

The change uses the existing 200ms mode transition and terminal reduced-motion policy. New signal cells update in place; no layout choreography or animation dependency is introduced, so a separate `motion.md` is not required.

## Risks / Trade-offs

- [Risk] User-configured columns can exceed narrow panel width. → Apply the computed minimum width to header/rows and scroll only the ladder/header viewport, never the page.
- [Risk] Old persisted arrays may contain duplicates, unknown values, or unsupported columns. → Sanitize against the canonical id set and append missing ids deterministically.
- [Risk] Shared lock changes existing panel-local behavior. → Default remains locked; all commands still pass through the current RiskGate; add registry adapter and reducer tests.
- [Risk] Fixture orderflow modes may be mistaken for exchange truth. → Keep the permanent `FIXTURE PLAYBACK` badge and mode copy explicitly fixture-scoped.
- [Risk] Live TDX view does not honor fixture column settings. → Keep its explicit two-column header and document the separate upstream capability boundary.

## Migration Plan

1. Add failing pure tests for config sanitization, ordered mode projection, grid widths, and hotkey mode reduction.
2. Implement pure helpers and refactor the fixture ladder to consume them.
3. Add shared trading state to `PanelContext`, rewire Smart DOM and Trade Ticket, and remove the duplicate listener.
4. Run targeted tests, full tests, TypeScript, build, OpenSpec validation, and local HTTP/browser smoke.
5. Rollback is one code commit; persisted workspace data remains compatible because column ids and config shape do not change.

## Open Questions

None blocking. True embedded Footprint columns and verified live depth remain explicit later changes.
