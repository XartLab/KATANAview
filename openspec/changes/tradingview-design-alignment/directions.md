# Committed Direction: Calibrated Instrument Field

Direction preview alternatives are waived because the user explicitly selected TradingView design-system alignment. The reference constrains one direction; this is not a palette-only inheritance.

## Visual Thesis

KATANA becomes one continuous near-black operating field. Top chrome, docked panels, Lab analysis, and data graphics share one geometry, typography, state, and evidence language. Permanent regions meet through one-pixel seams; only menus/dialogs rise above the field. Chrome recedes; the active task, verified values, and provenance remain dominant.

- Base coverage: roughly 78% at the authority viewport.
- Typography: system UI/CJK sans for interface and prose; scoped mono for prices, timestamps, symbols, commands, formulas, and chart ticks.
- Layout: compact 40/24/24/28px shell bands, shared seam grid, no visual outer gutter, one 28px header per docked container.
- Selection: transparent by default with a check, label/glyph promotion, outline, or local edge marker. Persistent gray fill is only for engaged/expanded compact tools.
- Color: achromatic chrome; teal/red market direction; purple/orange governed series identity; no blue UI chrome by explicit user decision.
- Material: flat, square docked planes; 3px compact controls; 8px transient overlays; no card mosaic, glass, glow, gradient, or docked shadow.

## Interaction Thesis

State commits immediately. Hover is an 80–100ms transient state layer; pressed is momentary and stronger; focus is an independent 2px geometry cue; selected and active are separate semantics. Menus use optional opacity-only reveal. Ticker motion and perpetual LIVE pulse are removed. Data changes may use one bounded 300–450ms non-looping emphasis only after the authoritative value/state commits.

Reduced motion resolves directly to the destination state with preserved focus, reading position, and static changed markers.

## Product Fit

This direction supports the Operate mode: continuous scan, dense comparison, stable viewport, truthful provenance, and fast recovery. It preserves KATANA panel topology, A/B/C/D linkage, MKT/DESK/LAB, PAPER · LOCKED, and bounded AI/research behavior while removing the boxed dashboard and terminal-cosplay aesthetics.

## Risks

- Compact density can become inaccessible if 24px hit areas, 14px routine CJK text, and focus geometry are not enforced.
- Seam-grid conversion changes visual baseline authority and requires versioned migration evidence.
- The proprietary TV widget cannot receive complete live visual verification until its vendor bundle is present.
- Existing concurrent runtime syntax failure blocks a fresh KATANA browser baseline; implementation must not start against stale evidence.

## Rejected Alternatives

1. **Token recolor over existing cards/gutters** — rejected because geometry, type, and state grammar remain wrong.
2. **Literal TradingView product clone** — rejected because KATANA topology and workflows are product authority.
3. **Neon terminal spectacle** — rejected because glow, gradients, auto-motion, and all-monospace styling compete with data and truth.
4. **Blue interaction accent** — rejected despite sparse TradingView use because the user explicitly forbids blue UI chrome and KATANA already has enough semantic colors.
