# Compatibility Spec · Known Source Discrepancies

记录上游公开资料自身的漂移/不一致（deep-research + 仓库调研核验，2026-09 快照）。
任何 clean-room 工作都不得把下列任一上游表述当唯一事实源。

## 包名漂移

- 公开 demo 依赖写 `kline-orderbook-chart`；官网文档部分页面用 `@mrd/chart-engine`。
- npm 作者从 **MRD Technologies** rebrand 为 **Tape Delta**（1.5.0+）。
- 结论：不依赖任一名字；`@katana/ofc` 是自研引擎，命名独立。

## Chart type 数字 enum 不一致

- API 文档：`0=Candlestick, 1=Heatmap, 2=Footprint`。
- 公开 demo：UI `0=Candle, 1=Footprint`，Heatmap 实际作为持续 overlay。
- 结论：内部用命名 enum（`candles/heatmap/footprint`），数字映射只存于兼容适配层。

## Drawing ID 两套

- API 名：`fibonacci / longPosition / anchoredVwap / ...`。
- Demo toolbar：`fib / long / vwap / measure / circle / channel / brush / path / textnote`。
- 结论：`DrawingKind` 是我们自己的规范枚举；若做上游 ID 兼容，用适配层映射。

## 主题分离

- Demo 外壳（shell）是 GitHub 风格 `#0d1117/#161b22/...`；图表引擎自己的 documented dark theme 是另一套。
- 结论：**Shell Theme 与 Chart Theme 分开**。本项目更进一步：面板一律用 theme CSS vars
  （`--term-up/--term-down`、`--md-sys-color-*`），禁止硬编码 hex/rgb（Colors iron rule）。

## 许可证边界

- 上游是商业闭源（Ed25519 签名的 JWS license token，14 天水印试用；0.x 因"任何人可 mint token"的
  license 校验缺陷被 deprecate）。EULA 禁 reverse-engineer / 分发。
- 结论：**不复制 demo 里的任何 token**；闭源二进制不是实现输入。flank 参考库 `Flowsurface`（GPLv3）
  仅可作 clean-room 语义参考，不可组件级复用。

## 热图 / footprint 未指定项

- 精确 heatmap 调色 LUT、footprint 字体/间距算法、pan 惯性系数、candle LOD 阈值——上游均**未指定**。
- 结论：这些是我们自己的参数化实现（见 heatmap.md / footprint.md），不冒充上游内部实现。
