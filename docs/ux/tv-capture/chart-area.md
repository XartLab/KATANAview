<!-- 采集于 2026-09-11，来源：TradingView Help Center / Charting Library docs（每行附 URL）。
     这是参考规格，不是产品承诺；用户布局 UkpUJ5dZ 的实际开合/指标集仍待采集（tv-chart-page-parity §0）。
     [secondary] 标记 = 官方快捷键页为 SPA 无法抓取，来源为 TV 博客/支持文章。 -->

# TradingView Chart Area & Scales — UX Capture

## Summary

TV's chart surface centers on: a top-left **legend/status line** (symbol+OHLC+indicators, hover reveals eye/settings/more), **price scale** with 4 modes + lock/invert/merge, **time scale** with Go-to-date + session/interval controls, a **crosshair** with two data-inspection modes (Data Window panel vs. new floating tooltip), a chart **Settings dialog** with 7 tabs (Symbol/Status line/Scales&Lines/Canvas/Trading/Alerts/Events — no dedicated "Appearance" tab; visual style lives in Canvas), an **Object Tree** for drawing management, **Bar Replay** as a VCR-style overlay toolbar, and a **bottom panel** hosting Pine Editor/Strategy Tester/Screener/DOM as tabs. Source: mainly one canonical Help Center page ("How to configure your Supercharts") plus ~20 narrower articles.

## Per-Surface Table

