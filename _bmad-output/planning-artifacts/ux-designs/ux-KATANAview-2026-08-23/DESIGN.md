---
title: KATANAview Effect-Parity Design System
status: draft
created: 2026-08-23
updated: 2026-08-23
colors:
  dark_background: "#0a0804"
  dark_surface: "#12100a"
  dark_surface_container: "#171410"
  dark_outline_variant: "#3a342a"
  dark_foreground: "#efe5d8"
  dark_foreground_muted: "#cbbfae"
  dark_primary: "#ffb443"
  dark_up: "#4ee38a"
  dark_down: "#ff5449"
  dark_replay: "#4fd8eb"
  dark_fixture: "#cbbfae"
  dark_locked: "#ff5449"
  link_group_a: "#ff5449"
  link_group_b: "#5b9cff"
  link_group_c: "#4ee38a"
  link_group_d: "#ffd54f"
typography:
  brand: "Roboto Mono"
  cjk_fallback: "system-ui"
  title: "14px / 600"
  body: "13px / 400"
  label: "11px / 400"
  numeric: "12px / 400"
rounded:
  panel: "4px"
  control: "3px"
  pill: "999px"
spacing:
  unit: "4px"
  shell_padding: "8px 16px"
  panel_gap: "8px"
  panel_header: "6px 8px 6px 12px"
components:
  panel_header: "dense header with icon/title/hint/headerExtra/close"
  table_row: "18px compact / 24px regular"
  dom_row: "19px"
  tape_row: "22px"
  target: "24px minimum interactive target"
---

# KATANAview Effect-Parity Design System

## Brand & Style

KATANAview is a dense operator workstation, not a generic dashboard. The visual language is dark, compact, monospaced, data-first and evidence-oriented. The runtime may change from Web/DOM to Rust/GPUI, but the user-visible identity must not change.

The original authority is `app/globals.css`, `app/terminal.css`, `app/backtest.css`, `lib/interactionTokens.ts`, the terminal components and `migration/baseline/default-web-product-crop.png`. GPUI Component defaults are infrastructure, not brand decisions.

**Memory sentence:** the screen is a high-density market cockpit where every pixel carries state.

## Colors

### Dark / Bloomberg KATANA (default)

- `{colors.dark_background}` page background
- `{colors.dark_surface}` panel content background
- `{colors.dark_surface_container}` shell/header surface
- `{colors.dark_outline_variant}` dividers and borders
- `{colors.dark_foreground}` primary text
- `{colors.dark_foreground_muted}` secondary text
- `{colors.dark_primary}` primary action, focus, current price, active controls
- `{colors.dark_up}` positive price/aggressor/bid semantics
- `{colors.dark_down}` negative price/aggressor/ask semantics
- `{colors.dark_replay}` replay status
- `{colors.dark_fixture}` fixture provenance
- `{colors.dark_locked}` PAPER/RiskGate lock

### Theme Rules

- `dark` keeps the KATANA amber/green/red meaning above.
- `light` uses the existing warm paper palette from `app/globals.css`.
- `tv` keeps the existing TradingView palette and opposite red/green direction semantics.
- Direction colors come only from `{colors.*.up}` and `{colors.*.down}`; panels may not hard-code a competing red/green pair.
- Fixture/replay/stale/error status colors remain visible; provenance badges cannot be hidden.

### Semantic Theme Matrix

Every semantic token resolves through the active theme; generic interaction rules never reference dark-only values.

| Semantic | Light | Dark | TV |
|---|---|---|---|
| background | `#fff8f2` | `#0a0804` | `#131722` |
| primary | `#8a5100` | `#ffb443` | `#2962ff` |
| up | `#006d3d` | `#4ee38a` | `#ef5350` |
| down | `#ba1a1a` | `#ff5449` | `#26a69a` |
| foreground | `#201b13` | `#efe5d8` | `#d1d4dc` |
| muted | `#4f4539` | `#cbbfae` | `#9598a1` |
| link A/B/C/D | `#c62828/#1565c0/#2e7d32/#f9a825` | `#ff5449/#5b9cff/#4ee38a/#ffd54f` | `#ff6e6e/#5b9cff/#4ee38a/#ffd54f` |

The full token matrix, including borders, spacing, typography, motion and state values, is sourced from `app/globals.css`, `app/terminal.css` and `lib/interactionTokens.ts`; a native implementation must consume the active theme alias.

