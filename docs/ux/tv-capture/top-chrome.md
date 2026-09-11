<!-- 采集于 2026-09-11，来源：TradingView Help Center / Charting Library docs（每行附 URL）。
     这是参考规格，不是产品承诺；用户布局 UkpUJ5dZ 的实际开合/指标集仍待采集（tv-chart-page-parity §0）。
     [secondary] 标记 = 官方快捷键页为 SPA 无法抓取，来源为 TV 博客/支持文章。 -->

# TradingView Chart Top Toolbar + Left Drawing Toolbar — Evidence Capture

## Summary

TradingView's chart page top toolbar runs left→right: Symbol Search → data-type switcher → Compare/Add-symbol → Interval → Chart(bar) type → Indicators/metrics/strategies → Indicator templates → Alert/Bar Replay/Undo-Redo → Layouts (multi-chart) → Quick Search (⌘/Ctrl+K) → Settings/Snapshot/Trade/Publish. The left toolbar holds drawing-tool groups plus a bottom Actions strip (magnet, lock, hide, stay-in-drawing-mode, measure, zoom, remove). All behavior below is sourced from tradingview.com/support and the Charting Library docs (`www.tradingview.com/charting-library-docs`); the official shortcuts page (`/support/shortcuts/`) is a client-rendered SPA that returned only nav chrome on fetch — hotkeys below are corroborated via TradingView's own blog posts and cited support articles instead, flagged as `[secondary]` where the primary page could not be scraped.

## Top Toolbar

