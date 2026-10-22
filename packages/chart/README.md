<!-- markdownlint-disable no-inline-html first-line-h1 -->

<div align="center">

# KatanaViewChart

  <p><strong>Interactive financial charts for the web: the chart engine of <a href="https://github.com/XartLab/KatanaConsole">KATANAview</a>.</strong><br>
  Headless engine · device-pixel Canvas rendering · tuned pan, zoom and motion · primitives for anything you draw</p>

  [![License][license-img]][license-link]

  <p>
    <a href="#quick-start">Quick start</a> ·
    <a href="docs/index.md">Documentation</a> ·
    <a href="#extending-primitives">Primitives</a> ·
    <a href="https://github.com/XartLab/KatanaConsole">KatanaConsole</a> ·
    <a href="#license-and-attribution">License</a>
  </p>

</div>

<!-- markdownlint-enable no-inline-html -->

KatanaViewChart draws interactive OHLCV charts on Canvas and keeps the engine headless:
you drive it from code, and the host application owns toolbars, legends, settings
dialogs and instrument search. Data comes in through a datafeed contract modelled on
TradingView's, so any exchange or file can feed it. Everything you add to the chart, from
built-in markers to order lines, goes through one extension point: primitives.

The engine follows the layering of lightweight-charts (model, renderers, view, API), and
the direction of dependencies between layers is checked on every test run.

> **Status:** developer preview (0.x, the public interface may still change; the first npm release is pending).
> The chart shows one primary OHLCV series with indicator panes. Multi-series charts, multiple price axes, drawing
> tools, GPU order-flow rendering and replay are on the [roadmap](docs/roadmap.md), not shipped.

## What's in the box

- **`createChart`**: the headless chart. One call mounts it on a container and returns the
  public API: data, options, viewport, coordinate conversion, events, studies, primitives.
- **Chart styles**: 13 of them. Candles, hollow candles, Heikin-Ashi, OHLC bars,
  volume-width candles, columns, high-low bars, line, line with markers, step line,
  HLC area, area and baseline.
- **Scales and panes**: normal, logarithmic, percentage and indexed-to-100 price scales, inverted
  scales, a price-to-bar ratio lock, scaling by the main series only, a price axis on either side,
  and resizable indicator panes, each with its own price scale.
- **Studies**: a registry of 19 built-in studies, computed from the chart's own bars.
- **Datafeed**: `attachDatafeed` loads history, pages further back as you scroll left,
  and subscribes to live bars.
- **Primitives**: the extension point for drawing on the chart, plus ready-made price
  lines.

Inside, the source is split by layer: `model/` holds data and calculations, `render/`
draws, `primitives/` holds the extension interface and built-in primitives, `view/` owns the DOM,
motion and input, and `api/` wires the public interface. See the
[architecture overview](docs/architecture/overview.md) and [boundaries](docs/architecture/boundaries.md)
for what each layer may and may not depend on.

## Installing

```sh
pnpm add @katanaview/chart
```

