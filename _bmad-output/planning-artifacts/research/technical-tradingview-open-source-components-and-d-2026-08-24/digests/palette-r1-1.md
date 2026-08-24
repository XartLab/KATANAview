# TradingView 官方颜色接口与源码 — Round 1

- claim: Lightweight Charts 5.2.1 官方默认布局是 light：背景 `#ffffff`、文字 `#191919`、Pane separator `#e0e3eb`、separator hover `rgba(178,181,189,0.2)`；这些不是 TradingView.com 当前深色产品外壳默认色。
  source: https://raw.githubusercontent.com/tradingview/lightweight-charts/master/src/api/options/layout-options-defaults.ts
  publisher: TradingView
  pub_date: current master accessed 2026-08-24
  accessed: 2026-08-24
  confidence: high
  class: version/compatibility

- claim: 官方 grid 默认 vert/horz 为 `#d6dcde`；crosshair 线为 `#9598a1`、label background 为 `#131722`；price/time scale border 为 `#2b2b43`。这些是开源库默认值，不是完整产品色板。
  source_grid: https://raw.githubusercontent.com/tradingview/lightweight-charts/master/src/api/options/grid-options-defaults.ts
  source_crosshair: https://raw.githubusercontent.com/tradingview/lightweight-charts/master/src/api/options/crosshair-options-defaults.ts
  source_price: https://raw.githubusercontent.com/tradingview/lightweight-charts/master/src/api/options/price-scale-options-defaults.ts
  source_time: https://raw.githubusercontent.com/tradingview/lightweight-charts/master/src/api/options/time-scale-options-defaults.ts
  publisher: TradingView
  pub_date: current master accessed 2026-08-24
  accessed: 2026-08-24
  confidence: high
  class: official-source-defaults

- claim: Candlestick 官方开源默认值为 up `#26a69a`、down `#ef5350`，wick/border 同向；Histogram 默认 `#26a69a`；Line 默认 `#2196f3`。蓝色属于某条数据 series 的默认色，不等于 UI 基础色。
  source_candle: https://raw.githubusercontent.com/tradingview/lightweight-charts/master/src/model/series/candlestick-series.ts
  source_histogram: https://raw.githubusercontent.com/tradingview/lightweight-charts/master/src/model/series/histogram-series.ts
  source_line: https://raw.githubusercontent.com/tradingview/lightweight-charts/master/src/model/series/line-series.ts
  publisher: TradingView
  pub_date: current master accessed 2026-08-24
  accessed: 2026-08-24
  confidence: high
  class: official-source-defaults

- claim: 当前 TradingView Chart HTML 的深浅主题由 `theme-dark` / `theme-light` 切换；meta theme color 为 `#262626`。产品 CSS 使用语义变量区分 platform background、pane background、toolbar、hover/active、divider、popup 等角色。
  source: https://www.tradingview.com/chart/
  publisher: TradingView
  pub_date: build time 2026-08-21T16:28:25
  accessed: 2026-08-24
  confidence: high
  class: live-product-source

- claim: Advanced Charts 官方 CSS Color Themes 文档提供 `--tv-color-platform-background`、`--tv-color-pane-background`、toolbar hover/active/text/divider/popup 等语义角色；文档示例中的粉色 dark block 是测试示例，不是产品默认色。
  source: https://www.tradingview.com/charting-library-docs/latest/customization/styles/custom-themes/
  publisher: TradingView
  pub_date: docs bundle updated 2026-08-18
  accessed: 2026-08-24
  confidence: high
  class: official-api

- claim: Advanced Charts chart overrides 把 pane background、grid、separator、crosshair、scale text/line、candlestick up/down、volume 等角色独立配置；官方文档没有公开当前 TradingView.com 深色产品的完整默认色值。
  source: https://www.tradingview.com/charting-library-docs/latest/customization/overrides/chart-overrides/
  publisher: TradingView
  pub_date: current docs accessed 2026-08-24
  accessed: 2026-08-24
  confidence: high
  class: official-api

- claim: `CustomThemeColors` 把 blue、grey、red、green、orange、purple、yellow 分成 7 个可替换 gradient slots，另有 black/white；`color1` 可直接替换 TradingView blue。
  source: https://www.tradingview.com/charting-library-docs/latest/api/interfaces/Charting_Library.CustomThemeColors/
  publisher: TradingView
  pub_date: unavailable
  accessed: 2026-08-24
  confidence: high
  class: official-api

## Important Difference

开源 Lightweight Charts 的默认色、Advanced Charts 文档示例色、TradingView.com 当前产品色是三个不同证据层。不能把任一层的蓝色默认值直接扩散成 KATANA 的 TradingView UI 基础色。

## Unresolved

- 官方公开源码未给出 TradingView.com 当前产品 dark chrome 的完整 token 表；必须以实际页面测量补足。

## Locale And Version Notes

- Lightweight Charts 官方 localization 只处理 locale/date formatting；Candlestick API 明确定义 upColor=rising、downColor=falling，没有任何按 locale 反转语义的证据。
- 当前源码 package 为 5.2.1；公开 API 文档标记 Version 5.2；Context7 索引停在 5.2.0，因此版本结论以官方仓库 5.2.1 为准。
- 产品 HTML 的 meta theme color `#262626` 是浏览器/产品 chrome 提示，不能当作 chart canvas 背景。
