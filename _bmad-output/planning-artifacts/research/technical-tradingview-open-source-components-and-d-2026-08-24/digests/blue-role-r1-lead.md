# Lead Raster Measurement — TradingView Public Dark

- claim: 独立截图测量同样显示中性色占绝对主导：1024×720 screenshot 中，灰度通道差≤10的像素约 89.712%；保守蓝色判定约 0.257%；精确 `#2962ff` 占比为 0%。
  source: https://cn.tradingview.com/chart/?theme=dark
  publisher: TradingView
  pub_date: live page, unavailable
  accessed: 2026-08-24
  confidence: high for sampled state
  class: direct-raster-measurement

- claim: 精确 `#0f0f0f` 占 42.35%，压缩/抗锯齿相邻的 `#0e0e0e` 10.06%、`#101010` 7.48%；前 20 个像素色绝大多数仍是近黑中性值。
  source: https://cn.tradingview.com/chart/?theme=dark
  publisher: TradingView
  pub_date: live page, unavailable
  accessed: 2026-08-24
  confidence: high
  class: direct-raster-measurement

- claim: 同一截图中，宽松分类的 teal/green 类像素约 2.49%，red 类约 2.571%，说明行情语义色比蓝色更显著，但仍远低于中性基底覆盖。
  source: https://cn.tradingview.com/chart/?theme=dark
  publisher: TradingView
  pub_date: live page, unavailable
  accessed: 2026-08-24
  confidence: medium; heuristic classes overlap anti-aliasing and semantic variants
  class: direct-raster-measurement

## Method Caveat

像素百分比是采样页面状态和颜色分类阈值的近似，不是官方 token 占比。浏览器截图为工具缩放后的 1024×720；结论只用于判断“基础色板是否蓝色主导”。
