# Orderflow chart component survey — build vs. buy vs. adopt

Research date: 2026-07-31. Scope: a single web component (or small set) that renders candlesticks
+ an orderbook depth heatmap as a *background field* behind the candles + a footprint/cluster
chart + large-trade bubbles + VWAP/POC + crosshair, embeddable in a TS/React app, licence
Usable (MIT/Apache-2.0/BSD/ISC) only.

Methodology: re-verified every project in the 2026-07-03 memory note
(`orderflow-reference-projects.md`) against live GitHub/npm metadata; read LICENSE files verbatim
(not GitHub's license badge, which is sometimes wrong); for every candidate that *claimed* the
heatmap-behind-candles capability, opened the actual source and confirmed whether a renderer
exists, rather than trusting the README. Cross-checked with `opencli grok ask` and
`opencli gemini ask` (heterogeneous models) in addition to GitHub code search, topic search, and
npm registry lookups. Also inspected `D:\projects\KATANAview` directly: `lightweight-orderflow-charts`
is an installed dependency (`package.json:19`) and the repo already contains an in-house engine at
`packages/ofc` — both are load-bearing facts for the recommendation below, not optional context.

## 1. Bottom line

**There is no wheel worth adopting for the hard part. Write-our-own is correct, and you have
already done it.** Every permissively-licensed (MIT/Apache/BSD) project that *claims* "orderbook
heatmap behind candles" either has no renderer behind the claim (ViperCharts: the data model
exists in `data_models.js`, nothing consumes it — verified by searching the full source tree for
any file or function touching it) or doesn't exist as a packaged library at all. The one place the
capability is genuinely implemented under a Usable licence is a 73&nbsp;KB single-file demo
(`Azhagesan-dev/OrderFlowMap`, MIT) built directly on TradingView Lightweight Charts' (Apache-2.0)
Primitives API with `zOrder: 'bottom'` — proof the technique is buildable in ~110 lines on a
permissive substrate, not a library you can `npm install`. Two independent AI cross-checks
(Grok, Gemini) converged on the same conclusion unprompted: no maintained OSS package combines
depth-heatmap-as-background-field with footprint clustering under a permissive licence. The only
project that does both well is `kline-orderbook-chart` / MRD Chart Engine, and it is commercial
software under a proprietary licence (verbatim text below) — look-only, no exceptions.
Meanwhile `D:\projects\KATANAview\packages\ofc` (`@katana/ofc`) is a zero-dependency, tested,
clean-room Canvas 2D engine that **already does** the heatmap ring buffer, footprint cells,
POC/VWAP lines, large-trade bubbles, and crosshair — i.e., the thing this survey was asked to find
already exists in-repo and is the right architecture. The actionable output of this research is
not "install X" but "here is exactly what to lift into `@katana/ofc` and where to find it" (§5),
plus confirmation that `lightweight-orderflow-charts` (already a dependency) is correctly scoped
to footprint/VWAP/volume-profile styling and should **not** be asked to grow a heatmap layer — it
was never built for one.

## 2. Comparison table

Licence column is load-bearing — read it first.

