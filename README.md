# KatanaViewChart

A TypeScript financial charting library for KATANAview, with Canvas rendering, technical indicators, and pluggable datafeeds.

KatanaViewChart provides the `@katanaview/chart` package used by [KatanaConsole](https://github.com/2233admin/KatanaConsole). It is part of KATANAview, an OpenAlice-derived project, and can be developed and tested independently of the Console application.

The library owns chart rendering and interaction. The host application owns toolbars, legends, settings dialogs, instrument selection, and exchange-specific market connections.

> **Development status:** The current interface supports one primary OHLCV series with indicator panes. Multi-series charts, multiple price axes, drawing tools, GPU order-flow rendering, and replay remain on the roadmap.

## Features

- **13 chart styles:** Candles, hollow candles, Heikin-Ashi, OHLC bars, volume-width candles, columns, high-low bars, line, line with markers, step line, HLC area, area, and baseline.
- **Scales and panes:** Normal, logarithmic, and percentage price scales; inverted scales; adjustable indicator panes.
- **Technical indicators:** A registry of 19 built-in studies, including moving averages, Bollinger Bands, RSI, MACD, VWAP, and Ichimoku.
- **Rendering:** Device-pixel-aware Canvas rendering, candlestick geometry, price labels, crosshairs, and layered primitives.
- **Interaction:** Panning, inertial dragging, wheel and touchpad handling, animated scaling, and a return-to-latest control.
- **Public interfaces:** Coordinate conversion, visible ranges, click and double-click events, price lines, and custom drawable primitives.
- **Market-data integration:** Historical loading, real-time subscriptions, and automatic leftward pagination through the `Datafeed` contract.

Study availability depends on the supplied data. Studies such as Delta and CVD require `buyVolume`; they do not produce a valid result from OHLCV alone.

The engineering references are lightweight-charts and Vela. TradingView and OpenMarket inform feature and interaction behavior. This is not a distribution of TradingView Charting Library or its licensed vendor bundle.

## Getting started

### Prerequisites

- A supported Node.js LTS release, version 22.13 or later.
- pnpm 11.20.0, as pinned by the project.
- A browser-based host application with a TypeScript-capable bundler, such as Vite.

### Set up the repository

```bash
git clone https://github.com/2233admin/KatanaViewChart.git
cd KatanaViewChart
pnpm install
pnpm test
pnpm typecheck
```

The package currently exports **TypeScript source**, not a prebuilt JavaScript bundle. It is marked private and is not presented as an npm-published release. Add it to the host's workspace or use a local dependency before importing `@katanaview/chart`.

To try the library in its existing application, use [KatanaConsole](https://github.com/2233admin/KatanaConsole). This repository is a library, not a complete trading application.

### Mount a chart

Give the chart container a non-zero width and height, and supply a real `Datafeed` adapter. This example uses one-minute bars:

```ts
import { attachDatafeed, createChart, type Datafeed } from '@katanaview/chart'

export function mountChart(container: HTMLElement, datafeed: Datafeed, symbol: string) {
  const chart = createChart(container, {
    intervalMs: 60_000,
    timeZone: 'local',
  })

  const connection = attachDatafeed(chart, datafeed, {
    symbol,
    interval: '1m',
  })

  chart.setStudies([
    { id: 'ema', type: 'ema' },
    { id: 'rsi', type: 'rsi' },
  ])

  return () => {
    connection.detach()
    chart.remove()
  }
}
```

Pass the instrument identifier understood by your adapter. Call the returned cleanup function when the host unmounts the chart.

### Datafeed contract

A `Datafeed` adapter implements:

- `getBars(request)`: Returns historical bars in ascending time order and honors the requested limit, end time, and abort signal.
- `subscribeBars(request, onBar, onStatus?)`: Sends real-time bars and returns an unsubscribe function.

Bar timestamps are opening times in **Unix milliseconds**. A `Bar` contains `time`, `open`, `high`, `low`, `close`, and `volume`; `buyVolume` is optional.

For applications that manage loading themselves, use `chart.setData(bars)`, `chart.prependData(bars)`, and `chart.update(bar)` instead of `attachDatafeed`.

The library defines the datafeed interface but does not include exchange-specific adapters. KatanaConsole's market package provides its Binance adapter.

## Public interfaces

| Area | Main interfaces |
| --- | --- |
| Lifecycle and options | `createChart`, `applyOptions`, `options`, `remove`. |
| Data | `setData`, `prependData`, `update`, `bars`, `attachDatafeed`. |
| Viewport | Visible logical/time ranges, scrolling, zooming, fitting, and returning to real time. |
| Coordinates | Price, time, and logical-index conversion to and from chart coordinates. |
| Events | Crosshair, click, double-click, visible-range, and pane subscriptions. |
| Studies | `setStudies`, `studyReadout`, and the `STUDIES` registry. |
| Extensions | `attachPrimitive` and `createPriceLine`. |

Public coordinates use CSS pixels. Primitive drawing uses device pixels, so convert coordinates using the provided device-pixel ratio. Detailed contracts and rendering rules are in the [chart specification](docs/SPEC.md).

## Development

Run these commands from the repository root:

| Command | Purpose |
| --- | --- |
| `pnpm test` | Run Vitest unit tests. |
| `pnpm typecheck` | Check TypeScript types. |
| `pnpm e2e` | Run Playwright sizing, visual, interaction, and public-interface tests. |
| `pnpm e2e:update` | Regenerate screenshot baselines for intentional visual changes. |

Before the first browser-test run:

```bash
pnpm exec playwright install chromium
```

Screenshot baselines are generated and compared on Linux. Run `pnpm e2e` on Linux to compare the committed baselines. On Windows or macOS, run nonvisual checks without comparing or creating screenshots:

```bash
pnpm e2e --ignore-snapshots --update-snapshots=none
```

This skips screenshot assertions; it is not visual verification. Review every changed baseline before committing; do not update snapshots just to hide a failure.

Browser tests use recorded BTCUSDT one-minute market data. These fixtures are for tests, not fallback data for production charts.

## Documentation and support

- [Chart specification](docs/SPEC.md): design, coordinate conventions, rendering, interaction, extension interfaces, tests, and roadmap.
- [KatanaConsole](https://github.com/2233admin/KatanaConsole): the host application and current workspace integration.
- [Issues](https://github.com/2233admin/KatanaViewChart/issues): bug reports and library questions.

## License

**AGPL-3.0-only**, with additional attribution requirements under Section 7(b). See [LICENSE](LICENSE) and [NOTICE](NOTICE) for the full terms.

Retain the copyright and attribution notices. The product's About or Legal Notices section must state: **“Based on KATANAview (an OpenAlice derivative project).”** No chart or interface watermark is required.

Third-party indicator calculations use `@ixjb94/indicators` under the MIT License, as recorded in [NOTICE](NOTICE).
