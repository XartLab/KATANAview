# TradingView 官方开源生态 — Round 1

- claim: Lightweight Charts 是 TradingView 官方开源金融图表库，使用 Apache-2.0；README 要求 NOTICE 归属与可见的 TradingView 链接，`attributionLogo` 可满足链接要求。
  source: https://github.com/tradingview/lightweight-charts
  publisher: TradingView
  pub_date: 2026-08 (accessed repository state)
  accessed: 2026-08-24
  confidence: high
  class: version/compatibility

- claim: 官方 `master` 的 `package.json` 为 5.2.1，最新 GitHub release v5.2.1 发布于 2026-08-12，项目仍活跃维护。
  source: https://raw.githubusercontent.com/tradingview/lightweight-charts/master/package.json
  source_release: https://api.github.com/repos/tradingview/lightweight-charts/releases/latest
  publisher: TradingView / GitHub
  pub_date: 2026-08-12
  accessed: 2026-08-24
  confidence: high
  class: version/compatibility

- claim: Lightweight Charts 的主题通过 `layout`、`grid`、`crosshair`、price/time scale 与 series options 配置；它不是 TradingView 产品外壳的设计令牌系统。
  source: https://raw.githubusercontent.com/tradingview/lightweight-charts/master/src/api/options/chart-options-defaults.ts
  source_layout: https://raw.githubusercontent.com/tradingview/lightweight-charts/master/src/api/options/layout-options-defaults.ts
  publisher: TradingView
  pub_date: 2026-08 (accessed repository state)
  accessed: 2026-08-24
  confidence: high
  class: architecture

- claim: 官方公开生态还包括 `fancy-canvas`、iOS/Android 包装器、Charting Library examples/tutorial 与 curated community list；其中 examples/tutorial 只是 MIT 示例，不等于 Charting Library 本体开源。
  source: https://github.com/tradingview
  publisher: TradingView
  pub_date: 2026-08 (accessed organization state)
  accessed: 2026-08-24
  confidence: high
  class: ecosystem

- claim: Advanced Charts / Charting Library 本体为专有软件；获批用户通过私有 GitHub 获得包，内部 JS/CSS 为打包/压缩黑盒，不应编辑、再分发或放入公开仓库。
  source: https://www.tradingview.com/charting-library-docs/latest/getting_started/Package-Content/
  source_faq: https://www.tradingview.com/charting-library-docs/latest/getting_started/Frequently-Asked-Questions/
  publisher: TradingView
  pub_date: current docs accessed 2026-08-24
  accessed: 2026-08-24
  confidence: high
  class: licensing

- claim: 在 TradingView 官方 GitHub 与文档范围内，没有发现独立发布的通用 Web UI 组件库、设计系统包或产品级颜色令牌包。
  source: https://github.com/tradingview
  publisher: TradingView
  pub_date: current org state accessed 2026-08-24
  accessed: 2026-08-24
  confidence: medium
  class: negative-finding

- claim: 蓝色不是 Lightweight Charts 的结构性要求；官方 API 接受任意 CSS 颜色，库默认布局是白底灰字而非蓝色主题。
  source: https://raw.githubusercontent.com/tradingview/lightweight-charts/master/src/api/options/layout-options-defaults.ts
  publisher: TradingView
  pub_date: 2026-08 (accessed repository state)
  accessed: 2026-08-24
  confidence: high
  class: architecture

## Leads

- 查阅 series 默认配置，确认 candlestick 的官方默认涨跌色。
- 检查是否存在 TradingView 公开 CSS/产品令牌；若无，产品外壳只能来自实际页面测量。

## 未找到

- 官方通用 React/Web UI 组件库。
- 官方公开的 TradingView.com 产品设计令牌包。