| Candidate | Licence (verbatim → class) | Candles | **Heatmap behind candles** | Footprint/cluster | VWAP/POC | Trade bubbles | Rendering | Maintained? |
|---|---|---|---|---|---|---|---|---|
| **kline-orderbook-chart** (tapedelta/kline-orderbook-chart) | "MRD CHART ENGINE — COMMERCIAL SOFTWARE LICENSE AGREEMENT... proprietary and confidential" → **Commercial** | ✅ | ✅ documented, GPU WebGL2 | ✅ | ✅ | — (liquidation heatmap instead) | WebGL2 + WASM | ✅ active (npm 1.5.4, published 2 wks ago) |
| **flowsurface** (flowsurface-rs/flowsurface) | GPL-3.0 → **Look-only** | ✅ | ✅ (DOM heatmap) | ✅ | — | — | Rust/iced (native, not web) | ✅ very active (1,642★, pushed yesterday) |
| **lightweight-orderflow-charts** (already a dep) | MIT → **Usable** | via lightweight-charts host | ❌ none — `CandleHeatmap` in this lib is delta-based *candle body coloring*, not a price×time liquidity field | ✅ real (Footprint/VolumeFootprint series) | ✅ (Vwap controller, POC) | ❌ | Canvas 2D via lightweight-charts | ⚠️ small (8★), single maintainer, last push 2 months ago |
| **openalgo-charts** (marketcalls/openalgo-charts) | Apache-2.0 → **Usable** | ✅ | ❌ none ("heatmap" appears nowhere in code or docs) | ✅ works, self-documented as visually unpolished | ✅ (cumulative delta; VWAP not confirmed) | ❌ | Canvas 2D, dependency-free | ✅ very active (daily commits, 30★) |
| **ViperCharts** (viper-charts-js) | CC0-1.0 → **Usable** | ✅ | ❌ **claimed in README, not implemented** — `orderbookHeatmap` is a bare type shape in `data_models.js`, zero files reference it as a plot type | ❌ only a "Delta Footprint" *indicator* (buy/sell delta bars), not real per-price bid\|ask cells | partial | ❌ | Canvas, React shell | ⚠️ stale (Beta, last push Nov 2025) |
| **OrderFlowMap** (Azhagesan-dev/OrderFlowMap) | MIT → **Usable** | ✅ (via lightweight-charts) | ✅ **verified working** — `HeatmapPrimitive`/`zOrder:'bottom'` attached to the candle series | ❌ (has volume profile + bubbles, not footprint cells) | ✅ (volume profile + POC) | ✅ | Canvas 2D via lightweight-charts primitive | ⚠️ single-file demo, 41★, pushed 3.5 mo ago |
| **tiagosiebler/orderflow** | MIT → **Usable** | — (service, no rendering) | — | data aggregation only | — | — | Node service | ⚠️ stale (16 mo, but service code) |
| **order-book-heatmap** (Elenchev) | BSD-2-Clause → **Usable** | ❌ | ✅ (D3, orderbook only, no candles) | ❌ | ❌ | ❌ | D3/SVG | ❌ abandoned (2021) |
| **quant-order-book** (nssanta) | *no LICENSE file* → **not Usable by default** (all-rights-reserved until the author adds one) | ❌ | ✅ orderbook only | ❌ | — | ❌ | Canvas | ⚠️ 21★, pushed Apr 2026 |
| **wickra-xray** | README claims MIT OR Apache-2.0 → **Usable, but see caveat** | via ecosystem | claimed, unverified | claimed, unverified | claimed | claimed | Rust→WASM | ⚠️ **provenance risk**, see §4 |
| **Wick** (wick-trading) | MIT → **Usable** | ❌ not built yet | ❌ not built yet | ❌ not built yet | ❌ | ❌ | Web Components | ❌ pre-alpha, 0 packages published |
| **@katana/ofc** (already in this repo) | internal | ✅ | ✅ working, tested | ✅ working, tested | ✅ POC/VWAP/last-price lines | ✅ | Canvas 2D, zero deps | ✅ this is our code |

## 3. Serious candidates, in detail

### kline-orderbook-chart / MRD Chart Engine (Commercial — look only unless you pay)

- Repo: `github.com/tapedelta/kline-orderbook-chart` (moved from the `PhamNhinh` org the memory
  note recorded it under — same project, transferred). npm: `kline-orderbook-chart@1.5.4`
  (2.6&nbsp;MB unpacked, 42 published versions, last published ~2 weeks ago — actively shipped).
  22★, homepage `tapedelta.com`.
