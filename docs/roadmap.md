# 路线

按顺序排。路线上的东西都还没做，不是已有功能；做完一项就从这里删掉，写进 CHANGELOG。每一项开 issue、走 PR。
图表引擎自己的路线在 [图表的路线](../packages/chart/docs/roadmap.md)。

1. **热力图**（Three.js，整个工作区一个渲染器，见图表包的 [GPU 技术验证](../packages/chart/docs/architecture/gpu-spike.md)）：
   先 2D 盘口热力与成交气泡，再加 ATAS Heatmap 那样的 3D 模式。
2. **正式行情**：接我们自己的后端（同一个数据接口），回测也从这里拿历史。
3. **智能磁带第二批**（照 ATAS Smart Tape，见 [决策记录](decisions.md)）：价差内外配色、成交前买一卖一列、累计成交、
   区间高亮、提醒与声音、强弱指示。
