# @katana/ofc

Framework-agnostic single-canvas orderflow chart engine — orderbook heatmap + footprint
(bid|ask / delta) + candle outline + POC/VWAP/current-price lines + large-trade bubbles +
crosshair. Clean-room implementation, concept-parity with commercial orderbook+footprint
chart engines (no code shared, no dependency on them). Zero runtime dependencies, plain TS
+ Canvas 2D + DOM events.

This package owns **no data source**. The host application is responsible for fetching /
simulating market data and pushing frames into the engine on its own cadence (e.g. from a
websocket feed, a fixture replay clock, or a polling loop). The engine only draws what it is
given.

## Usage

```ts
import { createOrderflowChart } from '@katana/ofc'

const canvas = document.querySelector('canvas')!
const engine = createOrderflowChart(canvas, {
  // optional: override any OfcOptions field, otherwise OFC_DEFAULT_OPTIONS applies
  emptyText: 'waiting for data…',
})

engine.setTheme({ up: '#26a69a', down: '#ef5350' })

// feed data as it arrives
engine.setBars(footprintBars, tickHint)
engine.pushBookSample(orderBook, barTime)
engine.pushPrints(trades, barTime)
engine.setLast(lastPrice)
engine.setVwap(vwap)

// later
engine.detach()
```

Constructing the class directly is equivalent:

```ts
import { OrderflowChartEngine } from '@katana/ofc'

const engine = new OrderflowChartEngine(options, telemetry)
engine.attach(canvas)
```

## Data-feeding methods

- `setBars(bars: FootprintBar[], tickHint: number)` — replace the visible bar window; also
  (re-)derives the price tick from the data itself (see `deriveTick` below).
- `pushBookSample(book: OrderBook, barTime: number, atMs?: number)` — fold one orderbook
  snapshot into the heatmap's persistent time-bucketed ring buffer. The bucket key is derived
  from `atMs` (defaults to `Date.now()`), **not** from `barTime` — `barTime` is kept only for
  call-site compatibility. Heat is independent of the bar window: it is never pruned when bars
  roll out, only capacity-evicted (`maxHeatmapColumns`).
- `pushPrints(prints: PrintInput[], barTime: number)` — feed trade prints; only prints at or
  above `bubbleMinSize` are retained and rendered as bubbles.
- `setLast(price: number)` / `setVwap(v: number)` — update the current-price / VWAP lines.
- `setTheme(theme: Partial<EngineTheme>)` — up/down/text/grid/bg/accent colors. The engine
  ships a placeholder dark theme; hosts are expected to call this with their real theme
  (e.g. read from CSS variables) before the first meaningful paint.
- `setOptions(opts: Partial<EngineOptions>)` — runtime-overridable subset (`bubbleMinSize`,
  `bubblesPerBar`) for per-instance tuning (e.g. two panels with different large-trade
  thresholds).

## Telemetry

The engine reports per-frame debug stats (object count, draw time, dropped frames, memory
hint, FPS) through an injectable `TelemetrySink`. Pass one as the second constructor/
`createOrderflowChart` argument to forward stats to your own debug UI; omit it and the engine
uses `NOOP_TELEMETRY` (no-op), so it works standalone with no telemetry wiring at all.

## Options

All fields optional; unset fields fall back to `OFC_DEFAULT_OPTIONS`.

