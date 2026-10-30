# 术语表地图

这个仓库有两个上下文，各有一份术语表；在拷问里真定下术语时往里加（见 [领域文档](agents/domain.md)）。

## 上下文

- **控制台**（应用：工作区、面板、连接、Agent 接口，含行情包 `@katanaview/market`）：[glossary.md](glossary.md)
- **图表引擎**（`@katanaview/chart`，拆到 KatanaViewChart 时跟着走）：[packages/chart/GLOSSARY.md](../packages/chart/GLOSSARY.md)

- **界面术语对照**（指标、图型、画图工具、面板、设置项的中英文名定稿清单，批量改名与翻译的输入）：[terms.md](terms.md)

## 关系

- **控制台 → 图表引擎**：面板用图表包画图：K 线经 `createChart`，热力图经 `@katanaview/chart/gpu` 的 `HeatmapLayer`。
- **行情包 → 图表引擎**：行情包实现图表包定义的数据源接口，只用图表包的类型；图表只认接口，不知道数据从哪来。