- Licence, verbatim (`LICENSE` file, decoded): *"MRD CHART ENGINE — COMMERCIAL SOFTWARE LICENSE
  AGREEMENT... This software and associated documentation files (the "Software") are proprietary
  and confidential... Subject to the terms of this agreement and payment of applicable fees, MRD
  Technologies grants you a non-exclusive, non-transferable, limited license... License Tiers:
  Standard (1 domain, core features), Professional (3 domains, full feature set), Enterprise
  (unlimited domains, white-label). Evaluation License: watermarked, not for production."* →
  **Commercial.** Exact tier pricing is not published on the marketing site (checked
  `tapedelta.com`); a `/others/pricing` link exists behind the app, not fetched here — get a quote
  before assuming cost.
- Capability: the only candidate that documents candlesticks + GPU-accelerated (WebGL2) orderbook
  heatmap-behind-candles + footprint + volume profile + **liquidation heatmap** in one package —
  i.e., it is feature-complete for everything in the brief including the "optional" items. This is
  "documented," not independently re-verified in running code here (no free full licence to test
  against); the watermarked eval build would let you confirm visually before buying.
- Rendering: WebAssembly + WebGL2, framework-agnostic with TS types, claims 60fps at scale.
- The catch: proprietary, per-domain licensing, single small vendor (`mrdocc`) — vendor lock-in
  and bus-factor risk if you ever needed to patch it yourselves; cannot legally read the source for
  implementation ideas beyond what the public demo/type definitions expose.

### flowsurface (GPL-3.0 — look only, architecture reference)

- `github.com/flowsurface-rs/flowsurface`. GPL-3.0, confirmed via GitHub API license field.
  1,642★, pushed yesterday (2026-07-30) — the most actively maintained project in this whole
  survey.
- Native desktop (Rust/iced), not a web component — out of stack regardless of licence. Multi-
  exchange historical DOM heatmap + footprint + tape + DOM ladder in one workstation.
- The catch: GPL-3.0 is copyleft. Reading it for interaction/layout ideas is fine; do not port
  code into a closed product. Already flagged this way in the prior memory note — still correct.

### lightweight-orderflow-charts (MIT — Usable, already a dependency, scope confirmed narrower than assumed)

- `github.com/awahab07/lightweight-orderflow-charts`, MIT (verbatim LICENSE confirmed: standard
  MIT text, "Lightweight Order Flow Charts contributors"). npm `lightweight-orderflow-charts@0.2.0`,
  4.6&nbsp;MB unpacked, one dependency (`marked`). 8★, single maintainer (`awahab07`), last GitHub
  Actions publish ~2 months ago.
- **Already installed** in KATANAview (`package.json:19`, `^0.2.0`) and dynamically imported in
  `components/terminal/panels/footprint.tsx:191`; its `OrderFlowBar` data contract is the shape
  `lib/orderflow-data.ts` and `packages/ofc/src/types.ts` deliberately align to, and
  `lib/footprint-modes.ts` maps KATANAview's `FootprintMode` config onto its
  `FootprintLadderOptions`. So today it drives footprint-panel styling/presets, not the
  price-time heatmap.
- What it actually ships, read from the installed `dist/*.d.ts` (not the marketing copy): a
  Footprint series, VolumeFootprint series, VolumeProfile + SessionVolumeProfile primitives, a
  DeltaSummary series, a VWAP controller, style/theme presets — and a `CandleHeatmap` option set.
  **`CandleHeatmap` is candle-body colour mapped to a metric with a diverging threshold (delta,
  e.g.) — it recolors the candle itself, it is not a price×time liquidity field drawn behind the
  candle.** This is the exact trap in the brief: it *sounds* like the rare capability and is not.
  Confirmed by reading `CandleHeatmapOptions`/`CandleHeatmapRangeOptions` directly — there is no
  orderbook/liquidity input anywhere in that type.
- Gap vs. the brief: no orderbook depth heatmap, no large-trade bubbles, no liquidation heatmap,
  no TPO. It is correctly scoped as a footprint/volume-profile/VWAP styling layer riding on top of
  `lightweight-charts`, and KATANAview is already using it exactly that way. No action needed
  except: don't expect it to grow a heatmap layer — that's not its design center.
