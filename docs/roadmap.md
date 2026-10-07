# 路线

按顺序排。路线上的东西都还没做，不是已有功能；做完一项就从这里删掉，写进 CHANGELOG。每一项开 issue、走 PR。
图表引擎自己的路线在 [图表的路线](../packages/chart/docs/roadmap.md)。

1. **行情类面板第一轮**（按 ATAS 的顺序，跟踪 issue [#41](https://github.com/XartLab/KatanaConsole/issues/41)，取舍见 [决策记录](decisions.md)）：
   1. 热力图 3D（#33）：跟 2D 同一个 GPU 层与共用舞台，见图表包的 [渲染 · GPU 热力图层](../packages/chart/docs/architecture/rendering.md#gpu-热力图层)。
   2. 所有价格（#34）。
   3. Bid/Ask Tape（#35）。
   4. 智能磁带第二批（#36）。
   5. OpenMarket 的面板：订单簿 Delta（#37）、成交量 / 流动性 / 市场统计（#38）、自选（#39）、告警（#40）。
2. **正式行情**：接我们自己的后端（同一个数据接口），回测也从这里拿历史。
3. **要账户或后端数据的面板**：账户、仓位、订单、下单、A 股、量化、模型、OpenAlice，等后端有了再做。
