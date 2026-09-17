# TradingView-Aligned Operational Motion

Project foundation: `MOTION.md` SHA-256 `453a4c0d2c079e4df09e36039ed8620634675e45a251fdca6a80ae52afa81f31`.

Posture: minimal. Runtime: CSS transitions plus existing project state/events. No new animation dependency.

> **2026-09-17 (D-011)** — the numbers below were authored by an agent, not sourced. The authoritative,
> reference-backed baseline is `docs/ux/INTERACTION_MOTION_BASELINE.md`: chart gestures come from
> lightweight-charts 5.2.1 source constants cross-checked against the measured target page, shell motion
> from Material 3 tokens (`@material/web` v0_192) calibrated to the same measurements. Where this file and
> the baseline disagree, the baseline wins; this file stays as the design-pipeline foundation artifact.

## Selected Primitive

- `reveal.trim-line` — permitted only for verified determinate progress, never market ticks, LIVE status, charts, or selection.

## State Choreography

| Surface | Trigger | Purpose | Timing/easing | Interruption | Reduced motion |
|---|---|---|---|---|---|
| Toolbar/menu control hover | pointer enter/leave | show locality | 80–100ms ease-out, background/color only | latest state wins | direct state |
| Pressed control | pointer/key down/up | confirm actuation | down immediate; release ≤80ms | release/cancel wins | same static geometry |
| Focus-visible | keyboard focus | show current keyboard target | immediate 2px geometry | focus move replaces | always present |
| Selected/current | accepted selection | persist current choice | immediate label/glyph/edge/check | next selection replaces | direct state |
| Active/expanded tool | toggle/open accepted | persist engaged mode | immediate `#2e2e2e`; hover may reach `#3d3d3d` | close/cancel wins | direct state |
| Menu/popover | open/close | reveal transient plane | optional opacity ≤100ms; close ≤80ms | outside/Esc/latest intent | direct visibility |
| Dialog | open/close | separate consequential flow | scrim/dialog opacity ≤120ms; no scale | cancel/submit latest intent | direct visibility |
| Panel move/split/close | explicit workspace edit | preserve object continuity | transform/opacity ≤200ms, ease-out | newest layout wins; focus immediate | direct layout swap |
| Verified data change | fresh accepted frame | mark one change without implying liveness | one background/opacity emphasis 300–450ms | stale/frozen cancels | static changed marker |
| Tooltip | delayed inspect | reveal supplemental detail | existing delay; opacity ≤80ms | leave/focus move cancels | direct visibility |

## Removed Motion

- Infinite ticker travel.
- Perpetual LIVE pulse/breathing.
- Geometry lift/scale on noninteractive metrics, cards, tabs, rows, or safety controls.
- `transition: all`.
- Chart draw-on, heatmap zoom, ranked-row reshuffle, shimmer, typing caret, forced follow-latest, celebratory trade/rejection effects.

## Progress

Verified determinate work may use `reveal.trim-line`; unknown work uses phase, elapsed time, run id, queue state, and cancel text. No fake percentage or perpetual spinner.

## Reduced Motion

The stronger of OS and product preference applies immediately without restart and cancels incompatible motion. Tabs, panels, menus, dialogs, themes, and fit/swap change directly; focus and selection remain visible. Data updates replace directly plus a persistent static changed marker. Ticker/news/AI preserve reading position and follow-latest remains user controlled.

## Performance Budget

- High-frequency market paths: zero independent animation clocks.
- Only opacity/transform where continuity is justified.
- No layout reflow animation.
- All listeners/timers have explicit cleanup owners.
- Motion cannot upgrade FIXTURE/STALE/PARTIAL/OFFLINE to LIVE or imply success.