- The catch: 8 stars, one maintainer, small blast radius if abandoned (footprint styling is
  replaceable), but worth knowing it's a soft dependency, not infrastructure to build more on.

### openalgo-charts (Apache-2.0 — Usable, best-engineered permissive candidate, no heatmap)

- `github.com/marketcalls/openalgo-charts`, Apache-2.0 confirmed via GitHub API and npm. TypeScript,
  dependency-free (`deps: none`), tiered bundles: base engine 34.6&nbsp;KB Brotli, everything
  (13 chart types + indicators + drawing tools + profile tier + trading overlay) 69.8&nbsp;KB
  Brotli. 468 tests passing per README badge. 30★, pushed yesterday — under very active daily
  development as part of the OpenAlgo trading-terminal project.
- Verified from README + package keywords (not just claimed): candlesticks, Heikin-Ashi, Renko,
  Range bars, Line Break, Point & Figure; `openalgo-charts/profile` tier = Volume Profile, Market
  Profile (TPO), **Footprint**, cumulative delta; `openalgo-charts/trade` = DOM ladder + order/
  position/bracket tools; `openalgo-charts/draw` = 43 drawing tools. The project's own "Known gaps"
  section is unusually honest: *"The Footprint / order-flow renderer works but has not had its
  visual pass — hardcoded colours (not theme-aware), a single display mode, no `setOptions`, and
  `stackedImbalances` is computed but not drawn."* — i.e., footprint is real but rough.
- **Grepped the full README and package metadata for "heatmap", "depth", "orderbook": zero hits.**
  It does not have, and does not claim to have, an orderbook depth heatmap of any kind.
- Rendering: Canvas 2D, framework-agnostic (no React coupling), which would mean wrapping it for
  a React panel yourself (openalgo-charts ships raw canvas API, not a `<Chart/>` component).
- The catch: excellent engineering (tests, size budget, honest gap-tracking, TPO which nothing
  else here has) but it's built *for OpenAlgo* — indicators/feeds assume OpenAlgo's WS schema,
  and you'd be adopting it purely for the profile/TPO/drawing-tools/DOM-ladder tier while writing
  your own heatmap and bubbles regardless. Best "steal the data model / drawing-tools API shape"
  reference in this survey, not a drop-in.

### OrderFlowMap (MIT — the one genuine "heatmap behind candles" proof, but it's a demo not a library)

- `github.com/Azhagesan-dev/OrderFlowMap`, MIT confirmed via GitHub API. Single `index.html`
  (~73&nbsp;KB), no npm package, no build step, no React wrapper. 41★, pushed 2026-04-17.
- **This is the one candidate where the key discriminator is independently verified in the actual
  code, not just the README.** It loads TradingView Lightweight Charts (Apache-2.0) from a CDN and
  implements a `HeatmapPrimitive`/`HeatmapView`/`HeatmapRenderer` using the officially supported
  Primitives (plugin) API, attached to the candlestick series via `attachPrimitive()`, with
  `zOrder(){ return 'bottom'; }` — i.e., it paints bid/ask depth intensity into the same pane's
  bitmap coordinate space *underneath* the candles, bucketed by price-tick and time-column, with
  gamma-adjusted intensity normalization. It also draws a volume-profile side panel with POC, and
  has trade bubbles and a DOM ladder toggle ("H → Heatmap · B → Bubbles" in its own UI legend).
  Supports simulate-mode and live-mode (OpenAlgo WebSocket) data.
- Rendering: Canvas 2D via Lightweight Charts' plugin surface — proves the technique works
  without WebGL and without a from-scratch canvas engine, as an alternative to KATANAview's
  single-canvas `@katana/ofc` approach.
- The catch: it is a demo, not a library — no package boundary, no types, no tests, one file,
  everything hardcoded (India-market defaults, OpenAlgo-specific feed). You would be lifting
  ~110 lines of technique (§5), not `npm install`-ing anything. Worth watching the repo for
  whether it ever gets packaged.

## 4. Ruled out, and why (don't re-search these)

