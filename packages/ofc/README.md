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
- `pushBookSample(book: OrderBook, barTime: number)` — accumulate one orderbook snapshot into
  the heatmap column for `barTime`.
- `pushBookSnapshot(book: OrderBook, time?: number)` — one heatmap column per call (tick-by-tick,
  CERE-342): the data entry for the `chartType: 'tickHeatmap'` chart type, where every snapshot is
  drawn as a `tickColumnWidth`-px column and the price axis is centred on the last price
  (`tickRowHeight` / `tickPriceGrouping` = Smart-DOM style row height / tick aggregation, 0 = auto).
  Snapshot columns are not pruned by `setBars`; call `clearHeatmap()` on symbol / tick switches.
- `pushPrints(prints: PrintInput[], barTime: number)` — feed trade prints; only prints at or
  above `bubbleMinSize` are retained and rendered as bubbles.
- `setLast(price: number)` / `setVwap(v: number)` — update the current-price / VWAP lines.
- `setTheme(theme: Partial<EngineTheme>)` — up/down/text/grid/bg/accent colors, plus the
  Chart Settings colors `crosshair` / `wickUp` / `wickDown` / `borderUp` / `borderDown`
  (`''` = follow text-at-0.55 / up / down). The engine ships a placeholder dark theme; hosts
  are expected to call this with their real theme (e.g. read from CSS variables) before the
  first meaningful paint.
- `setOptions(opts: Partial<EngineOptions>)` — runtime-overridable subset (`bubbleMinSize`,
  `bubblesPerBar`, the `bubble*` Large Trades options, footprint/heatmap/pane switches) for
  per-instance tuning (e.g. two panels with different large-trade thresholds). Chart Settings
  appearance options (`render/chart-appearance.ts`): `gridHVisible` / `gridVVisible`,
  `crosshairStyle` / `crosshairWidth` / `crosshairMagnet`, `lastPriceLine {enabled, width,
  dashLen, gapLen, color}`, `fontSizes {general, legend, axis}`, `watermark {enabled, text,
  opacity, size}`, `sessionLevels {high, low, prevClose}`, `candleColorMode: 'direction' |
  'delta'`, `bgGradient {from, to} | null`, `timeZone: 'local' | 'utc' | IANA`. Their factory
  defaults reproduce the pre-CERE-341 output byte-for-byte (see `engine.golden.test.ts`).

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
| `barWidthMax` | `48` | Maximum bar width (px), wheel-zoom upper clamp |
| `barWidthDefault` | `22` | Initial / double-click-reset bar width (px) |
| `axisWidth` | `64` | Price axis width (px) |
| `axisHeight` | `20` | Time axis height (px) |
| `footprintTextMinBarWidth` | `26` | Min bar width (px) to show bid\|ask numbers in footprint cells |
| `maxTickBubbles` | `120` | Retained large-trade bubble count cap source; internal `printsCap = maxTickBubbles - 30` |
| `bubbleMinSize` | `300` | Large-trade bubble trigger threshold (lots); also the render-time `minLots` |
| `bubblesPerBar` | `3` | Max bubbles drawn per bar (largest notional first) |
| `bubbleStyle` | `'flat'` | Large Trades style: `flat` (solid muted disc) / `3d` (radial gradient + glow + highlight) |
| `bubbleShape` | `'circle'` | Marker shape: `circle` / `square` / `triangle` (buy points up, sell down) |
| `bubbleScale` | `1` | Radius multiplier on the 6..22px log-scaled radius |
| `bubbleMinNotional` / `bubbleMaxNotional` | `0` / `0` | Notional (size × price) filter window; `0` = auto (80th / 100th percentile of visible prints) |
| `bubbleShowLabels` | `true` | Write `fmtNotional` inside bubbles with radius ≥ 12px |
| `bubbleWhaleThreshold` | `0` | Whale variant (alpha 0.95) threshold; `0` = auto (top 5% of visible prints) |
| `telemetryLabel` | `'orderflowchart'` | `panelType` label passed to the telemetry sink |
| `emptyText` | `'等待数据…'` | Text shown when there are no bars yet |

## Pure helpers

`deriveTick(bars, tickHint, fallback)` and `niceSteps(lo, hi, count)` in `./scale` are pure
functions extracted from the draw loop, covered by `scale.test.ts` — useful if a host wants to
reuse the same tick-derivation or axis-step logic elsewhere.
