# TradingView 实机采集协议

`ATAS_CAPTURE_PROTOCOL.md` 面向 ATAS 真机默认态与订单流面板；本协议面向 TradingView 图表页的**任务旅程**采集，
产出到 `docs/ux/tv-capture/`（平台通用）与 `openspec/changes/tv-chart-page-parity/targets/cn-tradingview-com-chart-ukpuj5dz/research/`（用户个人布局）。

## 前提

- 登录态：用户自己的账号（布局、告警、回放会话都绑定账号）；agent 不持有凭据，只经 omp browser relay / Browser Bridge 附着用户已开的 tab，或由用户提供截图 + 录屏。
- 未附着成功时，一切项标 `unknown`，不用公开文档或记忆补位。

## 采集单位 = 旅程（见 `tv-capture/README.md` 任务旅程视图）

每条旅程逐步记录：

| 字段             | 内容                                                                 |
| ---------------- | -------------------------------------------------------------------- |
| `step`           | 用户动作（键/鼠/触）                                                 |
| `before → after` | 可见状态转换（哪些面板/线/徽章变了）                                 |
| `latency`        | 反馈出现时间（hover 延迟、动效时长，毫秒级估计，录屏帧数为准）       |
| `conflict`       | 键鼠冲突（如图上键入数字 = 周期 vs 代码；`Shift+滚轮` 与浏览器手势） |
| `persist`        | 刷新 / 重登后是否恢复；保存失败如何反馈                              |
| `fail`           | 失败态（无数据、断线、拒单）的视觉与文案                             |
| `evidence`       | 截图 / 录屏路径 / ariaSnapshot 片段                                  |

## 个人布局专项（`UkpUJ5dZ`）

1. 多图数量与网格；每子图 symbol / interval / 指标与绘图集。
2. 五种同步开关的当前值。
3. 顶栏可见控件顺序与收藏（周期、绘图工具）。
4. 右侧栏 / 底栏开着什么、宽高。
5. 主题、涨跌色方向、字号。
6. 常用快捷键（让用户口述 5 个最常按的）。

## 输出与闭环

- 平台通用发现 → 覆盖 `tv-capture/<surface>.md` 对应行，并把 README 旅程表"状态"从 `文档` 改为 `实机`。
- 个人布局 → `targets/.../research/{page-topology,component-inventory,behaviors,design-tokens}.md`；缺项写 `unknown`。
- 用户四选一（能用 / 太吵 / 不像 / 密度不够）+ "最烦的是__" → `UX_DECISION_LEDGER.md` 新条目。
- 禁止：不问细节、不要求用户逐项填表、不把文档基线当实机结论。