- **tiagosiebler/orderflow** (MIT, 79★) — real and useful as a *service-layer* reference (trade
  stream → footprint-candle aggregation, multi-exchange), but it renders nothing; last pushed
  2025-03-31 (16 months stale). Already correctly scoped in the prior memory note as "backend
  aggregation idea only" — still true, no rendering capability to gain from it.
- **Elenchev/order-book-heatmap** (BSD-2-Clause, 510★) — abandoned since 2021-03-09. D3/SVG,
  orderbook-only (no candles, no footprint). Author self-describes it as a short exploratory
  project with known problems in volatile markets. Reference only, do not depend on it.
- **nssanta/quant-order-book** (21★, pushed Apr 2026) — **no LICENSE file at all**, which means
  default copyright applies (all rights reserved) until the author adds one — do not treat this as
  open source, do not copy code from it, regardless of it being publicly visible on GitHub.
  Orderbook-heatmap-only anyway (no candles/footprint), indicator-layer (CVD/Delta/Imbalance/
  Spread) is the only thing worth reading for ideas.
- **akenshaw/btcusdt-orderflow** (MIT, 41★) — abandoned since 2023-12-17. Python/PyQtGraph,
  wrong stack regardless (not web). Layout reference only, as the original note said.
- **ViperCharts / viper-charts-js** (CC0-1.0, 26★) — most permissive licence of anything surveyed,
  but the two capabilities we care about are unimplemented: `orderbookHeatmap` is a bare type
  declaration in `data_models.js` with no consuming code anywhere in the tree (checked by listing
  the full git tree for any file matching `heatmap|footprint|orderbook` — none exist beyond that
  one type stub), and "Footprint" is only a delta-bar indicator, not real per-price bid\|ask
  cells. Beta, last pushed Nov 2025. Don't adopt for the reason you'd want it.
- **wick-trading/Wick** (MIT, 2★) — pre-alpha, built by one person, explicitly states "Zero are
  published to npm" in its own README; has order-book/price-ticker/trade-feed component
  skeletons only, no candlestick, no heatmap, no footprint. Nothing to adopt yet. Worth a glance
  again in 6–12 months if it ships `@wick/order-book`.
- **wickra-xray** and the wider `wickra-lib` org (~69 repos: xray/terminal/exchange/backtest/
  screener/radar/copilot/shazam, each with a `-go`/`-site` twin) — README claims MIT OR Apache-2.0
  and "514 streaming indicators" including footprint/heatmap/liquidation-map, with a live demo at
  `live.wickra.org`. **Provenance flag, not a licence problem:** the org was created 2026-05-24 (10
  weeks before this survey) and has already produced 69 repositories in that window, each with an
  identical template of CI/CodeQL/Scorecard/provenance badges; `wickra-xray` itself is 1 star,
  570&nbsp;KB, and marked "pre-release." This pattern (extremely high repo-output velocity,
  templated marketing badges, near-zero community traction, broad simultaneous multi-language
  claims) is exactly what large-scale LLM-generated repo farms look like, and it may simply be a
  solo dev's aggressive scaffolding — either way there's no independent evidence the "514
  indicators" are correct or that the "web renderer" it references is a real, working component
  rather than aspirational surface area. Do not depend on it. If it's still around and has real
  stars/issues/external contributors in 6 months, re-open the question; not now.
- **JuaanM0/orderbook-heatmap** (MIT, 38★) — its own README says *"this version... is a dummy
  implementation, intended for demonstration purposes... a prototype."* Vue + trading-vue-js
  (an unmaintained TradingVue fork ecosystem), stale since 2024-11. Rule out on the author's own
  word, not just staleness.
- **akenshaw/flowsurface-web-rs** (MIT, 13★) — undocumented (no README resolves), Rust, 14+
  months stale; reads as an abandoned early web prototype that predates flowsurface's pivot to a
  native GPL desktop app. Not worth reverse-engineering.
