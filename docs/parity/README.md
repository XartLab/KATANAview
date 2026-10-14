# 功能对齐表

拿参照产品的功能逐项对 KatanaConsole，看我们有什么、差什么，缺口按工作包拆成 issue 跟踪。
范围是用户 2026-10-09 定的：**ATAS X 全量**（订单流与盯盘的上限，它有的我们都要有）、**TradingView 的图表**、**OpenMarket 的面板**。

| 文件 | 参照 | 行数 | 有 | 部分 | 没有 | 等后端 | 不做 |
|---|---|---|---|---|---|---|---|
| [ATAS X 对齐表](atas-x.md) | ATAS X 8.0.15（模块、图表、指标逐个、绘图、Smart DOM、成交带、交易、回放与统计、热力图、告警、工作区、连接器） | 981 | 167 | 172 | 438 | 204 | 0 |
| [TradingView 对齐表](tradingview.md) | TradingView 网页版图表（图型、内置指标与形态与策略、画图工具、图表设置、坐标轴、工具栏与交互） | 764 | 128 | 86 | 431 | 118 | 1 |
| [OpenMarket 对齐表](openmarket.md) | OpenMarket（面板、图表、工作区、告警、交易、数据、方案、wrun 脚本、期权） | 314 | 52 | 76 | 131 | 55 | 0 |
| **合计** | | **2059** | **347** | **334** | **1000** | **377** | **1** |

