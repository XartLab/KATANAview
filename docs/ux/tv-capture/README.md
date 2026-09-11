# docs/ux/tv-capture — TradingView 图表平台 UX 采集

TradingView 是本项目功能与手感的对齐基准（D-010）。本目录是 TV 图表页 UX 的**公开文档基线**：按 `atas-capture/` 同样的
"先采集、再裁定、后实现"方式，把 Help Center / Charting Library 文档里的表面与行为落成仓内参考规格；每一行附来源 URL，
agent 不得凭记忆补位。**它不是实机采集**：滚轮 / 拖拽 / hover / 动效时序等交互手感未在真实浏览器验证，各文件末尾的 Gaps、
`[secondary]`（官方 shortcuts 页为 SPA 抓不到）、`[INFERENCE]` 都是未闭合项，实机验证仍受 `tv-chart-page-parity` §0 门约束。

| 文件               | 覆盖                                                                                                                                                                                                                                |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `top-chrome.md`    | 顶部工具栏（Symbol Search / Compare / Interval / Bar type / Indicators / Templates / Alert / Bar Replay / Undo-Redo / Layouts 与同步 / Save-Load / Quick Search / Settings / Fullscreen / Snapshot / Publish）+ 左侧绘图栏 + 快捷键 |
| `chart-area.md`    | 图例、价格刻度四模式与右键菜单、时间刻度与滚轮/键盘语义、十字线与 Data Window、图表设置 7 个 tab、事件标记、对象树、Bar Replay 控制条、底栏（Screener / Pine / Strategy Tester / Trading Panel / DOM）                              |
| `right-sidebar.md` | 右侧栏 widgets（Watchlist / Alerts / News / Data Window / Details / Calendar / Ideas / Chat / Notes / Object Tree / Account Manager）+ **网站 vs Charting Library 三列矩阵**                                                        |

## 任务旅程视图（供实机采集与设计使用）

三份文件按表面组织；实现与实机采集按**旅程**走，每步记录状态转换、键鼠冲突、持久化、失败反馈。
"状态"列：`文档` = 仅公开文档佐证；`实机` = 已在真实浏览器验证（目前全部为 `文档`）。

| 旅程         | 涉及表面（文件）                                                                                | 关键状态转换                                                                        | 状态                          |
| ------------ | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------- |
| 1 找标的     | Symbol Search / Quick Search / Watchlist（top-chrome, right-sidebar）                           | 图上键入 → 搜索对话框 → 选中 → 图表切换 → 联动组/多图同步是否跟随                   | 文档                          |
| 2 分析与绘图 | Interval / Indicators / Templates / 左侧绘图栏 / 图例 / 刻度 / 十字线（top-chrome, chart-area） | 工具选中 → 绘制 → magnet/lock 影响 → 对象树 → Undo/Redo；键入周期 vs 键入代码的冲突 | 文档                          |
| 3 多图联动   | Layouts 1–8 + 五种同步（top-chrome）                                                            | 开关各同步项 → 单子图临时改 symbol 是否破坏同步 → drawings 不同步                   | 文档（FAQ 自述不直观）        |
| 4 告警与回放 | Alert / 刻度 `+` / Bar Replay（top-chrome, chart-area）                                         | 选点 → 播放/暂停/单步/速度 → 多图 all-charts → 退出回真实时间 → 会话续              | 文档                          |
| 5 保存与恢复 | Save/Load / 自动保存 / 模板 / 列宽持久化（top-chrome, right-sidebar）                           | 改动 → 自动保存 → 刷新/重登恢复 → 保存失败反馈                                      | 文档                          |
| 6 交易与账户 | Trading Panel / Order Ticket / DOM / 图上买卖按钮 / 持仓订单线（chart-area, right-sidebar）     | 连 broker → 下单 → 图上线拖拽改单 → 拒单反馈 → 通知日志                             | 文档（KATANAview 本期只拒绝） |

实机采集协议见 `../TV_CAPTURE_PROTOCOL.md`。
未采集：用户自己的布局 `UkpUJ5dZ`（开合状态、指标集、多图同步项、配色）——见 `openspec/changes/tv-chart-page-parity/tasks.md` §0。
本目录描述的是 TV **平台**的通用 UX，不能替代该布局的采集。

## TV 手感为什么好——从采集中提炼的六条（供裁定，非结论）

1. **图表即应用**：所有 chrome 围绕一张图；顶栏一行、左栏一列、右栏可收、底栏可收，图占剩余全部。KATANAview 现状相反：4 条顶栏 + 14 面板网格，首屏无主图（CERE-454）。
2. **键盘直达**：在图上直接敲 `AAPL` 就开 Symbol Search，敲 `15`/`1H` 就换周期，`/` 开指标，`Alt+A` 建告警，`Alt+G` 跳日期，`Ctrl+K` 万能搜索。KATANAview 的 GO bar 是同一思想，但只在一个输入框里，图表区不吃键入。
3. **上下文操作就地发生**：价格刻度 `+` 号建告警/下单/水平线；右键刻度换模式；双击价格线开设置；图例 hover 出 eye/gear/more。KATANAview 面板操作集中在 header 工具条，图上无就地入口。
4. **多图同步是显式开关**：symbol / interval / crosshair / time / date range 各自独立开关，drawings 默认不同步。KATANAview 的 A/B/C/D 联动组只同步品种，且是色点循环，不显式。
5. **状态永远可见且不吵**：Bar Replay 是覆盖式控制条 + 状态指示；alert toast 20 秒自动隐藏；fixture/extended-hours 用价格线与刻度标注表达。KATANAview 每个面板 header 都挂 `SYNTHETIC FIXTURE · LANE SLOW · query`。
6. **持久化是默认行为**：布局自动保存、列宽即时持久化、replay 会话可续、模板可记 symbol+interval。KATANAview 只有 localStorage 工作区，无 export / 无图表布局持久化（adapter 存在但零调用）。