| 控件 | 行为 | 默认 | 快捷键 | 状态/反馈 | 来源URL |
|---|---|---|---|---|---|
| Symbol Search | 点击符号名/搜索框，或直接在图表上输入即触发；tabs: Stocks/Funds/Futures/Forex/Crypto/Bonds/Economic data/Options；结果显示 ticker\|description\|data source；支持公式 spread（如 `AAPL-TSLA`） | 关闭 | Ctrl+K / Cmd+K | 悬停结果显示 Launch chart / See overview | tradingview.com/support/solutions/43000746682-tradingview-symbol-search-tips-for-finding-assets |
| Compare / Add symbol | 叠加额外 symbol 到同一图表做对比 | 关闭 | 无独立热键（经 Quick Search 可达） | 添加后纵轴自动从价格切到百分比（相对当前可见区间）；切回价格常因量级差异导致曲线压扁 | tradingview.com/support/solutions/43000543053-how-to-use-the-compare-tool |
| Interval 菜单 | 选择时间周期；星标收藏出现为工具栏快捷按钮；菜单内 "Add custom interval…" 自建自定义周期（如 205 分钟、82 天、2.5 小时） | 图表创建时的默认周期 | 直接键入数字/单位（如 `15`、`1H`、`1S`） | 收藏按钮旁有移除控件 | tradingview.com/support/solutions/43000747934-what-are-time-intervals-a-quick-introduction-and-tips ; …/43000543883-custom-chart-intervals-personalizing-your-analysis |
| Seconds/Ticks 特例 | Seconds：X 轴仍为时间，兼容所有图表类型，冷清行情可能出现空 bar；Ticks：按价格活动过滤冷清时段，**不兼容** Renko/Kagi/P&F/Line Break/Range | — | — | — | tradingview.com/support/solutions/43000762068-what-are-second-based-intervals |
| Bar/Chart type | 切换 Candles/Bars/Renko/Line/Area 等 | Candles（典型） | 未在检索到的公开文档中单独列出 | — | tradingview.com/support/solutions/43000746464-getting-started-with-supercharts |
| Indicators, metrics & strategies | 打开对话框，tabs: Technicals / Fundamentals / Community Scripts / Store；可搜索 | 关闭 | `/` | 点击名称旁 `?` 查看帮助 | tradingview.com/support/solutions/43000543626-tradingview-indicators-simple-steps-to-get-started |
| Indicator Templates | 打包多个指标为模板；内置示例：Bill Williams' 3 Lines、Displaced EMA、MA Exp Ribbon、Oscillators、Swing Trading、Volume Based；Save indicator template 可选记住 symbol+interval | 无模板已应用 | 无 | — | tradingview.com/support/solutions/43000543048-what-are-indicator-templates |
| Alert 按钮 | 创建价格/指标/绘图条件提醒 | 关闭 | `Alt+A`[secondary] | — | tradingview.com/support/solutions/43000746464-getting-started-with-supercharts（工具条概览列出该控件） |
| Bar Replay | 进入选点模式（蓝色竖线+剪刀光标）；选点方式：Select bar / Select date…（日历）/ Select the first available day / Random bar；未来 bar 隐藏；可调 Play 速度、Forward 单步、切换 replay interval（含 "Same as chart"）；多图布局可选 "current chart" 或 "All charts" 同步回放；会话自动保存，再次打开可 Continue 或 Start new（图表类型/样式不保存） | 关闭 | Play/Pause: `Shift+↓`；Step forward: `Shift+→`[secondary] | 状态指示显示回放中；"Jump to real-time chart" 立即退出 | tradingview.com/support/solutions/43000474024-how-do-i-turn-bar-replay-on ; …/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past |
| Undo / Redo | 撤销/重做图表操作 | — | `Ctrl+Z` / `Ctrl+Y`[secondary] | — | tradingview.com/support/solutions/43000746464-getting-started-with-supercharts |
| Layout 选择器（多图 1–8） | 选择单图或多图网格布局；每个子图可独立 symbol/interval，也可配置同步 | 单图 | `Tab`/`Shift+Tab` 切子图[secondary] | — | tradingview.com/support/solutions/43000629992-how-to-sync-the-charts-of-my-layout |
| 多图同步（symbol/interval/crosshair/time/date range/drawings） | 每种同步独立开关：Symbol sync、Interval sync、Crosshair sync（桌面 App 单独发布过 crosshair 同步）、Time sync、**Date range sync**（放大/缩小/平移联动）、Drawings 默认不跨图/跨布局同步（常见困惑点，有专门 FAQ） | 各同步项默认关闭，需手动开启 | 无 | — | tradingview.com/support/solutions/43000629992-how-to-sync-the-charts-of-my-layout ; …/43000670346-how-to-synchronize-the-date-range-on-multichart ; …/43000629998-my-drawings-do-not-get-synchronized-across-charts-or-layouts ; blog.../crosshair-syncing-in-tradingview-desktop-app-30157 |
| Save/Load layout & 云端/自动保存 | 布局可保存到云账户；命名/另存为新布局；账户下可加载已存布局 | 登录用户自动保存当前工作区状态 | `Ctrl+S`（保存）[secondary] | — | tradingview.com/support/solutions/43000746464-getting-started-with-supercharts（工具条概览） |
| Quick Search | 全局命令面板：跳转指标/绘图/设置/命令 | 关闭 | `Ctrl+K` / `Cmd+K` | — | tradingview.com/support/solutions/43000710643-how-to-use-the-command-palette-and-keyboard-shortcuts |
| Settings（齿轮） | 图表全局设置（Symbol/Status Line/Scales/Trading/Events…多 tab） | — | 双击价格轴也可打开部分设置 | — | tradingview.com/support/solutions/43000746464-getting-started-with-supercharts |
| Fullscreen | 进入/退出全屏；全屏下左侧绘图工具栏默认**隐藏**，需显式开启 `side_toolbar_in_fullscreen_mode` 才保留可见 | 全屏隐藏左工具栏 | — | — | tradingview.com/charting-library-docs/latest/ui_elements/drawings |
| Screenshot / Snapshot | 生成图表快照并复制 URL 到剪贴板 | — | `Alt+S`[secondary] | — | 综合于工具条概览，未定位到独立 snapshot 专页 |
| Publish（发布 idea） | 将当前图表发布为社区 Idea | — | 无 | — | tradingview.com/support/solutions/43000746464-getting-started-with-supercharts |

## 左侧绘图工具栏