跟踪单：[#154](https://github.com/XartLab/KatanaConsole/issues/154)。

## 状态怎么定

每一行是参照产品里一个用户看得到的功能，「原名」保留参照的英文名，「出处」是读到它的那一页。状态有五种：

- **有**：在我们产品里真能用到（模拟行情下看得到、点得动），行为对得上参照。
- **部分**：有，但缺参照的一些模式、参数或子功能，「我们这边」写缺什么。
- **没有**：没有。只有入口（菜单、目录、设置项、按钮在，背后没实装）也算没有，写「有入口」。
- **等后端**：要我们还没有的数据或后端（账户、订单、下单、券商连接、MBO、期权、新闻、持仓量历史等），写差什么。
- **不做**：用户定了不做，「我们这边」写理由，决定记进 [decisions.md](../decisions.md)。

说明里写「建议不做」的，是 Claude 的建议（参照的收费分级、只属于参照自己生态的东西、浏览器里没有的桌面能力等），归到 [#171](https://github.com/XartLab/KatanaConsole/issues/171) 等用户逐条定；定了不做的，状态改成「不做」并写理由。

判定方式：2026-10-09 逐行对代码找证据（面板、设置项、工具、引擎实现）；设置项在不算功能在，要有代码真读它、真影响画面。没有逐项在浏览器里跑过，
所以「有」是按代码判断的；做到某一项时发现不对，直接改表。

## 工作包

缺口（部分 / 没有 / 等后端）每一行都归到一个工作包，表里「issue」一列就是它。工作包动手前照[工作流程](../contributing/workflow.md)再开子 issue、拆小。

| issue | 工作包 | 缺口行 | ATAS | TV | OM | 建议 |
|---|---|---|---|---|---|---|
| [#155](https://github.com/XartLab/KatanaConsole/issues/155) | 只有入口的设置与按钮：补上或删掉 | 6 | 3 | 2 | 1 | 第 1 |
| [#156](https://github.com/XartLab/KatanaConsole/issues/156) | 绘图工具 | 228 | 72 | 139 | 17 | 往后 |
| [#157](https://github.com/XartLab/KatanaConsole/issues/157) | 指标通用能力（样式、移格、模板、告警、管理器） | 36 | 15 | 18 | 3 | 第 3 |
| [#158](https://github.com/XartLab/KatanaConsole/issues/158) | 经典技术指标 | 351 | 207 | 140 | 4 | 往后，分批 |
| [#159](https://github.com/XartLab/KatanaConsole/issues/159) | 订单流、盘口与热力类指标 | 63 | 54 | 9 | 0 | 第 4 |
| [#160](https://github.com/XartLab/KatanaConsole/issues/160) | 联动、工作区与外壳 | 78 | 36 | 9 | 33 | 第 5 |
| [#161](https://github.com/XartLab/KatanaConsole/issues/161) | 图表补齐（图型、价格轴、时间轴、设置、交互） | 137 | 46 | 66 | 25 | 第 5 |
| [#162](https://github.com/XartLab/KatanaConsole/issues/162) | 告警补齐 | 41 | 12 | 17 | 12 | 第 6 |
| [#163](https://github.com/XartLab/KatanaConsole/issues/163) | 市场回放补齐 | 12 | 11 | 1 | 0 | 第 6 |
| [#164](https://github.com/XartLab/KatanaConsole/issues/164) | 市场深度补齐 | 42 | 40 | 0 | 2 | 第 6 |
| [#165](https://github.com/XartLab/KatanaConsole/issues/165) | 磁带、Bid/Ask Tape、所有价格补齐 | 10 | 10 | 0 | 0 | 第 6 |
| [#166](https://github.com/XartLab/KatanaConsole/issues/166) | 热力图补齐 | 27 | 18 | 0 | 9 | 第 6 |
| [#167](https://github.com/XartLab/KatanaConsole/issues/167) | 自选与 OpenMarket 面板补齐 | 23 | 1 | 0 | 22 | 第 6 |
| [#168](https://github.com/XartLab/KatanaConsole/issues/168) | K 线形态与图表形态识别 | 65 | 0 | 65 | 0 | 往后 |
| [#169](https://github.com/XartLab/KatanaConsole/issues/169) | 脚本、策略与回测 | 55 | 4 | 23 | 28 | 并进 #176 |
| [#170](https://github.com/XartLab/KatanaConsole/issues/170) | 参照未核实的项：先核实再定 | 46 | 14 | 17 | 15 | 做到时核实 |
| [#171](https://github.com/XartLab/KatanaConsole/issues/171) | 建议不做（待定） | 75 | 32 | 10 | 33 | 等用户定 |
| [#172](https://github.com/XartLab/KatanaConsole/issues/172) | 等后端：交易、账户与交易统计 | 206 | 170 | 21 | 15 | 等后端 |
| [#173](https://github.com/XartLab/KatanaConsole/issues/173) | 等后端：数据产品（期权、MBO、新闻、链上、外部数据） | 211 | 70 | 98 | 43 | 等后端 |

「建议」一列是 Claude 提的顺序，用户可以改。理由：先清掉点了没反应的假入口（量小、最伤信任）；绘图三个参照都有、我们一个都画不了，是最大的缺口；
加大批指标之前先有样式、移格、告警这些通用能力；联动与图表细项、各面板小项随后；形态识别与脚本排后；等后端的不做前端空壳。

2026-10-09 用户改了优先级（见 [decisions.md](../decisions.md)）：前期重点是量化分析与交互，先做工具组件与扩展（#176）、交易心理与风控手册（#177）；
绘图（#156）、经典指标（#158）、形态识别（#168）往后放，脚本、策略与回测（#169）并进 #176。上表「建议」一列已按此改过。

## 怎么维护

- 做完一项：在同一个 PR 里把对应行改成「有」（或「部分」并写还缺什么），「issue」列改成「—」。一个工作包的行都不再是部分 / 没有，就关掉它。
- 定了不做：状态写「不做」，「我们这边」写理由，记进 [decisions.md](../decisions.md)。
- 参照出了新功能：按原表格式加行，标状态、归工作包。重新调研整份表时，在各文件开头改调研日期与版本。
- 表格很长，查某个工作包就在文件里搜它的 issue 号（如 `#156`）。
- 改了行以后重算计数：`pnpm parity:fix` 重写各文件的统计表、本文件的文件行与工作包行；`pnpm parity:check` 核对，有不符时失败
  （要 Python 3）。合并分支后可以用 `python3 scripts/parity/lost.py <分支>` 查分支改过的行有没有在合并里丢掉。