`[INFERENCE]`：以上是从官方文档归纳的设计原则，不是 TV 的自述；用户四选一确认后再写入 UX_DECISION_LEDGER。

## Surface → KATANAview 现状 → 归属

| TV 表面                                                                  | KATANAview 现状（CERE-454）                                                       | 归属                                                                                        | 备注                                                                                  |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Symbol Search（tabs / 公式 spread / 直接键入）                           | GO bar 仅裸代码 + 动作指令                                                        | A 库原生（`symbol_search_hot_key`、`searchSymbols`）                                        | datafeed 的 `searchSymbols` 由读模型 port 提供                                        |
| Interval 菜单 + 自定义周期 + 收藏                                        | `chart` 面板固定周期按钮                                                          | A 库原生                                                                                    | `supported_resolutions` 由 port 声明；秒/tick 级看 venue                              |
| Compare                                                                  | 无                                                                                | A 库原生                                                                                    | `compare` 走 `resolveSymbol`                                                          |
| Indicators 对话框 + Templates                                            | `indicator-settings-panel.tsx` 自研                                               | A 库原生（TV 内置 100+）                                                                    | lightweight-charts 面板保留自研                                                       |
| Alert 按钮 / 价格刻度 `+`                                                | `alerts.tsx` 面板（fixture）                                                      | C 云端（网站告警是云服务）→ B 桥接                                                          | 库无告警引擎；KATANAview 需自建规则 + 通知，绑定到 TV `createOrderLine`/`createShape` |
| Bar Replay（选点 / 速度 / 单步 / 多图同步 / 会话续）                     | 两条 replay 条并存                                                                | C 网站专属 → B 桥接                                                                         | 库无 replay；`unify-historical-replay-session` 提供游标，TV 经 port 消费（spec 已写） |
| Undo / Redo                                                              | 无                                                                                | A 库原生                                                                                    | —                                                                                     |
| Layouts 1–8 + 五种同步开关                                               | RGL 网格 + A/B/C/D 联动                                                           | A 库原生（`support_multicharts`）+ B（联动组 ↔ TV symbol sync 的映射）                      | 需决定：TV 多图内部同步 vs KATANAview 联动组，谁是权威                                |
| Save / Load 布局（云端自动保存）                                         | adapter 存在零调用                                                                | A 库 UI + **B 必须自供存储**（库不自带持久化：`charts_storage_url` 或 `save_load_adapter`） | 方案：先接本仓 `localStorageSaveLoad`（自研 adapter，非库默认），云端另议             |
| Quick Search `Ctrl+K`                                                    | GO bar                                                                            | A 库原生（`header_quick_search`）                                                           | 与 GO bar 的关系待裁                                                                  |
| 左侧绘图栏 + 收藏栏 + magnet/lock/hide                                   | `drawing-toolbar.tsx` 自研（服务 lightweight-charts）                             | A 库原生                                                                                    | 两套并存（D-010 第 3 条）                                                             |
| 图例 hover 操作、价格刻度四模式、时间刻度 Go-to-date、十字线/Data Window | `plot-frame.tsx` 自研                                                             | A 库原生                                                                                    | —                                                                                     |
| 图表设置 7 tab                                                           | `settings-drawer.tsx` 工作区级                                                    | A 库原生                                                                                    | KATANAview 只需主题/涨跌色注入（D-004）                                               |
| Events（分红/财报/拆股/新闻）                                            | `pokie-ticker.tsx`（fixture）                                                     | A 库原生（`getMarks`/`getTimescaleMarks`）+ B 数据                                          | port 提供 marks；真源另议                                                             |
| Object Tree                                                              | 无                                                                                | A 库原生（`show_object_tree`）                                                              | —                                                                                     |
| Watchlist（分区 / flags / 列 / 导入导出 / hotlists）                     | `watchlist.tsx` 自研                                                              | A 库 Trading Platform widgetbar（`getQuotes`/`subscribeQuotes`）或 B 保留自研               | 待裁：TV widgetbar 还是 KATANAview 面板                                               |
| Details / News widget                                                    | `news-feed.tsx`（fixture）                                                        | A 库 widgetbar                                                                              | 需 `news_provider`                                                                    |
| Account Manager / Order Ticket / DOM / 图上买卖按钮 / 持仓订单线         | `positions-orders.tsx`、`trade-ticket.tsx`、`order-book.tsx` 自研；TV broker 关闭 | A 库 Trading Platform + `execution-authority`                                               | 本期 gateway 只拒绝；账户读模型另议（openalice-embedded）                             |
| Screener / Pine Editor / Strategy Tester                                 | `screener.tsx`、`backtest.tsx` 自研                                               | C 网站专属                                                                                  | 保留自研，不冒充                                                                      |
| Ideas / Minds / Chat / Notes                                             | 无                                                                                | C 网站专属                                                                                  | 不做                                                                                  |

归属图例：A = Charting Library / Trading Platform 原生可配置；B = KATANAview 必须桥接；C = TradingView.com 云端专属。
"A" 的前提是当前 vendor 版本实测含该 featureset（`tv-chart-page-parity/tasks.md` 0.3）。
