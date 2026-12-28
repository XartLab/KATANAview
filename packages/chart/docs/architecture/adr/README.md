# 架构决策记录

这里记的是引擎**为什么**是这个形状。每条记录一个架构决定：当时的背景、做了什么决定、接受了什么取舍，以及最重要的——这个决定
留下的**不变量**，也就是代码其余部分依赖的规则。判断一个决定还成不成立时，读它的记录，问：不变量还成立吗？还值得它的代价吗？

格式照 Vela 的 ADR。

## 约定

- **编号**：四位数字补零、只增不减（`0001`、`0002` …），编号不重用，被取代的记录也不删。
- **文件名**：`NNNN-short-kebab-title.md`，标题写成决定本身，不写成问题。
- **结构**：每条都有同样几节：标题、状态与来源、背景、决定、后果与取舍、不变量。
- **状态**：`提议中`、`已采纳`、`被 NNNN 取代`、`已废弃`。被取代的记录留在原处。
- **来源**：写日期和谁定的。用户确认过的决定同时记在 KatanaConsole 的 `docs/decisions.md`。

## 索引

| # | 标题 | 状态 |
|---|---|---|
| [0001](./0001-self-built-engine-reference-only.md) | 自研引擎，只参考功能与架构 | 已采纳 |
| [0002](./0002-layering-enforced-by-dependency-cruiser.md) | 照 lightweight-charts 分层，依赖方向写成检查 | 已采纳 |
| [0003](./0003-primitives-are-the-only-extension-point.md) | 往图上加东西只走可画层 | 已采纳 |
| [0004](./0004-candle-geometry-from-openmarket.md) | K 线几何照 OpenMarket，与画法分开 | 已采纳 |
| [0005](./0005-motion-measured-from-openmarket.md) | 动效与手感照 OpenMarket 实测 | 已采纳 |
| [0006](./0006-gpu-via-threejs-orderflow-first.md) | GPU 用 Three.js，足迹主线程例外见 0016 | 已采纳 |
| [0007](./0007-datafeed-modelled-on-tradingview.md) | 数据源接口照 TradingView Datafeed，引擎不带交易所 | 已采纳 |
| [0008](./0008-source-in-console-split-with-history.md) | 源头在 Console，带历史拆到图表仓库 | 已采纳 |
| [0009](./0009-trades-and-depth-in-datafeed.md) | 逐笔与盘口进同一个数据源接口，盘口给绝对量、断档由数据源负责 | 已采纳 |
| [0010](./0010-quotes-depth-history-volume-at-price.md) | 成交带买一卖一，盘口历史与按价位汇总由数据源算好 | 已采纳 |
| [0011](./0011-trade-bars-and-ordinal-bars.md) | 逐笔建柱在图表包，柱按序号认，每个 UTC 日断开 | 已采纳 |
| [0012](./0012-footprint-on-canvas2d-with-bitmap-cache.md) | 足迹用 Canvas2D 画在主层，画完的柱缓存成位图 | 已被 0016 取代 |
| [0013](./0013-table-studies.md) | 表格副图是指标的一种输出，图例放进主图图例 | 已采纳 |
| [0014](./0014-main-series-owns-time-scale.md) | 主序列定时间轴，加上的序列对到主序列的 K 线上 | 已采纳 |
| [0015](./0015-price-scale-ids-are-sides.md) | 价格轴的 id 指边，主价格轴能放左或右，一边一列 | 已采纳 |
| [0016](./0016-footprint-on-gpu-layer-main-thread.md) | 足迹改走主线程里的 GPU 层，字形图集贴字，贴进主层 | 已采纳 |
| [0017](./0017-webgpu-wgsl-numerical-and-portability-standard.md) | WebGPU/WGSL 数值精度、硬件可移植性与计算内核不变量标准 | 已采纳 |
| [0018](./0018-hybrid-native-webgpu-footprint-and-shared-stage.md) | 混合原生 WebGPU 足迹管线、共享舞台设备与零拷贝通信不变量 | 已采纳 |