| 控件 | 行为 | 默认 | 快捷键 | 状态/反馈 | 来源URL |
|---|---|---|---|---|---|
| 工具分组（趋势线/斐波那契/形态/图形/文字标注等） | 点击展开子分组弹出面板选具体工具 | 面板收起 | Trend line `Alt+T`、Horizontal `Alt+H`、Vertical `Alt+V`、Cross `Alt+C`、Fib `Alt+F`、Rectangle `Alt+Shift+R`[secondary，未能抓取官方 shortcuts 页原文] | 选中工具后光标变为对应图标 | tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| 收藏栏 (Favorite Drawings Toolbar) | 星标工具后出现在悬浮收藏工具条；Charting Library 可用 `disabled_features:["items_favoriting"]` 隐藏"添加到收藏"按钮；`favorites.drawingTools` 可设默认收藏集 | 空（无预设收藏） | 无 | 星标状态持久化（localStorage 优先于构造参数） | tradingview.com/charting-library-docs/latest/ui_elements/drawings ; .../api/interfaces/Charting_Library.ChartingLibraryWidgetOptions |
| Magnet（磁吸） | 绘图锚点吸附到最近的 OHLC 点；分 Weak/Strong 两档 | 关闭（Weak 档） | 无专属热键（工具栏点击切换） | `widget.magnetEnabled()` / `widget.magnetMode()` 为 IWatchedValue；0=weak，1=strong | tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List ; tradingview.com/support/solutions/43000722509-magnet-mode |
| Lock all drawing tools | 锁定全部已绘制对象，防误移动/编辑；单个对象也可右键锁定 | 关闭 | 无 | `widget.lockAllDrawingTools()`；单对象锁定走 `executeActionById("lineToggleLock")` | tradingview.com/charting-library-docs/latest/api/interfaces/Charting_Library.IChartingLibraryWidget |
| Hide all drawings | 一键隐藏/恢复全部绘图（不删除） | 关闭（全部可见） | `Ctrl+Alt+H`[secondary] | `widget.hideAllDrawingTools()`；单对象隐藏走 `executeActionById("lineHide")` | tradingview.com/charting-library-docs/latest/api/interfaces/Charting_Library.IChartingLibraryWidget |
| Stay in drawing mode | 绘制一个对象后不自动切回箭头/选择工具，可连续绘制同类对象 | 关闭（绘制一次后自动退出） | 无独立热键 | `executeActionById("stayInDrawingModeAction")` 切换 | tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| Measure | 按住 Shift 拖拽度量价格差/时间差/百分比/柱数 | 关闭（Actions 组内工具） | `Shift + 拖拽`[secondary] | 拖拽时浮层实时显示 Δprice/Δ%/Δbars | tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| Zoom in（工具栏内） | 框选区域局部放大图表 | 关闭 | 无 | Actions 组内列出 | tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| Remove（Remove X Drawings） | 删除当前图表全部绘图对象（也可单独删除选中对象） | 无（需手动触发） | `Delete`（选中对象）[secondary] | `executeActionById("paneRemoveAllStudiesDrawingTools")` 同时清空指标+绘图 | tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| 整个左工具栏显隐 | 切换绘图工具栏整体可见性；全屏模式默认隐藏，需 `side_toolbar_in_fullscreen_mode` 保留 | 显示（非全屏） | 无独立热键，经菜单/`executeActionById("drawingToolbarAction")` | Featureset `left_toolbar`（默认开）控制存在与否 | tradingview.com/charting-library-docs/latest/ui_elements/drawings |

## 官方快捷键表（tradingview.com/support/shortcuts/，页面为 JS 渲染 SPA，抓取仅得到导航骨架，正文经 TradingView 官方 blog/子文档交叉确认，标 [secondary] 表示未能从 shortcuts 主页面原文核实，来自关联官方页面/博文）