| 控件 | 行为 | 默认 | 快捷键 | 状态/反馈 | 来源URL |
|---|---|---|---|---|---|
| Legend/Status line | 显示 symbol/interval/OHLC/成交量/指标行；hover 显示 eye(visibility)/settings(gear)/more(⋯)/remove 图标 | 显示，随 Status line 设置项开关各字段 | 无专属键；双击价格线开 Settings | hover-only 图标；折叠态仅显示 symbol | support/solutions/43000748166-how-to-configure-your-supercharts |
| Price scale — mode | Regular(线性)/Percent(基于起点%)/Indexed to 100(首值=100)/Logarithmic(指数) 四选一 | Regular | 无 | 关闭 Log 会强制回退 Regular（即使之前是 Percent/Indexed） | 同上 |
| Price scale — lock/position | Price-to-bar ratio lock；scale 置左/右 | 右侧，未锁定 | 无 | Settings→Scales and lines→Price scale | 同上 |
| Price scale — invert | 右键 scale 或 Settings 中反转刻度方向 | 关 | 无 | 右键菜单 | support/solutions/43000475599-how-to-invert-reverse-the-chart-price-scale |
| Price scale — merge/reset/scale-price-only | 右键→Merge all scales into one；Reset price scale（自动 Auto fit）；Scale price chart only（忽略指标） | — | 无 | 右键上下文菜单 | support/solutions/43000762827; 43000762934 |
| Price scale — Plus button | scale 上 “+” 快速创建 alert/order/水平线 | 关（需在 Scales and lines 或右键启用） | 无 | hover 出现 | support/solutions/43000645256-how-to-enable-the-plus-button-on-the-price-scale |
| Price scale — countdown/labels | Bar 收盘倒计时、pre/post-market 价格线 | 倒计时默认开；ETH 价格线需手动开 | 无 | Settings→Scales and lines→Price labels and lines | support/solutions/43000762938 |
| Time scale | 显示 weekday、日期/小时格式、切换周期时 pin 到左侧 | 系统默认格式 | 无 | Settings→Scales and lines→Time scale | support/solutions/43000748166 |
| Time scale — Go to date | 打开日历选点/预设范围/Custom range(From/To) | — | Alt+G (⌥+G on Mac) | 底部工具栏按钮 | support/solutions/43000482911; blog/customizable-date-range-charts-26355 |
| Time scale — scroll/zoom | 滚轮=缩放；Shift+滚轮=水平平移；Ctrl/⌘+滚轮=以光标为锚点缩放（"Stay in focus"）；Ctrl+↑/↓=键盘缩放；←/→ 移动1根bar，Ctrl+←/→ 移动更多 | 滚轮缩放围绕图表中心 | 见左 | 无强制右边界锁定，可拖出空白区（Margins 控制留白量） | support/shortcuts; blog/stay-in-focus-15704 |
| Crosshair | 十字线跟随光标显示价格/时间；仅 Cross/Dot 光标类型显示，Arrow/Eraser 不显示 | Cross 光标 | 左上角光标类型菜单切换 | Settings→Canvas→Crosshair 调色/透明度/粗细/样式 | support/solutions/43000472769; 43000748166 |
| Data Window / floating tooltip | 经典：右侧栏 Object Tree and Data Window 按钮，悬停十字线显示逐项数值；新版：按住左键出现浮动 tooltip（OHLC+指标值），2025-06 上线 | 经典关闭，浮动 tooltip 默认开可关 | 无 | 左工具栏光标菜单开关 floating tooltip | support/solutions/43000759580; blog/floating-data-window-under-your-cursor-52715 |
| Chart Settings — 7 tabs | Symbol / Status line / Scales and lines / Canvas / Trading / Alerts / Events（无独立 Appearance 顶级 tab，样式在 Canvas） | — | 齿轮图标 or 双击价格线/bars | Symbol tab 按图表类型自适应（如 Bitcoin 无 splits） | support/solutions/43000748166 |
| Symbol tab | Session（regular/extended/24h，仅股票/基金）、期货合约调整(back-adjustment)、dividend adjustment、precision、timezone | Session=Regular；precision=Default | 无 | 按 symbol 类型变化 | 同上；support/solutions/43000685266, 43000590597 |
| Canvas — 基础样式/Pane separator/Watermark/Buttons/Margins | 背景(纯色/渐变)、网格(横/竖/无)、pane 分隔线、水印、导航按钮可见性、pane 按钮、上/下/右边距 | 网格开，水印开，导航按钮开 | 无 | 同上 tab 内子分区 | 同上 |
| Trading tab — General | Buy/Sell 按钮显示、Instant order placement（需已连 broker）、执行提示音、通知级别(仅拒单/全部) | Buy/Sell 按钮显示；Instant 关 | 无 | 无 broker 时 instant 窗口不出现 | 同上 |
| Trading tab — Appearance | Tick Positions(P&L以money/ticks/percent显示)、悬停显示反手(Reverse)按钮、Orders显示、Brackets P&L格式、执行箭头(红卖蓝买)、执行价标签、持仓延伸线、对齐方式、截图是否含订单/持仓 | 大多默认开 | 无 | percent 模式下杠杆仓位显示的是价格%非真实盈亏% | 同上 |
| Alerts tab | Alert 线颜色、只显示 active alerts、音量、20秒自动隐藏 toast | Alert 线开，toast 自动隐藏开 | 无 | 仅控制显示，非告警逻辑本身 | 同上; support/solutions/43000520149 |
| Events tab | Ideas(社区观点，绿/红/橙情绪色)、Dividends、Splits、Earnings(报告日期+预估/实际营收，More financials跳转)、Earnings break竖线、News闪电图标+通知 | 多数默认开 | 无 | 按 symbol 是否支持公司行动而变化 | 同上; support/solutions/43000699500, 43000629794, 43000629790, 43000728828 |
| Context menu / Object Tree | 右键抽屉：Rename、Visual Order(图层)、Settings、Visibility on intervals；Object Tree 支持分组、批量选(Ctrl/Shift)、按名称/修改时间排序、Displacement(整体平移多个drawing的价格/bar坐标) | Object Tree 默认可用(show_object_tree featureset) | 无专属键 | 右工具栏 "Object Tree and Data Window" 按钮进入 | support/solutions/43000484389, 43000474299, 43000660419; blog/new-object-tree-15090, moving-multiple-drawing-objects-34013, sort-your-drawings-with-ease-52037; charting-library-docs/ui_elements/object-tree |
| 对象设置对话框 | 单选/多选后点 Settings（chart 直接右键、Object Tree 内、悬浮工具栏均可达）；支持跨多个对象批量改设置 | — | 无 | 5 种进入路径并存（详见 Gaps） | support/solutions/43000660419 |
| Alerts on drawings | 支持类型：Lines/Trendlines、Channels、Rectangles、Anchored VWAP、Fibonacci(retracement/trend-based extension)、Long/Short positions；条件按类型区分：线=Crossing/Crossing up/down/Greater/Less；Channel/Rectangle=Entering/Exiting/Inside/Outside | — | Alt+A 打开告警对话框 | 改指标参数不会更新已建alert；占用 technical alerts 配额(区别于纯价格alert) | support/solutions/43000763315, 43000595315, 43000518095 |
| Bar Replay | 点击顶部工具栏 Bar Replay 图标→进入起点选择模式(蓝线+剪刀光标)→Select date…/首个可用日/Random bar→Play/Forward(单步)→Go to…改起点→Jump to real-time退出 | 关闭状态 | Shift+↓=播放/暂停，Shift+→=单步前进 | 多图布局可选 单图 or All charts 同步回放；退出自动保存session可Continue | support/solutions/43000474024, 43000712747, 43000739158 |
| Bar Replay — 回放interval/数据深度 | interval需能整除各chart周期；Essential版≈6个月1分钟数据，Plus≈1年，Premium+=全量深度 | Auto select interval | 无 | 不支持:价差symbol、Renko/Kagi/P&F/Range/Line Break/Volume Footprint/TPO、非默认货币图表、非Ultimate的tick图 | support/solutions/43000692816, 43000475470 |
| Bar Replay — Replay Trading | 独立于Paper Trading；启动时配置初始资金/币种/手续费；市价/限价/止损/止损限价单；拖拽TP/SL；结束弹出Overview/Performance/Trades统计 | 需手动开启 Replay Trading | 无 | 结果不永久保存，仅当次session | support/solutions/43000691889 |
| Session/Extended hours | Symbol tab→Session：Regular / Extended(ETH) / 24h(BOATS支持股票=RTH+ETH+隔夜连续)；底部工具栏也有session切换按钮 | Regular | 无 | 仅intraday周期生效，日线+仍走主session | support/solutions/43000502023, 43000790593 |
| Session breaks | intraday图上的蓝色竖线标记session边界 | 默认显示 | 无 | Settings→Events tab 关闭，或右键时间轴菜单 | support/solutions/43000762935 |
| 底部面板 — Pine Editor | 独立可停靠面板，可编辑/保存/发布脚本，支持独立标签页打开 | 收起 | 无 | 未保存修改有变更追踪提示 | support/solutions/43000660019; blog/track-unsaved-changes-in-the-pine-editor-42549 |
| 底部面板 — DOM | Depth of Market：多档买卖盘、点击价位挂单、显示supply/demand失衡 | 需连接broker | 无 | 依赖broker连接，非模拟数据 | support/solutions/43000516459-depth-of-market-dom |
| 底部面板 — Trading Panel | positions/orders/account summary tabs；on-chart buy/sell按钮与持仓/挂单价格线联动(可拖拽TP/SL/反手) | 需连接broker/paper trading | 无 | "Outside RTH"标记扩展时段订单 | support/solutions/43000748166 (Trading tab); 43000647250-how-to-trade-during-extended-hours |

