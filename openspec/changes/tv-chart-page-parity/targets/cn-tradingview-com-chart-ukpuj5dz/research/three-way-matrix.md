# 三分矩阵 — 采集项 → A 原生可配置 / B 需桥接 / C 云端专属（tasks 0.3 后半）

判据：A 类必须能在 vendor（Trading Terminal v31.2.0）的 featureset / widget option 里点名；
点不到的不许标 A。名称与默认值来自 `vendor-capability-matrix.md`（脚本从 `charting_library.d.ts` 抽取）。
「实际启用后是否达到手感」不在本表结论内，要浏览器 smoke。

## A —— 原生可配置（点得到开关）

| 采集项 | vendor 开关 | 默认 | 备注 |
|---|---|---|---|
| 顶栏存在 | `header_widget` | true | |
| 品种搜索 | `header_symbol_search` + `symbol_search_hot_key` | true | |
| 比较商品 | `header_compare` | true | |
| 20 个常驻周期快捷条 | `header_resolutions` + option `time_frames: TimeFrameItem[]` / `favorites.intervals` | true | 目标页把 1分…3月 共 20 档全摊在顶栏，靠 favorites/time_frames 配 |
| 图表类型（K 线） | `header_chart_type`；option `interval`、overrides `mainSeriesProperties.style` | true | 实测 `chartType = 1` |
| 指标对话框 | `header_indicators` | true | |
| 指标模板 | `study_templates` | **false** | 目标页有，需显式 enable |
| 撤销 / 重做 | `header_undo_redo` | true | |
| 布局设置 | `header_settings` | true | |
| 管理布局 / 布局名 | `header_saveload`、TT `header_layouttoggle` | true | 控件是 A，背后的存取是 B |
| 快速搜索 | `header_quick_search` | true | |
| 全屏 | `header_fullscreen_button` | true | |
| 生成快照 | `header_screenshot` | true | 出图走 TV 云端渲染则该部分是 C |
| 左侧绘图栏折叠 | `left_toolbar` + `hide_left_toolbar_by_default` | true / false | 目标页实测宽度 0，对齐就是 `hide_left_toolbar_by_default: true` 或关 `left_toolbar` |
| 右侧栏与其标签 | TT `right_toolbar`、`hide_right_toolbar_tabs`、option `widgetbar: WidgetBarParams` | true | 本仓当前把 `right_toolbar` 关了，对齐要重开并配 `widgetbar` 页 |
| 对象树 | `show_object_tree`、TT `keep_object_tree_widget_in_right_toolbar` | true / false | |
| 自选列表 | TT `add_to_watchlist`、`multiple_watchlists`、`watchlist_sections`、`watchlist_import_export` | true | 控件 A，数据 B |
| 时区 Asia/Shanghai | option `timezone`、`custom_timezones`、`timezone_menu` | — / true | |
| 涨绿跌红 | option `overrides`（`mainSeriesProperties.candleStyle.*`）、`theme: 'Dark'`、`custom_themes` | — | 目标值 `#089981` / `#f23645` |
| 画布纯黑底 | overrides `paneProperties.background` | — | 目标页 canvas 取样 `#000000`，与本仓深色面板底不同 |
| 图例行为 | `legend_widget` 及 `*_in_legend` 一族（约 20 个） | 多为 true | 目标页图例常驻、展开全部指标值 |
| 3 pane 纵向布局 | 加 study 到独立 pane 即得；`legend`/`price_scale` 一族控细节 | — | 实测 491 / 136 / 117 px |

## B —— KATANAview 必须桥接（vendor 给壳，内容得我们供）

| 采集项 | 为什么是 B | 落点 |
|---|---|---|
| 品种身份 `OKX:ETHUSDT.P`（永续合约） | vendor 不认交易所与品种体系 | `market-data-read-port` + 交易品种身份（`lib/sina-quote.ts` 系只覆 A 股，加密走 `market-data-real-sources.ts`） |
| 8 小时周期（resolution `480`） | datafeed 必须能供 480 分钟 bar | port 的 resolution 契约当前只测了 5/30/1D，480 未覆盖 → 待补 |
| 自选列表 12 行行情 | 报价来源是我们的 | 工作区自选面板 / kd-feed quote lane |
| 详情面板（大字报价、买卖档、当日/52 周范围） | 同上，且含 L2 档位 | port 的 depth capability（`snapshot-l5` / `l2-stream`） |
| 主图左上买卖报价小件 | 目标页那是站点交易集成；我们侧只能接 Execution Gateway | `execution-authority`，且 D-002 交易锁下只读 |
| 「所有更改已保存」自动保存 | vendor 的 save/load 要注入 adapter | 已有 `localStorageSaveLoad`（本轮做完 §2.3），autosave 节奏用 option `auto_save_delay` |
| 新闻流 | option `news_provider` / `rss_news_feed` 需要我们供源 | 未接 |

## C —— TradingView.com 云端专属 / 授权未知（标 ⬜，不承诺）

| 采集项 | 证据 |
|---|---|
| 4 个 Pine 社区脚本（LuxAlgo SMC、BigBeluga SMC、半神MACD究极指标、Zero Lag MACD Enhanced 1.2） | Charting Library 不带社区脚本库，也不带 Pine 运行时；`studies_access` 只能限制内置指标清单 |
| 警报（创建警报按钮 + 右栏 alerts 页） | vendor featureset 全表**无** alert 项（`/alert/` 命中 0） |
| K 线回放 | vendor featureset 全表**无** replay 项（`/replay/` 命中 0） |
| Copilot / 筛选器 / Pine 编辑器 / 日历 / 投资组合 / 基本面图表 / 宏观地图 / 社区中心 | 均为站点 widgetbar 按钮，vendor 无对应能力 |
| 「交易」「发表」站点按钮 | 站点级，不属图表壳 |
| 云端保存布局 `UkpUJ5dZ` 的导入 | 需 TV 账号侧数据，我们只能重建等价布局，不能导入 |

## 结论（给 §3 用）

1. 顶栏形态、左栏折叠、右栏开合、配色、时区、pane 结构 —— **全部 A**，是本轮能真正对齐的部分。
2. 右栏两块内容（自选 + 详情）与 8 小时 bar —— **B**，port 已有骨架，缺 480 resolution 与自选/详情消费者。
3. 用户真正天天在看的那四个 SMC / MACD 脚本、警报、回放 —— **C**。对齐目标里最显眼的视觉元素（BOS/CHoCH
   标注、订单块、MACD 柱）全部由 C 类产生。**这条必须先让用户确认取舍**，否则 §3 做完也不会「像」。