| 动作 | 快捷键 | 来源 |
|---|---|---|
| 打开 Quick Search / 命令面板 | `Ctrl+K`（Win）/ `Cmd+K`（Mac） | .../43000710643-how-to-use-the-command-palette-and-keyboard-shortcuts |
| 打开 Symbol Search | `Ctrl+K`/`Cmd+K` 或直接键入 | .../43000746682-tradingview-symbol-search-tips-for-finding-assets |
| 打开 Indicators 对话框 | `/` | .../43000543626-tradingview-indicators-simple-steps-to-get-started [secondary] |
| 切换周期 | 直接键入数字/单位（如 `15`、`1H`、`1S`）后回车 | .../43000747934-what-are-time-intervals-a-quick-introduction-and-tips |
| 保存布局 | `Ctrl+S`[secondary] | blog 综合，未在 shortcuts 原文核实 |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Y`[secondary] | blog 综合 |
| Go to date | `Alt+G`[secondary] | blog 综合 |
| 截图/复制图表链接 | `Alt+S`[secondary] | blog 综合 |
| Reset chart | `Alt+R`[secondary] | blog 综合 |
| Invert scale | `Alt+I`[secondary] | blog 综合 |
| Log scale | `Alt+L`[secondary] | blog 综合 |
| Percent scale | `Alt+P`[secondary] | blog 综合 |
| Zoom in/out | `Ctrl+↑`/`Ctrl+↓` 或 `Ctrl+滚轮`[secondary] | blog 综合 |
| 移动图表一根 bar | `←`/`→`[secondary] | blog 综合 |
| Hide all drawings | `Ctrl+Alt+H`[secondary] | blog 综合 |
| Trend line | `Alt+T`[secondary] | tradingview.com/blog/en/new-shortcuts-rectangle-shortcuts-list-42318 |
| Horizontal line | `Alt+H`[secondary] | 同上 |
| Vertical line | `Alt+V`[secondary] | 同上 |
| Cross line | `Alt+C`[secondary] | 同上 |
| Fib retracement | `Alt+F`[secondary] | 同上 |
| Rectangle | `Alt+Shift+R`[secondary] | 同上 |
| Measure | `Shift+拖拽`[secondary] | 同上 |
| Copy / Paste 绘图对象 | `Ctrl+C` / `Ctrl+V`[secondary] | 同上 |
| Clone 绘图 | `Ctrl+拖拽`[secondary] | 同上 |
| Add alert | `Alt+A`[secondary] | blog 综合 |
| Add to watchlist | `Alt+W`[secondary] | blog 综合 |
| 切换多图布局中的子图 | `Tab` / `Shift+Tab`[secondary] | blog 综合 |
| Bar Replay 播放/暂停 | `Shift+↓` | tradingview.com/blog/en/hotkeys-for-the-bar-replay-20594 |
| Bar Replay 单步前进 | `Shift+→` | 同上 |
| 完整/最新列表 | 应用内 `Ctrl+/`（Win）或 `Cmd+/`（Mac）打开官方快捷键对话框 | tradingview.com/blog/en/new-shortcuts-rectangle-shortcuts-list-42318 |

## Interaction feel notes（文档明确给出的时序/交互语义）

- **Compare 缩放**：加入对比 symbol 后坐标轴自动从绝对价格切到百分比，基准是**当前可见区间**的涨跌幅，而非全历史；切回价格轴时若标的价差悬殊会导致曲线压扁——这是文档记录的已知行为，非 bug。
- **Bar Replay 会话持久化**：回放进度自动保存；下次打开面板提供 Continue（沿用上次 symbol/interval/最后一根 bar）或 Start new；但图表类型/样式设置**不**随回放会话保存。
- **Bar Replay 多图同步**：多图布局下可选 "current chart" 或 "All charts"；All charts 模式下起点跨 symbol/周期同步，高周期图表会等待低周期数据凑够才前进。
- **Magnet 两档强度**：Weak 仅在光标靠近 OHLC 点时才吸附；Strong 更激进、持续吸附，二者通过 `magnetMode` 的 0/1 枚举区分，非布尔开关。
- **收藏优先级**：localStorage 中的用户收藏会覆盖 Widget 构造参数里 `favorites` 的默认值——即运行时用户操作优先于开发者预设，除非显式关闭 `use_localstorage_for_settings`。
- **全屏默认行为**：进入全屏后左侧绘图工具栏默认被隐藏，这是主动设计而非遗漏，需显式开启 featureset 才保留。

## Gaps（官方文档未说明之处）

- Symbol Search 对话框内部各 tab（Stocks/Options 等）之间的键盘导航（方向键/Tab 顺序）未见文档描述。
- Interval 收藏星标的最大数量、排序规则（是否可拖拽重排）未见说明。
- Indicators 对话框的 Search 防抖时间、结果排序算法未公开。
- Layout 1–8 多图网格的具体像素/比例分割规则、拖拽调整分隔线的吸附行为未见文档细节。
- 各类"sync"（symbol/interval/crosshair/time/date range/drawings）开启后与"取消同步单个子图"的精确交互（例如临时切换某子图 symbol 是否破坏全局同步）未见完整说明；有独立 FAQ 承认 drawings 跨图/跨布局同步是常见困惑点，暗示行为不直观但未细述规则。
- 官方 `/support/shortcuts/` 页面为纯前端渲染 SPA，本次抓取仅得到导航骨架，正文未能通过 `read` 工具直接取得原始文本，故表中多数热键标记为 `[secondary]`（经 TradingView 官方 blog 页交叉验证，但非 shortcuts 主页面原文逐字确认）；若需逐字权威版本，需要真实浏览器渲染后再抓取。
- Measure、Zoom in（工具栏内）、Remove 的精确热键（若存在）未在任何可抓取来源中列出。