## Interaction Feel Notes（时序/hover/拖拽/滚动语义）

- **滚轮缩放锚点**：普通滚轮缩放围绕图表中心；按住 Ctrl(⌘) 滚轮则锚定在光标位置缩放（2019年"Stay in focus"更新前是全局居中缩放）——这是行为语义差异，非纯视觉差异。来源：support/shortcuts, blog/stay-in-focus-15704。
- **crosshair 显隐依赖光标类型**：只有 Cross/Dot 两种光标模式才渲染十字线，Arrow/Eraser 模式完全不显示——不是设置开关，而是光标模式的副作用。来源：support/solutions/43000472769。
- **两套数据检视模型并存**：经典 Data Window（右侧栏，hover 更新）+ 2025年新增浮动 tooltip（按住左键才出现，脱离右侧栏依赖，用于 status line 被折叠/隐藏的场景）。两者不是互斥关系，是新旧叠加。来源：blog/floating-data-window-under-your-cursor-52715。
- **右边界无硬限**：图表可拖出"未来空白"区域用于投射画线/多周期对齐；空白量由 Canvas→Margins 的 right 值控制，而非强制吸附最新bar。来源：support/solutions/43000748166。
- **Object Tree 多入口一致性**：设置对话框可通过 5 条路径进入（图表右键 / Object Tree 内右键 / Object Tree 下拉 / 悬浮工具栏 / 多选后统一入口），但底层是同一 Settings 面板——UI 上刻意做了多路复用而非新增功能。来源：support/solutions/43000660419。
- **回放同步的时间对齐语义**：多图 All-charts 回放模式下，不同周期图表严格按真实时间同步——高周期bar要等低周期凑够对应根数才出现（如周线要等7根日线），不是简单地把每个图独立步进。来源：support/solutions/43000474024。
- **Alert 与参数解耦**：技术性 alert（drawing/indicator）在创建后被"冻结"为触发时的参数快照；后续修改指标参数不会级联更新已存在的 alert。这是一个需要显式重建 alert 才能生效的语义，容易被误当作"绑定关系"。来源：support/solutions/43000595315。

## Gaps（文档未说明处）

- **Legend hover 图标的精确交互时序**（悬停延迟、图标出现/消失动画时长、点击态视觉反馈）——Help Center 只描述功能存在，无时序参数。
- **价格刻度 label 冲突消解算法**（多指标同scale时label重叠避让规则）未见公开文档，只有"Labels overlapping"开关本身。
- **Bar Replay 9档速度的具体数值**（fps/bar-per-second映射）未公开列出，仅提及"multiple options"。
- **DOM 面板的完整交互规范**（点击挂单的确认流程、快捷键、档位深度上限）分散在多篇文章，无统一的Charting Library级API文档对应DOM UI本身（DOM是Trading Platform专属，不在Charting Library公开API范围）。
- **Strategy Tester 面板的完整tab结构**（Overview/Performance/Trades/List of trades等具体字段口径）未能在本次检索中定位到专门的Help Center页面，仅在Bar Replay相关文章中间接提及。
- **对象设置对话框（Object settings dialog）的完整tab清单**（Style/Coordinates/Visibility等）未找到统一列表页，只能从各具体drawing工具页（如Trendline）拼凑。
- 本次未能验证 **Stock Screener 面板作为bottom panel tab** 的具体UI细节（是否可停靠/浮动/独立标签），搜索结果多指向独立Screener产品页而非chart内嵌面板文档。
- 中文站 (cn.tradingview.com/support) 页面在检索中未直接访问验证；本报告全部引用英文Help Center，若需中文原文措辞需另行核对。
