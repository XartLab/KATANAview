# 路线

按顺序排。路线上的东西都还没做，不是已有功能；做完一项就从这里删掉，写进 CHANGELOG。每一项开 issue、走 PR。
图表引擎自己的路线在 [图表的路线](../packages/chart/docs/roadmap.md)。
对参照产品的功能缺口按 [功能对齐表](parity/README.md) 的工作包排，不在这里重复。

1. **工具组件与扩展**（[#176](https://github.com/XartLab/KATANAview/issues/176)）：v0 是分析组件、对话接 OpenAlice、
   回复里带组件 → 预览 → 放进工作区，拆成 #179–#182。组件格式见[决策记录 0011](architecture/adr/0011-analysis-components-are-a2ui.md)。
2. **交易心理与风控手册**（[#177](https://github.com/XartLab/KATANAview/issues/177)）：外汇、A 股、美股、加密，做成可交互的分析组件。
3. **正式行情**：接我们自己的后端（同一个数据接口），回测也从这里拿历史。后端就是本机服务（决策记录 0020），骨架已搭好（#323），接数据源与行情推送是下一批。
4. **要账户或后端数据的面板**：账户、仓位、订单、下单、A 股、量化、模型、OpenAlice，先接后端再做（2026-11-21 起对齐表不再用「等后端」状态，见 decisions.md）。
