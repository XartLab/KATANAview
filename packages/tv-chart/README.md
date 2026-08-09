# @katana/terminal

TradingView **Trading Terminal** (TT v31.2.0) wrapped as a reusable, themeable
React component for the workbench kernel.

## What this is (and is not)

The TradingView charting core is **closed-source, minified webpack bundles** —
2930 hashed chunks under `vendor/charting_library/`. They are **not** editable
component source and cannot be decompiled into per-component code.

What you *can* adjust is the full **configuration surface**, exposed here as typed
API:

| Knob | How |
| --- | --- |
| Candle / grid / scale colors | `overrides` (see `buildOverrides`, palettes) |
| Indicator defaults | `studiesOverrides` |
| Feature toggles | `enabledFeatures` / `disabledFeatures` |
| Skin / fonts | `customCssUrl` |
| Data | implement `TvDatafeed` (the main editable seam) |
| Broker | explicit `brokerFactory` or `brokerMode="mock"`; omitted means read-only |
| Side panels | `widgetbar` |
| Anything else | `options` escape hatch |

Genuinely editable source lives in `vendor/datafeeds/` (UDF adapter) and
`vendor/broker-sample/` (broker integration). Fork those freely.

## Install assets

The runtime must be served at a public path. Stage it into a consumer's
`public/`:

```bash
pnpm --filter @katana/terminal copy-assets ../../apps/<app>/public
# or, from the consumer: node ../../packages/tv-chart/scripts/copy-assets.mjs public
```

This copies `charting_library/` + `datafeeds/` so the browser can fetch
`/charting_library/charting_library.standalone.js`.

## Use

```tsx
import { TvChart } from '@katana/terminal';
import { createMockDatafeed } from '@katana/terminal/mock';
import { CN_DARK_OVERRIDES, DISABLED_FEATURES_EMBEDDED } from '@katana/terminal/theme';

<TvChart
  symbol="BTC-USDT-SWAP.OKX"
  interval="1"
  overrides={CN_DARK_OVERRIDES}
  disabledFeatures={DISABLED_FEATURES_EMBEDDED}
  // datafeed={myRealDatafeed}   // omit -> built-in mock
/>;
```

`onReady(widget)` hands back the live widget for `applyOverrides`, `setSymbol`,
etc.

## Trading Terminal safety boundary

`TradingTerminal` is read-only by default. Omitting `brokerFactory` does not
create an account, order sink, position store or in-memory fill path, and all
broker-backed TradingView features are disabled.

The built-in broker is an explicit demo/test choice:

```tsx
<TradingTerminal
  symbol="BTC-USDT-SWAP.OKX"
  brokerMode="mock"
  mockBroker={{ startingBalance: 100_000 }}
/>
```

Production consumers must pass a dedicated `brokerFactory`. The generic
`options` escape hatch cannot set `broker_factory`, broker configuration, or
enabled/disabled feature arrays; use the typed props so the broker boundary is
visible and reviewable in source.

## Real data

Implement `TvDatafeed` (12 methods; quotes optional) and pass as `datafeed`.
`createMockDatafeed({ prices })` is the reference implementation — synthetic
random-walk bars + drifting quotes.

## Full typings

The curated `src/types.ts` covers the surface we drive. For the exhaustive
contract, the vendored `vendor/charting_library/charting_library.d.ts` (30k+
lines) is the source of truth — point your editor at it for the complete
`overrides` / featureset id list.

## Updating the vendored TV build

Replace `vendor/charting_library/` + `vendor/datafeeds/` with the new distro
(exclude `* - 副本*` Windows copy artifacts and `*.log`), bump the version note,
re-run `copy-assets`.