The package is ESM only and ships its type declarations; it needs Node 22.13 or later for tooling that runs it, and a
bundler such as Vite for the browser. The `@katanaview/chart/gpu` entry (the WebGPU heatmap stage) also needs
[three](https://threejs.org) 0.186, which is an optional peer dependency: `pnpm add three`. The main entry does not use it.

The tarball carries the built `dist/` and the source under `src/`, since the package is AGPL-3.0-only.

## Quick start

Give the container a non-zero size and pass a `Datafeed` adapter for your market data:

```ts
import { attachDatafeed, createChart, type Datafeed } from '@katanaview/chart'

export function mountChart(container: HTMLElement, datafeed: Datafeed, symbol: string) {
  const chart = createChart(container, { intervalMs: 60_000, timeZone: 'local' })
  const feed = attachDatafeed(chart, datafeed, { symbol, interval: '1m' })
  chart.setStudies([{ id: 'ema', type: 'ema' }, { id: 'rsi', type: 'rsi' }])
  return () => { feed.detach(); chart.remove() }
}
```

Managing loading yourself? Skip the datafeed and call `setData(bars)`, `prependData(bars)` and
`update(bar)` on `chart.mainSeries()`.

A `Datafeed` implements two methods:

- `getBars(request)` returns historical bars in ascending time order and honours the
  requested limit, end time and abort signal.
- `subscribeBars(request, onBar, onStatus?, onResetCacheNeeded?)` streams live bars and returns an
  unsubscribe function. A source that cannot fill a gap (for example after a reconnect longer than it can
  resume) calls `onResetCacheNeeded`; the chart then drops its cache and refetches with `getBars`.

It may also provide tick trades (each with the best bid and ask before and after it), a live
order book, order book history and volume at price. See [Datafeed](docs/user/datafeed.md).

Bar times are opening times in Unix milliseconds. A bar has `time`, `open`, `high`, `low`,
`close` and `volume`, and optionally `buyVolume`. The library ships no exchange adapters;
KatanaConsole's market package provides a simulated market for development and tests.

## Studies

Moving averages (SMA, EMA), Bollinger Bands, VWAP, Ichimoku, Parabolic SAR, RSI, MACD,
stochastic, CCI, MFI, OBV, ADL, ADX, volume, Delta, CVD, bid/ask volume and balance of
power. Studies that overlay price draw on the main pane; the rest get a pane of their
own. Delta, CVD and bid/ask volume need `buyVolume` in the bars and show as missing
without it, rather than drawing a guess.

The calculations use [`@ixjb94/indicators`](https://github.com/ixjb94/indicators) (MIT).

## Extending (primitives)

A primitive draws into a pane, at the bottom (under the candles), normal or top layer
(redrawn with the crosshair). It can also add price-axis labels, take part in
autoscaling, and answer hit tests for the cursor and click events. The built-in maxima
labels, high/low lines, momentum arrows and line pulse are primitives too.

```ts
const detach = chart.attachPrimitive({
  draw(scope) {
    const y = Math.round(scope.y(85_200) * scope.dpr)
    scope.ctx.fillStyle = 'rgba(79,163,255,.15)'
    scope.ctx.fillRect(0, y, scope.width * scope.dpr, 20 * scope.dpr)
  },
})

const order = chart.createPriceLine({ price: 85_000, color: '#4fa3ff', title: 'Order', id: 'order-1' })
chart.subscribeClick((event) => { if (event.hovered === 'order-1') order.applyOptions({ lineStyle: 'solid' }) })
```

Public coordinates are CSS pixels; primitives draw in device pixels, so multiply by
`scope.dpr`.

## Documentation

Full documentation lives in [docs/](docs/index.md), written in Chinese for the team:

- **User guides**: [quickstart](docs/user/quickstart.md), [API reference](docs/user/api-reference.md),
  [options](docs/user/options.md), [datafeed](docs/user/datafeed.md) and [primitives](docs/user/primitives.md).
- **Architecture**: [overview](docs/architecture/overview.md), [boundaries](docs/architecture/boundaries.md),
  [rendering](docs/architecture/rendering.md), [motion](docs/architecture/motion.md),
  [interaction](docs/architecture/interaction.md) and the [decision records](docs/architecture/adr/README.md).
- **Contributing**: [setup](docs/contributing/setup.md), [workflow](docs/contributing/workflow.md),
  [testing](docs/contributing/testing.md), [code style](docs/contributing/code-style.md), and how to add a
  [study](docs/contributing/adding-a-study.md), a [chart style](docs/contributing/adding-a-series-style.md) or a
  [built-in primitive](docs/contributing/adding-a-built-in-primitive.md).
- **[Roadmap](docs/roadmap.md)**: what is planned and not shipped.

## Development

```bash
pnpm install
pnpm check         # format and lint (Vite+: Oxfmt, Oxlint)
pnpm test          # unit tests (Vitest)
pnpm typecheck
pnpm e2e           # browser tests (Playwright): canvas sizing, screenshots, interaction, API
pnpm e2e:update    # regenerate screenshot baselines after an intentional visual change
```

Install Chromium once with `pnpm exec playwright install chromium`. Screenshot baselines are
generated and compared inside the official Playwright image (`mcr.microsoft.com/playwright:v1.56.1-noble`), the
same environment CI uses, because font rasterization differs between machines. Elsewhere, run
`pnpm e2e --ignore-snapshots --update-snapshots=none` for the non-visual checks.

Browser tests replay recorded BTCUSDT one-minute bars from Binance. They exist for tests
only; the chart never falls back to sample data.

The source lives in KatanaConsole's `packages/chart` and is split into this repository
with its history. File naming and layer dependencies are checked by the Console gate.

## License and attribution

KatanaViewChart is licensed under **AGPL-3.0-only** (see [LICENSE](LICENSE)), with an
additional attribution requirement under Section 7(b) (see [NOTICE](NOTICE)):

- Keep the copyright and attribution notices.
- The About or Legal Notices section of a product built on it must state:
  **"Based on KATANAview (an OpenAlice derivative project)."**
- No watermark on the chart is required.

Third-party components are listed in [NOTICE](NOTICE). This is not a distribution of the
TradingView Charting Library or its licensed vendor bundle.

[license-img]: https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg
[license-link]: LICENSE
