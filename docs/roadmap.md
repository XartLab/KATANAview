# 路线

按顺序排。路线上的东西都还没做，不是已有功能；做完一项就从这里删掉，写进 CHANGELOG。每一项开 issue、走 PR。
图表引擎自己的路线在 [图表的路线](../packages/chart/docs/roadmap.md)。

1. **Tape**（Canvas2D）：照 OpenMarket 的 Tape——价格按方向上色、数量（币 / 美元）、时间到秒、主动成交强度条、买卖筛选、
   最小金额、大单预设、大单加粗。
2. **热力图**（Three.js，整个工作区一个渲染器，见图表包的 [GPU 技术验证](../packages/chart/docs/architecture/gpu-spike.md)）：
   先 2D 盘口热力与成交气泡，再加 ATAS Heatmap 那样的 3D 模式。
3. **正式行情**：接我们自己的后端（同一个数据接口），回测也从这里拿历史。
