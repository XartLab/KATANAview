# TradingView 蓝色角色审计 — Round 1

## Verdict

蓝色不属于 TradingView 深色界面的基础色板。官方实时页面支持中性近黑底；`#2962ff` 只是稀疏、可选、上下文相关的动作/语义色。它不是 Shell、图表背景、Panel、普通边界或通用焦点的结构要求。

## Measurement

- Surface: `https://cn.tradingview.com/chart/?theme=dark`, public AAPL dark chart.
- Method: raster pixel classification plus computed styles; tested Indicators normal/hover/focus-visible/dialog states.
- Result: blue-like pixels about 0.305%; achromatic pixels about 86.865%; exact `#0f0f0f` about 46.15%.

## Findings

- claim: 区域主导色是中性 `#0f0f0f`；次级表面/分隔使用 `#2e2e2e`；主文字 `#dbdbdb`。没有蓝色承担图表底、Shell 填充、Panel 填充或普通边界。
  source: https://cn.tradingview.com/chart/?theme=dark
  publisher: TradingView
  pub_date: live page, unavailable
  accessed: 2026-08-24
  confidence: high
  class: direct-live-page

- claim: 默认状态可见的 `#2962ff` 仅用于买入报价控件的文字/边界，以及一个短暂 Trading CTA 闪烁层；普通 Trading 按钮仍为透明底、`#dbdbdb` 文字。
  source: https://cn.tradingview.com/chart/?theme=dark
  publisher: TradingView
  pub_date: live page, unavailable
  accessed: 2026-08-24
  confidence: high
  class: computed-style-and-geometry

- claim: 测试的“指标”按钮在 normal、hover、focus-visible 与打开对话框后都未使用蓝色背景/文字/边界/outline；不能据此推断所有控件，但足以否定“焦点必须蓝色”。
  source: https://cn.tradingview.com/chart/?theme=dark
  publisher: TradingView
  pub_date: live page, unavailable
  accessed: 2026-08-24
  confidence: high for tested path
  class: interaction-evidence

- claim: 饱和紫色、行情红绿等属于事件/数据语义，不是基础表面色。
  source: https://cn.tradingview.com/chart/?theme=dark
  publisher: TradingView
  pub_date: live page, unavailable
  accessed: 2026-08-24
  confidence: high
  class: semantic-color

- claim: Advanced Charts 官方枚举确实定义 `Colors.blue = #2962ff`，这是“蓝色完全不存在”的反证；但它只是可用颜色，不是深色底的结构要求。
  source: https://www.tradingview.com/charting-library-docs/latest/api/interfaces/Charting_Library.Colors/
  publisher: TradingView
  pub_date: unavailable
  accessed: 2026-08-24
  confidence: high
  class: official-api

- claim: `CustomThemeColors` 与 Custom Themes API 将 dark neutral slots 和 named blue 分开，证明暗色结构与蓝色 accent 是独立选择。
  source: https://www.tradingview.com/charting-library-docs/latest/api/interfaces/Charting_Library.CustomThemeColors/
  source_theme: https://www.tradingview.com/charting-library-docs/latest/customization/styles/custom-themes/
  publisher: TradingView
  pub_date: unavailable
  accessed: 2026-08-24
  confidence: high
  class: official-api

## Contrary Evidence

- “蓝色不应定义色板”得到支持。
- “蓝色在 TradingView 任何地方都不存在”不成立：Buy 控件、瞬态 CTA 与官方颜色枚举明确使用蓝色。

## Leads

- 在已登录交易面板、绘图选中、Symbol Search、Settings 等更多状态复测蓝色覆盖。
- 如获得 Advanced Charts 合法包访问，再从版本固定的 CSS 中提取内部语义 token。