- **srlcarlg/srl-ctrader-indicators, srl-python-indicators** (Apache-2.0, active, 75★/45★) — real
  and well-maintained TPO/Market-Profile/Weis-Wyckoff *indicator math*, but for cTrader (C#) and
  Python/mplfinance — not a web rendering component. Possible reference for TPO calculation logic
  if we ever build that pane, not for rendering.
- **SciChart, Highcharts Stock** — surfaced by the Gemini cross-check as commercially complete
  alternatives for depth heatmaps; both are commercial/per-seat licensed products, not
  independently re-verified in detail here since they're well-known quantities and out of scope
  (commercial, same bucket as kline-orderbook-chart, no reason to prefer them over it).

## 5. Since the answer is "write our own": what to lift, and from where

`packages/ofc` (`@katana/ofc`) already implements this — heatmap ring buffer + footprint cells +
candle outline + POC/VWAP/current-price lines + large-trade bubbles + crosshair, zero runtime
deps, Canvas 2D, with real tests (`scale.test.ts`, `paint.test.ts`, `engine.render.test.ts`). The
gaps against the full brief are: liquidation heatmap, volume profile/VRVP as a first-class series
(currently sourced from `lightweight-orderflow-charts` in the TT-based panels, not from `ofc`
itself), TPO, sub-panes, drawing tools, and WebGL. For those, and for validating the existing
design:

1. **Heatmap-behind-candles alternative pattern** — `Azhagesan-dev/OrderFlowMap`'s
   `HeatmapPrimitive`/`zOrder:'bottom'` approach (MIT) is worth reading side-by-side with
   `packages/ofc/src/heatmap.ts`'s `HeatmapRingBuffer`/`IntensityScaler`. OrderFlowMap normalizes
   per-visible-window with a `gamma` exponent and a hard `hmMin` cutoff; `@katana/ofc` normalizes
   with an adaptive percentile (`heatmapIntensityPercentile`) and per-column age decay
   (`heatmapColumnDecay`) — the percentile+decay approach is more sophisticated and already
   ours; OrderFlowMap's per-tick bucketing loop (`bucketed[roundedPrice] += lv.q`) is a clean,
   small reference for tick-bucket aggregation if that code path ever needs a second
   implementation to diff against.
2. **Footprint imbalance/stacked-imbalance and TPO math** — `openalgo-charts/profile` tier
   (Apache-2.0) computes `stackedImbalances` (currently computed-but-undrawn per its own docs) and
   Market Profile/TPO; its source (`marketcalls/openalgo-charts`, `src/` tree, Apache-2.0) is
   readable and reusable — Apache-2.0 permits copying code with attribution/NOTICE, unlike the
   GPL projects. If a TPO pane gets built, start by reading that tier's TPO implementation rather
   than deriving the letter-grid algorithm from scratch.
3. **Footprint data contract** — keep aligning to `lightweight-orderflow-charts`'s `OrderFlowBar`
   shape as `packages/ofc/src/types.ts` already does; it's a reasonable, MIT-licensed, published
   convention and staying compatible costs nothing and keeps the option open to swap footprint
   styling/presets from that package without a data-model rewrite.
4. **Liquidation heatmap** — no permissively-licensed reference implementation was found anywhere
   in this survey (only `flowsurface`, GPL, and `kline-orderbook-chart`, commercial, have one).
   This one genuinely has to be designed from scratch; the closest same-team is `flowsurface`'s
   DOM heatmap for information order (read-only, GPL, do not port).
5. **DOM ladder / order entry chrome** — `openalgo-charts/trade` tier (Apache-2.0) has a built DOM
   ladder + order/position/bracket primitives; useful shape reference if/when a DOM ladder panel
   is scoped, though KATANAview's TT integration may make this moot for the primary chart.

No further external search is needed on this question for the foreseeable future — re-run this
survey only if a candidate ships a real packaged release (Wick's first `@wick/order-book`,
wickra's first non-pre-release version with independent traction) or if licensing terms on
`kline-orderbook-chart` change materially.