### Link Groups

- A: `{colors.link_group_a}`
- B: `{colors.link_group_b}`
- C: `{colors.link_group_c}`
- D: `{colors.link_group_d}`
- Independent: neutral outline/muted color

## Typography

Roboto Mono is the primary family for Shell, numeric values, panel headers, timestamps, command input, axes and status. CJK fallback is system UI. Typography is compact and aligned; a native replacement must not expand the screen into spacious card layouts.

- Title: `{typography.title}`
- Body: `{typography.body}`
- Label: `{typography.label}`
- Numeric: `{typography.numeric}`
- Panel titles are uppercase/monospaced where the original uses uppercase labels.
- Numeric columns are right-aligned and use tabular-looking spacing.

## Layout & Spacing

- Shell is a full-height vertical surface.
- Command bar, ticker, replay/case/source ribbon, workspace tabs, dashboard and status footer remain separate layers.
- Default workspace is a 12-column, 5-row layout with 14 persisted containers.
- `rowHeight=26`, margin 8px, container padding 8px, panel gap 8px.
- Panel headers are one row and never expand into multi-line toolbars.
- Tab stacks remain one row; container membership and active tab survive persistence.
- Compact rows: 18px; regular rows: 24px; DOM: 19px; Tape: 22px.
- Interactive targets are at least 24px even when the data rows are denser.

## Elevation & Depth

KATANAview uses surfaces, dividers, and semantic color rather than floating cards. Panels sit on adjacent dark surfaces with 1px outline-variant borders. Use shadows sparingly; do not introduce decorative gradients or oversized cards.

Heatmap depth is data intensity: alpha and hue encode density/side, not decorative background.

## Shapes

- Panel: 4px radius, 1px outline-variant border.
- Control: 3px radius.
- Status/provenance badge: pill radius.
- Close/settings/toolbar buttons: 24px target.
- DOM/Tape/Footprint cells are rectangular and aligned; no rounded cards inside dense tables.

## Components

### Shell

MKT/DESK/LAB, GO field, global ticker, replay/case/source/evidence ribbon, Workspace tab, dashboard and status footer. The Shell uses `{colors.dark_surface_container}`, `{colors.dark_primary}` for active state and `{colors.dark_outline_variant}` for separators.

### Panel Header

`panel-shell.tsx` defines the source structure: drag handle, icon, title, hint, headerExtra, close. Native PanelView must expose the same content and actions. Header padding is `{spacing.panel_header}`.

### Watchlist / Tables

Use visible-window virtualization, source columns, numeric alignment, selected row primary-container semantics, hover surface, and 450ms price flash where applicable. Table columns, settings and keyboard selection are panel-specific, not generic table filler.

### Price Chart

Retain quote strip, OHLCV, timeframe controls, candlesticks, volume, VP/indicator seams, axes/grid, crosshair and incremental viewport preservation. Chart paint is custom application content.

### DOM / Tape

DOM retains 14 levels each side, depth bars, best/spread/imbalance, controls, PAPER/fixture badge, lock/cancel/danger feedback and disconnected overlay. Tape retains 44 rows, time/price/quantity/direction, large tiers, speed, aggregation/filter/freeze/pending and source badge.

### Footprint / Liquidity / Orderflow

Footprint retains 1m bars, bid/ask/delta, POC/VWAP, mode/legend controls and partial state. Liquidity retains history columns, decay, density alpha, walls, bubbles, crosshair, palette and disconnected freeze. OFC retains its layer order, wheel zoom, drag, double-click reset, crosshair and tooltip.

## Do's and Don'ts

### Do

- Preserve the original Shell sequence and 14-container layout.
- Read all colors, density and state values from the KATANA token layer.
- Use custom GPUI Elements/paint for chart and orderflow surfaces.
- Keep Fixture/Replay/PAPER badges visible.
- Compare every key screen to the fixed baseline before cutover.

### Don't

- Do not replace the product with a generic Dock and text cards.
- Do not use `pending`, `lane ready`, `primitive count` or a generic status card as a panel.
- Do not hide provenance or make fixture data appear LIVE.
- Do not reset user zoom, crosshair, freeze or settings on incremental updates.
- Do not add a second theme or alter red/green semantics.