| Option | Default | Meaning |
| --- | --- | --- |
| `barWidthMin` | `6` | Minimum bar width (px), wheel-zoom lower clamp |
| `barWidthMax` | `120` | Maximum bar width (px), wheel-zoom upper clamp |
| `barWidthDefault` | `56` | Initial / double-click-reset bar width (px) — wide enough for a footprint cell to actually hold two numbers side by side |
| `axisWidth` | `64` | Price axis width (px) |
| `axisHeight` | `20` | Time axis height (px) |
| `footprintTextMinBarWidth` | `26` | Cheap early-out before the real (measureText-based) footprint number gate — see below |
| `footprintDeltaLabelMinBarWidth` | `14` | Cheap early-out for the mid-density tier: a single signed delta number centered under the bar, shown when the bid\|ask grid is suppressed but the bar is still wide enough for one number — see below |
| `maxTickBubbles` | `120` | Retained large-trade bubble count cap source; internal `printsCap = maxTickBubbles - 30` |
| `bubbleMinSize` | `300` | Large-trade bubble trigger threshold (lots) |
| `bubblesPerBar` | `3` | Max bubbles drawn per bar |
| `telemetryLabel` | `'orderflowchart'` | `panelType` label passed to the telemetry sink |
| `emptyText` | `'等待数据…'` | Text shown when there are no bars yet |
| `maxHeatmapColumns` | `600` | Heat ring buffer capacity (history column cap) |
| `heatColumnIntervalMs` | `0` | Heat time-bucket width (ms); `0` = auto (one column per bar interval, floored at 1000ms) |
| `heatmapIntensityPercentile` | `0.99` | Percentile used as the adaptive normalization basis |
| `heatmapColumnDecay` | `0.998` | Per-logical-index age decay multiplier applied to older columns |
| `heatmapAlphaMin` / `heatmapAlphaMax` | `0.08` / `0.78` | Alpha range the normalized intensity maps into |
| `intensityMode` | `'adaptive'` | `'adaptive'` (percentile) or `'max'` (rolling max, pre-#14 behavior) |
| `bubbleRadiusMin` / `bubbleRadiusMax` | `4` / `44` | Log-scale radius range for large-trade bubbles |
| `bubbleRadiusBarWidthFactor` | `1.1` | Effective bubble radius cap is `min(bubbleRadiusMax, barW * bubbleRadiusBarWidthFactor)` — ratio to current bar width, not an absolute pixel ceiling |
| `bubbleLabelMinRadius` | `14` | Minimum radius to draw a centered magnitude label on a bubble |
| `bubbleFillAlpha` / `bubbleStrokeAlpha` | `0.28` / `0.8` | Bubble fill/stroke alpha |
| `footprintBackingAlpha` | `0.1` | Constant backing alpha painted under every footprint cell (quiet levels still read as faint texture) |
| `footprintPeakAlpha` | `0.55` | Peak alpha added on top of the backing, scaled by `(total/visibleWindowMaxLevelTotal)**1.6` — the denominator is the max single-level total across *all currently visible bars* (recomputed once per frame), not each bar's own POC, so a level that's merely the biggest thing in a quiet bar doesn't falsely read as a hotspot |

`footprintTextMinBarWidth` is **not** the sole gate for footprint bid|ask numbers. It's a cheap
early-out to skip `ctx.measureText()` when a bar is obviously too narrow. The actual decision is a
measured fit: both numbers are formatted (`fmtMagnitude`), measured, and only drawn if the wider of
the two fits inside `barW / 2` (minus a small padding) and `cellH` clears the font height. This
replaced an earlier attempt that just lowered the fixed pixel threshold — that made numbers overlap
into noise on narrow bars instead of failing cleanly.

Footprint density degrades in three tiers as bars narrow: full bid|ask grid → single centered delta
label → nothing but the colored cells. The middle tier fires per-bar, once the grid is suppressed on
every level of that bar (`footprintDeltaLabelMinBarWidth` cheap early-out + a real `measureText` fit
of the signed, `fmtMagnitude`-formatted delta against the bar width). The label is drawn just below
the bar's low, clamped so it never overlaps the time axis for bars whose low sits near the bottom of
the plot area.

## Pure helpers

`deriveTick(bars, tickHint, fallback)` and `niceSteps(lo, hi, count)` in `./scale` are pure
functions extracted from the draw loop, covered by `scale.test.ts` — useful if a host wants to
reuse the same tick-derivation or axis-step logic elsewhere.

## Heatmap ring buffer

`HeatmapRingBuffer` / `IntensityScaler` / `addLevel` / `intensityToAlpha` (in `./heatmap`) are
the fixed-capacity history-column store + adaptive-percentile normalizer backing the heat
layer. They have zero engine/DOM coupling and are also consumed directly by the host app's
`liquidity-heatmap.tsx` panel (via a re-export shim at `lib/heatmap-ring-buffer.ts`) — one
implementation, two consumers.

`addLevel` accumulates (same-price calls sum); `addLevelMax` is a sibling that keeps the
per-side maximum instead — the engine's heat layer uses `addLevelMax` so a resting wall that's
only present for part of a bucket doesn't get averaged toward zero. `IntensityScaler.scale()`
reads each column's `colMax` directly (no per-sample division) — that's only correct once the
column holds maxima, which is why the LHM panel (still on `addLevel`) and the engine's heat
layer (on `addLevelMax`) both produce comparable, undivided `colMax` values.
