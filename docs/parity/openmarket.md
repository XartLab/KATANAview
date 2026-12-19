# OpenMarket 对齐表

OpenMarket（openmarket.xyz，前身 Kiyotaka）的面板与功能逐行对 KatanaConsole：面板、图表、工作区、告警、交易、数据、方案门槛、其他、wrun 脚本、期权套件，以及 wrun 示例库的 89 个图上输出（第 11 节，2026-10-23 加）。

- 来源：openmarket.xyz 的 /learn、/wrun、/docs、博客与条款，约 90 页，调研于 2026-10-09；本机直连被出网策略拒绝，全部经 WebFetch 读取，是转述不是原文，UI 名称按转述里的引文保留。
- 第 9 节 2026-10-24 重写：wrun 文档 178 页原文逐页读过（这次本机能直接下载原文，不再是转述），细到每个 API、参数与交互一行；截图存在项目文件 `katana-reorg/parity-screens/ref/wrun/`。
- 应用本体是 JS 外壳读不到，所以「Panels」菜单的分组与完整面板名单没能从页面证实；末尾「未证实 / 旧版条目」一节不计入主表，状态照样标了。
- 文档自身有两处矛盾（Free 方案的多图数、Plus 与推荐等级的门槛），见方案门槛一节。
- 状态口径见 [对齐表说明](README.md#状态怎么定)；「issue」列是这一行归属的工作包，「—」表示已经有了。
- 「有入口」= 菜单、目录、设置项或按钮在，背后没实装，记为「没有」。状态是 2026-10-09 读代码判定的，没有逐项在浏览器里跑过。
- 2026-10-26 复核（#729）：按现在的代码重判画图 C43–C59（与 C60、C61、W01、T03–T05），重读 drawing-tools 页；按 download 页与四篇新 FAQ 加了 C71、W22、A17、T10–T12、X18–X20，同类功能已有行的只在出处补直链（C26、W10、A01、A03、A07）。

## 统计

| 节 | 行数 | 有 | 部分 | 没有 | 等后端 | 不做 |
|---|---|---|---|---|---|---|
| 1. Panels（面板、终端与小组件） | 78 | 33 | 26 | 12 | 5 | 2 |
| 2. Charting（图表） | 71 | 15 | 36 | 6 | 12 | 2 |
| 3. Workspace（工作区、布局、同步、快捷键） | 22 | 5 | 10 | 7 | 0 | 0 |
| 4. Alerts and notifications（告警与通知） | 17 | 5 | 2 | 10 | 0 | 0 |
| 5. Trading（交易） | 12 | 0 | 5 | 1 | 6 | 0 |
| 6. Data（数据与 API） | 22 | 0 | 2 | 5 | 9 | 6 |
| 7. Pricing tiers / plan gating（方案与功能门槛） | 21 | 3 | 0 | 0 | 1 | 17 |
| 8. Other（AI、社交、社区、移动端、账号） | 20 | 0 | 4 | 8 | 1 | 7 |
| 9. Scripting：wrun（编辑器、语言、策略回测） | 160 | 19 | 16 | 117 | 4 | 4 |
| 10. Options（期权套件，12 个图表指标） | 14 | 0 | 0 | 0 | 14 | 0 |
| 11. wrun 示例库（Cookbook）与图上输出 | 100 | 12 | 10 | 23 | 52 | 3 |
| 未证实 / 旧版条目（不计入上面的行数） | 21 | 4 | 5 | 6 | 4 | 2 |
| **合计** | **558** | **96** | **116** | **195** | **108** | **43** |

## 1. Panels（面板、终端与小组件）

### 1.1 终端外壳与面板机制

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| P01 | Terminal / Show Terminal | 终端区，可显示/隐藏（顶栏 Show Terminal；终端标签 Orderbook、Workspace、Alerts、Narratives、Markets） | 部分 | 没有可开合的终端区；同类面板直接放进分格工作区（`src/workspace/`）；Alerts、订单簿类面板有，Narratives、Markets 没有 | [#886] | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| P02 | Widget Menu / Add widget | 添加小组件（加号开 Widget Menu、底部 Add widget 条、已加数量计数、Clear all） | 有 | 顶栏「+ › 新面板」与空格子「选择一个面板」（`shell/AddMenu.tsx`、`workspace/PaneFrame.tsx`）；「新面板」菜单头写「本工作区 N 个面板」（#726）；格子菜单「关闭所有」≈ Clear all；没有底部常驻的 Add widget 条 | [#886] | https://openmarket.xyz/learn/core/terminal/overview ；https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| P03 | Widget picker 名单 | 小组件选择器里的 8 个组件（Orderbook、OB Delta、Order DOM、Volume/Liquidity/Market Stats、Tape、Trade & Liquidations） | 部分 | 有 7 个：订单簿 Delta、市场深度（= Order DOM）、成交量 / 流动性 / 市场统计、智能磁带（= Tape）、成交与强平（`panels/catalog.ts`）；缺独立的 Orderbook 组件 | [#886] | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| P04 | 拖动 / 缩放 / 复制 / 关闭 | 小组件网格操作（拖标题移动、拖角缩放、复制并排或上下、关闭；统计类每种限 1 个；新工作区默认带 Volume Stats、Liquidity Stats、Tape） | 部分 | 按住格子头或底部标签拖到别的格子：边上拆格、中间并成标签，有落点预览与 Esc 取消、拖分隔条改大小、克隆、关闭都有（`WorkspaceCanvas.tsx`、`workspace/model.ts`）；克隆固定放右侧；统计类不限 1 个（有意放开）；第一次打开的工作区是默认版面（以行情为主：左边图表，右上自选，右下市场深度、仓位、订单、账户页签（#1452），`workspace/model.ts` 的 `defaultLayout`；不默认带磁带、市场统计、运行中心），新标签是两个空格子 | [#886] | https://openmarket.xyz/learn/charting/workspaces-and-widgets ；https://openmarket.xyz/learn/core/terminal/overview |
| P05 | 小组件数量上限 | 每个工作区可停靠的组件数（Free 3，Plus 10） | 不做 | 不分级；上限是 16 格 × 每格 8 个（`workspace/model.ts` MAX_PANES、MAX_WIDGETS_PER_PANE）。用户 2026-10-26 定不做：开源无分级；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits ；https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| P06 | Panels menu | 面板菜单（顶栏按钮缺失时从这里开，图钉钉回顶栏；含 Watchlist、Editor） | 有 | 「+ › 新面板」是一张平铺的、带搜索框的目录（`panels/CatalogItems.tsx`，#1832），分组有 工具 / 面板 / 终端 / 分析工具 / 组合 / 研究 / 量化 / OpenAlice（`panels/catalog.ts`），目录项图钉钉到顶栏（`AddMenu.tsx`、`App.tsx` pinned，最多 6 个）；Editor 入口在但未实装（见 P12） | — | https://openmarket.xyz/learn/core/terminal/watchlist ；https://openmarket.xyz/wrun/getting-started/the-editor |
| P07 | 侧面板排列 | 图表旁的侧面板（拖标题重排、拖边缘改宽；开合与宽度按工作区保存） | 有 | 分格布局：拖格子头重排停靠、拖分隔条改宽，布局与比例随工作区存（`split-tree.ts`、`workspace/model.ts`） | — | https://openmarket.xyz/learn/core/terminal/watchlist |
| P08 | Orderbook panel and DOM（右侧栏） | 右侧栏里的盘口与 DOM（与 Workspace 里的盘口小组件并存） | 部分 | 没有固定右侧栏；市场深度（DOM）是普通面板，可停靠在图表右边（`panels/dom/`） | [#886] | https://openmarket.xyz/learn/order-flow |
| P09 | Heatmap（顶栏按钮） | 图表上的订单簿热力图开关（顶栏 Heatmap 按钮；Indicators 旁的开关） | 没有 | 有入口：图表「覆盖层 › 订单簿热力」与 Alt+Shift+H 只切 `heatmapLayer`，没有代码读它，图上不画；独立 Heatmap 面板另有（见 C23） | [#838] | https://openmarket.xyz/learn/order-flow ；https://openmarket.xyz/learn/getting-started/reading-the-interface |
| P10 | Narratives / Markets（终端标签） | 终端里的两个标签（内容文档未写） | 没有 | 无对应面板 | [#886] | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| P11 | Objects panel | 图上对象列表（列出全部画线；显示/隐藏、锁定、改名、复制） | 部分 | 目录「对象树」面板（`panels/object-tree/`，#633）常驻列出同组那张图的数据源、比较品种、指标、绘图；指标与比较品种可隐藏、移除，绘图可隐藏、锁定、移除，点名字在图上选中；图表里的「对象树」对话框用同一份列表（`kit/ObjectTreeList.tsx`）。没有改名、复制 | [#886] | https://openmarket.xyz/learn/charting/drawing-tools |
| P12 | Editor | wrun 脚本编辑器面板（工具条代码图标；Panels 菜单；需登录且邮箱已验证） | 没有 | 有入口：目录「脚本编辑器」、指标库「构建」按钮，都打开未实装卡 | [#939] | https://openmarket.xyz/wrun/getting-started/the-editor |
| P13 | Strategy Tester | 策略回测面板（停靠在图表下方） | 没有 | 有入口：目录「量化 › 回测」未实装卡 | [#637] | https://openmarket.xyz/wrun/strategies/overview |
| P14 | Alerts panel / Alerts 标签 | 告警管理面板（集中管理、编辑、查看生效告警；终端 Alerts 标签；侧栏 Alert on > Indicators） | 有 | 告警面板（`panels/alerts/`）：状态、条件、到期、触发时间，停止 / 恢复 / 编辑 / 删除，按状态筛，另有触发记录页与智能磁带提醒页；指标告警见 A07（没有） | — | https://openmarket.xyz/blog/price-alerts-launch ；https://openmarket.xyz/learn/charting/workspaces-and-widgets ；https://openmarket.xyz/wrun/functions/alerts |
| P15 | In-app chat（含 clans） | 应用内聊天（V3 起讨论行情、建 clan；页脚右下 chat） | 不做 | 无。用户 2026-10-26 定不做：要账户与服务端，开源单机场景用处小；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/blog/v3-launch ；https://openmarket.xyz/learn/getting-started/reading-the-interface |

### 1.2 Watchlist

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| P16 | Watchlist（打开方式） | 自选列表侧面板（顶栏按钮、Panels 菜单、Alt+Shift+W、Ctrl/Cmd+K 搜索 Watchlist） | 部分 | 从「+ › 新面板」（带搜索）或 Ctrl/Cmd+K 命令搜索里找「自选」加，可钉到顶栏（`panels/watchlist/`、`shell/QuickSearch.tsx`）；没有 Alt+Shift+W | [#888] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P17 | 列表数量上限 | 列表与分组上限（50 列表 × 250 品种 × 50 分组） | 有 | 50 个列表 × 每个 250 个品种 × 每个列表 50 个分组，都与参照一致（`kit/watchlists.ts` MAX_WATCHLISTS、MAX_WATCHLIST_SYMBOLS、MAX_WATCHLIST_SECTIONS） | — | https://openmarket.xyz/learn/core/terminal/watchlist ；https://openmarket.xyz/learn/getting-started/plans-and-limits |
| P18 | List picker（⋯ 菜单） | 列表切换与管理（切换、新建；Rename、Duplicate、Clear、Delete、Export；最后一个不能删） | 部分 | 工具条列表名切换，「管理列表…」（`ListsDialog.tsx`）新建、改名、复制、清空、删除（清空与删除先问一句），最后一个删不掉；每行有「导出」存成 .txt（TradingView 格式，`kit/watchlist-text.ts`），行尾星收藏列表；缺导出 .csv | [#888] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P19 | Starter lists | 内置只读列表（7 个，含 Overview、Crypto、Forex；Duplicate 后可编辑） | 没有 | 无内置列表 | [#839] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P20 | Hotlists | 动态榜单（Gainers、Losers、Most active、New listings、Biggest OI change、Extreme funding；每分钟刷新） | 部分 | 自选工具条「热门榜」（`watchlist/hot-lists.ts`）：加密与 A 股两个市场，有成交量、涨幅、跌幅、日内涨幅与跌幅、跳空上涨与下跌榜，A 股另有换手榜与涨停榜；加密榜用品种目录与实时 24h 行情算，A 股榜走 cn.snapshot / cn.limitUp 数据集并按数据集间隔刷新；榜单在面板里显示成只读列表；没有新上市、持仓量变化最大、资金费率极端的榜 | [#464] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P21 | Crypto sectors / Flagged | 按板块、按旗标生成的列表 | 部分 | 旗标列表有（打了旗的品种按颜色各自成一张列表，见 P32）；没有按板块生成的列表，无板块数据 | [#839] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P22 | Add symbol | 添加品种（范围：加密、美股、CME 期货、外汇、贵金属、经济序列、预测市场） | 部分 | 工具条 + 打开品种搜索，点一下加、再点去掉、窗口不关（`SymbolSearch.tsx` watchlist 模式）；行情有币安、OKX 的加密与 A 股（东方财富、新浪、腾讯，`packages/service/src/exchanges/`）；搜索里的美股、期货、外汇、大宗、指数、期权、经济分类没接；没有预测市场 | [#888] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P23 | Remove from list / 多选 | 删除与多选（Delete 或行菜单 Remove，无确认；Shift/Ctrl+点击多选，行菜单作用于整组） | 有 | `WatchlistTable.tsx`：Delete/Backspace、行菜单「从列表移除」，Shift/Ctrl 多选，菜单对整个选择生效 | — | https://openmarket.xyz/learn/core/terminal/watchlist |
| P24 | 行显示 | 每行内容（收藏星、Logo、名称、P/S/D/O 字母；悬停计价币、到期、笔记、告警；不适用显示短横；价格闪烁） | 部分 | Logo + 交易所角标、名称、P/S/D/O、悬停显示代码 / 交易所 / 类型 / 计价、旗标色标、笔记图标（悬停显示笔记）、铃铛与条数、「—」、涨绿跌红闪烁都有；缺收藏星、到期 | [#839] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P25 | Sections | 分组（Move to section、按分组显示、组头之间拖行、折叠、改名） | 有 | 分组（`kit/watchlists.ts` 的 WatchlistSection，#468）：右键「移到分组」「在上面加分组」、面板菜单「添加分组」，组头可点折叠、改名、删（连品种或只删标题），在组头之间拖行，每个列表最多 50 个分组（`WatchlistTable.tsx`、`WatchlistSectionRow.tsx`） | — | https://openmarket.xyz/learn/core/terminal/watchlist |
| P26 | Group chip | 分组方式（按 section、asset type、venue、market type、crypto sector） | 没有 | 有分组显示（见 P25），没有按资产类、交易所、市场类型、加密板块分组的方式芯片；工具条只有筛选 chip | [#468] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P27 | Σ summary row | 汇总行（循环 Min、Max、Avg、Median） | 有 | 自选表尾的 Σ 行，点左边的字循环 Min / Max / Avg / Median，对 24h 涨跌、成交额、持仓量、资金费率汇总（价格不汇总）；设置里可关（`WatchlistTable.tsx`、`watchlist-model.ts` summarize） | — | https://openmarket.xyz/learn/core/terminal/watchlist |
| P28 | Row mode | 行模式（Normal / Aggregated 同币多市场合一行） | 有 | 设置「行模式」：合并时同币多市场合成一行（行情取成交额最大的市场，成交额与持仓量相加，品种名后标 ×N；删除、复制、移动对背后全部品种生效）（`aggregateRows`） | — | https://openmarket.xyz/learn/core/terminal/watchlist |
| P29 | 排序 / Manual order | 排序与手动顺序（点列头排序、再点反向、每列表记住；Manual order 拖行或 Alt+Up/Down） | 有 | 点列头排序、再点反向、第三下回到加入顺序，按列表记住（`watchlist-model.ts`、watchlist `sort` 动作）；拖行（落点见 `dropPlace`，分组内外都能拖）和 Alt+Up/Down、行菜单上移下移（`watchlist-order.ts`）手动排，都走 watchlist `place` 动作；搜索筛选、合并行时不能拖，键盘与菜单在按列排序、搜索筛选、合并行时挡住并写原因；没有拖行用的握把 | — | https://openmarket.xyz/learn/core/terminal/watchlist |
| P30 | Table settings | 表格设置（列分组并可重排；Compact/Comfortable；Reset columns；colour rules；Logo；Hotbar；列表排序；+N） | 部分 | 齿轮里开关列、改宽、排顺序，行距宽松 / 紧凑（面板 kit 列设置 + `density`）；另有 Logo 开关、汇总行开关、行样式；缺列分组、Reset columns、颜色规则、Hotbar、+N（窄时横向滚动） | [#839] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P31 | 搜索与过滤 | 过滤条（名称搜索；Asset class、Exchanges、Market type、Favourites only；窄时收进 Filters） | 部分 | 名称搜索框 + 资产类、交易所、市场类型三个筛选 chip（`watchlist-filters.ts`），窄时进 ⋮ 菜单；缺 Favourites only；资产类分法不同（无 TradFi / Predictions） | [#839] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P32 | Flags | 旗标（7 色、跟随品种出现在所有列表、可命名） | 部分 | 右键「旗标」7 色（红蓝绿橙紫青粉）、一个品种一种旗、旗标跟着品种出现在所有列表、每种颜色自动成一张旗标列表（`kit/watchlists.ts`，#1250）；不能给颜色改名，没有 Alt+Enter | [#703] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P33 | Note… | 品种笔记（≤500 字符，图标与悬停） | 有 | 行菜单「笔记…」打开笔记窗（`kit/SymbolNoteDialog.tsx`），行上出笔记图标、悬停显示笔记；上限 2000 字符（参照是 500，我们放宽） | — | https://openmarket.xyz/learn/core/terminal/watchlist |
| P34 | Favourites | 收藏（星标或 Space，与品种搜索收藏同一套） | 部分 | 品种搜索的收藏有了（每行星标 + 「只看收藏」，`symbolFavorites`）；自选行没有星，Space 不能收藏，自选与品种搜索的收藏不是同一套 | [#703] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P35 | Add alert… | 从行建告警（打开告警表单；有告警的行显示铃铛与数量，触发时高亮） | 有 | 行菜单「添加告警…」，铃铛与条数，触发后行亮 3 秒（`WatchlistTable.tsx`） | — | https://openmarket.xyz/learn/core/terminal/watchlist |
| P36 | Import / Export（TradingView） | 导入导出（粘贴或拖入 .txt、预览、保留分组、列未匹配、超 250 拆分；导出 .txt 或 .csv） | 部分 | 导出：列表管理里每行导出 .txt；导入：选 .txt 文件建成一个新列表，认不出的项列出来（`ListsDialog.tsx`、`kit/watchlist-text.ts`，#1250）；缺粘贴文本与预览、保留分区（导入时分区标题跳过）、超 250 个自动拆列表、导出 .csv | [#703] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P37 | 与图表同步 / Chart N / Open in Chart | 点行切图（点行或 Enter 切当前图；多图时 Chart N 标签；Open in Chart 选其他图） | 部分 | 与图表同一联动组时，点行、Enter、上下键在图上打开（`WatchlistTable.tsx` open）；没有 Chart N 标签与 Open in Chart（靠联动组决定开到哪张） | [#888] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P38 | 键盘快捷键 | 列表快捷键（Up/Down、Home/End、Enter、Space、Delete/Backspace、Alt+Enter、Alt+Up/Down、Menu/Shift+F10、Escape） | 部分 | 有 Up/Down、Home/End、Enter、Delete/Backspace、菜单键 / Shift+F10、Escape 清选择；有 Alt+Up/Down 重排（#704）；缺 Space 收藏、Alt+Enter 旗标、Escape 隐藏面板 | [#888] | https://openmarket.xyz/learn/core/terminal/watchlist |
| P39 | 延迟与锁定数据 | 数据延迟标识（CME 默认延迟 10m 标签；未接受条款显示锁；经济序列 30 分钟刷新） | 有 | 延迟标识做了：品种带延迟（`Instrument.delaySeconds` 对应标准 `definition` 的 `x_delay_seconds`，`packages/market/src/instrument-master.ts`），图例与品种详情写「延迟 N 分钟」（`panels/chart/ChartBody.tsx` LegendDelay、`panels/kit/market-status.ts`、`panels/symbol-details/`，#700）；经济序列的刷新节奏由数据集声明的 `refresh`（`wire/dataset.ts` 的 `DatasetRefresh`）定，序列本身见 C65；「条款未接受」的锁是参照产品对它自家数据的条款，我们做 IDE，数据用户自接，不属于我们的功能。数据用户自接 | — | https://openmarket.xyz/learn/core/terminal/watchlist |

### 1.3 News

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| P40 | News drawer | 新闻抽屉（仅桌面；ticker bar 报纸图标开关；attention.me 话题流里的 X 帖子；开合与宽度按工作区） | 没有 | 没做：新闻抽屉面板（顶栏开关、开合与宽度按工作区存）。有入口：目录「新闻」未实装卡（`panels/catalog.ts`，注册表里没有这个面板）。接口也没有：通用新闻与社媒话题的标准数据集 `news.items` 没定，现有只有 A 股快讯 `cn.news`（`wire/cn/attention.ts`，`exchanges/ashare/news.ts`，「大盘直播」分析组件在用）；event 形状的数据集加现成的 Feed 组件（0058）能画一条流，不是这个抽屉 | [#636] | https://openmarket.xyz/learn/core/terminal/news-feed |
| P41 | Topic tabs | 话题标签（All + 每个关注话题；默认关注近 7 天发帖最多的 5 个） | 没有 | 没做：话题标签（All + 每个关注话题，默认关注近 7 天发帖最多的 5 个），要先有新闻抽屉（P40）；话题要有标准新闻数据集（没定，见 P40） | [#636] | https://openmarket.xyz/learn/core/terminal/news-feed |
| P42 | Latest / Top | 排序（Latest 按时间、"N new posts"；Top 按互动；失败保留旧帖 + Retry） | 没有 | 没做：Latest / Top 排序（"N new posts"、Top 按互动、失败保留旧帖加 Retry），要先有新闻抽屉（P40）；Top 要互动数这一列，标准新闻数据集没定（见 P40） | [#636] | https://openmarket.xyz/learn/core/terminal/news-feed |
| P43 | Customize | 新闻设置（Topics 分组至少选 1；On chart 选图上标记；Feed reposts/replies；只存本设备） | 没有 | 没做：新闻设置（Topics 分组至少选 1、On chart、Feed reposts/replies、只存本设备），要先有新闻抽屉（P40）；图上标记见 C66 | [#636] | https://openmarket.xyz/learn/core/terminal/news-feed |

### 1.4 Tape

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| P44 | Tape 列 | 逐笔成交列（Price 买绿卖红、Size 基础币/USD 切换、Time 到秒、最左 Aggression 竖条） | 有 | 智能磁带（`panels/tape/`）：价格按方向上色、数量单位 $ / 币、时间到秒（可开毫秒）、最左强度条 | — | https://openmarket.xyz/learn/core/terminal/tape |
| P45 | 品种选择 + Link icon | 品种与图表同步（点品种名切换；Link 开关 Synced / Unsynced） | 有 | 工具条品种块 + 联动组（Group 圆点；不联动 = Unsynced） | — | https://openmarket.xyz/learn/core/terminal/tape |
| P46 | Side / Min Size / Whales ($200k+) | 过滤（Side All/Buy/Sell；Min Size 滑杆；Whales 预设） | 有 | 方向分段；最小金额预设（不限 / $10K / $50K / 鲸鱼 ≥ $200K）与自定义数值（是数字框不是滑杆） | — | https://openmarket.xyz/learn/core/terminal/tape ；https://openmarket.xyz/blog/v3-launch |
| P47 | Bold 高亮 | 大单加粗（相对近期均值异常大） | 有 | 比最近平均大 5 倍的成交加粗 | — | https://openmarket.xyz/learn/core/terminal/tape |

### 1.5 Order Book（Orderbook）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| P48 | Aggregated Order Book | 聚合盘口（汇集多家头部交易所流动性；每组件一个币） | 部分 | 没有独立 Orderbook 组件，单数据源盘口在市场深度（DOM）里看；跨交易所聚合要多交易所 L2，没接 | [#882] | https://openmarket.xyz/learn/core/terminal/order-book |
| P49 | 品种 / 最近 5 个 / Link icon | 品种切换与同步（点品种名搜索；最近 5 个品种；Link 与主图同步） | 有 | 品种块（点击开搜索、悬停快速搜索）与联动组都有（`kit/SymbolBlock.tsx`）；快速搜索顶上列最近 5 个品种（`kit/recent-symbols.ts`） | [#882] | https://openmarket.xyz/learn/core/terminal/order-book |
| P50 | 滚动深度 / Center | 深度浏览（上下滚看远档；Center 回到中间价） | 有 | 市场深度：滚轮看远档，工具条「回到中间」 | — | https://openmarket.xyz/learn/core/terminal/order-book |
| P51 | Base Units / Total Dollar Value；Dynamic Price Grouping | 单位与合并档位（基础币 / USD；按币价动态分组） | 有 | 市场深度：单位 币 / $，价位合并（0 = 按价格自动，工具条按档位选）（`dom/spec.tsx`） | — | https://openmarket.xyz/learn/core/terminal/order-book |
| P52 | Themes / Sensitivity | 配色与敏感度（Sunset、Ocean 等主题；Sensitivity 滑杆） | 部分 | 主题只有 Ocean 与 KATANA（无 Sunset 等）；热力灵敏度 0–100 有 | [#882] | https://openmarket.xyz/learn/core/terminal/order-book |
| P53 | Price Distance from Mid-Market (%) | 悬停显示距中间价百分比 | 有 | 市场深度悬停一行，行下面写那一档距中间价（买一卖一的均价）的带符号百分比，两位小数；买卖任一边缺就不显示 | [#882] | https://openmarket.xyz/learn/core/terminal/order-book |
| P54 | 净买卖压力 / 单档与累计深度 | 2025-07 改版盘口（净买卖压力；单档与累计深度；跨交易所聚合；币/美元切换） | 部分 | 单档深度、币 / 美元有（市场深度）；累计深度（工具条「单档 · 累计」）与净买卖压力条（梯子顶上，当前画出的买卖总量占比）有；跨交易所聚合没接（市场统计有 ±2.5% 买卖占比条，口径不同） | [#882] | https://openmarket.xyz/blog/qol-updates |

### 1.6 Order Book Delta（OB Delta）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| P55 | Order Book Delta | 挂单增减（一段时间内各价位挂单净增减；品种切换、最近 5 个、Link；滚动与 Center） | 部分 | 订单簿 Delta 面板（`panels/book-delta/`）：品种块、联动组、滚轮、「回到中间」都有；缺最近 5 个品种 | [#920] | https://openmarket.xyz/learn/core/terminal/order-book-delta |
| P56 | Base Units / Total Dollar Value | 单位（基础币或 USD） | 有 | 单位 币 / $ | — | https://openmarket.xyz/learn/core/terminal/order-book-delta |
| P57 | 1 Hour / 4 Hours / 12 Hours / 1 Day | 回看窗口（四档） | 有 | 时段 1 小时 / 4 小时 / 12 小时 / 1 天（12 段，对齐整点） | — | https://openmarket.xyz/learn/core/terminal/order-book-delta |
| P58 | Price Grouping | 价格分组（按币价动态档位） | 有 | 价位合并（与市场深度同一套档位） | — | https://openmarket.xyz/learn/core/terminal/order-book-delta |
| P59 | Histogram breakdown | 单价位历史分解（点价位弹直方图，看何时加单撤单） | 有 | 点价位展开逐段直方图，指针读值，再点收起 | — | https://openmarket.xyz/learn/core/terminal/order-book-delta |
| P60 | Green Bars (+) / Red Bars (-) | 增减着色（绿 = 新增，红 = 撤单 / 减少） | 有 | 增加绿柱向左、减少红柱向右（减少含被成交吃掉的） | — | https://openmarket.xyz/learn/core/terminal/order-book-delta |

### 1.7 Order Book DOM（Order DOM）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| P61 | 6 列 | DOM 梯子列（Bids 热力、Buys 绿条、Price、Sells 红条、Asks、Delta = (Buys − Sells)/(Buys + Sells)） | 有 | 市场深度六列：买单、主动买、价格、主动卖、卖单、Delta，公式一致（`dom/dom-model.ts`） | — | https://openmarket.xyz/learn/core/terminal/order-book-dom |
| P62 | 品种 / 最近 5 个 / Link / Center | 品种与导航（同盘口；Center 回中间行并高亮最优买价） | 部分 | 品种块、联动组、「回到中间」（买一回到中间行）有；缺最近 5 个品种 | [#880] | https://openmarket.xyz/learn/core/terminal/order-book-dom |
| P63 | 单位 / 分组 / Themes / Sensitivity | 显示设置（基础币/USD；动态分组；Sunset、Ocean；热力敏感度） | 部分 | 单位、价位合并、灵敏度有；主题只有 Ocean 与 KATANA | [#880] | https://openmarket.xyz/learn/core/terminal/order-book-dom |
| P64 | 会话累计 | Buys/Sells 累计口径（组件会话内累计） | 有 | 主动买卖从面板打开起累计，换品种清零 | — | https://openmarket.xyz/learn/core/terminal/order-book-dom |

### 1.8 Volume Stats / Liquidity Stats / Market Stats

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| P65 | Volume Stats | 24 小时成交量统计（滚动 24h、30 分钟一格；跟随主图；只能 1 个） | 有 | 成交量统计（`panels/volume-stats/`）；能选品种、联动、多开（有意比参照放开） | — | https://openmarket.xyz/learn/core/terminal/volume-stats |
| P66 | Total Trading Volume / 悬停区间 / % 变化 | 显示模式（默认 24h 总成交；悬停该 30 分钟；与上一格比） | 有 | 头部 24h 合计及较前 24h 变化；指图看单格及较前一格变化 | — | https://openmarket.xyz/learn/core/terminal/volume-stats |
| P67 | Buy / Sell 拆分 | 主动买卖拆分与图（买绿卖红；BUY/SELL 美元读数；双线；悬停时间戳） | 有 | 买卖合计读数、两条平滑线、悬停时间 | — | https://openmarket.xyz/learn/core/terminal/volume-stats |
| P68 | Liquidity Stats | 近盘流动性统计（中间价 ±2.5%；滚动 24h、30 分钟一格；跟主图；只能 1 个） | 有 | 流动性统计（`panels/liquidity-stats/`）；能选品种、联动、多开 | — | https://openmarket.xyz/learn/core/terminal/liquidity-stats |
| P69 | Current Book Liquidity / Total Book Liquidity / % 变化 | 显示模式（默认当前盘口流动性；悬停该格；百分比变化） | 有 | 头部是现在的盘口及较上一个 30 分钟平均的变化；指图看单格 | — | https://openmarket.xyz/learn/core/terminal/liquidity-stats |
| P70 | Bid Vol / Ask Vol | 买卖挂单拆分与图（BID/ASK VOL 实时读数；双线；悬停时间戳） | 有 | 买卖两侧读数、两条线、悬停读数 | — | https://openmarket.xyz/learn/core/terminal/liquidity-stats |
| P71 | Market Stats：Header & Execution Activity | 头部与成交频率（币图标、品种、交易所；大号最新价；TPS + 迷你图） | 有 | 市场统计（`panels/market-stats/`）：图标、交易所、最新价、TPS 与 TPS 折线 | — | https://openmarket.xyz/learn/core/terminal/market-stats |
| P72 | Market Stats：Book Depth Section | 盘口深度段（中间价某 % 内买卖美元；Depth Gauge；Depth Sparkline） | 有 | ±2.5% 深度、比例条、15 分钟小折线 | — | https://openmarket.xyz/learn/core/terminal/market-stats |
| P73 | Market Stats：Volume Flow Section | 成交流段（主动买卖累计美元；Flow Gauge；Flow Sparkline） | 有 | 24h 成交流、比例条、小折线 | — | https://openmarket.xyz/learn/core/terminal/market-stats |

### 1.9 Trade & Liquidations

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| P74 | Trades / Liquidations 容器 | 上下两区（上成交下强平；拖分隔条；两区分别显示隐藏） | 有 | 成交与强平（`panels/trades-liquidations/`）：分隔条可拖可用方向键，「显示」两段 / 成交 / 强平 | — | https://openmarket.xyz/learn/core/terminal/trade-and-liquidations |
| P75 | 6 列 | 行内容（方向箭头、交易所 Logo + Bull/Bear 角标、Price、Delta bps、Amount K/M、Time now/5s/2m） | 有 | 方向、交易所、价格、bps（<0.5 不写）、美元金额、多久以前；强平写多头 / 空头 | — | https://openmarket.xyz/learn/core/terminal/trade-and-liquidations |
| P76 | 行样式 | 着色与行高（买绿卖红整行；强平反转；透明度随金额；鲸鱼单更高） | 有 | 整行按方向、强平反转、四档底色、最高档行加高 | — | https://openmarket.xyz/learn/core/terminal/trade-and-liquidations |
| P77 | T&L Settings | 设置（一个聚合流最多 100 品种；成交 / 强平各四档默认阈值；可自定义；Multiplier） | 部分 | 四档阈值（默认值一致）、可改、倍数有；一个面板只看一个品种，没有多品种合成一条流（`spec.tsx` 注明 #131 先不做） | [#920] | https://openmarket.xyz/learn/core/terminal/trade-and-liquidations |
| P78 | Sound Alerts | 声音提醒（成交与强平分别开关，可调音量或静音） | 有 | 两段各一个提示音开关；音量与静音走全局（顶栏喇叭、菜单 › 设置 › 声音） | — | https://openmarket.xyz/learn/core/terminal/trade-and-liquidations |

---

## 2. Charting（图表）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| C01 | Symbol search | 品种搜索块（左上交易所/代码/类型；点击或打字即搜；悬停 quick search 带最近品种；范围加密、Polymarket、股票、宏观） | 部分 | 工具条品种块（交易所 + 代码）点开完整搜索、悬停快速搜索，图上打字预填（`SymbolBlock.tsx`、`ChartBody.tsx`）；快速搜索没有最近品种；行情有币安、OKX 加密与 A 股，股票 / 宏观 / Polymarket 没接 | [#874] | https://openmarket.xyz/learn/getting-started/reading-the-interface ；https://openmarket.xyz/learn/charting |
| C02 | Interval chips / dropdown | 周期切换（收藏小块；完整下拉记住收藏；数字键；最近用过的留在下拉） | 部分 | 收藏周期小块、分节的周期面板带收藏星（`TimeframePanel.tsx`）、Alt+1–0 切收藏；缺「最近用过」 | [#874] | https://openmarket.xyz/learn/getting-started/reading-the-interface ；https://openmarket.xyz/learn/getting-started/first-chart |
| C03 | 1-second candles | 秒级 K 线（1 秒；按方案仅 Plus） | 有 | 时间框架 S1：模拟行情与币安现货有秒线（`binance/endpoints.ts`；永续没有 1s，OKX 待核对）；不分级 | — | https://openmarket.xyz/blog/second-candlesticks-and-orderbook-heatmaps ；https://openmarket.xyz/learn/getting-started/plans-and-limits |
| C04 | Chart types（15 种） | 图表类型（candles…footprint、TPO 共 15；周期旁的类型选择器） | 部分 | 17 种（多 Order Flow、隐藏），工具条图型下拉（`shared.ts` CHART_TYPES，按 TradingView 分组、带收藏星与键提示）；spline 我们是折线不是平滑曲线；Footprint / TPO 细节见下 | [#874] | https://openmarket.xyz/learn/charting |
| C05 | Volume Footprint | 足迹图（作指标或图表类型；宽显示数字网格、窄折叠；左 bid 右 ask；POC 框；约 45 项设置 5 个标签） | 部分 | 图型 Footprint：宽写数、窄只留色块、再窄画蜡烛，左主动卖右主动买，POC 描框（`packages/chart/src/render/footprint.ts`）；不能作为指标加；设置约 20 项在一页 | [#834] | https://openmarket.xyz/learn/order-flow/footprint |
| C06 | Footprint：Display Mode | 足迹显示模式（Split、Delta、Total、Cluster、Imbalance Only、Ladder） | 部分 | 照 ATAS 分「内容 × 显示方式」：Bid × Ask（≈Split）、Delta、Volume（≈Total）、Bid/Ask Ladder（≈Ladder）等；没有 Cluster、Imbalance Only | [#834] | https://openmarket.xyz/learn/order-flow/footprint/settings-reference |
| C07 | Footprint：General 标签 | 常规设置（Exchanges；Unit；Hover Inspector；Stats Rows/Position/Labels；Ticks per bar 按周期记忆；Big trades only；Threshold unit；Cluster Cell Metric；Render Profile；Hide weekends） | 部分 | 有：每行几个最小价位（不按周期记忆）、第二足迹可画剖面（≈Render Profile）、统计行用「集群统计」指标；缺 Exchanges、Unit、Hover Inspector、Big trades only、阈值单位、Cell Metric；过滤周末只有入口（weekendFilter 未读） | [#834] | https://openmarket.xyz/learn/order-flow/footprint/settings-reference |
| C08 | Footprint：Profile 标签 | 剖面设置（Show Value；POC 粗细/描边/Naked Extension；VAH、VAL；VA 1–100%；价格轴标价；Unfinished Auctions；Liquidation Markers；Background；Total Profile） | 部分 | POC 描框、70% 价值区竖条有（比例固定）；未完成拍卖是单独指标；缺 Naked Extension、VAH/VAL 线、价格轴标价、强平标记、背景、总剖面 | [#834] | https://openmarket.xyz/learn/order-flow/footprint/settings-reference |
| C09 | Footprint：Imbalance 标签 | 失衡设置（Enabled；Threshold；Skip Zero；Ratio 默认 3；Stacked 默认 3；Color Text；Naked Extension；斜向比较） | 部分 | 失衡高亮、比例（默认 150%，照 ATAS）、最小量、最小差、忽略零值、加粗、斜向比较有（`spec.tsx` footprint/失衡）；堆叠失衡与延伸线在单独的「堆叠失衡」指标里，不在足迹设置 | [#834] | https://openmarket.xyz/learn/order-flow/footprint/settings-reference |
| C10 | Footprint：Color / Advanced 标签 | 颜色与高级（Buy/Sell 色、Gradient、POC/VAH/VAL 色、失衡色、Volume Color Scale；Show Decimals；Scale & Grading；Dynamic Candle Width；Auto Scale Bars） | 部分 | 九种配色方案、自动行高有；不能自定义各项颜色，缺小数开关、着色范围（单柱 / 会话 / 可见区） | [#898] | https://openmarket.xyz/learn/order-flow/footprint/settings-reference |
| C11 | Footprint playbook | 足迹用法（Absorption、Stacked imbalances、Exhaustion、Unfinished auctions、Delta divergence） | 部分 | 五种都能在图上标：堆叠失衡、衰竭、未完成拍卖、Delta 背离点与吸收标记（`packages/chart/src/studies/clusters.ts`、`delta.ts`）；没有用法指南；独立「吸收」指标有（按柱判，见 `studies/absorption.ts`） | [#898] | https://openmarket.xyz/learn/order-flow/footprint/playbook |
| C12 | Aggregated Volume Footprint | 聚合足迹（最多 14 家现货与永续交易所；剖面并排；颜色缩放） | 部分 | 接口有：逐笔走标准 `trades`（0044，任何源都能供，数据用户自接），单品种足迹已有（图型 Footprint，见 W22）。缺的一半是功能：没做：多品种逐笔合并的聚合足迹（最多 14 家现货与永续、剖面并排、颜色缩放）；图表一次只吃一个品种的成交，多交易所同屏怎么做还在 #1785 里定 | [#935] | https://openmarket.xyz/blog/agg-volume-footprint-launch ；https://openmarket.xyz/learn/indicators |
| C13 | Session profiles / multi-candle footprints | 足迹会话剖面（一键 US/UK/APAC；多根合成一个区间；与热力图叠加） | 部分 | 「按时段成交量分布」按 UTC 日 / 分钟到小时 / 周 / 月出剖面（`studies/volume-profile.ts`）；没有 US/UK/APAC 预设；不能与订单簿热力叠在图上 | [#830] | https://openmarket.xyz/blog/footprint-launch |
| C14 | TPO（Market Profile） | 市场轮廓（指标库搜 TPO；每会话一个字母剖面；约 80 项设置） | 部分 | 图型 TPO（不是指标）：每 UTC 日 / 周 / 月一个字母轮廓（`render/tpo.ts`）；设置 8 项 | [#867] | https://openmarket.xyz/learn/order-flow/tpo |
| C15 | TPO：General | 会话与尺寸（Daily/Weekly/Monthly；Trading Hour 预设；起止时间；时区；自定义会话；Block Size；Ticks per bar；间距；滚动合成；标签；Hover Inspector） | 部分 | 有日 / 周 / 月、开始小时（UTC）、块长（= 周期）、每行几个最小价位；缺交易时段预设、结束时间、ET 时区、自定义会话、间距、滚动合成、标签、Hover Inspector | [#928] | https://openmarket.xyz/learn/order-flow/tpo/settings-reference |
| C16 | TPO：Color | 配色与块样式（Color Scheme；4 色渐变；Blocks + Letters / Letters / Blocks；块着色方式；线型；首尾高亮；VA 外颜色；Opacity） | 部分 | 字母或色块二选一、价值区外淡化有；缺配色方案、自定义色、字母 + 色块、块着色方式、透明度等 | [#928] | https://openmarket.xyz/learn/order-flow/tpo/settings-reference |
| C17 | TPO：Profile 核心与前一会话 | 关键价位（POC；Value Area 默认 70；VAH/VAL；Fill VA；pPOC/pVAH/pVAL/pHi/pLo） | 部分 | POC 线、价值区（% 可改）亮暗有；缺 Naked Extension、价格轴标价、VAH/VAL 线、前一会话价位 | [#867] | https://openmarket.xyz/learn/order-flow/tpo/settings-reference |
| C18 | TPO：Structure markers | 结构标记（IBR 15–240 分钟；Poor Highs/Lows；Single Prints；Tails） | 部分 | 初始平衡竖线（按块数，不是分钟）；缺 Poor Highs/Lows、Single Prints、Tails | [#867] | https://openmarket.xyz/learn/order-flow/tpo/settings-reference |
| C19 | TPO：Annotations | 注释（POC/Volume Summary、统计框、强平标记、OTF、Range extension、Developing POC/VA、Day/Open type） | 没有 | 无 | [#867] | https://openmarket.xyz/learn/order-flow/tpo/settings-reference |
| C20 | TPO：Volume 标签 | 附带成交量剖面（Position；Total/Delta；颜色；阈值；Volume POC/VAH/VAL） | 部分 | TPO 本身不带；可另加「按时段成交量分布」指标（买卖 / 总量 / Delta、POC、价值区线、左右），但不与 TPO 联动 | [#928] | https://openmarket.xyz/learn/order-flow/tpo/settings-reference |
| C21 | TPO playbook | TPO 用法（VA rotation、80% rule、Breakout、Open location、Poor highs/lows、Single prints、IB extensions、Sessions） | 没有 | 无用法文档；所需结构标记多数没有（见 C18） | [#928] | https://openmarket.xyz/learn/order-flow/tpo/playbook |
| C22 | Aggregated Hybrid TPO | 跨交易所混合 TPO（时间、量、方向 delta 合到每个价位，聚合主要交易所） | 部分 | 接口有：逐笔走标准 `trades`（数据用户自接），单品种的 TPO 与混合 TPO 另见 C18 附近各行。缺的一半是功能：没做：跨品种合并的混合 TPO（时间、量、方向 delta 合到每个价位；同 C12，要先有多品种逐笔合并） | [#935] | https://openmarket.xyz/blog/tpo-and-agg-hybrid-tpo-launch |
| C23 | Orderbook heatmap（图上） | 订单簿热力图（顶栏按钮；1 秒刷新；HD/4K；Free/Plus 行数；也在指标库） | 部分 | 独立 Heatmap 面板（`panels/heatmap/`）：时间 × 价格挂单热力、成交气泡、15 套色板、2D/3D、打开时补 15 分钟；不能叠在 K 线图上（图表热力层只有入口，见 P09），没有 HD/4K 档 | [#838] | https://openmarket.xyz/blog/second-candlesticks-and-orderbook-heatmaps ；https://openmarket.xyz/blog/summer-2025-update ；https://openmarket.xyz/learn/getting-started/plans-and-limits ；https://openmarket.xyz/learn/order-flow |
| C24 | Hyperliquid Liquidation Heatmap / Hyperliquid TP/SL Heatmap | Hyperliquid 强平与止盈止损热力图（由链上持仓算） | 没有 | 没做：强平与止盈止损热力图（按价位的清算价与止盈止损分布）。有入口：图表热力层与目录「Hyperliquid 视图」未实装卡（`panels/catalog.ts`）。接口也没有：按地址的持仓与挂单分布没有标准数据集（`x-liquidation` 是已发生的强平，不是持仓分布；#1177 的数据源骨架未做） | [#638] | https://openmarket.xyz/blog/liquidation-heatmaps-for-hyperliquid ；https://openmarket.xyz/learn/indicators ；https://openmarket.xyz/learn/getting-started/plans-and-limits |
| C25 | VPVR / VRVP | 可视区成交量剖面（缩放平移即更新；买卖分开、Delta、POC、VA 70%） | 有 | 「可见范围成交量分布」（`volume-profile-visible`）：跟可见区重算，买卖 / 总量 / Delta / 笔数，POC、价值区与价值区线 | — | https://openmarket.xyz/blog/volume-profile-visible-range ；https://openmarket.xyz/learn/indicators |
| C26 | Indicators（入口与名额） | 指标库入口（顶栏 Indicators、`/`、Ctrl/Cmd+K 超级搜索；计数显示已用名额） | 有 | 工具条「指标」带图上指标数、`/`（`chart/spec.tsx`）、Ctrl/Cmd+K 命令搜索里直接搜指标名（`shell/QuickSearch.tsx`，#697）；不限名额 | — | https://openmarket.xyz/learn/indicators ；https://openmarket.xyz/learn/getting-started/reading-the-interface ；https://openmarket.xyz/download |
| C27 | Trending（类别） | 内置指标 1/8（Funding Rate、Open Interest、Liquidations、DVOL、Long Short Ratio、Volume Ratio） | 部分 | 有：Funding Rate、Open Interest、Liquidations 三个副图（`packages/chart/src/studies/derivatives.ts`，目录在 `panels/chart/indicators.ts`），经标准接口取数（`crypto.funding`、`crypto.openInterest`，`wire/crypto.ts`；强平走 `x-liquidation`），数据用户自接；持仓量与资金费率历史由服务端取，强平只从接入起累积（#1995）。没做：DVOL 副图（波动率指数；期权标准接口也没有，见 O01）、Long Short Ratio 副图（多空账户比没有标准数据集，#891 未做）、Volume Ratio 指标（口径待核对，OpenMarket 页只列名） | [#903] | https://openmarket.xyz/learn/indicators |
| C28 | Exchange Metrics（类别） | 内置指标 2/8（Binance / Bybit 储备、保险基金、借贷利率等 11 个） | 没有 | 没做：交易所指标副图（Binance / Bybit 储备、保险基金、借贷利率等 11 个）；接口也没有：交易所储备、保险基金、借贷利率没有标准数据集（`wire/crypto.ts` 只有行情、资金费率、持仓量三个） | [#935] | https://openmarket.xyz/learn/indicators |
| C29 | Options & Derivatives（类别） | 内置指标 3/8（订单簿热力、HL 强平 / TP-SL 热力、IV、溢价指数、资金费率、聚合资金费率） | 部分 | 有：资金费率副图（`studies/derivatives.ts`，标准 `crypto.funding`，数据用户自接）；订单簿热力有独立面板（`panels/heatmap/`，见 C23），图表热力层只有入口。没做：HL 强平 / TP-SL 热力（见 C24）、IV 副图（期权标准接口也没有，见 O01）、溢价指数副图（标准里没有指数价与溢价序列：`statistics` 只有 `X_MARK_PRICE`，币安 premiumIndex 只取了当前资金费率）；聚合资金费率：接口有（各所各自的 `crypto.funding`），功能没做（多所合并） | [#935] | https://openmarket.xyz/learn/indicators |
| C30 | Lending & Margin（类别） | 内置指标 4/8（Margin Rates、Bitfinex 系列 5 个） | 没有 | 没做：借贷与保证金利率指标（Margin Rates、Bitfinex 系列 5 个）；接口也没有：借贷与融资利率没有标准数据集 | [#935] | https://openmarket.xyz/learn/indicators |
| C31 | Market Analysis（类别） | 内置指标 5/8（CVD、Volume Delta、Buy Sell Volume Ratio、Volume Ratio、Skew、Turnover Ratio、OB Heatmap、DVOL） | 部分 | 有 CVD、Delta、主买主卖量（Bid Ask，不是比值）（`STUDIES`）；没有买卖量比、Volume Ratio、Turnover Ratio；Skew、DVOL 没接；热力见 C23 | [#859] | https://openmarket.xyz/learn/indicators |
| C32 | Institutional Metrics（类别） | 内置指标 6/8（CME OI、聚合 OI、ETF 溢价与持仓、mNAV、Ethena） | 没有 | 没做：机构与链上指标（CME 持仓量、ETF 溢价与持仓、mNAV、Ethena、聚合 OI）；接口也没有：CME 持仓量、ETF、mNAV、Ethena 没有标准数据集；聚合 OI 的接口有（各所各自的 `crypto.openInterest`），功能没做（多所合并） | [#173] | https://openmarket.xyz/learn/indicators |
| C33 | Volume Footprints（类别） | 内置指标 7/8（Volume Footprint、SVP、VRVP、三个聚合版；TPO） | 部分 | 足迹（图型）、按时段成交量分布（≈SVP）、可见范围成交量分布、TPO（图型）有；三个聚合版没接 | [#898] | https://openmarket.xyz/learn/indicators |
| C34 | Technical（类别） | 内置指标 8/8（16 个 RSI…Bar Statistics；wrun 写、源码可见；首页称 80+） | 部分 | 14 个有算法（RSI、BB、MACD、Volume、EMA、SMA、Ichimoku、Stochastic、CCI、MFI、OBV、ADL、ADX、PSAR）；Volume Bubbles、Bar Statistics 只有入口（`CATALOG_ONLY`）；源码不可见 | [#827] | https://openmarket.xyz/learn/indicators ；https://openmarket.xyz/ |
| C35 | Community scripts | 社区脚本（作者与使用次数；Public / Protected；Add、Fork、Build；重脚本占多名额） | 没有 | 有脚本（0036），没有社区；建议不做：没有注册表与账户，分享走导出文件（#963） | [#171] | https://openmarket.xyz/learn/indicators |
| C36 | Indicators 对话框标签 | 指标来源标签（Official `@om-core`、Community、Mine、Shared with you） | 部分 | 指标库有「内置 / 我的脚本」两个来源（`IndicatorDialog.tsx`）；「我的脚本」列出对话里存下的脚本，可加到图上、就地改名、删除（`MyScripts.tsx`，#714）；没有 Community、Shared with you | [#780] | https://openmarket.xyz/wrun/functions/publishing |
| C37 | Converted scripts | Pine 移植脚本（供学习 wrun） | 没有 | 建议不做：不做 Pine 前端（0036），学习用模板列表（#941） | [#171] | https://openmarket.xyz/learn/indicators |
| C38 | Suites | 指标套装（≤8 个连设置与交易所一键加载；10 个官方套装；作者可发布） | 部分 | 指标库「发现 › 常用组合」6 套，一键全部添加（默认参数）；A 股品种上另加「通达信常用」放在最前，要逐笔 / L2 的 4 套收起（`indicators.ts` PRESETS）；不带设置与交易所，不能自建或发布 | [#699] | https://openmarket.xyz/learn/indicators ；https://openmarket.xyz/blog/suites-launch |
| C39 | Favorites / recents / My Scripts | 收藏（随账号同步）、本设备最近 20 个、我的脚本（私有需 Plus） | 部分 | 收藏星、最近使用（存 20 个、显示 12 个）有，跨工作区与标签页同步但只在本机（`workspace/store.ts` prefs）；「我的脚本」有（存、改名、删，见 C36），没有私有 / 公开之分 | [#780] | https://openmarket.xyz/learn/indicators |
| C40 | 库导航 | 排序过滤搜索（kScore/Name/Recent；收藏/官方/社区/自己；缩写搜索 "rsi" "vrvp"；Shift+点加到所有图） | 部分 | 分类 chip、只看收藏、中英文名与 id 搜索（"rsi" 中，"vrvp" 不中）（`searchIndicators`）；没有排序方式、Shift+点加到所有图 | [#780] | https://openmarket.xyz/learn/indicators |
| C41 | 指标名额（slots） | 数据类指标名额（热力、足迹、社区脚本占名额；Free 3、Plus 10） | 不做 | 不限名额。用户 2026-10-26 定不做：开源无分级；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits ；https://openmarket.xyz/learn/indicators |
| C42 | Legend | 图例行（每系列一行；悬停实时值；齿轮设置、眼睛隐藏、叉号移除） | 有 | 主图例品种行 OHLC / 涨跌 / 量 + 比较品种 + 指标各一行，副图图例在副图左上；悬停出设置、显示 / 隐藏、移除（`ChartBody.tsx` Legend） | — | https://openmarket.xyz/learn/indicators ；https://openmarket.xyz/learn/getting-started/reading-the-interface |
| C43 | Drawing tools：Lines, Channels and Pitchforks（17） | 画线组 1/9（趋势线、射线、水平/垂直/十字线、平行线、回归、通道、各种叉子） | 有 | 绘图栏「线条 · 通道」17 个都能画（线条 9、通道 4、干草叉 4，`drawings.ts`）；样式设置（设置窗、编辑条）、按品种存进工作区、磁吸、Shift 约束角度都有 | — | https://openmarket.xyz/learn/charting/drawing-tools |
| C44 | Fibonacci and Gann（15） | 画线组 2/9（斐波那契 11 种、江恩 4 种） | 有 | 绘图栏「斐波那契」15 个都能画（斐波那契 11、江恩 4）；样式设置、按品种存进工作区、磁吸、Shift 约束都有 | — | https://openmarket.xyz/learn/charting/drawing-tools |
| C45 | Chart Patterns, Elliott Waves and Cycles（14） | 画线组 3/9（谐波形态、艾略特、周期线） | 有 | 绘图栏「形态 · 艾略特」14 个都能画（形态 6、艾略特 5、周期 3）；样式设置、按品种存进工作区、磁吸、Shift 约束都有 | — | https://openmarket.xyz/learn/charting/drawing-tools |
| C46 | Forecasting, Volume-Based and Ranges（12） | 画线组 4/9（多空仓位、预测、锚定 VWAP、FRVP、价格/日期区间、测量等） | 有 | 12 个都能画：多头 / 空头仓位、仓位预测、Ghost feed、K 线形态复制、扇区、锚定 VWAP、固定范围成交量分布、价格范围、日期范围、日期与价格范围，以及「测量」（绘图栏「测量与标尺」组，Shift+点击临时测量，#687）；绘图栏的「标尺」、区间轮廓与 TPO、动态 POC、CVD 相关性、ZigZag TPO 只有入口（`drawings.ts` 无 kind，我们多出的）；仓位工具的账户与风险见 C57（#833） | — | https://openmarket.xyz/learn/charting/drawing-tools |
| C47 | Freehand（3） | 画线组 5/9（Brush、Highlighter、Path） | 有 | 绘图栏「形状」组：画笔、荧光笔按住拖动画，路径逐点单击、双击结束（`drawings.ts`）；样式设置、存进工作区都有 | — | https://openmarket.xyz/learn/charting/drawing-tools |
| C48 | Shapes and Curves（9） | 画线组 6/9（矩形、旋转矩形、椭圆、圆、三角、折线、弧、曲线） | 有 | 矩形、旋转矩形、圆、椭圆、三角形、弧、曲线、双曲线、折线 9 个能画（折线逐点单击、双击结束，点回第一个顶点封闭）；路径归在 Freehand 一行；样式设置、存进工作区、磁吸、Shift 约束都有 | — | https://openmarket.xyz/learn/charting/drawing-tools |
| C49 | Arrows（17） | 画线组 7/9（箭头标记与风格化箭头） | 部分 | 17 个里 7 个能画：箭头、箭头标记、上 / 下 / 左 / 右箭头标记（「标记」组）、旗帜标记（「标签 · 高亮」组）；Momentum、Flow、Emphasis、Whisper、Subtle、Divergence、Journey、Fork、3 Paths、Burj 10 个风格化箭头没有 | [#690] | https://openmarket.xyz/learn/charting/drawing-tools |
| C50 | Text, Notes and Labels（10） | 画线组 8/9（文本、便签、标注、价格标签、图片等） | 部分 | 10 个里 9 个能画：文本、便签、标注气泡、价格标签、价格便签、路标、评论、图片（「文本」组与「标签 · 高亮」组）；锚定文本 = 文本在编辑条「更多 › 锚定到窗格」；锚定便签没有（锚定只对文字、图钉、表格）；我们多出图钉、表格 | [#689] | https://openmarket.xyz/learn/charting/drawing-tools |
| C51 | Emoji（2） | 画线组 9/9（Emoji 与 Icon 标签） | 有 | 「图标与表情」组：图标、表情、贴图三个工具，都画引擎的 font-icon，差在选字形的那一页（#1041） | — | https://openmarket.xyz/learn/charting/drawing-tools |
| C52 | 启用工具 / 锁定工具 | 选工具方式（组按钮、悬停展开、super search Ctrl/Cmd+K；双击锁定直到 Esc、右键或换工具） | 有 | 组按钮悬停展开、单击用上次的、双击常驻直到 Esc、Esc 取消（`ChartBody.tsx` GroupButton），每个工具一个自己的图标、组按钮显示当前工具的图标（#721），Ctrl/Cmd+K 命令搜索里打工具名直接拿起（`shell/QuickSearch.tsx`，#697） | — | https://openmarket.xyz/learn/charting/drawing-tools ；https://openmarket.xyz/learn/getting-started/reading-the-interface |
| C53 | 编辑操作 | 画线编辑（Shift 吸附角度；方向键微移；多选；Ctrl+拖复制；全部可撤销） | 部分 | Shift 约束角度（`interact/shift.ts`）、多选（#693）、Ctrl+拖动克隆（`interact/drag.ts`）、撤销重做（#696）都有；方向键微移没有 | [#691] | https://openmarket.xyz/learn/charting/drawing-tools |
| C54 | Magnet | 磁吸（off / weak / strong；Ctrl/Cmd 临时反转；跨图与刷新保持） | 部分 | 绘图栏磁吸三档菜单（设置 › 绘图「磁吸」，每张图各存一份、随工作区存档，刷新后保持，跨图不同步）：十字线、绘图落点和拖锚点吸到开高低收；弱的范围可调（「磁吸范围」，只管绘图）；Ctrl/Cmd 临时反转，Shift 临时关 | [#156] | https://openmarket.xyz/learn/charting/drawing-tools |
| C55 | Favorites strip | 常用工具条（浮层点星加入；可拖动；侧栏开关；满了滚动；右键隐藏） | 有 | 工具菜单点星加入，收藏条浮在图上、拖手拖动并记住位置、右键菜单隐藏、绘图栏开关（`FavoritesToolbar.tsx`）；满了滚动待核对；绘图栏本身改大小、横竖放见 #912 | — | https://openmarket.xyz/learn/charting/drawing-tools |
| C56 | Quick bar | 选中后的快捷条（颜色、线宽、线型、锁定、齿轮、删除；样式沿用） | 有 | 选中后出编辑条（`SelectedToolbar.tsx`）：颜色（含自定义色）、线宽、字号、线型、锁定、删除、齿轮开设置、更多菜单；拖手拖动并记住位置，多选时一起改；改样式记作这种工具的默认；「最近两个颜色」待核对 | — | https://openmarket.xyz/learn/charting/drawing-tools |
| C57 | Per-tool settings | 单工具设置（文字；Fibonacci 24 档；线样式；仓位工具账户与风险；重置） | 部分 | 设置窗（`DrawingSettingsDialog.tsx`）：输入、样式、文字、坐标、可见性页签，模板保存 / 套用 / 恢复默认；斐波那契 24 档待核对；仓位工具的账户与风险没有（#833） | [#833] | https://openmarket.xyz/learn/charting/drawing-tools |
| C58 | 画线保存 / 隐藏 / 全锁 | 持久化与侧栏开关（按品种自动保存；眼睛隐藏画线或指标；锁冻结全部画线） | 有 | 画图按品种存进工作区（`workspace/model.ts` withSymbolDrawings）；设置「隐藏绘图」「锁定全部绘图」与绘图栏开关都管用（`use-drawings.ts`）；画图同步（不同步 / 布局内 / 全局，#694）有；隐藏指标有 | — | https://openmarket.xyz/learn/charting/drawing-tools |
| C59 | 画线快捷键 | 画线热键（Alt+字母选工具；Shift+拖 Measure；删除、复制粘贴、撤销重做；Ctrl/Cmd+Alt+H 隐藏；方向键微移；可改键） | 部分 | Alt+H/J/C/F/W、Alt+Shift+R 选工具（Alt+T、Alt+V 让给了足迹内容）；Delete / Backspace 删除、Ctrl+C / V 复制粘贴、Ctrl+D 克隆、Ctrl+Z / Y 撤销重做、Ctrl+Alt+H 隐藏全部绘图和指标都有，Shift+点击临时测量有（#687），快捷键设置页可改键（`hotkeys/hotkey-table.ts`）；没有方向键微移 | [#687] | https://openmarket.xyz/learn/charting/drawing-tools |
| C60 | Dark / Light | 明暗模式（日月按钮、Profile、移动端 Appearance、super search；浅色需账号） | 没有 | 只有深色：设置 › 外观的两套主题 Console、Graphite 都是暗色（`styles/appearance.ts`），没有浅色 | [#875] | https://openmarket.xyz/learn/charting/themes-and-appearance |
| C61 | Color themes（8） | 配色主题（正文列 8 套：Volt、Percept、Seoul、Shanghai、Classic、Sourgum、Carbon、Quartz，页首写 6 套；按浏览器语言选起始；Shuffle colors 随机配色；改背景、K 线、指标色板、盘口色；实时重绘） | 部分 | 设置 › 外观有 2 套全局主题 Console、Graphite（`styles/appearance.ts`，改根节点 `data-theme`），不是 8 套，不按浏览器语言选；Heatmap 15 套色板、市场深度 2 个主题只作用于各自面板 | [#875] | https://openmarket.xyz/learn/charting/themes-and-appearance |
| C62 | Advanced Settings → Main → Style | 单图配色覆盖（右键 Settings 或图例齿轮；背景、K 线、量色、网格 4 种；重置） | 有 | 设置「样式」页：背景（纯色 / 渐变）、上涨 / 下跌实体边框影线、上涨 / 下跌成交量颜色、网格 4 种，每节「重置」；网格颜色与透明度在设置 › 画布；品种图例行悬停出齿轮，点开这张图的设置栏 | — | https://openmarket.xyz/learn/charting/themes-and-appearance |
| C63 | 保存位置 | 设置存哪里（明暗与主题存账号；单图覆盖存工作区；无保存按钮） | 部分 | 单图设置随工作区自动存在本机，无需保存；主题与涨跌色是个人偏好、所有工作区共用（`styles/appearance.ts`，只有 2 套主题，见 C61）；不跨设备（无账号同步） | [#874] | https://openmarket.xyz/learn/charting/themes-and-appearance |
| C64 | Hyperzoom | 平移缩放（改进的平移缩放；右键拖动平移） | 有 | 惯性拖动、缓动缩放、触控板与滚轮区分、右键拖动平移（右键单击仍弹菜单）（`packages/chart` 交互，e2e/chart-navigation.spec.ts） | — | https://openmarket.xyz/blog/qol-updates |
| C65 | Economic series on chart | 宏观数据上图（5,600+ 序列 / 40 家发布方） | 没有 | 没做：宏观序列上图（把一个序列数据集叠在图上的层）；接口也没有：序列的标准数据集（`wire/macro.ts` 现在只有 `macro.calendar`，是事件不是序列；收益率曲线这类非时间 x 的见 W87） | [#634] | https://openmarket.xyz/learn/getting-started/first-chart ；https://openmarket.xyz/ |
| C66 | News markers on chart | 新闻上图（News 的 On chart 设置） | 没有 | 没做：图上新闻标记层；接口也没有：新闻标准数据集 `news.items` 没定（见 P40） | [#636] | https://openmarket.xyz/learn/core/terminal/news-feed |
| C67 | Options indicators on chart | 期权指标上图（12 个，见 10） | 没有 | 没做：期权指标上图（12 个，见 O01–O13）；指标目录里没有期权类；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options |
| C68 | Hyperliquid address overlay | Hyperliquid 地址叠加（成交、强平、挂单、充提；仅 Plus） | 没有 | 没做：Hyperliquid 地址叠加图层（成交、强平、挂单、充提）。有入口：目录「Hyperliquid 视图」未实装卡（`panels/catalog.ts`）。接口也没有：按地址的成交、强平、挂单、充提没有标准数据集（#1177 的数据源骨架未做） | [#638] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| C69 | Top Callers / My List | 喊单追踪（图上追踪 X 账号喊单；仅 Plus） | 不做 | 用户 2026-10-25 定不做：开源项目不做喊单这类参照产品自己社区与账户生态的功能；目录里的「喊单」占位已删（#1005） | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| C70 | 历史回看 | 图表回看深度（Plus 更长；到头提示升级） | 有 | 往左翻页补历史（`attachDatafeed`）；不分级 | — | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| C71 | Convert a Pine script | Pine 转换（从模板起、用话描述、或转换 Pine 脚本写指标） | 没有 | 有脚本运行时（0036），编辑器见 P12；无 Pine 解析，建议不做：不做 Pine 前端（0036，见 S25）；移植脚本见 C37 | [#171] | https://openmarket.xyz/download |

---

## 3. Workspace（工作区、布局、同步、快捷键）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| W01 | Workspace / Layouts | 工作区（存品种与周期、图表网格、指标与设置、画线、停靠的小组件） | 有 | 工作区存分格布局、各面板品种、设置、指标图层、列与工具条，画图按品种存（`workspace/model.ts` withSymbolDrawings） | — | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| W02 | 自动保存 | 无保存按钮（约 1 秒后写入账号，跨刷新与设备；访客不保存） | 部分 | 每次改动立即写本机存储，跨刷新、多标签页同步（`workspace/store.ts`、`main.tsx` storage 事件）；不跨设备（无账号）；菜单里另有手动「保存」 | [#887] | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| W03 | Workspace URL | 每个工作区一个 URL（可在两个浏览器标签页分别打开） | 有 | `#/w/<id>` 路由，「新窗口」在新标签页打开（`shell/App.tsx`）；同一个工作区同一时刻只在一个窗口打开，另一个窗口显示「已在另一个窗口打开」（决策记录 0028，`shell/WorkspaceInUse.tsx`） | — | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| W04 | Layouts quick menu | 悬停快捷菜单（New layout、Publish、Recently used、星标；新标签页打开） | 部分 | 按 `.` 在标签栏「+」处弹出快捷菜单：新工作区、最近（最多 5 个）、收藏的工作区、工作区管理…（`shell/WorkspaceQuickMenu.tsx`，#726；键不用 Shift+T，那是图型空心蜡烛）；「+」菜单有新标签、新窗口；没有悬停弹出、发布 | [#726] | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| W05 | Recent tabs | 页脚最近工作区标签（点击切换；双击当前标签改名） | 有 | 工作区标签在顶栏：点击切换、⌘1–9、Ctrl+Tab、拖动排序；双击标签或右键「重命名标签」就地改名，Enter 确认、Esc 取消（#726）；最近的工作区在 `.` 快捷菜单里 | [#726] | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| W06 | Layouts manager（`Shift+T`） | 完整管理器（搜索、网格/列表、收藏；Open、Rename、Duplicate、Share、Export、Delete） | 部分 | 菜单 › 工作区 › 工作区管理：列表（名称、面板数、组、最近、状态），顶部按名称搜索，每行一颗收藏星、收藏的排前面（收藏存在工作区存档里，#726），导入、导出、添加、加载、保存；缺 Shift+T、网格视图、Share；改名、克隆、关闭在标签右键 | [#887] | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| W07 | Export / import | 导出导入（Export 下载 JSON，可导入备份） | 有 | 工作区管理「导出… / 导入…」JSON | — | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| W08 | 工作区数量 | 上限（Free 10，Plus 50） | 部分 | 上限 8 个（`MAX_WORKSPACES`），比 Free 还少；不分级 | [#887] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| W09 | Layout（多图） | 多图网格（Layout 按钮 4×4 点阵选形状；Monitor 网格最多 16 图；每图独立品种周期指标） | 有 | 拖动停靠最多 16 格，每张图独立品种、周期、指标；顶栏「布局」菜单一行一个图数，选 1–9 图的排法预设（`shell/LayoutMenu.tsx`，#706） | [#706] | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| W10 | Sync：Symbol / Interval / Crosshair / Time | 多图同步（Layout 下拉三个开关；Monitor 中品种独立、周期同步、十字线可选） | 有 | 联动组同步品种；「组内同步：周期」（`store.ts` sync.interval）、「组内同步：十字线」（`panels/chart/use-group-sync.ts`）、「组内同步：时间」（可见时间范围）都能用；另有板块、交易日两个通道（分析组件用）；画图同步已是单独的三档（见 C58），不再是组内开关；默认全关（参照新布局默认开十字线） | — | https://openmarket.xyz/learn/charting/workspaces-and-widgets ；https://openmarket.xyz/download |
| W11 | Watch view | 16 图监控视图（盯资金费率、持仓量或 CVD） | 部分 | 可手动分 16 格放图、加 CVD；没有一键监控视图；资金费率、持仓量历史没接 | [#887] | https://openmarket.xyz/ |
| W12 | Community layouts：Browse / Favorites / Layouts | 社区布局（搜索、Top/Newest/Name 排序、标签、网格/列表；Apply、收藏、分享链接） | 没有 | 无；要服务端与账户；导出 / 导入 JSON 可代替分享 | [#921] | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| W13 | 布局详情页 | 社区布局详情（逐窗格预览、指标、市场与周期、使用统计、作者） | 没有 | 无 | [#921] | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| W14 | Apply 模式 | 套用方式（Add to current chart / Open in new workspace / Replace） | 没有 | 无（导入 JSON 总是新开一个工作区） | [#887] | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| W15 | Publish current workspace | 发布布局（名称、描述、标签；公开/私有；缩略图；发布并复制链接） | 没有 | 无 | [#921] | https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| W16 | Layouts → Published | 管理已发布布局（更新、取消发布、批量；Free 10、Plus 50） | 没有 | 无 | [#921] | https://openmarket.xyz/learn/charting/workspaces-and-widgets ；https://openmarket.xyz/learn/getting-started/plans-and-limits |
| W17 | Super search（`Ctrl/Cmd+K`） | 命令面板（按名字找指标、画线、设置、图型、命令并直接启动） | 有 | 命令搜索（Ctrl/Cmd+K，`shell/QuickSearch.tsx`，#697）：一个框里查画图工具、指标、命令、周期、设置项、面板，回车就做，空框列最近；还没有按图型名搜 | — | https://openmarket.xyz/learn/charting ；https://openmarket.xyz/learn/getting-started/reading-the-interface |
| W18 | Keyboard shortcuts | 可编辑快捷键表（Profile 菜单；字母开品种搜索、数字切周期、画线 Alt+字母） | 有 | 设置里有快捷键页，可改键（`shell/HotkeySettingsPage.tsx`、`hotkeys/hotkey-table.ts`）；图上字母开搜索并预填、数字切收藏周期（Alt+1–0）、Alt 组合选画线工具都有（`ChartBody.tsx` onKeyDown） | — | https://openmarket.xyz/learn/charting |
| W19 | Footer | 页脚区（左下方案、社区链接、撤销 / 重做；右下 chat、时钟、连接健康度；新功能公告） | 部分 | 没有页脚；工作区标签在顶栏，连接在「菜单 › 连接」，本机服务状态在顶栏（`shell/LocalServiceStatus.tsx`）；撤销 / 重做在图表里（#1240）；没有时钟、聊天、公告 | [#749] | https://openmarket.xyz/learn/getting-started/reading-the-interface |
| W20 | 面板状态随工作区 | 面板开合与宽度（Watchlist、News 等按工作区保存） | 有 | 分格比例与面板随工作区存 | — | https://openmarket.xyz/learn/core/terminal/watchlist ；https://openmarket.xyz/learn/core/terminal/news-feed |
| W21 | Interface languages | 界面语言（6 种） | 部分 | 内置简体中文与英文两种（英文缺译回退中文，用户 2026-11-14 定先做中文，decisions.md），另可导入自己的翻译（`shell/TranslationsSettingsPage.tsx`） | [#382] | https://openmarket.xyz/ ；https://openmarket.xyz/learn/indicators |
| W22 | Tabs（Every layout, one tab away） | 标签页（双击改名；+ 菜单重开最近的布局；发布或发链接分享） | 部分 | 顶栏工作区标签：双击或右键「重命名标签」，「+」菜单新标签 / 新窗口，`.` 快捷菜单列最近的工作区（#726）；发布与分享见 W15 | [#726] | https://openmarket.xyz/download |

---

## 4. Alerts and notifications（告警与通知）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| A01 | Price alerts：创建 | 价格告警入口（右键价位或点铃铛；图上长按；点价格轴；Alerts Panel；自选行菜单；指标图例；拖告警线改价） | 部分 | 图上右键「在某价添加告警…」、Alt+A 现价、价格轴「+」菜单、自选行菜单、告警面板「新建」（`ChartBody.tsx`、`TradePlus.tsx`、`panels/alerts/`）；图上告警线能拖着改价、双击打开编辑窗（`panels/chart/alert-lines.ts`、`use-alert-lines.ts`）；没有铃铛按钮、长按；指标图例入口见 A07 | [#162] | https://openmarket.xyz/learn/charting ；https://openmarket.xyz/blog/price-alerts-launch ；https://openmarket.xyz/learn/faq/alerts/where-to-create-alerts |
| A02 | Price alerts：条件 | 触发设置（高于/低于；一次或重复；过期） | 有 | 比参照多：13 种条件（穿越、上穿、下穿、高于、低于、进入 / 离开通道、在通道内 / 外、上涨 / 下跌、上涨 % / 下跌 %）；触发「一次 / 每次 / 每分钟最多一次」；到期；备注（`shell/AlertDialog.tsx`、`packages/alerts/src/types.ts`） | — | https://openmarket.xyz/learn/charting |
| A03 | Delivery | 投递渠道（应用内弹窗、邮件、Webhook（Discord、Telegram 用预设）、浏览器通知；首页另列 Telegram；另有 Android 应用） | 部分 | 应用内弹窗 + 提示音（`shell/AlertToasts.tsx`）；浏览器系统通知（设置 › 告警里打开，只由判断的那个标签页发，`shell/alert-notify.ts`）；本机服务里写好了 Webhook 适配器（飞书、Discord、Telegram、通用 JSON 四种预设，超时 5 秒、重试 2 次，`packages/service/src/alerts/webhook.ts`），还没接到触发事件，也没有目的地的界面（#733 后几刀）；邮件要后端与账户 | [#733] | https://openmarket.xyz/blog/price-alerts-launch ；https://openmarket.xyz/learn/charting ；https://openmarket.xyz/ ；https://openmarket.xyz/learn/faq/alerts/alerts-on-phone-discord-telegram |
| A04 | 告警数量 | 生效价格告警上限（Free 5，Plus 50） | 有 | 同时生效最多 50 条（`kit/alerts.ts` MAX_ACTIVE_ALERTS），不分级 | — | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| A05 | Alerts panel / Alerts 标签 | 告警管理（集中管理、编辑、查看；终端 Alerts 标签） | 有 | 告警面板，见 P14 | — | https://openmarket.xyz/blog/price-alerts-launch ；https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| A06 | Watchlist Add alert… | 从自选建告警（行上铃铛与数量，触发时高亮） | 有 | 见 P35 | — | https://openmarket.xyz/learn/core/terminal/watchlist |
| A07 | Indicator alerts：入口 | 指标告警（图例铃铛、右键、侧栏 Alert on > Indicators；指标须先发布） | 没有 | 只有价格告警（全仓无指标告警）；脚本运行时有（0036），没有发布与告警入口 | [#743] | https://openmarket.xyz/wrun/functions/alerts ；https://openmarket.xyz/learn/faq/alerts/alerts-on-indicators-and-scripts |
| A08 | 输出条件 | 指标输出上的条件（穿越：上穿、下穿、高于、低于；通道：进入、离开、内、外；移动：上涨、下跌、上涨 %、下跌 %；只给数据的输出不能做条件） | 没有 | 三类条件已有，但只作用在价格上（`packages/alerts`，见 A02）；没有以指标输出为对象 | [#743] | https://openmarket.xyz/wrun/functions/alerts |
| A09 | 脚本声明信号 `alert()` | 脚本内声明告警（每指标 ≤64 个；message、description ≤200 字、title 1–120 字；`when` 由假变真触发） | 没有 | 有脚本（0036），没有声明告警 | [#964] | https://openmarket.xyz/wrun/functions/alerts |
| A10 | 消息占位符 | 告警文本模板（`{{symbol}}`、`{{exchange}}`、`{{interval}}`、OHLCV、`{{value}}`、`{{time}}`、`{{alert.name}}` 等；文本优先级；去掉 `@everyone`/`@here`） | 没有 | 只有自由文本备注（≤200 字）；Webhook 推送正文是固定的一句话，没有占位符 | [#701] | https://openmarket.xyz/wrun/functions/alerts |
| A11 | Fire 频率 | 触发频率（仅一次；每根最多一次；每根收线时最多一次；每次再满足；服务器每指标每秒最多查一次） | 没有 | 指标告警没有；价格告警有「一次 / 每次 / 每分钟最多一次」并逐笔判断，没有「按根」「按收线」 | [#701] | https://openmarket.xyz/wrun/functions/alerts |
| A12 | 指标告警的限制 | 运行条件（周期 1m 到 1d 共 7 档；最多 600 根；candles 流 ≤2,000 根；CME 只有价格告警；连续失败自动暂停） | 没有 | 无指标告警 | [#743] | https://openmarket.xyz/wrun/functions/alerts |
| A13 | Strategy alerts | 策略告警（下单、开平仓、持仓、权益） | 没有 | 无策略 | [#932] | https://openmarket.xyz/wrun/functions/alerts |
| A14 | Odds / script alerts | 赔率与脚本告警（价格、预测市场赔率、自定义脚本；可分享） | 没有 | 脚本告警见 #964；赔率还差预测市场数据 | [#964] | https://openmarket.xyz/ |
| A15 | Sound Alerts（T&L） | 成交强平声音提醒（见 P78） | 有 | 见 P78 | — | https://openmarket.xyz/learn/core/terminal/trade-and-liquidations |
| A16 | Notifications | 平台通知（重要更新经邮件或应用内通知） | 没有 | 无平台通知；邮件要后端与账户 | [#733] | https://openmarket.xyz/privacy |
| A17 | Saved destinations / Message presets | 推送目的地与消息预设（Webhook 是 HTTPS 端点；Discord、Telegram 预设；最多 10 个目的地、10 个消息预设；送不到在 History 标 Not delivered） | 没有 | 服务端有适配器（飞书、Discord、Telegram、通用 JSON 四种预设的请求体、发送、重试，`packages/service/src/alerts/webhook.ts`），但没有目的地的存取与界面、没有接到触发事件、没有送达状态；用户看不到、用不了，仍算没有 | [#733] | https://openmarket.xyz/learn/faq/alerts/alerts-on-phone-discord-telegram |

---

## 5. Trading（交易）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| T01 | Wallet Execution | 钱包直连交易（Hyperliquid 永续；自带钱包；交易密钥最长 180 天；2bps builder fee；地区限制） | 没有 | 没做：Hyperliquid 执行场所与钱包连接（交易密钥、builder fee）。通用接入接不了：执行网关只认内置场所（`Venue`、`VenueFactory`，`packages/execution/src/types.ts`；0056 扩展点表第 47 行，用户与扩展包都不能加）。已有的是 Execution Gateway（`packages/execution`）加回放、本地模拟盘（`docs/user/paper-trading.md`）、OKX 模拟盘（0048；`exchanges/okx/trade/venue.ts` 实盘账户暂未开放下单）、QMT 桥；图表右键的买卖两项在没有回放交易时置灰（`panels/chart/trade-menu.ts`） | [#935] | https://openmarket.xyz/terms |
| T02 | Brokerage Execution | 券商交易（terms 写目前未开放、未点名 Alpaca；FAQ：CME 期货经 Rithmic；含 paper 账户） | 没有 | 没做：美股与 CME 的券商下单场所（Alpaca 只接了行情，代码里没有下单路径；Rithmic 没接）。通用接入接不了：执行网关只认内置场所（`Venue`、`VenueFactory`，`packages/execution/src/types.ts`；0056 扩展点表第 47 行，用户与扩展包都不能加）。券商通道只有 A 股的 QMT 桥（`packages/service/src/exchanges/qmt/`、`docs/user/qmt-bridge.md`），只用假桥测过，实盘账号界面暂未开放；账户、仓位、订单面板已实装（`panels/accounts/`、`positions/`、`orders/`） | [#935] | https://openmarket.xyz/terms |
| T03 | 下单确认 | 每单发出前确认（terms 写每单确认；FAQ 写默认直发，设置里可开） | 部分 | 下单面板与盘口梯发单前确认（`panels/kit/ConfirmOrder.tsx`，「一键交易」开关控制弹不弹），对回放账户与 OKX 模拟盘账户；实盘账户网关一律拒（0048 第 8 条）；参照两处写法互相矛盾，我们照哪一种没有记决定 | [#935] | https://openmarket.xyz/terms |
| T04 | 钱包订单、成交、持仓 | 已连钱包的 orders、fills、positions；可关注公开地址 | 部分 | 订单、仓位面板有（`panels/orders/`、`panels/positions/`），读回放账户、OKX 模拟盘账户与台账；没做：Hyperliquid 钱包账户通道（订单、成交、持仓）与「关注公开地址」（只读）；账户通道随执行场所走，只对内置场所开放（0010；0056 扩展点表第 47 行：用户与扩展包都不能加场所） | [#935] | https://openmarket.xyz/privacy |
| T05 | 券商余额与持仓 | 连接期间显示余额与持仓 | 部分 | 账户、仓位面板有（`panels/accounts/`、`panels/positions/`），读回放账户、OKX 模拟盘账户（`exchanges/okx/account/`）与 QMT 桥账户的余额与持仓，经网关写台账；没有美股与 CME 券商账户；QMT 只用假桥测过 | [#935] | https://openmarket.xyz/privacy |
| T06 | Linked Polymarket markets and positions | 预测市场持仓关联 | 没有 | 没做：预测市场持仓关联（Polymarket 合约与持仓的视图）；接口也没有：预测市场没有标准数据集，也没有账户通道 | [#172] | https://openmarket.xyz/privacy |
| T07 | Hyperliquid address overlay | 地址成交叠加（见 C68，Plus） | 没有 | 没做：地址成交叠加（同 C68）；接口也没有：按地址的成交没有标准数据集 | [#638] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| T08 | Long Position / Short Position | 仓位风险工具（画线里的多空仓位：入场、目标、止损，按账户规模与风险算盈亏比；设置里改账户规模与风险） | 有 | 绘图栏「多头仓位」「空头仓位」能画、选中、拖锚点或整体移动、Delete 删；设置窗「输入」页有账户规模、手数、风险（% 或货币）、杠杆、止盈止损档、数量精度（`panels/chart/drawing-settings/InputsTab.tsx`），数量读数照 TradingView 的风险模型（`packages/chart/src/drawings/kinds/position.ts`）；按代码判断，没在浏览器里逐项跑过 | [#833] | https://openmarket.xyz/learn/charting/drawing-tools |
| T09 | 回测模拟成交 | 策略回测的成交模型（见 S15–S18，不是实盘） | 没有 | 有入口：目录「回测」仍未实装（`panels/registry.ts` 没有对应面板） | [#637] | https://openmarket.xyz/wrun/strategies/overview |
| T10 | Trade panel（Market / Limit / Pro） | 下单面板（市价、限价；美元或币数量；可选止盈止损；按 T 打开；reduce-only、post-only、GTC / IOC、Pro 标签现在两页都没写，待核对） | 部分 | 目录「下单面板」（`panels/order-ticket/`）：限价、市价、计划委托（止损、止损限价），开仓 | 平仓（平仓只减仓），数量单位含名义价值与保证金，随单止盈止损（`ExitFields.tsx`），有效期（GTC、IOC、FOK、post_only），超门槛确认与每边估算；账户是回放账户或 OKX 模拟盘账户（经 Execution Gateway；现货模式账户下不了合约单会先写原因）；没有 Pro 标签；实盘账户与别的交易所等后端 | [#935] | https://openmarket.xyz/download ；https://openmarket.xyz/learn/faq/trading-brokers/trade-or-connect-a-broker |
| T11 | Account tabs | 账户标签（Balances、Positions、Open orders、Algos、Trade history、Order history、Portfolio；download 页现在没有写，待核对） | 部分 | 目录「表格」有账户、仓位、订单、交易、交易日志等面板（`panels/accounts/`、`positions/`、`orders/`、`trades/`、`journal/`），交易日志里有委托页与成交页；读回放账户、OKX 模拟盘账户与台账，不是一条标签条；没有算法单、组合；真实账户等后端 | [#935] | https://openmarket.xyz/download |
| T12 | Positions on chart | 图上持仓与挂单（入场价、数量、盈亏一直在图上） | 部分 | 回放交易时图上画委托线与持仓线，可拖动、改止盈止损（`panels/chart/order-layer/trade-lines.ts`、`TradeOverlay.tsx`）；图上交易只认回放账户（`use-trade-scope.ts`），OKX 模拟盘账户的单与仓不画在图上；真实账户等后端 | [#935] | https://openmarket.xyz/download |

（download 页写了下单面板、账户标签与图上持仓（T10–T12）；订单类型、图上拖单、止盈止损编辑等细节文档里仍没有，见文末「未证实」U03。）

---

## 6. Data（数据与 API）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| D01 | 市场覆盖（首页口径） | 覆盖范围（加密 29 场所 4,000+；美股 5,500+；CME；期权 7 场所；外汇 1,200+；预测市场；经济 5,600+；合计 16,000+） | 部分 | 真实行情已有：币安现货与 U 本位永续（`packages/service/src/exchanges/binance/`）、OKX（`exchanges/okx/`）、A 股公开数据（`exchanges/ashare/`）、QMT 桥，另有模拟市场；没有美股行情（Nasdaq 连接器只有经济日历）、CME、期权、外汇、预测市场 | [#173] | https://openmarket.xyz/ |
| D02 | New launches（Solana memecoins） | 新币（从第一笔成交开始绘图） | 没有 | 没做：Solana 新币行情接入。通用接入接不了：用户不能登记自己的行情适配器（`DataSource` 只有内置的七个目录，0056 扩展点表第 27 行），按配置接的数据源只能映射 A 股标准数据集、K 线与实时报价还不能按配置接（`docs/user/custom-data-sources.md`「限制」）；要做的是用户可接的行情源（K 线、逐笔走标准 `ohlcv-*`、`trades`） | [#173] | https://openmarket.xyz/ |
| D03 | 文档口径的场所数 | 场所数（20+；API 页 11 个 Logo） | 部分 | 接了数据的场所：币安（现货与永续）、OKX；目录里另列 Hyperliquid、Coinbase、Bybit、Deribit、Gate、Bitfinex、BitMEX、Bitstamp、Upbit、CME 等，未接数据 | [#173] | https://openmarket.xyz/learn/getting-started/introduction ；https://openmarket.xyz/api |
| D04 | Exchange enums（27） | API 交易所枚举（衍生品、现货、预测市场） | 部分 | 同 D03：币安、OKX 已接数据；现货 / 永续 / 期货 / 期权产品类型已建模（`PRODUCTS`） | [#173] | https://openmarket.xyz/docs/exchanges |
| D05 | 美股数据 | 股票（实时美股；股票外汇在 wrun 只读 K 线） | 部分 | 美股 L1 行情已有：Alpaca 连接器（`packages/service/src/exchanges/alpaca/`，K 线历史与实时、逐笔、买一卖一、自选行情、盘前盘后时段；要用户自己在「连接」里配密钥，免费 IEX 源只覆盖约 2.5% 的成交量，全市场 SIP 要 Alpaca 订阅）；缺的一半：复权的标准接口只有 A 股的 `cn-adjust-factor`、`cn-corporate-action`，美股拆股与分红没有对应记录，复权开关做不出来（Alpaca 能力声明 `adjust: false`，`exchanges/alpaca/bars.ts` 注释）。盘口深度与股票外汇 K 线不是我们的缺口：标准里有 `mbp-10`、`x-book-delta` 与 `ohlcv-*`（`x_asset_class` 含 `forex`），Alpaca 股票流没有 L2 是上游的事，用户自接的源可供 | [#1995] | https://openmarket.xyz/blog/us-equity-market-launch ；https://openmarket.xyz/wrun/core-concepts/what-you-can-read |
| D06 | CME 数据 | CME 期货（默认延迟 10 分钟；数据条款；只跑官方指标、只有价格告警） | 没有 | 没做：CME 行情接入。通用接入接不了：用户不能登记自己的行情适配器（`DataSource` 只有内置的七个目录，0056 扩展点表第 27 行），按配置接的数据源只能映射 A 股标准数据集、K 线与实时报价还不能按配置接（`docs/user/custom-data-sources.md`「限制」）。延迟标识的机制有（见 P39，标准 `x_delay_seconds`）；数据条款与「只跑官方指标、只有价格告警」是参照产品对它自家数据的限制，数据用户自接，不判 | [#173] | https://openmarket.xyz/learn/core/terminal/watchlist ；https://openmarket.xyz/wrun/core-concepts/what-you-can-read ；https://openmarket.xyz/wrun/functions/alerts |
| D07 | 订单簿深度 | 盘口与热力图数据（HD/4K；脚本每侧 500 档；API 4K 1,000 价位每分钟） | 部分 | 币安、OKX 有真实实时 L2（币安取 1000 档快照加差量），模拟市场另有历史快照；市场深度、Heatmap、订单簿 Delta、流动性统计都在用；币安不提供订单簿历史；没有 HD/4K 档与脚本读取 | [#173] | https://openmarket.xyz/wrun/core-concepts/what-you-can-read ；https://openmarket.xyz/api |
| D08 | Liquidations / OI / Funding / Long-short | 衍生品数据（永续强平、持仓量、资金费率、多空比） | 部分 | 币安与 OKX 永续的持仓量、资金费率历史有（数据集 `crypto.openInterest`、`crypto.funding`，图上副图、盘口梯显示当前费率与结算倒计时）；强平币安与 OKX 都只收实时、从接入起累积（OKX 强平历史的 REST 待核对）；多空比没有 | [#891] | https://openmarket.xyz/wrun/core-concepts/what-you-can-read |
| D09 | Volume by trade size | 按单笔规模分桶成交（7 档，仅加密） | 没有 | 可用现有逐笔算，未做 | [#929] | https://openmarket.xyz/wrun/core-concepts/what-you-can-read |
| D10 | 期权与波动率数据 | 期权（IV 与 skew、DVOL、期权 OI 与成交、期权链 greeks、波动率曲面与链统计；Deribit 的 BTC、ETH，另有美股 OPRA 与 CME 期权） | 没有 | 没做：期权与波动率视图和指标（IV 与 skew、DVOL、期权 OI 与成交、期权链 greeks、波动率曲面，见 O01–O14）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/core-concepts/what-you-can-read ；https://openmarket.xyz/learn/options/concepts |
| D11 | 场外数据 | 非交易所数据（ETF、Ethena、Bitfinex 融资、代币市值、FRED、Binance 储备、Polymarket） | 没有 | 没做：ETF、Ethena、Bitfinex 融资、代币市值、FRED、Binance 储备、Polymarket 这些序列的标准数据集定义，图表与脚本读不到；运行器能以带包前缀的非标准数据集把这些表交进分析工具（`packages/service/src/runners/table.ts`，0054）；Nasdaq 经济日历（`exchanges/nasdaq/`）是事件，不是这些序列 | [#173] | https://openmarket.xyz/wrun/core-concepts/what-you-can-read |
| D12 | Pyth 数据接入 | 传统市场数据源（2025-07 接入 Pyth） | 没有 | 没做：Pyth 传统市场行情接入。通用接入接不了：用户不能登记自己的行情适配器（`DataSource` 只有内置的七个目录，0056 扩展点表第 27 行），按配置接的数据源只能映射 A 股标准数据集、K 线与实时报价还不能按配置接（`docs/user/custom-data-sources.md`「限制」） | [#173] | https://openmarket.xyz/blog （文章标题 "Pyth Data Integration…"，正文未读） |
| D13 | Data API：`GET /v1/points` | 统一查询端点（主机 api.openmarket.xyz、type 共 13 种、`X-OpenMarket-Key` 头、series 数组） | 不做 | 不对外提供数据 API；前端只消费 `Datafeed` 接口（`packages/chart/src/data/datafeed.ts`）。用户 2026-10-26 定不做：对外数据 API 属后端服务；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/docs/introduction ；https://openmarket.xyz/docs/releases/changelog |
| D14 | REST 数据类型 | REST 端点（K 线、OI、资金费率、强平、成交量分布、TPO、热力、HL 热力、BTC.D、IV、Skew、Polymarket、元数据） | 不做 | 同上。用户 2026-10-26 定不做：归后端；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/docs/introduction ；https://openmarket.xyz/docs/releases/overview |
| D15 | Intervals 枚举 | API 周期（MINUTE…WEEK；Category SPOT、PERPETUAL） | 没有 | 同上；前端周期见 C02 | [#451] | https://openmarket.xyz/docs/exchanges |
| D16 | WebSocket API | 实时流（book / nonbook；新加坡与欧洲；JSON-RPC；各频道） | 不做 | 同上。用户 2026-10-26 定不做：归后端；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/docs/releases/changelog ；https://openmarket.xyz/docs/releases/overview |
| D17 | Polymarket analytics | 预测市场分析 API（发现、OHLCV、盘口、流、盈亏、钱包、排行榜） | 不做 | 无预测市场。用户 2026-10-26 定不做：归后端；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/api ；https://openmarket.xyz/docs/rate-limits |
| D18 | API plans | API 方案（Free 0、Basic 99、Standard 199、Advanced 599 美元每月；Enterprise 洽谈；限额、历史 7 天到 1 年） | 不做 | 用户 2026-10-26 定不做：开源无分级，且数据 API 不在前端；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/docs/rate-limits ；https://openmarket.xyz/api |
| D19 | API 门槛 | 端点分级（Advanced 专属：多交易所聚合、强平热力图、BTC.D、IV、Skew；ADV 标记） | 不做 | 用户 2026-10-26 定不做：同 D18；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/docs/rate-limits ；https://openmarket.xyz/docs/releases/overview |
| D20 | API keys | 密钥（所有方案都含；生成、管理、吊销） | 没有 | 无对外 API | [#451] | https://openmarket.xyz/learn/getting-started/faq/is-there-an-api-key |
| D21 | Sandbox / Quick Examples | 在线试用（`/api#quick-examples`） | 没有 | 无；Agent 接口有文档示例（`docs/user/agent-interface.md`） | [#451] | https://openmarket.xyz/docs |
| D22 | Release notes | API 版本（v1.0.0、v1.0.1） | 没有 | 无对外 API；产品有 `CHANGELOG.md` | [#451] | https://openmarket.xyz/docs/releases/changelog |

---

## 7. Pricing tiers / plan gating（方案与功能门槛）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| $01 | Free / OpenMarket Plus | 两档方案（同一份数据；Plus 月付或年付） | 不做 | 用户 2026-10-26 定不做：开源无分级；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $02 | Workspaces | 工作区（Free 10 / Plus 50） | 不做 | 用户 2026-10-26 定不做：开源无分级（我们一律 8 个，见 W08）；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $03 | Indicator slots | 数据类指标名额（Free 3 / Plus 每图 10；经典不占） | 不做 | 用户 2026-10-26 定不做：开源无分级（我们不限）；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $04 | Private Indicators | 私有指标（Free 100 / Plus 500） | 不做 | 指标脚本运行时已有（0036，`src/analysis/script/`），经 Agent 会话「加到图上」，目录「脚本编辑器」未实装；用户 2026-10-26 定不做：开源无分级；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $05 | Charts per multichart layout | 多图数（两档都是 16；超过标准布局的网格更轻） | 不做 | 用户 2026-10-26 定不做：开源无分级（我们最多 16 格）；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits ；https://openmarket.xyz/learn/charting/workspaces-and-widgets |
| $06 | Active price alerts | 生效告警（价格告警 Free 200 / Plus 500；指标告警 Free 5 / Plus 50） | 不做 | 用户 2026-10-26 定不做：开源无分级（我们一律 50 条价格告警，见 A04）；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $07 | Widgets per layout | 小组件（Free 3 / Plus 10） | 不做 | 用户 2026-10-26 定不做：开源无分级（见 P05）；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $08 | Watchlists | 自选（两档都是 50 列表 × 250 品种） | 有 | 上限一致（见 P17），本来就不分档 | — | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $09 | Published layouts | 发布布局（Free 10 / Plus 50） | 不做 | 无发布功能（见 W15）；用户 2026-10-26 定不做：开源无分级；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $10 | Heatmap resolution | 热力图分辨率（两档都有 HD 与 4K；Free 4K 行数同 HD） | 不做 | Heatmap 面板没有分辨率档（见 C23）；用户 2026-10-26 定不做：开源无分级；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $11 | Orderbook depth | 盘口深度（聚合盘口与 HL 强平、TP/SL 图：Free 缩减 / Plus 全量） | 不做 | 用户 2026-10-26 定不做：开源无分级；聚合与 HL 热力本身没接；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $12 | 1-second candle interval | 1 秒周期（仅 Plus） | 有 | S1 周期人人可用（见 C03） | — | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $13 | Top Callers, My List | 喊单追踪（仅 Plus） | 不做 | 见 C69 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $14 | Hyperliquid address overlay | 地址叠加（仅 Plus） | 没有 | 没做：Hyperliquid 地址叠加（同 C68） | [#172] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $15 | Chart lookback | 历史长度（Plus 更长，到头提示升级） | 有 | 往左翻页补历史，没有方案上限（见 C70） | — | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $16 | 计费规则 | 升降级（升级立即生效；降级到周期末；无锁定） | 不做 | 用户 2026-10-26 定不做：开源无计费；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| $17 | 账号门槛 | 免登录与登录差异（访客不存工作区；浅色要账号；编辑器要验证邮箱；注册解锁保存等） | 不做 | 无账号，所有功能免登录、工作区存本机。用户 2026-10-26 定不做：开源本地优先；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/charting/workspaces-and-widgets ；https://openmarket.xyz/learn/charting/themes-and-appearance ；https://openmarket.xyz/wrun/getting-started/the-editor ；https://openmarket.xyz/learn/getting-started/how-to-sign-up |
| $18 | Brokerage Execution | 券商交易属订阅功能 | 不做 | 用户 2026-10-26 定不做：开源无分级；交易本身没接（见 T02）；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/terms |
| $19 | CME real-time add-on | CME 实时附加包（不买延迟 10 分钟） | 不做 | 用户 2026-10-26 定不做：开源无分级；CME 数据没接；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/core/terminal/watchlist |
| $20 | Referral tiers | 推荐（推荐链接与码；合作方分成；Tier 1–5 解锁 kScreener 与 1 秒、4K 现在页面没写，待核对） | 不做 | 用户 2026-10-26 定不做：开源无分级；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/referrals/overview |
| $21 | Data API 方案 | 独立订阅（见 D18、D19） | 不做 | 用户 2026-10-26 定不做：同 D18；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/docs/rate-limits |

---

## 8. Other（AI、社交、社区、移动端、账号）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| X01 | Kata | AI 助手（按自然语言写指标并加到图上） | 部分 | 没有内置 AI；目录「OpenAlice › 会话」（`panels/alice-session/`）能跟连上的 OpenAlice Agent 对话，Agent 在回复里交指标脚本，人点「加到图上」（0036、0038）；Agent 与模型要用户自己装 | [#181] | https://openmarket.xyz/ |
| X02 | Bring your own AI | 外部 AI 代理操作图表（在 Claude、ChatGPT、Cursor 等粘一句话、登录一次；切品种、加指标、画线） | 部分 | 「连接你的 Agent」弹窗给一句可复制的话（`shell/AgentInvite.tsx`），Agent 读 `public/llms.txt` 后在页面里 `window.katana.connect`（`src/agent/bridge.ts`、`docs/user/agent-interface.md`）：读状态、加面板、换品种、加指标、改设置、改自选与告警，六类权限各设允许 / 询问 / 拒绝，带操作日志；能拿起绘图工具，没有落点画线；Agent 要能在页面里跑脚本（浏览器扩展、Playwright），本机服务的 MCP（0038、#451）还没有，没有「登录一次」的外部连接器 | [#797] | https://openmarket.xyz/ |
| X03 | Ask（意图搜索） | 自然语言搜索（按意图搜市场、指标、工具） | 没有 | 有全局快速搜索（`shell/QuickSearch.tsx`：面板、绘图工具、指标、设置等的关键词匹配），没有按意图搜 | [#697] | https://openmarket.xyz/ |
| X04 | Ask AI / Copy for LLM / llms.txt | 文档 AI 与给 LLM 的上下文（Ask AI、Copy for LLM、llms.txt；View as Markdown 两页都没写，待核对） | 部分 | 应用自带 `public/llms.txt`（Agent 连接说明）与 `docs/user/agent-interface.md`；没有 Ask AI、Copy for LLM | [#918] | https://openmarket.xyz/wrun/getting-started/write-with-ai ；https://openmarket.xyz/wrun/getting-started/the-editor |
| X05 | In-app chat / clans | 聊天与群组（V3） | 不做 | 无。用户 2026-10-26 定不做：要账户与服务端（同 P15）；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/blog/v3-launch |
| X06 | Top Callers / My List | 喊单追踪（见 C69） | 不做 | 见 C69 | [#171] | https://openmarket.xyz/learn/getting-started/plans-and-limits |
| X07 | Hub | 社区中心（网站，不在图表应用内；Overview + kScript Hub） | 不做 | 无。用户 2026-10-26 定不做：社区站点不在应用范围；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/core/hub/overview |
| X08 | kScript Hub | 社区脚本库（现在 Hub 页：社区用 wrun 写的指标，从图表顶栏 Indicators 浏览添加；kScript Hub 页已写明被 wrun 取代） | 不做 | 用户 2026-11-14 定不做 | [#171] | https://openmarket.xyz/learn/core/hub/k-script-hub |
| X09 | Academy | 学院（订单簿、足迹、TPO、价格行为等模块；阅读时长；投稿；点赞分享） | 没有 | 有入口：菜单 › 帮助 › 训练场（demo，#395）；学院本身没有 | [#918] | https://openmarket.xyz/learn/core/academy |
| X10 | Referrals | 推荐（推荐链接与码、合作方分成；Referral Badge、等级与进度现在页面没写，待核对） | 不做 | 用户 2026-10-26 定不做：开源无分级；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/referrals/overview |
| X11 | Leaderboards | 排行榜（analytics leaderboards；Polymarket 排行） | 不做 | 用户 2026-10-26 定不做：要账户与服务端；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/privacy ；https://openmarket.xyz/api |
| X12 | Mobile | 移动端（无原生 App；手机浏览器自适应；看图、指标、工作区；Appearance 与设置抽屉） | 没有 | 只有零星窄屏样式（`styles/shell.css`、`styles/panel.css` 几条 @media），没有手机布局 | [#914] | https://openmarket.xyz/learn/getting-started/faq/is-there-a-mobile-app ；https://openmarket.xyz/learn/charting/themes-and-appearance |
| X13 | Enable Hardware Acceleration | 硬件加速要求（GPU、WebGL/WebGL2；Chrome/Edge/Firefox 排障） | 部分 | Heatmap 用 WebGL2，不支持时面板写明原因（`panels/heatmap/HeatmapBody.tsx`）；没有排障指引 | [#917] | https://openmarket.xyz/learn/getting-started/faq/hardware-acceleration-stuck |
| X14 | Sign Up | 注册（邮箱 + 用户名 + 密码、Google、X） | 不做 | 无账号。用户 2026-10-26 定不做：开源本地优先；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/learn/getting-started/how-to-sign-up |
| X15 | Connect X account | 关联 X 账号 | 不做 | 用户 2026-10-26 定不做：无账号体系；用户 2026-10-26 定不做 | [#171] | https://openmarket.xyz/privacy |
| X16 | Status / Discord / Feedback | 支持渠道（状态页、Discord；页面现在没有反馈站链接） | 部分 | GitHub Issues 与安全通告（README、CONTRIBUTING、SECURITY）；没有状态页、Discord、反馈站 | [#918] | https://openmarket.xyz/learn ；https://openmarket.xyz/docs |
| X17 | wrun Sharing（社区分发） | 指标分发给社群（谁能用、邀请、Access keys、Stripe / Patreon / Telegram 付费配方、Discord / Whop） | 不做 | 用户 2026-11-14 定不做；分享走导出文件（#963） | [#171] | https://openmarket.xyz/wrun/llms.txt |
| X18 | Voice control | 语音控制（按住 ⌥ Space 说话，松手执行；页面只有这一句） | 没有 | 无语音输入（全仓无 SpeechRecognition） | [#170] | https://openmarket.xyz/download |
| X19 | Agent 设告警 | 对话里让 Agent 设告警（例句「1h 收在 84,500 上方时提醒我」，Agent 显示 Watching BTC） | 部分 | 外部 Agent 经 `window.katana`（`src/agent/bridge.ts`）能建价格告警（见 X02），OpenAlice 会话面板（`panels/alice-session/`）能对话；告警条件有 13 种（A02）但没有「按周期收盘」；没有 Agent 盯着品种并回报 | [#797] | https://openmarket.xyz/download |
| X20 | Pulse（New pairs / Final stretch / Migrated） | Solana 新币追踪（从第一笔成交到迁移；Dev、top 10、snipers、bundlers、insiders；三个泳道实时更新；Autopilot 按规则自动操作） | 没有 | 没做：Pulse 三个泳道的面板（New pairs / Final stretch / Migrated，Dev、top 10、snipers、bundlers、insiders 字段）、Solana 链上 DEX 行情接入（同 D02）。Autopilot 会自动下单，要走 Execution Gateway 与交易锁，做之前先定（执行网关只认内置场所（`Venue`、`VenueFactory`，`packages/execution/src/types.ts`；0056 扩展点表第 47 行，用户与扩展包都不能加）） | [#173] | https://openmarket.xyz/download |

---

## 9. Scripting：wrun（编辑器、语言、函数库、数据、设置、图上输出、告警、策略、发布）

2026-10-24 重写：逐页读了 wrun 文档原文（https://openmarket.xyz/wrun/llms.txt 列的 178 页）与 107 张截图（存在项目文件 `katana-reorg/parity-screens/ref/wrun/`），从「一个功能一行」细到「一个 API、参数或交互一行」。
我们这边的脚本运行时已经有了（决策记录 0036：AssemblyScript 编译成 WASM、逐根 `onBar`、声明是一份 JSON；Agent 在对话里交脚本、「我的脚本」能存能加）；
怎么在它上面补齐 wrun 写在规格 [#938] 里，缺口拆成 #939–#967。第 11 节是 wrun 示例库的逐个对照，不重复。

- 实现方式与 wrun 不同、但用户能做同样的事的，记「有」并写差别（例：wrun 把 `param`、`output` 写在源码里，我们写在声明 JSON 里，按序号读写，#938 定了不改）。
- 回测撮合在浏览器里跑的那一套记「不做」：产品稿定了不建回测引擎，回测显示现成引擎的结果（`docs/product/README.md`「不建量化引擎」），显示部分归 [#637]。
- 发布到注册表、社群分发、云端运行归 [#171]（建议不做：本机单人产品，分享走导出文件 [#963]，告警在本机服务跑 [#728]）。

### 9.1 编辑器

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| S01 | Editor（打开） | 编辑器入口（图表工具条 Editor、Panels 菜单、指标窗的 Build） | 没有 | 有入口：目录「脚本编辑器」、指标库「构建」，都打开未实装卡 | [#939] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S02 | Explorer | 文件区（左栏列自己的脚本；已发布的带包图标） | 部分 | 「我的脚本」只在指标库里（加、改名、删除，#714），编辑器里没有文件区 | [#940] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S03 | New / rename / duplicate / delete | 新建、改名、复制、删除脚本（编辑器页只写了新建，改名、复制、删除待核对） | 部分 | 指标库里能改名、删除；不能新建、复制 | [#940] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S04 | Tabs | 多标签（每个脚本一个标签） | 没有 | 无 | [#940] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S05 | Autosave / Save now | 停手约 1.2 秒自动存、存盘图标立即存；第一次存成草稿 | 没有 | 无（对话里的脚本卡要点「存到我的脚本」） | [#940] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S06 | New indicator 列表 | 新建时的模板列表（搜索；Starters 5、On price 7、Order flow 25、Prediction markets 4、HUDs 19、Beyond the time axis 25、Strategies 2、Feeds 3，共 90 张卡；Blank indicator；每张卡两行说明） | 没有 | 无 | [#941] | https://openmarket.xyz/wrun/getting-started/the-editor ；截图 editor-templates.png |
| S07 | Templates 图标 | 任何标签上再打开模板列表（没动过的标签就地填，否则开新标签） | 没有 | 无 | [#941] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S08 | `//@lang=wrun-ts`、一文件一指标 | 语言标记行；一个文件是一个指标，不能多文件 | 有 | 一份脚本定义（声明 JSON + 源码）是一个指标，不需要标记行（0036） | — | https://openmarket.xyz/wrun/getting-started/the-editor |
| S09 | Background compile | 边打字边编译，问题画波浪线 | 没有 | 无 | [#942] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S10 | Completion / signature help | 名字补全与参数提示（另有悬停类型、F12 跳定义） | 没有 | 无；悬停类型与 F12 不做（#938 第 4 条） | [#967] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S11 | Docs 按钮 | 工具条 Docs：按光标处的名字打开对应文档页 | 没有 | 无，也没有给用户的脚本文档 | [#946] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S12 | Run（编译） | 在浏览器 Worker 里编译，编译结果缓存 | 部分 | 编译与运行在专用 Worker、按源码缓存（0036）；编辑器没有「运行」按钮 | [#939] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S13 | Run again replaces | 再运行替换这个标签上次加的那个图层 | 没有 | 无（对话里每次「加到图上」都新加一层） | [#939] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S14 | 放在哪一格 | overlay 输出画主图、lower 画副图；主图指标带 lower 输出时再开一格副图 | 部分 | 声明的 overlay 二选一，一个脚本不能主图、副图都画 | [#938] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S15 | Live refresh | 实时那根最多约每秒刷新一次，中间的合并，最后一次一定落地 | 没有 | 实时那根每跳一次整段重算 | [#947] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S16 | Run on：Browser / Cloud | 运行位置切换：浏览器或 OpenMarket 服务器（只限已发布、标了 “Never leaves OpenMarket” 的匹配版本） | 没有 | 建议不做：本机产品，脚本只在本机跑 | [#171] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S17 | Settings rerun | 改设置不重编译，只按已编译的模块重跑 | 有 | 图层设置改参数只重跑，改颜色不重跑（#656） | — | https://openmarket.xyz/wrun/getting-started/the-editor |
| S18 | Console：分阶段 | 控制台按阶段报错（declarations、lint、metadata、compile、validate、compute），一次只显示最前一个 | 没有 | 只有图例上一行错误原因 | [#942] | https://openmarket.xyz/wrun/getting-started/the-editor ；截图 editor-console-error.png |
| S19 | Status bar / Open Problems | 状态栏行列号、错误与警告计数，点计数打开控制台；「Cannot run: N error(s)」 | 没有 | 无 | [#942] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S20 | 全空输出警告、Could not load | 某输出整段为空时警告；数据源取不到时图例「Could not load」+ Retry | 部分 | 图例写脚本错误；没有全空警告 | [#942] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S21 | `str_debug()` | debug 输出：声明名为 debug 的文字槽（max_bytes），onBar 里 str_debug(text) 写；控制台逐行打出，前面带 ISO 8601 UTC 时间戳 | 没有 | 无 | [#943] | https://openmarket.xyz/wrun/faq/debugging |
| S22 | Console prompt | 控制台提示符：rows、params、outputs、sheet、输出名、`名[-n]`、`last N 名`、`at 时间 名`、/help（策略与非 K 线、时间输入不支持） | 没有 | 无 | [#944] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S23 | Copy for LLM | 一次复制（编辑器标签右键）：规则简介、API 清单、带行号源码、按阶段的问题、最近一次运行（最多 40 行 debug）、上次成功的 sheet | 部分 | 对话里 Agent 直接交脚本卡（#655，说明随第一句附上）；编辑器没有复制给外部 AI | [#945] | https://openmarket.xyz/wrun/getting-started/write-with-ai |
| S24 | Paste back | AI 改完整份文件贴回编辑器标签、按 Run；编译错误带行列，可再复制贴回，循环到编译通过 | 部分 | 对话里的脚本卡点「加到图上」；编辑器里没有 | [#945] | https://openmarket.xyz/wrun/getting-started/write-with-ai |
| S25 | Convert from Pine | 从 TradingView Pine 脚本移植（起步卡 + Copy for LLM 让任一 AI 改写；页面写明没有自动转换器） | 没有 | 建议不做：0036 定了要 Pine 时另写一个编译到同一接口的前端，现在不排 | [#171] | https://openmarket.xyz/wrun/getting-started/wrun-vs-pine |
| S26 | 编译、运行时限 | 编译 15 秒、运行 20 秒，超时停止 | 有 | 运行 2 秒超时整个 Worker 重建（0036）；编译不单独限时 | — | https://openmarket.xyz/wrun/getting-started/the-editor |

### 9.2 执行模型与语言

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| S27 | `onStart()` / `onBar()` | 两个钩子：开跑前一次、每根一次（最早一根先）；另有 init / state / finalize / reset 四函数形式，不能与钩子混用 | 有 | `onStart()`、`onBar(time, open, high, low, close, volume)`（0036） | — | https://openmarket.xyz/wrun/core-concepts/execution-model |
| S28 | Module state | 状态放在模块级变量里，根与根之间保留 | 有 | 同（0036） | — | https://openmarket.xyz/wrun/core-concepts/execution-model |
| S29 | param / input / output 声明 | 声明写在源码顶层，按名字生成 `p_x()`、`in_x()`、`out_x()` | 有 | 声明是一份 JSON，按序号 `input(i)`、`out(i, v)` 读写（#938 第 1 条定了不改） | — | https://openmarket.xyz/wrun/reference/declarations |
| S30 | `bar.isLast()` / `bar.count()` / bar index | 是不是最新一根（bar.isLast()）、总根数（bar.count()，含正在形成的那根，只在 onBar 里能读）；第几根要自己计数 | 没有 | 无 | [#948] | https://openmarket.xyz/wrun/core-concepts/core-variables |
| S31 | Warm-up NaN | 热身期写 NaN；没写的输出这一根不画 | 有 | 没写的槽是空值、不画（0036） | — | https://openmarket.xyz/wrun/core-concepts/execution-model |
| S32 | History `x[n]` | 往前第 n 根的值（History 类代替 Pine 的 `x[n]`） | 没有 | 脚本只能自己存 | [#955] | https://openmarket.xyz/wrun/functions/stats-history-lists |
| S33 | No lookahead | 只看得到当根和以前，构造上不前视 | 有 | 只递当根（0036） | — | https://openmarket.xyz/wrun/core-concepts/repainting |
| S34 | Forming bar snapshot | 实时那根从上一根收线后的快照重放，不重绘 | 没有 | 每次整段重算（0036 留了接口） | [#947] | https://openmarket.xyz/wrun/core-concepts/repainting |
| S35 | Per-bar proof / pan-back | 往回平移只重算新加载的根（证明脚本是逐根的才这样做） | 没有 | 整段重算（10 万根 19 ms，0036） | [#938] | https://openmarket.xyz/wrun/core-concepts/per-bar-scripts |
| S36 | Types、classes、functions、lambdas、collections | 语言：类型、自定义类、函数、无捕获的 lambda、Map / List、排序 | 有 | AssemblyScript 本身就有（0036 同一门语言） | — | https://openmarket.xyz/wrun/core-concepts/type-system |
| S37 | Memory 4 MiB | 模块内存上限 4 MiB | 有 | 64 页 = 4 MiB（0036） | — | https://openmarket.xyz/wrun/reference/limits |
| S38 | Multi-timeframe | 读高周期：`interval` 钉、`view`（confirmed、forming、is_new_period）、`offset`、`bars`，高周期按收线折叠 | 没有 | 无 | [#858] | https://openmarket.xyz/wrun/core-concepts/multi-timeframe |
| S39 | Multi-symbol / multi-venue | 读别的品种、别的交易所（`symbol` + `exchange` 钉） | 没有 | 无 | [#854] | https://openmarket.xyz/wrun/core-concepts/multi-source |
| S40 | `missing`：carry / nan / zero | 某根没有读数时怎么填 | 没有 | 无（现在只读本品种 K 线，不缺） | [#938] | https://openmarket.xyz/wrun/core-concepts/na-and-scalar-types |
| S41 | Clock / time source | 时钟：时、分、星期、换日、换周、换月；交易日与盘前盘后 | 没有 | 只有 `time`，要自己算 | [#938] | https://openmarket.xyz/wrun/core-concepts/time-and-sessions |

### 9.3 函数库

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| S42 | Averages | 均线：Sma、Ema、Rma、Wma、Hma、Vwma（另有 Alma、Swma、Linreg） | 没有 | 引擎有这些算法，脚本用不到；Alma、Swma、Linreg 不在第一批 | [#955] | https://openmarket.xyz/wrun/functions/moving-averages |
| S43 | Statistics and series | 统计：Sum、Stdev、Zscore、Change、Highest、Lowest（另有 Median、Percentile、Variance、Mom、Roc、Cum、Fixnan、Correlation） | 没有 | 同上 | [#955] | https://openmarket.xyz/wrun/functions/ta-library |
| S44 | Oscillators | 振荡：Rsi、Macd、Stoch、Cci、Wpr、Mfi、Obv（另有 Cmo、Tsi） | 没有 | 同上 | [#956] | https://openmarket.xyz/wrun/functions/oscillators |
| S45 | Ranges and bands | 区间与带：Tr、Atr、Bb、Keltner、Donchian | 没有 | 同上 | [#956] | https://openmarket.xyz/wrun/functions/trend-indicators |
| S46 | Events | 事件：Cross、Rising、Falling、PivotHigh、PivotLow、BarsSince、ValueWhen | 没有 | 同上 | [#957] | https://openmarket.xyz/wrun/functions/series-functions |
| S47 | Trend systems | 趋势：Adx、Psar、Supertrend（另有 Ichimoku、Vwap） | 没有 | 同上 | [#957] | https://openmarket.xyz/wrun/functions/trend-indicators |
| S48 | `./sdk/ta-plus` | 另 30 类（26 个新指标 + 4 个 Pine 式版本 Dmi、SourceStoch、SourceVwap、HeikinAshi；Dev、PercentRank、Bbw、Kcw、Dema、Tema、Zlema、Trix、Aroon、Choppiness、Kama 等） | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/functions/extra-indicators |
| S49 | `./sdk/stats` | 数组统计（sum、mean、stdev、slope、correlation、percentile 等） | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/functions/stats-history-lists |
| S50 | `./sdk/fmt` | 文字拼接（TextBuilder；价格、百分比、带符号、K/M 缩写、时间、时长这些函数名页面没列，待核对） | 没有 | 无 | [#954] | https://openmarket.xyz/wrun/functions/text-formatting |
| S51 | `./sdk/clock` | Clock、Session、MarketSession、BarTimes（另有 epochSec、dayofweek） | 没有 | 无（时段判断见 S83） | [#938] | https://openmarket.xyz/wrun/functions/time-and-sessions-kit |
| S52 | `./sdk/resample`、`./sdk/candles` | 从本周期 K 线拼高周期、按日 / 周 / 月取周期 K 线 | 没有 | 无 | [#858] | https://openmarket.xyz/wrun/functions/higher-timeframe-kit |
| S53 | `./sdk/color` | 颜色：常用色、fromHex、alpha、mix、lighten、darken、ColorScale | 没有 | 无 | [#950] | https://openmarket.xyz/wrun/functions/colors-kit |
| S54 | `./sdk/orderflow` | 订单流：delta、Cvd、VolumeProfile（POC、VAH、VAL）、BookImbalance、Absorption、LiquidationBurst | 没有 | 无；先给主动买卖量 | [#953] | https://openmarket.xyz/wrun/functions/order-flow-kit |
| S55 | `./sdk/levels` | 价位：前日 / 周 / 月高低、时段高低、枢轴点、整数关口、聚类支撑阻力 | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/functions/levels-kit |
| S56 | `./sdk/structure` | 结构：摆动点、BOS / CHoCH、FVG、订单块、背离、K 线形态 | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/functions/market-structure-kit |
| S57 | Options kit | 期权链、行权价、定价与 GEX 等 | 没有 | 没做：脚本的 `./sdk/options` 工具包（期权链、行权价、定价与 GEX）；脚本函数库里整个 sdk 工具包都没做（同 S55、S56）；期权标准接口也没有（见 O01） | [#938] | https://openmarket.xyz/wrun/functions/options-kit |
| S58 | Math | 数学函数 | 有 | AssemblyScript 的 `Math` | — | https://openmarket.xyz/wrun/functions/math-functions |

### 9.4 脚本能读的数据

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| S59 | `ohlcv` | 本品种 K 线（开高低收量） | 有 | `onBar` 的参数（0036） | — | https://openmarket.xyz/wrun/core-concepts/data-sources |
| S60 | `trades`（side） | 每根主动买入量、主动卖出量 | 没有 | 引擎有（内置订单流指标用），脚本拿不到 | [#953] | https://openmarket.xyz/wrun/reference/quick-reference |
| S61 | `funding`、`oi`、`long_short_ratio` | 资金费率、持仓量、多空比 | 没有 | 本机服务的衍生品数据集在做（#891），脚本侧另接 | [#938] | https://openmarket.xyz/wrun/core-concepts/what-you-can-read |
| S62 | `liquidations` | 每根强平额（可分多空） | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/core-concepts/what-you-can-read |
| S63 | `time`（trade_date、session） | 交易日、盘前 / 盘中 / 盘后 | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/reference/quick-reference |
| S64 | `volume_profile` cells | 每根按价位的买卖量 | 没有 | 引擎足迹有价位明细，脚本拿不到 | [#938] | https://openmarket.xyz/wrun/core-concepts/data-sources |
| S65 | `book` cells | 盘口快照（每档价、量、方向） | 没有 | 引擎的盘口给指标在做（#862），脚本侧另接 | [#862] | https://openmarket.xyz/wrun/core-concepts/data-sources |
| S66 | `intrabar`、`candles` 流 | 一根里的低周期 K 线；任意周期的 K 线流（含持仓量、价位分布流） | 没有 | 无 | [#858] | https://openmarket.xyz/wrun/core-concepts/multi-timeframe |
| S67 | `trade_volume_by_size`、`tape` | 按单笔金额分档的成交；大单逐笔 | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/core-concepts/data-sources |
| S68 | 期权与波动率源 | implied_volatility、skew、volatility_index（DVOL）、options_oi / options_volume、options_chain、options_flow、option_daily、option_stats_10m、option_strikes / surface / prints / prints_v2 / contract_flow / contract_state / strike_flow 等 | 没有 | 没做：脚本读期权与波动率源（implied_volatility、skew、volatility_index、options_oi / options_volume、options_chain、options_flow 等）；脚本只有 9 个导入（`packages/script/src/engine.ts`），没有读数据集的函数；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/core-concepts/data-sources |
| S69 | ETF、链上、宏观、预测市场源 | etf_flow / etf_holdings / etf_premium、ethena_positions、bitfinex_funding、treasury_balance、token_supply、economic、odds（odds 页面归在本品种的源里） | 没有 | 没做：脚本读 ETF、链上、宏观、预测市场源（etf_flow、ethena_positions、bitfinex_funding、token_supply、economic、odds 等）；脚本只有 9 个导入（`packages/script/src/engine.ts`），没有读数据集的函数；接口也没有：这些数据没有标准数据集（`wire/` 下宏观只有 `macro.calendar`） | [#173] | https://openmarket.xyz/wrun/reference/quick-reference |
| S70 | `series`（已发布的 feed） | 读别人发布到注册表的数据序列 | 没有 | 建议不做：没有注册表 | [#171] | https://openmarket.xyz/wrun/core-concepts/feeds-as-inputs |

### 9.5 设置窗

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| S71 | `param.int` / `param.number` | 整数、小数（min、max、step） | 有 | 脚本参数 int、float（#656） | — | https://openmarket.xyz/wrun/settings/kinds |
| S72 | `param.bool` | 开关 | 有 | 同上 | — | https://openmarket.xyz/wrun/settings/kinds |
| S73 | `param.choice` | 下拉菜单，读到序号 | 有 | 脚本参数 enum | — | https://openmarket.xyz/wrun/settings/kinds |
| S74 | `param.color` | 颜色参数 | 部分 | 内置指标有；脚本只能改每条输出的颜色，不能声明颜色参数 | [#958] | https://openmarket.xyz/wrun/settings/kinds |
| S75 | `param.source` | 来源（收盘、开、高、低、hl2、hlc3、ohlc4、hlcc4） | 部分 | 内置指标有；脚本没有 | [#958] | https://openmarket.xyz/wrun/settings/kinds |
| S76 | `param.time` + Pick | 日期时间，「点选」后下一次点图表填那根的时间 | 没有 | 无 | [#958] | https://openmarket.xyz/wrun/settings/picks-and-lanes |
| S77 | `param.price` + Pick | 价格，「点选」后下一次点图表填那点的价格 | 没有 | 无 | [#958] | https://openmarket.xyz/wrun/settings/picks-and-lanes |
| S78 | `param.text` / `text_area` | 一行或多行文字 | 没有 | 无 | [#958] | https://openmarket.xyz/wrun/settings/kinds |
| S79 | `param.range` | 一条滑块两个柄 | 没有 | 无 | [#959] | https://openmarket.xyz/wrun/settings/kinds |
| S80 | `param.multi` | 多选：四项以内芯片，多了是多选下拉；读到位掩码 | 没有 | 无 | [#959] | https://openmarket.xyz/wrun/settings/kinds |
| S81 | `param.list` | 可编辑的一列数字，「添加」 | 没有 | 无 | [#959] | https://openmarket.xyz/wrun/settings/kinds |
| S82 | `param.timeframe` / `param.symbol` | 周期、品种参数（钉住某个输入） | 没有 | 无 | [#858] | https://openmarket.xyz/wrun/settings/picks-and-lanes |
| S83 | `param.session` | 交易时段：24 小时条、起止、时区（42 个） | 没有 | 无 | [#960] | https://openmarket.xyz/wrun/settings/sessions-and-units |
| S84 | `unit` 单位菜单 | 数字旁的单位：价格、跳、%、ATR | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/settings/sessions-and-units |
| S85 | Options：label、hint、row、when、hide、slider、confirm | 参数的标签、说明（description）、提示图标、同一行、联动变灰 / 隐藏、滑块、改前确认、分组（group）、单位（unit）、visible_by、style_values、tz | 部分 | 有标签、min、max、step | [#961] | https://openmarket.xyz/wrun/settings/options |
| S86 | `page(...)` | 设置窗左栏分页，图表自己的页排在后面 | 没有 | 一页平铺 | [#961] | https://openmarket.xyz/wrun/settings/layout ；截图 wrun-dialog.svg |
| S87 | `section(...)` | 分节：标题带开关、默认折叠并写项数 | 没有 | 无 | [#828] | https://openmarket.xyz/wrun/settings/layout ；截图 wrun-dialog-bands.svg |
| S88 | `divider()` / `note()` | 分隔线、说明文字 | 没有 | 无 | [#961] | https://openmarket.xyz/wrun/settings/layout ；截图 wrun-layout-divider-note.svg |
| S89 | Changed dot + reset | 跟默认不同的项前面打点，旁边按钮恢复这一项 | 部分 | 有整组恢复默认；没有逐项的点与恢复 | [#961] | https://openmarket.xyz/wrun/settings/overview ；截图 wrun-layout-changed-reset.svg |
| S90 | Filter box | 超过 12 项时出过滤框，跨页筛 | 没有 | 无 | [#828] | https://openmarket.xyz/wrun/settings/overview |
| S91 | `presets(...)` | 预设条：Default + 自带几组，一点全填，改了显示 Custom | 没有 | 无 | [#962] | https://openmarket.xyz/wrun/settings/presets |
| S92 | Style page | 样式页：每条输出 可见、线宽、线型、颜色、不透明度 | 部分 | 脚本能改每条输出的颜色；其余没有 | [#828] | https://openmarket.xyz/wrun/settings/style-page |
| S93 | `"@param"` 绑定 | 把输出、带、框、线段等的颜色或线型绑到一个参数，一处改多处跟；颜色可加 `/0.6` 这样的透明度后缀 | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/settings/style-page |
| S94 | Look / Position / Show 行 | 样式页上每张 HUD 卡的外观、位置、显示 | 没有 | 引擎的 HUD 卡（`StudyOutput.hud`）没有外观与位置设置 | [#966] | https://openmarket.xyz/wrun/settings/style-page |
| S95 | Visibility（按周期） | 只在某些周期上显示这个指标 | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S96 | Price marker | 价格轴上的最新值标签开关 | 没有 | 无 | [#828] | https://openmarket.xyz/wrun/getting-started/the-editor |
| S97 | 128 个设置上限 | 设置项上限 | 有 | 脚本参数上限 16（0036） | — | https://openmarket.xyz/wrun/settings/picks-and-lanes |

### 9.6 图上输出

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| S98 | `plot: line` | 线 | 有 | 输出 line、step | — | https://openmarket.xyz/wrun/presentation/plotting |
| S99 | `plot: histogram` / `bar` | 柱 | 有 | 输出 histogram、columns | — | https://openmarket.xyz/wrun/presentation/plotting |
| S100 | `plot: scatter` | 点 | 有 | 输出 circles、marker | — | https://openmarket.xyz/wrun/presentation/plotting |
| S101 | `plot: area` | 面积（填到 0） | 没有 | 无 | [#949] | https://openmarket.xyz/wrun/presentation/plotting |
| S102 | `plot: candle` | 四个输出画一组蜡烛 | 有 | 输出 kind `candles`：本槽是收，`ohlc` 指向开、高、低三个 none 槽，常画在副图（平均 K 线）；没给 color_by 时按收 ≥ 开用涨跌色（#1223） | — | https://openmarket.xyz/wrun/presentation/plotting |
| S103 | `plot: none` | 只算不画（给带、告警当数据） | 有 | 输出 kind `none`：不画、不进图例，只当数据给 fills 当边、给 color_by 与 candles 的 ohlc 引用 | — | https://openmarket.xyz/wrun/presentation/plotting |
| S104 | width、line_style、opacity | 线宽、线型（实、虚、点）、不透明度 | 部分 | 线段与区间框在声明里定线宽、虚线、不透明度（objects 的 width、dashed、opacity），水平线可虚线，填充与底色有不透明度；线、柱输出只有颜色，没有线宽、线型、不透明度，用户也不能改 | [#949] | https://openmarket.xyz/wrun/presentation/styling |
| S105 | glow、corner、width_by | 发光、圆角、按根变线宽 | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/presentation/styling |
| S106 | `color_by` + `colors` | 每根换色 | 有 | 输出词 `color_by`（某个输出槽的值取整当 `colors` 调色板下标）与 `colors`；图层设置里可改调色板每一色（#1203）；没有值或越界用 color | — | https://openmarket.xyz/wrun/functions/colors-kit |
| S107 | displacement_bars | 输出往左右平移几根 | 有 | 输出词 `offset`：整体往右（正）或往左（负）挪几根，±500（#1208）；wrun 文档页只把 displacement_bars 列在选项里、没说明用法 | — | https://openmarket.xyz/wrun/reference/declarations |
| S108 | visible、visible_by | 输出默认隐藏、按条件显示 | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/reference/declarations |
| S109 | `pane(...)` | 最多 4 个副图：标题、高度、坐标（线性 / 对数）、倒置、上下限、格式 | 没有 | 一个脚本一格 | [#938] | https://openmarket.xyz/wrun/presentation/plotting |
| S110 | `range(...)` | 两条输出之间的带（渐变、边线、平滑） | 部分 | 声明 `fills` 填两条 line / step / none 输出之间的面（颜色可在图层设置里改，#1196）；没有渐变、两条边线与平滑，边线要自己再画两条线 | [#952] | https://openmarket.xyz/wrun/reference/quick-reference |
| S111 | `fill(...)` | 两条线之间填色（按根不透明度、画在 K 线后） | 部分 | 声明 `fills`（from、to 两个输出序号，颜色，不透明度固定 0.15）；不能按根变不透明度，也不能选画在 K 线之后（#1196） | [#952] | https://openmarket.xyz/wrun/presentation/drawing-objects |
| S112 | 水平线与水平区间 | 固定值的线（30 / 70）与两线之间底色（wrun 文档里没有 hline / hband，用 guide 输出或 segment） | 有 | 声明 `levels`（值或 "@参数key"、颜色、虚线）与 `level_bands`（两边、颜色、不透明度 0.1），颜色可在图层设置里改（#1196） | — | https://openmarket.xyz/wrun/presentation/plotting |
| S113 | `render.shape` | 形状标记（10 种：circle、cross、triangle_up、triangle_down、diamond、arrow_up、arrow_down、flag、square、char），位置：绝对价、K 线上、K 线下、顶、底 | 部分 | 输出 kind `marker` 的 `shape`（circle、square、diamond、cross、xcross、triangle-up、triangle-down、arrow-up、arrow-down、label）与 `position`（price、above、below），可带文字（#1206）；没有 flag、char 两种形状与 top、bottom 两个位置 | [#951] | https://openmarket.xyz/wrun/reference/quick-reference |
| S114 | `render.bgcolor` | 按根涂底色 | 有 | 输出 kind `background`：值是 `colors` 下标，按根涂主图整格高的竖条底色，`opacity` 可设（默认 0.1，#1211）；wrun 的 width 模式（改画竖线）没有 | — | https://openmarket.xyz/wrun/presentation/plotting |
| S115 | `render.barcolor` | 按根给 K 线涂色 | 有 | 输出 kind `paint`：值是 `colors` 下标，按根给 K 线涂色，没有值或越界不涂（#1211） | — | https://openmarket.xyz/wrun/presentation/plotting |
| S116 | `render.text` / `render.label` | 按根写字的标签（8 种样式：plain、price_label、pill、callout、badge、box、knockout、emblem） | 部分 | `marker` 的 `shape: label` 是带尖角的文字框，`text` 最多 24 字、可写 `{value}`；别的形状有 text 时字写在形状外侧；没有 plain、price_label、pill、callout、badge、box、knockout、emblem 这些样式，文字也不能每根不同（#1206） | [#954] | https://openmarket.xyz/wrun/presentation/labels-and-tooltips ；截图 wrun-label-styles.svg |
| S117 | Corner label / `render.table` | 贴角的固定文字、定位在九个锚点的表格 | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/presentation/plotting |
| S118 | `render.stats_row` | 图表头上的一排统计读数 | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/reference/quick-reference |
| S119 | `box(...)` / `segment(...)` | 每根的框与线段（跨多根，偏移 −500..500） | 有 | 声明 `objects`（segment、rect，各自颜色、线宽、虚线、延伸、填充不透明度、框内字），脚本调 seg、rect、stop、remove 建改删，每种最多 500 个（#1327）；位置只能往回数（ago ≥ 0），wrun 偏移 −500..500 里往前的部分没有 | — | https://openmarket.xyz/wrun/presentation/drawing-objects |
| S120 | `draw.*` 与 handles | 运行期画图对象（线、框、折线、标签），能改、能删；HandleRing 保留最近 N 个 | 部分 | seg、rect 的 id 就是句柄：同一个 (kind, id) 再调是改、stop 定右端、remove 删掉（#1327）；没有折线、文字标签（draw.polyline、draw.label），运行期也不能选样式 | [#965] | https://openmarket.xyz/wrun/presentation/drawing-objects |
| S121 | `legend({ title })` / `render.legend` | 图例标题、每项文字与按根着色的值 | 部分 | 图例有脚本标题与每条输出的值 | [#857] | https://openmarket.xyz/wrun/presentation/legend |
| S122 | `render.hud` | HUD 读数卡：九个锚点、一或两列、八种格子（value、spark、gauge、pill、rows、meter、chips、rings） | 部分 | 引擎有 `StudyOutput.hud`：四个角、卡头、几格「名称 + 值 + 状态色」（#589），只有 value 一种格子；脚本用不到 | [#966] | https://openmarket.xyz/wrun/presentation/hud-and-hover-cards ；截图 wrun-hud.svg |
| S123 | HUD looks | HUD 的 12 种外观（default、glass、terminal、cockpit 等）与表面、字、边框的单项 | 没有 | 引擎的 HUD 卡只有一种外观 | [#966] | https://openmarket.xyz/wrun/presentation/hud-and-hover-cards |
| S124 | HUD move / collapse / hide | 拖动卡片吸附到九个位置、折叠成芯片、关掉，跟图表存 | 没有 | 引擎的 HUD 卡位置由指标定，不能拖、折叠、关 | [#966] | https://openmarket.xyz/wrun/presentation/hud-and-hover-cards |
| S125 | Hover cards | 指针停在线、图例、HUD 格、标签上弹出卡片（同一套格子） | 没有 | 无 | [#857] | https://openmarket.xyz/wrun/presentation/hud-and-hover-cards ；截图 wrun-hover-card.svg |
| S126 | tooltip 模板、badges | 标签与输出的提示文字模板（`{{name:format}}`）、小徽标 | 没有 | 无 | [#857] | https://openmarket.xyz/wrun/presentation/labels-and-tooltips |
| S127 | `draw.card` / `feed` / `meter` / `ladder` / `minicharts` | 卡片、滚动消息、进度条、价格轴旁的梯子、最多 12 个小 K 线图的格子 | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/presentation/cards-frames-panels |
| S128 | `panel.*` | 时间轴之外的面板：bars、line、scatter、histogram、pie、heatmap、table、tiles | 没有 | 无 | [#889] | https://openmarket.xyz/wrun/presentation/cards-frames-panels |
| S129 | `plot.levels` | 停靠在价格轴旁的剖面（POC、标签） | 没有 | 引擎有可见范围成交量分布的剖面，脚本用不到 | [#938] | https://openmarket.xyz/wrun/presentation/cards-frames-panels |
| S130 | `plot.heatmap` / `footprint` / `tpo` / `profile` | 价格画布：热力、足迹、TPO 字母、锚定时段的剖面 | 没有 | 引擎有足迹、TPO、热力（作为图型或面板），脚本不能输出 | [#938] | https://openmarket.xyz/wrun/presentation/price-canvases |
| S131 | `plot.matrix` | 行权价矩阵 | 没有 | 没做：脚本输出价格画布（见 S130），`plot.matrix` 行权价矩阵属于它；期权标准接口也没有（见 O01） | [#938] | https://openmarket.xyz/wrun/presentation/price-canvases |
| S132 | `plot.marks` / `spans` / `rays` | 成交标记、价格区间条、射线（按时间锚定） | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/presentation/marks-spans-rays |
| S133 | Theme tokens | 颜色写 theme.up、theme.down、theme.text 等，跟图表主题走 | 没有 | 脚本颜色只收 #rrggbb | [#938] | https://openmarket.xyz/wrun/presentation/styling |
| S134 | `format` 词 | 读数格式：price、%、si、int、usd、auto，小数位、带符号、单位 | 部分 | 声明 `precision`（0 到 8）定图例与标记文字 `{value}` 的小数位；没有 price、%、si、usd 等读数格式，没有带符号与单位 | [#938] | https://openmarket.xyz/wrun/reference/quick-reference |

### 9.7 告警

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| S135 | Alert on output | 从图上对指标的某个输出设告警（图例铃铛、右键、侧栏） | 没有 | 无指标告警 | [#743] | https://openmarket.xyz/wrun/functions/alerts |
| S136 | `alert(...)` 声明信号 | 文件里声明命名信号，告警对话框里直接选 | 没有 | 无 | [#964] | https://openmarket.xyz/wrun/functions/alerts |
| S137 | every_bar | 默认只在收线时判断，every_bar 才在实时根判断 | 没有 | 无 | [#964] | https://openmarket.xyz/wrun/functions/alerts |
| S138 | message / text slot | 通知文字（固定或脚本写的动态文字） | 没有 | 无 | [#964] | https://openmarket.xyz/wrun/functions/alerts |
| S139 | Sounds on the chart | 图上触发时的提示音 | 没有 | 无指标信号；提示音只按告警事件开关与选音（#744，`src/shell/SoundSettingsPage.tsx`） | [#744] | https://openmarket.xyz/wrun/functions/alerts |
| S140 | Cloud evaluation | 告警在云端判断，关了页面也响 | 没有 | 判断放进本机服务（已定，#728） | [#728] | https://openmarket.xyz/wrun/functions/alerts |

### 9.8 策略与回测器

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| S141 | `strategy({...})` | 策略声明：本金、币种、佣金、滑点、默认数量、加仓上限、成交模型、现货 / 永续 | 不做 | 产品稿：不建回测引擎，回测用现成引擎、工作台只显示结果（`docs/product/README.md`） | — | https://openmarket.xyz/wrun/strategies/writing-strategies |
| S142 | Order API | 下单：long / short / exit（止盈止损、追踪、OCO）、closeAll；读持仓与权益 | 不做 | 同上 | — | https://openmarket.xyz/wrun/strategies/writing-strategies |
| S143 | Fill simulation | 成交模拟：下一根开盘成交、一根内先碰哪个（悲观模型） | 不做 | 同上 | — | https://openmarket.xyz/wrun/strategies/fill-simulation |
| S144 | Perps mode | 永续：逐仓保证金、强平、maker / taker、资金费 | 不做 | 同上 | — | https://openmarket.xyz/wrun/strategies/perps |
| S145 | Tester dock / strip | 回测器停靠图表下方；折叠时一条：名字、权益迷你图、Net、Win、DD、Trades | 没有 | 无；目录「量化 › 回测」是未实装卡（`src/panels/catalog.ts:326`，registry 无 backtest） | [#637] | https://openmarket.xyz/wrun/strategies/reading-the-tester ；截图 tester-overview.png |
| S146 | Overview | 概览：净利、胜率、盈亏比、最大回撤、Sharpe、笔数；权益曲线 + DD 条 + Buy & hold | 没有 | 无 | [#637] | https://openmarket.xyz/wrun/strategies/reading-the-tester |
| S147 | Performance | 绩效：Returns、Risk、Trades 三组，多空对比，盈亏分布与连胜连亏 | 没有 | 无 | [#637] | https://openmarket.xyz/wrun/strategies/reading-the-tester ；截图 tester-performance.png |
| S148 | Trades | 交易：已平（Exit via、± fill 徽标、可排序、累计）、未平、挂单 | 没有 | 无 | [#637] | https://openmarket.xyz/wrun/strategies/reading-the-tester ；截图 tester-trades.png |
| S149 | On the chart | 图上成交标记（Chevron / Bubble / Badge、止损止盈轨、超过 150 笔聚成计数） | 部分 | 回放里有成交箭头（#716、#719 在改） | [#637] | https://openmarket.xyz/wrun/strategies/reading-the-tester |
| S150 | Run details / Compare | 运行详情（周期、根数、成交精度、耗时）；多策略对比（归一权益、对比表、合并列、相关） | 没有 | 无 | [#637] | https://openmarket.xyz/wrun/strategies/reading-the-tester |
| S151 | Stats reference | 每个统计数的精确公式（收益、交易、风险、成本、永续、多空、模拟质量） | 没有 | 指标口径以引擎结果包为准，前端不重算（#637） | [#637] | https://openmarket.xyz/wrun/strategies/stats-reference |

### 9.9 发布与分享

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| S152 | Publish Indicator | 发布：名字、可见范围（Everyone、Invite only、Just me）、代码（Protected、Compiled、Open source）、版本 | 没有 | 建议不做：没有注册表与账户；分享走导出文件 | [#171] | https://openmarket.xyz/wrun/functions/publishing ；截图 publish-dialog.png |
| S153 | New version / What changed | 发新版本（Patch、Minor、Major）与一句改动说明 | 没有 | 建议不做：同上 | [#171] | https://openmarket.xyz/wrun/functions/publishing |
| S154 | Invite / People / Access keys | 邀请、名单、邀请链接、访问密钥与 API | 没有 | 建议不做：同上 | [#171] | https://openmarket.xyz/wrun/sharing/overview |
| S155 | Discord / Whop / Stripe / Patreon / Telegram | 按付费社群自动授权 | 没有 | 建议不做：同上 | [#171] | https://openmarket.xyz/wrun/sharing/recipes |
| S156 | 分享给别人 | 把脚本交给别人用 | 没有 | 无；做成导出 / 导入文件 | [#963] | https://openmarket.xyz/wrun/sharing/overview |
| S157 | Reuse and libraries | 脚本之间复用代码 | 没有 | 无 | [#938] | https://openmarket.xyz/wrun/functions/publishing |

### 9.10 文档与示例

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| S158 | Docs | 用户文档：入门、执行模型、速查、上限、常见错误、FAQ、wrun vs Pine | 没有 | 只有给 Agent 的说明（`agent-guide.ts`）；用户文档 `docs/user/` 里只有「我的」脚本一小段（getting-started.md:65） | [#946] | https://openmarket.xyz/wrun/llms.txt |
| S159 | llms.txt | 给 LLM 的整套文档索引 | 部分 | 给 Agent 的说明随对话第一句附上 | [#946] | https://openmarket.xyz/wrun/llms.txt |
| S160 | Cookbook | 示例库（现 85 个，逐个对照见第 11 节） | 没有 | 无；模板列表先放 7 个 | [#941] | https://openmarket.xyz/wrun/cookbook/overview |

---

## 10. Options（期权套件，12 个图表指标）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| O01 | The options suite | 期权套件总述（12 个指标：GEX profile、Options heatmap、GEX curve、Dashboard、Flow by strike、Flow by expiry、Flow pulse、IV smile、IV term structure、Vol surface、Vol metrics、Expected move；Deribit 期权盘与成交；60 秒刷新；6 套 Theme；可最大化） | 没有 | 没做：期权套件的 12 个视图（GEX profile、Options heatmap、GEX curve、Dashboard、Flow by strike、Flow by expiry、Flow pulse、IV smile、IV term structure、Vol surface、Vol metrics、Expected move）与期权数学（O14）；指标目录里没有期权类。接口也没有：`definition` 没有行权价、标的、看涨看跌字段，`statistics` 没有按行权价的 IV 与 gamma、vega，`wire/` 下没有期权链、期权成交、持仓的数据集（`wire/standard/records.ts`、`wire/crypto.ts`、`us.ts`、`macro.ts`、`cn/`）；要先定接口（schema 与数据集）再做视图 | [#2043] | https://openmarket.xyz/learn/options |
| O02 | Options Dashboard | 期权仪表盘（11 个 KPI：Net GEX、Gamma flip、Max pain 等；到期筛选；Theme；Refresh） | 没有 | 没做：期权仪表盘视图（11 个 KPI：Net GEX、Gamma flip、Max pain 等，到期筛选、Theme、Refresh）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options/dashboard |
| O03 | GEX profile | 按行权价的 GEX 柱（Metric：Net GEX / Abs GEX / Call-Put OI / DEX / VEX；Exchanges；GEX basis：Dealer flow / Open interest；Expiries；Strike window 默认 35%；关键位开关：Max pain、Gamma flip、Call/Put wall、Top；柱样式） | 没有 | 没做：GEX profile 视图（按行权价的 GEX 柱；Metric、GEX basis、Expiries、Strike window、关键位开关、柱样式）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options/gex-profile |
| O04 | GEX heatmap（Options Heatmap） | 时间 × 行权价热力（画在 K 线后；Metric：Net GEX、VEX、GEX+VEX、DEX、charm、vanna、OI、mark IV；Palette；Smooth/Blocks；Sensitivity 0–100；Opacity 20–100%；Cumulative GEX zero line，不是 Gamma flip） | 没有 | 没做：GEX heatmap 视图（时间 × 行权价热力画在 K 线后；八种 Metric、Palette、Sensitivity、Opacity、Cumulative GEX zero line）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options/gex-heatmap |
| O05 | GEX curve（Options GEX Curve） | 伽马曲线窗格（By strike / Over spot / Cumulative；标现价与 Gamma flip） | 没有 | 没做：GEX curve 伽马曲线窗格（By strike / Over spot / Cumulative，标现价与 Gamma flip）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options/gex-curve |
| O06 | Flow by Strike（原 Options Flow） | 按行权价的期权成交（画在主图；可视区重算；Net flow / Buy/Sell；Orientation；Bar width） | 没有 | 没做：Flow by Strike 视图（按行权价的期权成交画在主图，可视区重算）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options/flow |
| O07 | Flow by expiry（原 Options Flow by Expiry） | 按到期日的净买卖（X 轴剩余天数；Lookback 1h/4h/24h） | 没有 | 没做：Flow by expiry 视图（按到期日的净买卖，Lookback 1h / 4h / 24h）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options/flow-by-expiry |
| O08 | Flow pulse（原 Options Flow Pulse） | 6 格记分牌（看涨看跌净买入 × 1h/4h/24h） | 没有 | 没做：Flow pulse 视图（6 格记分牌：看涨看跌净买入 × 1h / 4h / 24h）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options/flow-pulse |
| O09 | Options IV Smile | 波动率微笑（最多 3 条曲线：最近、约一周、约一月；OTM 拼接；Strike window 默认 40%；Fill style：Soft / Gradient / By sign / None） | 没有 | 没做：IV Smile 视图（最多 3 条曲线、OTM 拼接、Strike window、四种 Fill style）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options/iv-smile |
| O10 | Options Term Structure | 期限结构（最近 12 个到期 ATM IV；可选 RR25 序列；contango/backwardation 标签，平线附近约半个波动点内不翻；Fill style；X 轴缩放） | 没有 | 没做：期限结构视图（最近 12 个到期的 ATM IV、可选 RR25、contango / backwardation 标签）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options/term-structure |
| O11 | Options Surface | 行权价 × 到期矩阵（Metric：Net GEX / OI / IV / DEX / VEX；Strike window 默认 20%；21 行 × 8 列；汇总行按全链算；高亮现价行；索引页叫 Vol surface，页面标题 Options surface） | 没有 | 没做：Options Surface 视图（行权价 × 到期矩阵，五种 Metric，汇总行按全链算）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options/surface |
| O12 | Vol metrics（原 Options Vol Matrix） | 波动率表（每到期一行，最多 8 个：ATM IV、Strangle 25Δ/15Δ、RR 25Δ/15Δ/10Δ、Fly 25Δ/15Δ、OI） | 没有 | 没做：Vol metrics 表（每到期一行，最多 8 个：ATM IV、Strangle、RR、Fly、OI）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options/vol-matrix |
| O13 | Expected move（原 Options Implied Move） | 隐含波动幅度（每到期一柱，0.85 × ATM 跨式价；Percent/USD） | 没有 | 没做：Expected move 视图（每到期一柱，0.85 × ATM 跨式价；Percent / USD）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/learn/options/implied-move |
| O14 | 计算口径 | 期权数学（greeks；GEX/DEX/VEX；Dealer flow 与 OI 两种基准；Call/Put wall、Gamma flip、Max pain；ATM IV、RR25、FLY25；BS 补算） | 没有 | 没做：期权数学（greeks；GEX / DEX / VEX；Dealer flow 与 OI 两种基准；Call/Put wall、Gamma flip、Max pain；ATM IV、RR25、FLY25；BS 补算），代码里还没有；输入也没有标准接口：期权链与成交（见 O01） | [#2043] | https://openmarket.xyz/learn/options/concepts |

---

## 11. wrun 示例库（Cookbook）与图上输出

wrun 首页（https://openmarket.xyz/wrun ）摆出的是它的示例库：89 个现成的图上输出（页面写 88，表里数出 89）。2026-10-23 经 WebFetch 读 https://openmarket.xyz/wrun/cookbook/overview 与 https://openmarket.xyz/wrun/llms-full.txt（本机 curl 仍被出网策略拒绝），是转述。

- **许可证**：wrun 文档、示例与 SDK 都没有写任何许可证，OpenMarket 条款第 7 条禁止「Reverse engineer, scrape, or exploit the Platform's code」，所以按商业产品处理：只照功能与交互，不搬代码（`decisions.md`、#537）。它点名的开源件只有 AssemblyScript（Apache-2.0，wrun 是 AssemblyScript 方言编译成 WASM），#319 定脚本运行时时可以评估直接用它。
- 11.1 是示例要用到的图上输出原语，对的是图表引擎（`packages/chart` 的 `StudyOutput` / `StudyMarks`）；缺的原语是内置指标与以后 Agent 搭指标（#350）共同的底座，先做。11.2 逐个对示例。
- 期权、美股期权逐笔、ETF、宏观、预测市场的示例都没接（#173）；清算地图类按用户 2026-10-17 的决定不内置（#350）。

### 11.1 图上输出原语

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| R01 | output: line / histogram | 每根一个值的线与柱（叠主图或副图） | 有 | 指标 Plot 的 line、step、histogram、columns、circles、candles、bars（`packages/chart/src/studies/types.ts`） | — | https://openmarket.xyz/wrun/llms-full.txt |
| R02 | render.shape | 按条件在某根上画形状标记 | 有 | 引擎的 `MarkShape`：三角、箭头、圆、方、菱形、叉、带尖角的文字框，画在高点上、低点下或某价（#596、#621）；脚本用它见 S113 | — | https://openmarket.xyz/wrun/llms-full.txt |
| R03 | box() | 区间框（时间 × 价格的矩形，可填色、写字） | 有 | `StudyMarks.rects`（`MarkRect`）：跨根的框，填色、描边、框里写字，可画到右边 | — | https://openmarket.xyz/wrun/llms-full.txt |
| R04 | segment() / handles.line | 线段与可更新的画线对象（两点直线、延伸） | 有 | `StudyMarks.segments`（`MarkSegment`）：两点直线，可虚线、向右延伸；指标每次重算整组输出 | — | https://openmarket.xyz/wrun/llms-full.txt |
| R05 | 背景色（示例库多处用） | 按根给主图涂底色 | 有 | `StudyOutput.backgrounds` 按根涂整格高的底色（#596）；脚本用它见 S114 | — | https://openmarket.xyz/wrun/cookbook/overview |
| R06 | render.hud / tile.value | 贴角的 HUD 读数卡（几格名称 + 值） | 有 | 指标按根给 `StudyOutput.hud`（锚点、卡头、几格名称 + 值 + 涨跌 / 状态色），经 `studyReadout` 跟图例读同一根；应用在图例层用 DOM 画在主图四角（`ChartHud.tsx`、`HudCard.tsx`，LCD 读数窗） | — | https://openmarket.xyz/wrun/llms-full.txt |
| R07 | Legend（每根着色的文字） | 图例写每个输出的名字、值与按根着色的字 | 部分 | 图例写每条线的名字与值，值的颜色跟着十字线那一根变（每根着色的线，如 BOP 柱按正负），悬停卡、数据窗口同；还缺按根变化的文字：指标输出只有数、没有文字槽（要改引擎的指标输出契约与脚本运行时） | [#157] | https://openmarket.xyz/wrun/llms-full.txt |
| R08 | Hover card | 指针停在线、图例或 HUD 格上弹出说明卡 | 部分 | 指针停在指标的线上（主图 12px 内取最近的一条，副图里任意处）或图例的指标行上弹出悬停卡：指标名、各条线在这一根的值，指着的那条加粗，卡边是它在这一根的颜色；还缺 HUD 格上的卡（HUD 卡已有，悬停卡还没接上）、脚本自定义卡片内容（`hover(handle, [block.*])`、`hint`、`badges`）、文字标注与标签上的卡（`render.text` / `render.label`） | [#157] | https://openmarket.xyz/wrun/llms-full.txt |
| R09 | 价格轴上停靠的剖面 | 剖面贴着价格轴（成交量分布、gamma 分布） | 有 | `MarkProfile` 画到图的右边、placement right（可见范围成交量分布在用） | — | https://openmarket.xyz/wrun/llms-full.txt |
| R10 | panel.pie / scatter / curve / heatmap / tile | 图下方不随时间轴的面板（饼图、散点、曲线、热力格、读数格） | 没有 | 指标只能画在时间轴上；分析工具（`src/analysis/views/`）有表格、柱、迷你图、读数，没有饼图、散点、热力格，也不能由指标输出 | [#889] | https://openmarket.xyz/wrun/llms-full.txt |
| R11 | param 设置种类 | 脚本设置（数字、整数、开关、菜单、颜色、品种；双柄区间、多选、可编辑列表、单位、预设、分页） | 部分 | 指标参数有 int、float、source、bool、enum、color（图层设置里出颜色选择）；脚本的参数只有 int、float、bool、enum；没有品种、区间、多选、预设、分页 | [#828] | https://openmarket.xyz/wrun/llms-full.txt |

### 11.2 On price（叠在价格上）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| W01 | Volume spike detector | 成交量异动（量对滚动均值的 z-score，标出放量根） | 有 | 内置指标「成交量异动」（`packages/chart/src/studies/volume-spike.ts`）：前 N 根（不含本根）的 z-score，过阈值的根主图打点写 σ、副图柱变色 | — | https://openmarket.xyz/wrun/cookbook/overview |
| W02 | Typed inputs tour | 设置种类演示（预设、悬停卡、HUD、图例项） | 部分 | 演示性质；所需能力见 R06、R08、R11 | [#828] | https://openmarket.xyz/wrun/cookbook/overview |
| W03 | Anchored VWAP | 按 UTC 日、周重置的 VWAP 加阴影带 | 有 | `vwap-twap`：重置周期 日 / 周（周一 00:00 UTC）/ 月，±1、±2 倍按成交量加权的标准差带，带间淡填充，倍数 0 关掉 | — | https://openmarket.xyz/wrun/cookbook/overview |
| W04 | Regime filter (4h trend gate) | 4h 趋势闸：按状态给线着色，高周期同意时标入场 | 没有 | 指标不能读别的周期（#923）；按根涂底色的引擎能力已有（R05、脚本见 S114） | [#923] | https://openmarket.xyz/wrun/cookbook/overview |
| W05 | Key levels | 关键价位（前日、前周高低与当日开盘） | 有 | 指标 daily-lines「日线价位」：PDH / PDL / PDC / PWH / PWL / DO 六条水平线（默认开 PDH、PDL、DO），线名写在右端、价格轴标价，每条可调颜色与线型，可选画到碰到为止；日按 UTC 日、周从 UTC 周一起 | — | https://openmarket.xyz/wrun/cookbook/overview |
| W06 | Zone tracker | 供需框，价格回补后熄灭 | 没有 | 引擎有区间框（R03），还没有内置指标用它画供需框并在价格回补后熄灭；脚本能画框（S119），但没有这份示例 | [#894] | https://openmarket.xyz/wrun/cookbook/overview |
| W07 | Session map | 亚洲、伦敦、纽约三段各一个框住高低的框，带标签 | 没有 | 有入口：指标库「时段着色」（`session-color`，没有算法） | [#593] | https://openmarket.xyz/wrun/cookbook/overview |
| W08 | Volume heat hours | 每个整点一个框，按该小时量对平均小时量着色 | 没有 | 引擎有区间框（R03），还没有内置指标按小时画框着色；脚本能画框（S119），但没有这份示例 | [#894] | https://openmarket.xyz/wrun/cookbook/overview |
| W09 | Supply and demand zones | 确认的摆动点画框，延伸到被收盘突破，标突破 | 没有 | 引擎有区间框与形状标记（R02、R03），还没有内置的供需区指标 | [#894] | https://openmarket.xyz/wrun/cookbook/overview |
| W10 | Trend alignment | 1h、4h EMA 阶梯，三周期一致时涂底，三格状态条 | 没有 | 指标不能读别的周期（#923）；按根涂底色的引擎能力已有（R05） | [#923] | https://openmarket.xyz/wrun/cookbook/overview |
| W11 | Trend candles | 按收盘对两条均线给 K 线着色，翻转点打点，状态持续计数 | 没有 | `barColors` 能涂 K 线，但没有这个指标 | [#852] | https://openmarket.xyz/wrun/cookbook/overview |
| W12 | Strike matrix | 四个到期的期权链按行权价停靠价格轴（gamma flip、max pain、put wall） | 没有 | 没做：Strike matrix（四个到期的期权链按行权价停靠价格轴：gamma flip、max pain、put wall）；脚本输出价格画布也没做（S130）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W13 | Session OI levels | 每天一个持仓量剖面，锚在各自时段 | 部分 | 接口有：持仓量历史走标准 `crypto.openInterest`（数据用户自接）。缺的一半是功能：没做：脚本读持仓量（#938）、按时段的 OI 剖面输出（价格画布，见 S130） | [#903] | https://openmarket.xyz/wrun/cookbook/overview |

### 11.3 Order flow（订单流）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| W14 | Aggregated CVD | 累积主动买减主动卖，带波动带与正负着色 | 部分 | `cvd` 有，单数据源；没有波动带；跨交易所聚合没接 | [#860] | https://openmarket.xyz/wrun/cookbook/overview |
| W15 | CVD divergence | CVD 副图加价格摆动点，背离处画证据 | 部分 | Delta 背离点有（`studies/delta.ts`）；没有摆动点连线 | [#860] | https://openmarket.xyz/wrun/cookbook/overview |
| W16 | Positioning regimes | 每根持仓量变化按谁动着色、状态卡、主导方切换点 | 部分 | 接口有：持仓量 `crypto.openInterest`，主动方成交 `trades`（`side` 区分主动方）。缺的一半是功能：没做：脚本读持仓量与按主动方拆的成交（#938）、持仓状态分类与状态卡、主导方切换点 | [#903] | https://openmarket.xyz/wrun/cookbook/overview |
| W17 | Absorption | 大量单边成交没推动价格的 K 线：框起来，被吸收那边打点 | 部分 | 足迹上的吸收标记有（`studies/clusters.ts`）；独立「吸收」指标有（按柱判，在被吸收那边的极值上打点）；还没有用区间框把吸收那根框起来（R03 引擎已有） | [#606] | https://openmarket.xyz/wrun/cookbook/overview |
| W18 | Liquidation bursts | 多空强平按 USD 每根堆叠，爆发处按大小画气泡 | 没有 | 模拟市场有强平流，但没进 K 线，指标读不到 | [#832] | https://openmarket.xyz/wrun/cookbook/overview |
| W19 | Book heat | 订单簿热力画在 K 线后面 | 没有 | 独立热力图面板有；图表上的热力层只有入口（P09） | [#838] | https://openmarket.xyz/wrun/cookbook/overview |
| W20 | Liquidation heat | 围绕收盘 64 行网格的估算强平位热力 | 不做 | 用户 2026-10-17 定清算地图类不内置，由 Agent 按需搭（#350） | [#171] | https://openmarket.xyz/wrun/cookbook/overview |
| W21 | OI liquidation heat | 用持仓量推估仓位，128 行网格，被价格扫过后熄灭 | 不做 | 同上（#350）；且差持仓量历史 | [#171] | https://openmarket.xyz/wrun/cookbook/overview |
| W22 | Volume footprint | 每根一列足迹，标失衡与 POC | 有 | 图型 Footprint（`render/footprint.ts`），失衡与 POC 描框 | — | https://openmarket.xyz/wrun/cookbook/overview |
| W23 | TPO letters | 每天 30 分钟字母轮廓，初始平衡加括号，单印点亮 | 部分 | 图型 TPO 有字母与初始平衡竖线；没有 Single prints（见 C18） | [#867] | https://openmarket.xyz/wrun/cookbook/overview |
| W24 | Session volume profile | 每时段一个成交量分布，价值区涂色、时段加框 | 有 | 「按时段成交量分布」（`studies/volume-profile.ts`）：每段一个剖面、价值区另色、框 | — | https://openmarket.xyz/wrun/cookbook/overview |
| W25 | Option prints | 美股大额期权成交（表与图上标记） | 没有 | 没做：Option prints（美股大额期权成交的表与图上标记）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W26 | Flow tape | 期权成交合并成订单（sweep、split、block）的表 | 没有 | 没做：Flow tape（期权成交合并成订单：sweep、split、block 的表）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W27 | Flow marks | 大额期权成交按权利金大小标在价格上，配净多空柱 | 没有 | 没做：Flow marks（大额期权成交按权利金大小标在价格上，配净多空柱）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W28 | Contract sides | 按报价边的期权合约，看涨看跌并列，每根净多空柱 | 没有 | 没做：Contract sides（按报价边的期权合约，看涨看跌并列，每根净多空柱）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W29 | Strike footprint | 按行权价 × 根的期权流热力，画在 K 线后 | 没有 | 没做：Strike footprint（按行权价 × 根的期权流热力，画在 K 线后）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W30 | Premium tide | 美股全市场净看涨、看跌权利金（从纽约 09:30 累加） | 没有 | 没做：Premium tide（美股全市场净看涨、看跌权利金，从纽约 09:30 累加）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W31 | Options market stats | 全市场看跌看涨比按日、每个标的一张表、主导方卡 | 没有 | 没做：Options market stats（全市场看跌看涨比按日、每个标的一张表、主导方卡）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W32 | Net flow | 每时段净看涨、看跌权利金两条线，时段倾向卡 | 没有 | 没做：Net flow（每时段净看涨、看跌权利金两条线，时段倾向卡）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W33 | Options volume | 每根期权合约数堆叠柱（看涨在上、看跌在下），PCR 卡 | 没有 | 没做：Options volume（每根期权合约数堆叠柱，PCR 卡）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W34 | Greek flow | 每时段成交的 delta、vega 合计（两个副图） | 没有 | 没做：Greek flow（每时段成交的 delta、vega 合计，两个副图）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W35 | NOPE | 期权 delta 占股票成交量的百分比 | 没有 | 没做：NOPE 指标（期权 delta 占股票成交量的百分比）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W36 | Interval flow | 一根内成交的合约排名表与直方图 | 没有 | 没做：Interval flow（一根内成交的合约排名表与直方图）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W37 | Premium by strike | 按行权价的净权利金热力，时段净值停靠价格轴 | 没有 | 没做：Premium by strike（按行权价的净权利金热力，时段净值停靠价格轴）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |

### 11.4 Prediction markets（预测市场）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| W38 | Odds vs price | Polymarket 赔率对标的价格：滚动相关、背离柱、结论卡 | 没有 | 没做：赔率对标的价格视图（滚动相关、背离柱、结论卡）；接口也没有：预测市场没有标准数据集（没有赔率这一类） | [#173] | https://openmarket.xyz/wrun/cookbook/overview |

### 11.5 HUDs（读数卡）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| W39 | Market HUD | 市场 HUD（趋势词、RSI、主买占比、量环、ATR%、持仓量变化迷你图） | 没有 | 引擎有 HUD 卡（R06），还没有内置指标出这张卡，脚本也不能出（S122）；持仓量那格没接 | [#594] | https://openmarket.xyz/wrun/cookbook/overview |
| W40 | Decision board | 六个因子写出一句结论、净分线、每个因子一行 | 没有 | 无；属于用户自建的看板（#350） | [#350] | https://openmarket.xyz/wrun/cookbook/overview |
| W41 | Order flow HUD | 谁在推价格、主买占比柱、窗口主买占比、净主动差、强平 | 没有 | 引擎有 HUD 卡（R06），还没有内置指标出这张卡；强平进不了 K 线（见 W18） | [#924] | https://openmarket.xyz/wrun/cookbook/overview |
| W42 | Order book HUD | 盘口哪边重、中间价 1% 内买盘占比、按距离的金额、大单墙打点 | 没有 | 指标只读 K 线，读不到盘口 | [#924] | https://openmarket.xyz/wrun/cookbook/overview |
| W43 | Session HUD | 当前时段、已过时间、下一时段、区间已用、距 VWAP、前日高低 | 没有 | 引擎有 HUD 卡（R06），还没有内置指标出这张卡 | [#594] | https://openmarket.xyz/wrun/cookbook/overview |
| W44 | Gamma map | 按行权价的 gamma 敞口停靠价格轴，墙、flip、热区、状态卡、六个到期的 max pain（2026-11-14 示例库索引已不列此条，待核对） | 没有 | 没做：Gamma map（按行权价的 gamma 敞口停靠价格轴：墙、flip、热区、状态卡、六个到期的 max pain）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W45 | 0DTE levels | 最近到期的做市商价位与到收盘的预期波动边界（2026-11-14 示例库索引已不列此条，待核对） | 没有 | 没做：0DTE levels（最近到期的做市商价位与到收盘的预期波动边界）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W46 | Greek exposure | 一次一个希腊值的做市商敞口（按行权价停靠、按到期在图下） | 没有 | 没做：Greek exposure（一次一个希腊值的做市商敞口，按行权价停靠、按到期在图下）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W47 | Risk reversal skew | 一个到期九个 delta 的风险逆转柱，25、10 delta 读数 | 没有 | 没做：Risk reversal skew（一个到期九个 delta 的风险逆转柱，25、10 delta 读数）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W48 | Expected move | 从昨收画预期波动轨道，常数期限 ATM IV 与后几个到期的隐含波动 | 没有 | 没做：Expected move（从昨收画预期波动轨道，常数期限 ATM IV 与后几个到期的隐含波动）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W49 | Volatility context | 期限结构、skew、IV 对已实现波动、隐含波动一行汇总 | 没有 | 没做：Volatility context（期限结构、skew、IV 对已实现波动、隐含波动一行汇总）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W50 | Contract odds | 选定合约的盈利概率、盈亏平衡、最大盈亏、Kelly | 没有 | 没做：Contract odds（选定合约的盈利概率、盈亏平衡、最大盈亏、Kelly）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W51 | Options stats | 今日看涨对看跌（PCR、权利金、净权利金、看多占比、持仓量） | 没有 | 没做：Options stats（今日看涨对看跌：PCR、权利金、净权利金、看多占比、持仓量）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W52 | Option stance | IV rank、gamma 对 flip、墙、比值、skew、适合的期权策略药丸 | 没有 | 没做：Option stance（IV rank、gamma 对 flip、墙、比值、skew、适合的期权策略药丸）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W53 | Options sentiment gauge | 0–100 恐惧贪婪分（分段线与表盘） | 没有 | 没做：Options sentiment gauge（0–100 恐惧贪婪分，分段线与表盘）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W54 | Day type | 时段状态（钉住、趋势、波动、未定）、前瞻概率、最新根前方的区间框 | 没有 | 引擎有区间框与 HUD 卡（R03、R06），还没有这个指标；判定规则要先有出处 | [#894] | https://openmarket.xyz/wrun/cookbook/overview |
| W55 | Estimated dealer positioning | 做市商 gamma 状态、每 1% 对冲量、charm、vanna、delta | 没有 | 没做：Estimated dealer positioning（做市商 gamma 状态、每 1% 对冲量、charm、vanna、delta）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W56 | Spot exposures | 做市商敞口线、零 gamma 行权价与墙画成价格阶梯，行权价热力 | 没有 | 没做：Spot exposures（做市商敞口线、零 gamma 行权价与墙画成价格阶梯，行权价热力）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W57 | OI changes | 按行权价 × 到期的持仓量变化表，增减最大的列表 | 没有 | 没做：OI changes（按行权价 × 到期的持仓量变化表，增减最大的列表）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W58 | Top contracts | 最活跃合约表，成交与持仓最多的行权价画横线 | 没有 | 没做：Top contracts（最活跃合约表，成交与持仓最多的行权价画横线）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W59 | Options sentiment | 成交量加权行权价偏移与 25 delta IV 差合成一分（表与线） | 没有 | 没做：Options sentiment（成交量加权行权价偏移与 25 delta IV 差合成一分，表与线）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |

### 11.6 Beyond the time axis（时间轴之外）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| W60 | Volume profile and value area | 价格轴上的滚动成交量分布（POC、价值区），下方按小时的量热力 | 部分 | 剖面有（R09、可见范围成交量分布）；没有图下的小时热力条（R10） | [#929] | https://openmarket.xyz/wrun/cookbook/overview |
| W61 | Open Interest Profile | 本期持仓量按价格的变化，两边柱停靠右侧 | 部分 | 接口有：持仓量历史走标准 `crypto.openInterest`。缺的一半是功能：没做：脚本读持仓量（#938）与 OI 剖面输出（两边柱停靠右侧，价格画布见 S130） | [#903] | https://openmarket.xyz/wrun/cookbook/overview |
| W62 | Volatility term structure | 三个期限的 IV 副图、倒挂着色、价格上的翻转点、状态卡（2026-11-14 示例库索引已不列此条，待核对） | 没有 | 没做：Volatility term structure 指标（三个期限的 IV 副图、倒挂着色、价格上的翻转点、状态卡）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W63 | Options Dashboard | 八格读数 + 假设现价的 gamma 曲线 + 滚动 CVD 副图 | 没有 | 没做：Options Dashboard 脚本版（八格读数 + 假设现价的 gamma 曲线 + 滚动 CVD 副图，对应 O02）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W64 | Spot ETF flow | 现货 ETF 每日净流入柱、主图累计条、每天 K 线后的底色 | 没有 | 没做：现货 ETF 资金流视图（每日净流入柱、主图累计条、每天 K 线后的底色）；接口也没有：ETF 资金流没有标准数据集 | [#173] | https://openmarket.xyz/wrun/cookbook/overview |
| W65 | Liquidation map | 估算强平位的两边剖面停靠价格轴，标最大几行 | 不做 | 用户 2026-10-17 定清算地图不内置，由 Agent 按需搭（#350） | [#171] | https://openmarket.xyz/wrun/cookbook/overview |
| W66 | Options odds cloud | 期权隐含的到期分布画成价格轴上的峰，68%、95% 带横贯图 | 没有 | 没做：Options odds cloud（期权隐含的到期分布画成价格轴上的峰，68%、95% 带横贯图）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W67 | Who is trading | 按单笔大小分档的成交额环形图，加每档买卖柱 | 没有 | 逐笔有；没有按单笔大小的分档统计与环形图（R10） | [#929] | https://openmarket.xyz/wrun/cookbook/overview |
| W68 | Rotation map | 八个币在四象限强弱图上的轨迹与领先者 | 没有 | 指标只读一个品种；没有散点（R10） | [#929] | https://openmarket.xyz/wrun/cookbook/overview |
| W69 | Volatility smile | 三个到期的 IV 按行权价曲线，现价标记（2026-11-14 示例库索引已不列此条，待核对） | 没有 | 没做：Volatility smile（三个到期的 IV 按行权价曲线，现价标记；对应 O09）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W70 | Correlation matrix | 品种两两相关热力格，平均行与信号卡 | 没有 | 指标只读一个品种；没有热力格（R10） | [#929] | https://openmarket.xyz/wrun/cookbook/overview |
| W71 | Venue share | 各交易所 24h BTC 成交额占比（环形图与表） | 部分 | 接口有：`crypto.tickers`（`wire/crypto.ts`，24 小时成交额 `quoteVolume`，每个数据源各给一份，数据用户自接）。缺的一半是功能：没做：跨所 24h 成交额占比视图（环形图与表）与多所汇总，多交易所对比表面板 #1792 未做 | [#935] | https://openmarket.xyz/wrun/cookbook/overview |
| W72 | Volatility surface | 六个到期 × 九档价值度的 IV 热力与期限结构格 | 没有 | 没做：Volatility surface（六个到期 × 九档价值度的 IV 热力与期限结构格；对应 O11）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W73 | Volatility character | 已实现波动副图（历史波动、波动锥、收益结构、季节性）与特征卡 | 部分 | 分析工具「收益与波动」（`returns-volatility`）有历史波动；没有波动锥、季节性，不在图上 | [#929] | https://openmarket.xyz/wrun/cookbook/overview |
| W74 | IV term structure | 每个到期的 ATM IV 一条曲线，倒挂段橙色，30、90 天点钉住（2026-11-14 示例库索引已不列此条，待核对） | 没有 | 没做：IV term structure（每个到期的 ATM IV 一条曲线，倒挂段橙色，30、90 天点钉住；对应 O10）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W75 | Strike breakdown | 每个到期按行权价的期权（看涨上、看跌下：持仓、合约数、权利金） | 没有 | 没做：Strike breakdown（每个到期按行权价的期权：持仓、合约数、权利金）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W76 | Market share | 美股各期权交易所合约份额（环形图、表、领先卡） | 没有 | 没做：Market share（美股各期权交易所合约份额：环形图、表、领先卡）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W77 | Premium by expiry | 每个到期的看多减看空权利金柱 | 没有 | 没做：Premium by expiry（每个到期的看多减看空权利金柱）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W78 | Options at price | 1–30 个时段内按成交价分组的期权成交，停靠价格轴 | 没有 | 没做：Options at price（1–30 个时段内按成交价分组的期权成交，停靠价格轴）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W79 | IV rank | 30 天 IV rank 与分位的阶梯线，按区间着色 | 没有 | 没做：IV rank（30 天 IV rank 与分位的阶梯线，按区间着色）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W80 | Variance risk premium | 30 天 IV 对已实现波动，21 个时段后补全的溢价，按区着色 | 没有 | 没做：Variance risk premium（30 天 IV 对已实现波动，21 个时段后补全的溢价，按区着色）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W81 | Skew history | 每时段 30 天风险逆转（分位、z-score），当前期限结构对中位与四分位 | 没有 | 没做：Skew history（每时段 30 天风险逆转的分位与 z-score，当前期限结构对中位与四分位）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W82 | Volatility regime | 30 天 IV 的 z-score 柱，K 线按平静、过渡、紧张着色 | 没有 | 没做：Volatility regime（30 天 IV 的 z-score 柱，K 线按平静、过渡、紧张着色）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W83 | Exposure history | 每时段做市商净 gamma、delta、vega、charm、vanna 柱，墙、flip、max pain 阶梯 | 没有 | 没做：Exposure history（每时段做市商净 gamma、delta、vega、charm、vanna 柱，墙、flip、max pain 阶梯）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W84 | Options history | 每时段期权成交量、持仓、权利金对 30 时段均值，最新几期的表 | 没有 | 没做：Options history（每时段期权成交量、持仓、权利金对 30 时段均值，最新几期的表）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/overview |
| W85 | Seasonality grid | 年 × 月收益格，或星期 × 小时波动格，点名最好的格 | 没有 | 无；没有热力格（R10） | [#929] | https://openmarket.xyz/wrun/cookbook/overview |
| W86 | Depth curve | 累计盘口阶梯在中间价相会，标出最大的墙 | 没有 | 市场深度只有单档深度，没有累计（P54）；指标读不到盘口 | [#924] | https://openmarket.xyz/wrun/cookbook/overview |
| W87 | Yield curve | 美债收益率曲线今日对一周前、一月前，2Y、10Y 与 2s10s | 没有 | 没做：美债收益率曲线视图（今日对一周前、一月前，2Y、10Y 与 2s10s）；x 是期限不是时间，0058 留着的「非时间 x 的序列」形状还没做；接口也没有：宏观序列没有标准数据集（`wire/macro.ts` 只有 `macro.calendar`） | [#173] | https://openmarket.xyz/wrun/cookbook/overview |

### 11.7 Strategies（策略）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| W88 | Moving-average cross | 均线交叉策略：快线上穿慢线做多，带彩带与交叉标记 | 没有 | 无策略与回测（S14） | [#932] | https://openmarket.xyz/wrun/cookbook/overview |
| W89 | Risk-sized reversion | RSI 离开超卖时买入，ATR 定止损止盈，每笔画轨道 | 没有 | 无策略与回测（S14） | [#932] | https://openmarket.xyz/wrun/cookbook/overview |
| W90 | Flow VWAP | 以期权权利金（不是成交量）加权的 VWAP 线，带 1σ、2σ 带（读 options_flow 的 premium，默认主动买入的看涨、看跌） | 没有 | 没做：Flow VWAP 指标（以期权权利金加权的 VWAP 线，带 1σ、2σ 带）；期权标准接口也没有（见 O01） | [#2043] | https://openmarket.xyz/wrun/cookbook/flow-vwap |

---

## 未证实 / 旧版条目（不计入上面的行数）

> 这一节的条目在 OpenMarket 一侧本身未证实（JS 外壳抓不到、只在旧文档或第三方出现），下面的状态只说明我们这边有没有对应功能。原表的「为什么未证实」压进「中文」括号，「已知线索与出处」里的链接放进「出处」。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| U01 | Panels 菜单的分组（Tools / Panels / Terminal）及完整面板名单 | 面板菜单分组与名单（`/chart/` 是 JS 外壳抓不到；文档只说 Watchlist、Editor 在里面） | 有 | 「+ › 新面板」照这个分组分 工具 / 面板 / 终端（`panels/catalog.ts`）；名单本身在 OpenMarket 未证实 | — | https://openmarket.xyz/chart/ ；https://openmarket.xyz/learn/core/terminal/watchlist |
| U02 | 名为 "Hyperliquid View"、"Calls"、"Go live" 的面板 | 三个面板（现行文档、博客、条款都没有这三个名字；最接近 HL 地址叠加与 Top Callers） | 没有 | 有入口：目录「工具」下只剩「Hyperliquid 视图」，是未实装卡（`catalog.ts`），还差数据；「喊单」「直播」用户 2026-10-25 定不做，已从目录删掉（#1005） | [#170] | https://openmarket.xyz/learn/getting-started/plans-and-limits ；https://openmarket.xyz/privacy |
| U03 | 下单面板 / 订单类型 / 图上拖单 / 止盈止损编辑（现行 Wallet 与 Brokerage Execution） | 下单界面（条款只写执行方式与费用，没有界面文档） | 部分 | 目录「下单面板」已实装（#253）：市价、限价、止损、止损限价，数量，随单设止盈止损，只对回放账户，经 Execution Gateway；图上也能下单、拖单、编辑止盈止损（回放交易时：买卖条、「+」菜单、右键「交易」、委托线与持仓线），数量框 orderQty 是图上下单的数量；工具条「交易面板」在非回放交易时仍只显示「连接您的交易账户」；OpenMarket 的下单界面文档里没有，字段是照 TradingView 的做法 | [#170] | https://openmarket.xyz/terms |
| U04 | 旧版 Kiyotaka 预测市场交易 | 旧文档的预测市场下单（YES/NO、Limit/Market、Positions、Privy 钱包、地区限制；现行已无） | 没有 | 没做：预测市场下单与持仓（YES / NO、Limit / Market、Positions、钱包）：执行网关只认内置场所（`Venue`、`VenueFactory`，`packages/execution/src/types.ts`；0056 扩展点表第 47 行，用户与扩展包都不能加）；预测市场也没有标准数据集。该功能现行 OpenMarket 已无 | [#170] | https://kiyotaka.ai/user-guides/execution/first-trade ；https://www.kiyotaka.ai/user-guides/execution/best-practices.md ；https://www.kiyotaka.ai/user-guides/execution/creating-wallet.md ；https://www.kiyotaka.ai/user-guides/execution/restricted-jurisdictions.md |
| U05 | Screener（kScreener） | 筛选器（2025-10 博客与旧文档：四种视图、分类、官方筛选器、Hub；现行 /learn 已无） | 部分 | 目录「研究 › 筛选器」做了加密的（#705）：筛选条、方案、列组合、导出、送进自选；没有四种视图、分类、官方筛选器与 Hub | [#170] | https://openmarket.xyz/blog/kscreener-khubs-launch ；https://www.kiyotaka.ai/user-guides/core/k-screener.md |
| U06 | Dashboard（旧 Kiyotaka 小组件仪表盘） | 旧仪表盘（价量、OI 与资金费率、强平、CVD、板块、Coinbase 溢价、CME OI；现行没有） | 没有 | 无 | [#170] | https://www.kiyotaka.ai/user-guides/core/dashboard.md |
| U07 | Liquidations 全市场矩形树图 | 强平树图（Total/Long/Short，1h–1w；现行没有） | 没有 | 没做：全市场强平汇总数据集（按品种、多空、1h 到 1w 窗口的合计；`x-liquidation` 是按品种的逐笔订阅，币安没有公开的强平历史接口，窗口只能从接入起累积）与强平树图工具（分析组件 Treemap 已有，`src/analysis/definition.ts`；0058 的判据：接数据集加写工具，不加组件） | [#170] | https://www.kiyotaka.ai/user-guides/core/liquidations.md |
| U08 | 旧图表界面元素 | 旧图表元素（Go To Date、Go To Latest、Screenshot 分享、延迟监测与时区、Tour、Release Notes、Chat、8 图；现行未写） | 部分 | 截图（下载 PNG，无分享链接）、回到最新（引擎按钮、Alt+Shift+→）、时区设置有；转到日期有（日期 + 时刻、自定义区间、Alt+G，另有图下方区间快捷键）；没有延迟监测、导览、更新说明、聊天；多图最多 16 格 | [#170] | https://docs.kiyotaka.ai/user-guides/core/chart |
| U09 | 完整周期列表（5/15/30 秒、月、季、半年、年） | 完整周期（只有 iq.wiki；现行图表页说完整列表不在本页） | 部分 | 有 1 秒、1 月、3 月、1 年及分钟到周（`shared.ts` TIMEFRAMES）；没有 5/15/30 秒与半年 | [#170] | https://iq.wiki/wiki/openmarket ；https://openmarket.xyz/learn/charting |
| U10 | Compare（多品种叠加对比） | 多品种对比（只有 findmymoat 提到） | 有 | 叠加品种：相同百分比坐标轴 / 新价格坐标轴 / 新面板（主图下新开副图），覆盖层菜单「叠加品种…」（`chart/compare.ts`；Shift+C 已改切蜡烛） | — | https://www.findmymoat.com/tools/openmarket |
| U11 | Bar replay | K 线回放（任何来源都没找到） | 有 | 图表回放（照 TradingView 的 Bar Replay）：图表工具条的回放按钮、图上点起点、选日期、随机 K 线、播放 / 前进一根 / 速度 / 回放周期；只能回放模拟市场 | — | — |
| U12 | Main 之外的图表设置页（坐标轴、十字线、水印、时区、会话分隔、倒计时等） | 其余图表设置页（主题页明说没覆盖） | 部分 | 价格轴、时间轴（时区）、倒计时、鼠标样式、十字线外观、水印（设置 › 画布）有；时段分隔线只有入口；没有市场时段、事件 | [#170] | https://openmarket.xyz/learn/charting/themes-and-appearance |
| U13 | Telegram 告警投递 | Telegram 投递（只在首页营销文案） | 没有 | 见 A03，要后端 | [#170] | https://openmarket.xyz/ |
| U14 | Volume Stats 按 Maker/Taker 或 1m/5m/1h 拆分 | 成交量统计的其他拆分（只在终端总览一句简介） | 没有 | 只有 30 分钟一格的主动买卖 | [#170] | https://openmarket.xyz/learn/core/terminal/overview ；https://openmarket.xyz/learn/core/terminal/volume-stats |
| U15 | Free 的多图数（1 还是 16） | Free 多图数（方案表与工作区页矛盾，见 $05） | 不做 | 用户 2026-10-26 定不做：开源无分级（我们最多 16 格）；用户 2026-10-26 定不做 | [#171] | 见 $05 |
| U16 | 新闻数据源 | 新闻源（2025-09 博客是 Synoptic；现行是 attention.me） | 没有 | 没做：新闻源接入与标准新闻数据集 `news.items`（见 P40）；本机服务只有 A 股快讯 `cn.news` | [#170] | https://openmarket.xyz/blog/synoptic-news-feed-launch ；https://openmarket.xyz/learn/core/terminal/news-feed |
| U17 | 组件名 "Book Liquidity" | V3 博客的叫法（可能即 Liquidity Stats） | 有 | 即流动性统计（见 P68） | — | https://openmarket.xyz/blog/v3-launch |
| U18 | Pulse | Solana memecoin 的 Pulse 功能（iq.wiki；首页只写 New launches） | 没有 | 没做：Pulse（计入 X20；Solana DEX 行情接入见 D02） | [#170] | https://iq.wiki/wiki/openmarket ；https://openmarket.xyz/ |
| U19 | kScript 语言细节 | 旧 kScript v2 语法（现已转 wrun） | 没有 | 无脚本 | [#170] | https://openmarket.xyz/learn/core/k-script ；https://www.kiyotaka.ai/kscript/getting-started/overview.md |
| U20 | Watchlist "Hotbar" | Hotbar（只出现名字，作用未说明） | 没有 | 无 | [#170] | https://openmarket.xyz/learn/core/terminal/watchlist |
| U21 | 推荐等级与 Plus 的关系 | 推荐等级解锁与 Plus 表口径冲突（见 $20） | 不做 | 用户 2026-10-26 定不做：开源无分级；用户 2026-10-26 定不做 | [#171] | 见 $20 |

## 读不到的页面

- 本机 curl 访问 openmarket.xyz 被出网策略拒绝（403）。未绕行，全部改用 WebFetch，所以内容都是转述，不是原文。
- https://openmarket.xyz/learn/llms.txt 和 https://openmarket.xyz/wrun/sharing/overview.md ：WebFetch 弹出的授权请求超时，按规则没有重试。
- https://openmarket.xyz/chart/ 、https://openmarket.xyz/chart/console/agents 、https://openmarket.xyz/chart/console/plans ：JS 应用外壳，没有内容（所以 Plus 价格、AI 代理连接细节、Panels 菜单都没拿到）。
- 没去读（时间有限，或链接只出现在纯文本里拿不到抓取许可）：wrun 的 settings / presentation / sharing / cookbook / 其余 strategies 子页；API 各 REST 与 WS 端点页；博客 kscript-launch、kscript-v2-launch、academy-launch、pyth-data-integration、trade-and-liquidation；https://openmarket.xyz/academy 。

## 读过的页面

User Guides（/learn）：
- https://openmarket.xyz/learn
- https://openmarket.xyz/learn/getting-started/introduction
- https://openmarket.xyz/learn/getting-started/how-to-sign-up
- https://openmarket.xyz/learn/getting-started/first-chart
- https://openmarket.xyz/learn/getting-started/reading-the-interface
- https://openmarket.xyz/learn/getting-started/plans-and-limits
- https://openmarket.xyz/learn/getting-started/faq/is-there-a-mobile-app
- https://openmarket.xyz/learn/getting-started/faq/hardware-acceleration-stuck
- https://openmarket.xyz/learn/getting-started/faq/is-there-an-api-key
- https://openmarket.xyz/learn/core/terminal/overview
- https://openmarket.xyz/learn/core/terminal/news-feed
- https://openmarket.xyz/learn/core/terminal/tape
- https://openmarket.xyz/learn/core/terminal/order-book
- https://openmarket.xyz/learn/core/terminal/order-book-delta
- https://openmarket.xyz/learn/core/terminal/order-book-dom
- https://openmarket.xyz/learn/core/terminal/volume-stats
- https://openmarket.xyz/learn/core/terminal/liquidity-stats
- https://openmarket.xyz/learn/core/terminal/market-stats
- https://openmarket.xyz/learn/core/terminal/trade-and-liquidations
- https://openmarket.xyz/learn/core/terminal/watchlist
- https://openmarket.xyz/learn/core/k-script
- https://openmarket.xyz/learn/core/hub/overview
- https://openmarket.xyz/learn/core/hub/k-script-hub
- https://openmarket.xyz/learn/core/academy
- https://openmarket.xyz/learn/order-flow
- https://openmarket.xyz/learn/order-flow/footprint
- https://openmarket.xyz/learn/order-flow/footprint/playbook
- https://openmarket.xyz/learn/order-flow/footprint/settings-reference
- https://openmarket.xyz/learn/order-flow/tpo
- https://openmarket.xyz/learn/order-flow/tpo/playbook
- https://openmarket.xyz/learn/order-flow/tpo/settings-reference
- https://openmarket.xyz/learn/charting
- https://openmarket.xyz/learn/charting/drawing-tools
- https://openmarket.xyz/learn/charting/themes-and-appearance
- https://openmarket.xyz/learn/charting/workspaces-and-widgets
- https://openmarket.xyz/learn/indicators
- https://openmarket.xyz/learn/options
- https://openmarket.xyz/learn/options/concepts
- https://openmarket.xyz/learn/options/dashboard
- https://openmarket.xyz/learn/options/gex-profile
- https://openmarket.xyz/learn/options/gex-heatmap
- https://openmarket.xyz/learn/options/gex-curve
- https://openmarket.xyz/learn/options/flow
- https://openmarket.xyz/learn/options/flow-by-expiry
- https://openmarket.xyz/learn/options/flow-pulse
- https://openmarket.xyz/learn/options/iv-smile
- https://openmarket.xyz/learn/options/term-structure
- https://openmarket.xyz/learn/options/surface
- https://openmarket.xyz/learn/options/vol-matrix
- https://openmarket.xyz/learn/options/implied-move
- https://openmarket.xyz/learn/referrals/overview
- https://openmarket.xyz/learn/faq/alerts/where-to-create-alerts （2026-10-26）
- https://openmarket.xyz/learn/faq/alerts/alerts-on-phone-discord-telegram （2026-10-26）
- https://openmarket.xyz/learn/faq/alerts/alerts-on-indicators-and-scripts （2026-10-26）
- https://openmarket.xyz/learn/faq/trading-brokers/trade-or-connect-a-broker （2026-10-26）

wrun（脚本）：
- https://openmarket.xyz/wrun
- https://openmarket.xyz/wrun/llms.txt （完整目录，只取标题）
- https://openmarket.xyz/wrun/getting-started/the-editor
- https://openmarket.xyz/wrun/getting-started/write-with-ai
- https://openmarket.xyz/wrun/core-concepts/what-you-can-read
- https://openmarket.xyz/wrun/functions/ta-library
- https://openmarket.xyz/wrun/functions/alerts
- https://openmarket.xyz/wrun/functions/publishing
- https://openmarket.xyz/wrun/strategies/overview
- https://openmarket.xyz/wrun/strategies/reading-the-tester

API 文档：
- https://openmarket.xyz/docs
- https://openmarket.xyz/docs/introduction
- https://openmarket.xyz/docs/exchanges
- https://openmarket.xyz/docs/rate-limits
- https://openmarket.xyz/docs/releases/overview
- https://openmarket.xyz/docs/releases/changelog
- https://openmarket.xyz/api

博客与其他：
- https://openmarket.xyz/ （首页）
- https://openmarket.xyz/download （下载页，2026-10-26）
- https://openmarket.xyz/blog （19 篇文章列表）
- https://openmarket.xyz/blog/v3-launch
- https://openmarket.xyz/blog/price-alerts-launch
- https://openmarket.xyz/blog/qol-updates
- https://openmarket.xyz/blog/suites-launch
- https://openmarket.xyz/blog/kscreener-khubs-launch
- https://openmarket.xyz/blog/second-candlesticks-and-orderbook-heatmaps
- https://openmarket.xyz/blog/liquidation-heatmaps-for-hyperliquid
- https://openmarket.xyz/blog/us-equity-market-launch
- https://openmarket.xyz/blog/synoptic-news-feed-launch
- https://openmarket.xyz/blog/footprint-launch
- https://openmarket.xyz/blog/tpo-and-agg-hybrid-tpo-launch
- https://openmarket.xyz/blog/agg-volume-footprint-launch
- https://openmarket.xyz/blog/summer-2025-update
- https://openmarket.xyz/blog/volume-profile-visible-range
- https://openmarket.xyz/terms
- https://openmarket.xyz/privacy
- https://openmarket.xyz/chart/ 、/chart/console/agents 、/chart/console/plans （都是 JS 外壳，无内容）

旧版与第三方（只用于「未证实 / 旧版」）：
- https://www.kiyotaka.ai/user-guides/llms.txt 及其中的 terminal、dashboard、liquidations、k-script、k-screener、hub、execution、referrals 各页 `.md`
- https://docs.kiyotaka.ai/user-guides/core/chart 、/core/dashboard 、/getting-started/faq/is-kiyotaka-free 、/getting-started/faq/is-there-an-api-key 、/core/academy 、/core/terminal/market-stats
- https://kiyotaka.ai/user-guides/execution/first-trade
- https://www.kiyotaka.ai/kscript/getting-started/overview.md
- https://iq.wiki/wiki/openmarket 、https://iq.wiki/wiki/openmarket/milestones
- https://www.findmymoat.com/tools/openmarket 、https://www.findmymoat.com/vs/openmarket-vs-tradingview

---

[#157]: https://github.com/XartLab/KATANAview/issues/157
[#162]: https://github.com/XartLab/KATANAview/issues/162
[#170]: https://github.com/XartLab/KATANAview/issues/170
[#171]: https://github.com/XartLab/KATANAview/issues/171
[#172]: https://github.com/XartLab/KATANAview/issues/172
[#173]: https://github.com/XartLab/KATANAview/issues/173
[#181]: https://github.com/XartLab/KATANAview/issues/181
[#350]: https://github.com/XartLab/KATANAview/issues/350
[#382]: https://github.com/XartLab/KATANAview/issues/382
[#451]: https://github.com/XartLab/KATANAview/issues/451
[#464]: https://github.com/XartLab/KATANAview/issues/464
[#468]: https://github.com/XartLab/KATANAview/issues/468
[#586]: https://github.com/XartLab/KATANAview/issues/586
[#590]: https://github.com/XartLab/KATANAview/issues/590
[#591]: https://github.com/XartLab/KATANAview/issues/591
[#593]: https://github.com/XartLab/KATANAview/issues/593
[#594]: https://github.com/XartLab/KATANAview/issues/594
[#606]: https://github.com/XartLab/KATANAview/issues/606
[#634]: https://github.com/XartLab/KATANAview/issues/634
[#636]: https://github.com/XartLab/KATANAview/issues/636
[#637]: https://github.com/XartLab/KATANAview/issues/637
[#638]: https://github.com/XartLab/KATANAview/issues/638
[#680]: https://github.com/XartLab/KATANAview/issues/680
[#684]: https://github.com/XartLab/KATANAview/issues/684
[#686]: https://github.com/XartLab/KATANAview/issues/686
[#687]: https://github.com/XartLab/KATANAview/issues/687
[#688]: https://github.com/XartLab/KATANAview/issues/688
[#689]: https://github.com/XartLab/KATANAview/issues/689
[#690]: https://github.com/XartLab/KATANAview/issues/690
[#691]: https://github.com/XartLab/KATANAview/issues/691
[#692]: https://github.com/XartLab/KATANAview/issues/692
[#693]: https://github.com/XartLab/KATANAview/issues/693
[#697]: https://github.com/XartLab/KATANAview/issues/697
[#698]: https://github.com/XartLab/KATANAview/issues/698
[#699]: https://github.com/XartLab/KATANAview/issues/699
[#701]: https://github.com/XartLab/KATANAview/issues/701
[#703]: https://github.com/XartLab/KATANAview/issues/703
[#706]: https://github.com/XartLab/KATANAview/issues/706
[#726]: https://github.com/XartLab/KATANAview/issues/726
[#733]: https://github.com/XartLab/KATANAview/issues/733
[#743]: https://github.com/XartLab/KATANAview/issues/743
[#749]: https://github.com/XartLab/KATANAview/issues/749
[#780]: https://github.com/XartLab/KATANAview/issues/780
[#797]: https://github.com/XartLab/KATANAview/issues/797
[#827]: https://github.com/XartLab/KATANAview/issues/827
[#828]: https://github.com/XartLab/KATANAview/issues/828
[#830]: https://github.com/XartLab/KATANAview/issues/830
[#832]: https://github.com/XartLab/KATANAview/issues/832
[#833]: https://github.com/XartLab/KATANAview/issues/833
[#834]: https://github.com/XartLab/KATANAview/issues/834
[#838]: https://github.com/XartLab/KATANAview/issues/838
[#839]: https://github.com/XartLab/KATANAview/issues/839
[#840]: https://github.com/XartLab/KATANAview/issues/840
[#852]: https://github.com/XartLab/KATANAview/issues/852
[#859]: https://github.com/XartLab/KATANAview/issues/859
[#860]: https://github.com/XartLab/KATANAview/issues/860
[#867]: https://github.com/XartLab/KATANAview/issues/867
[#874]: https://github.com/XartLab/KATANAview/issues/874
[#875]: https://github.com/XartLab/KATANAview/issues/875
[#880]: https://github.com/XartLab/KATANAview/issues/880
[#882]: https://github.com/XartLab/KATANAview/issues/882
[#884]: https://github.com/XartLab/KATANAview/issues/884
[#886]: https://github.com/XartLab/KATANAview/issues/886
[#887]: https://github.com/XartLab/KATANAview/issues/887
[#888]: https://github.com/XartLab/KATANAview/issues/888
[#889]: https://github.com/XartLab/KATANAview/issues/889
[#891]: https://github.com/XartLab/KATANAview/issues/891
[#894]: https://github.com/XartLab/KATANAview/issues/894
[#898]: https://github.com/XartLab/KATANAview/issues/898
[#903]: https://github.com/XartLab/KATANAview/issues/903
[#912]: https://github.com/XartLab/KATANAview/issues/912
[#914]: https://github.com/XartLab/KATANAview/issues/914
[#917]: https://github.com/XartLab/KATANAview/issues/917
[#918]: https://github.com/XartLab/KATANAview/issues/918
[#920]: https://github.com/XartLab/KATANAview/issues/920
[#921]: https://github.com/XartLab/KATANAview/issues/921
[#923]: https://github.com/XartLab/KATANAview/issues/923
[#924]: https://github.com/XartLab/KATANAview/issues/924
[#928]: https://github.com/XartLab/KATANAview/issues/928
[#929]: https://github.com/XartLab/KATANAview/issues/929
[#932]: https://github.com/XartLab/KATANAview/issues/932
[#935]: https://github.com/XartLab/KATANAview/issues/935
[#728]: https://github.com/XartLab/KATANAview/issues/728
[#744]: https://github.com/XartLab/KATANAview/issues/744
[#854]: https://github.com/XartLab/KATANAview/issues/854
[#858]: https://github.com/XartLab/KATANAview/issues/858
[#862]: https://github.com/XartLab/KATANAview/issues/862
[#938]: https://github.com/XartLab/KATANAview/issues/938
[#939]: https://github.com/XartLab/KATANAview/issues/939
[#940]: https://github.com/XartLab/KATANAview/issues/940
[#941]: https://github.com/XartLab/KATANAview/issues/941
[#942]: https://github.com/XartLab/KATANAview/issues/942
[#943]: https://github.com/XartLab/KATANAview/issues/943
[#944]: https://github.com/XartLab/KATANAview/issues/944
[#945]: https://github.com/XartLab/KATANAview/issues/945
[#946]: https://github.com/XartLab/KATANAview/issues/946
[#947]: https://github.com/XartLab/KATANAview/issues/947
[#948]: https://github.com/XartLab/KATANAview/issues/948
[#949]: https://github.com/XartLab/KATANAview/issues/949
[#950]: https://github.com/XartLab/KATANAview/issues/950
[#951]: https://github.com/XartLab/KATANAview/issues/951
[#952]: https://github.com/XartLab/KATANAview/issues/952
[#953]: https://github.com/XartLab/KATANAview/issues/953
[#954]: https://github.com/XartLab/KATANAview/issues/954
[#955]: https://github.com/XartLab/KATANAview/issues/955
[#956]: https://github.com/XartLab/KATANAview/issues/956
[#957]: https://github.com/XartLab/KATANAview/issues/957
[#958]: https://github.com/XartLab/KATANAview/issues/958
[#959]: https://github.com/XartLab/KATANAview/issues/959
[#960]: https://github.com/XartLab/KATANAview/issues/960
[#961]: https://github.com/XartLab/KATANAview/issues/961
[#962]: https://github.com/XartLab/KATANAview/issues/962
[#963]: https://github.com/XartLab/KATANAview/issues/963
[#964]: https://github.com/XartLab/KATANAview/issues/964
[#965]: https://github.com/XartLab/KATANAview/issues/965
[#966]: https://github.com/XartLab/KATANAview/issues/966
[#967]: https://github.com/XartLab/KATANAview/issues/967
[#1995]: https://github.com/XartLab/KATANAview/issues/1995
[#2043]: https://github.com/XartLab/KATANAview/issues/2043
