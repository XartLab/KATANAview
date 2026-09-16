# TradingView 官方 Widget × KATANAview 面板对照矩阵

调研日期：2026-09-06。范围：CERE-357 子任务——盘点 TradingView 官方公开免费 widget 目录
（`widget-docs`），映射到 KATANAview 51 个已注册、真实可达的面板/路由，产出可执行的复用清单。

**执行边界**：本任务只读研究，只写 `docs/research/tradingview-widgets/**` 和
`.scratch/tv-widget-catalog/**`；不改动任何面板实现、不下载/不提交任何受许可 vendor bundle、
不接触 secrets、不评审已接受的 UX 决策。所有"建议"都是建议，不是已批准承诺——按仓库规则
（`docs/DEVELOPMENT_PIPELINE.md`），只有人类接受后才能写入 UX ledger 或进入 OpenSpec change。

## 0. 方法论与证据边界

- **面板/路由清单**：直接读 `components/terminal/panel-registry.tsx` 的 `PANEL_SPECS`
  数组核实——51 项，与 Multica CERE-357 母票登记的"51 项全集"吻合。不是猜测或旧文档抄录。
  完整清单见 [`katanaview-panels.json`](./katanaview-panels.json)（已验证 JSON 可解析，
  51 项与 5 个分类边界一一对应）。
- **官方 widget 事实**：由后台调研 agent 逐页抓取 `widget-docs` 官方站点得到，25 个 widget、
  9 个官方分类（Charts / Watchlists / Tickers / Heatmaps / Screeners / Symbol Details /
  News / Calendars / Economics），25 个 widget 目录页 + 17 个格式/教程/FAQ 页全部抓取成功、
  零 404。原始抓取记录见 `.scratch/tv-widget-catalog/raw-widget-facts.json`（未纳入 git 提交
  范围之外，属调研工作文件）。
- **已知的证据缺口（诚实记录，不猜测）**：
  1. 每个 widget 自己的目录页是客户端渲染的"配置器"应用，静态抓取只能拿到一段营销文案和
     `type: iframe` / `type: Web Component` 标签，拿不到真实的 HTML attribute / JSON option
     完整列表。属性名主要靠 `dynamic-symbols` 教程里的可运行示例代码反推，覆盖不全。
  2. **口径矛盾，未擅自下结论**：`Company Profile`、`Technical Analysis` 两个 widget 的目录页
     标注格式是 `Web Component`，但官方 `dynamic-symbols` 教程给出的可运行示例却是用旧版
     `embed-widget-symbol-profile.js` / `embed-widget-technical-analysis.js` iframe 脚本嵌入
     的。可能是遗留 iframe 版本仍然可用但未在目录页上作为"备选格式"公开列出，也可能是教程没
     跟上迁移——原样记录为未解决，本矩阵里两个 widget 的 `formats_supported` 只按目录页当前
     声明的 Web Component 处理，不假设 iframe 备选一定存在。
  3. `tv-link-open`（Web Component 符号点击拦截事件）只在 `tv-mini-chart` 和 `tv-ticker-tag`
     两个 widget 的官方教程里有直接代码示例验证；教程原文称该机制"广泛适用于 TradingView 的
     Web Component widget 生态"，本矩阵据此把其余 Web Component widget 标注为"架构上应可用，
     未逐个验证"，不当作已确认事实。
  4. 未抓取 `Available Markets`（交易所/数据覆盖清单）页面，因此港股/A 股/北交所具体哪些代码
     在 TradingView 侧有数据未逐个核实——只确认了官方 FAQ 的通用规则（股票延迟播出、按交易所
     授权覆盖、外汇/加密实时）。
  5. 未抓取 accessibility / solutions / theme-builder / whats-new 页面，超出本轮范围。
  6. Attribution/品牌移除的具体政策（免费还是需要商务合作）官方文档没有公开写明，只知道要走
     联系表单个案处理——不能假设免费，也不能假设一定收费。
- **Code Intel Pipeline**：按 `AGENTS.md` 要求，在做仓库结构分析前先跑了
  `code-intel "<repo>" --mode lite`（`outcome: completed`，5902 个已验证 anchor，0 结构失败）。
  本次任务是文档调研而非架构改动，未跑 `normal`/`full` 模式，因此没有
  `diagnosis.hospital-view` / `understanding.md` 产物——诚实记录为未生成，而不是假装跑过。
  面板清单的准确性改由直接读取 `panel-registry.tsx` 源码核实，不依赖 hospital/understanding。

## 1. 已经集成的 TradingView 产品——先厘清，避免和公开 widget 目录混淆

| 产品 | 位置 | 许可类别 | 与本次调研的关系 |
| --- | --- | --- | --- |
| TradingView **Trading Terminal (TT) v31.2.0** | `packages/tv-chart`（`@katana/terminal`），被 `tvterminal` 面板消费 | 受许可闭源 vendor bundle（`vendor/charting_library/` 2930 个哈希分片，不可反编译） | **不属于**本次调研范围。这是 TradingView 的付费 Charting Library/Trading Platform 产品线，和公开免费的 `widget-docs` widget 是两个不同的商业产品。`AGENTS.md` 明确禁止提交受许可限制的 vendor bundle，本任务也明确禁止下载受限 vendor bundle——本报告完全不触碰这条产品线的实现，只在此说明边界。 |
| TradingView **Advanced Chart**（经典 `widgetembed` iframe） | `components/terminal/panels/web-embed.tsx` 的硬编码预设 URL | 公开免费 widget（本次目录内） | 这是仓库里**唯一**已存在的公开 widget 接入点，但只是"网页"逃生舱面板里的一条预设链接（写死 `NASDAQ:AAPL`），没有符号联动、没有主题跟随、没有 `tvwidgetsymbol` 同步——是临时性的，不是正式适配。 |

**为什么这个区分重要**：任务里提到的"经纪商 widget"、"高级图表"如果不做这个区分，很容易把
"已经有 TV 图表了"和"已经用了 TV 官方免费 widget"混为一谈。TT 是完全独立的付费产品，本报告
第 2–4 节讨论的全部是 `widget-docs` 目录下的 25 个免费 widget。

## 2. TradingView 官方 widget 全目录（25 个，9 类）

结构化数据见 [`catalog.json`](./catalog.json)（每个 widget 的 URL / 格式 / 符号支持 / 联动机制
/ 主题尺寸 / 数据限制 / 归属要求全部带来源）和 [`catalog.csv`](./catalog.csv)（同一数据的表格
镜像，便于筛选/透视）。

| 官方分类 | Widget | 格式 | 符号维度 |
| --- | --- | --- | --- |
| Charts | Advanced Chart | iframe | single |
| Charts | Symbol Overview | iframe | single |
| Charts | Mini Chart | Web Component | single |
| Charts | Seasonal Chart | Web Component | single |
| Watchlists | Market Summary | Web Component | multi |
| Watchlists | Market Overview | Web Component | multi |
| Watchlists | Market Data | Web Component | multi |
| Watchlists | World Market Summary | Web Component | multi |
| Tickers | Ticker Tape | Web Component | multi |
| Tickers | Ticker Tag | Web Component | single |
| Tickers | Single Ticker | Web Component | single |
| Tickers | Tickers | Web Component | multi |
| Heatmaps | Stock Heatmap | iframe | multi/market-wide |
| Heatmaps | Crypto Coins Heatmap | iframe | multi/market-wide |
| Heatmaps | Forex Table | Web Component | multi |
| Heatmaps | ETF Heatmap | iframe | multi/market-wide |
| Screeners | Screener | iframe | multi |
| Screeners | Cryptocurrency Market | iframe | multi |
| Symbol Details | Symbol Info | iframe | single |
| Symbol Details | Technical Analysis | Web Component* | single |
| Symbol Details | Fundamental Data | iframe | single |
| Symbol Details | Company Profile | Web Component* | single |
| News | Top Stories | iframe | single/市场全局 |
| Calendars | Economic Calendar | iframe | none |
| Economics | Economic Map | Web Component | none |

`*` = 存在 §0.2 所述的口径矛盾，教程示例用的是旧版 iframe 脚本。

**明确不存在的品类**（核实过、不是遗漏）：

- **官方 widget 目录里没有 broker / 经纪商执行类 widget**。经纪商对接能力属于另一条受许可的
  Trading Platform 产品线（与仓库已集成的 `@katana/terminal` 同宗），不在这份免费 widget 目录
  里。KATANAview 的 `order`/`ticket`/`alerts`/`journal`/`hotkeys` 面板域没有对应的公开 widget
  可用。
- **官方 widget 目录里没有订单簿深度热力图**。`Stock Heatmap`/`Crypto Coins Heatmap`/
  `ETF Heatmap`/`Forex Table` 全部是"市值/成交量/涨跌幅"维度的市场表现热力图，和 KATANAview
  的 `liquidity`（流动性热力图）、`liquidation`（清算热力图）面板画的是完全不同的东西——前者
  是价格/市值截面，后者是订单簿/衍生品强平数据。这两类面板**不适用**任何官方 widget。

## 3. 逐面板对照结论（按 KATANAview 5 类分组）

完整逐 widget 理由见 `catalog.json`；这里给出按面板汇总的结论表。分类含义：

- **已集成**：仓库里已存在等价接入（可能只是临时/ad hoc）
- **直接可嵌入**：不需要符号映射或联动改造，官方 embed 代码即可用
- **需要适配器**：widget 可用，但要接入 KATANAview 品种格式/联动组/数据模型需要一层封装
- **仅供参考**：语义相近但不建议直接替换/嵌入，可做设计参考或独立并列展示
- **不适用**：官方目录没有对应能力，或与面板语义冲突

### 市场类

| 面板 | 结论 | 对应 widget | 说明 |
| --- | --- | --- | --- |
| 市场总览 marketoverview | 需要适配器 | Market Summary / Market Overview | 二者功能高度重叠，选一个即可；需符号映射 |
| 指数条带 indexstrip | 需要适配器（成本最低） | Ticker Tape / World Market Summary | Ticker Tape 是本目录里改造成本最低的强匹配之一 |
| 自选股 watchlist | 需要适配器 | Mini Chart / Ticker Tag / Market Data | Ticker Tag 是任务点名的首波候选（逐行内联标签） |
| K线图表 chart | 不适用 | Advanced Chart（已有更强方案） | chart 面板已用 lightweight-charts 走自建联动/主题体系，且 widget 不接受自定义数据源 |
| 热力图 heatmap | **直接可嵌入** | Stock/Crypto/ETF Heatmap | 不绑定我们自己的品种表，官方 embed 代码即可用；本目录里最"零改造"的强匹配 |
| 快涨快跌扫描 marketscan | 仅供参考 | Market Data | 无法接入我们自己的扫描规则（widget 无自定义 feed） |

### 资产类

| 面板 | 结论 | 对应 widget | 说明 |
| --- | --- | --- | --- |
| 财务报表 financials | 需要适配器 | Fundamental Data / Company Profile | 任务点名首波候选；需确认 A 股覆盖率（证据缺口） |
| 基本面 fundmetrics | 需要适配器 | Symbol Info / Fundamental Data | 补充卡片，非替换 |
| 股东结构 shareholding | 不适用 | （Company Profile 语义不符） | Company Profile 是公司简介/行业分类，不是持股结构，不应互相替代 |
| 股息 dividends | 仅供参考 | Fundamental Data 的子集 | 股息数据混在 Fundamental Data 里，非独立对应 |
| 期权链 options / 期权分析 optanalytics | 不适用 | — | 官方目录无期权链/期权分析类 widget |
| 外汇监控 fx | **直接可嵌入** | Forex Table | fx-monitor 已有"交叉汇率/央行"两个 tab，语义直接对应 |

### 研究类

| 面板 | 结论 | 对应 widget | 说明 |
| --- | --- | --- | --- |
| 筛选器 screener | 仅供参考 | Screener / Cryptocurrency Market | TV 侧是 TV 自己的品种池和筛选条件，只能并列展示，不能替换我们的筛选逻辑 |
| 板块轮动 rotation / 概念成分 concepts / 相关性 correlation / AI 分析 ai / 预测市场 prediction / 情报时间线 intel | 不适用 | — | 官方目录无语义对应品类 |
| 资讯 news | 需要适配器 | Top Stories | 任务点名首波候选；只能作为并列补充新闻源，不替换现有新闻面板（数据源不同） |
| 市场情绪 sentiment | 需要适配器（弱相关） | Technical Analysis | 语义邻近但不等价：TA 是技术指标共识评级，非舆情情绪 |
| 财经日历 events | **直接可嵌入** | Economic Calendar | 语义完全对应，不需要绑定品种，任务点名首波，本目录里最干净的候选 |
| 网页 web | 已集成（ad hoc） | Advanced Chart | 预设已存在但未做符号联动，建议后续正式化而非新建 |

### 交易类（T03 订单流微观结构 + T07 账户执行）

| 面板 | 结论 | 说明 |
| --- | --- | --- |
| 盘口深度 orderbook、逐笔成交 tape、Tick Stream tickstream、深度分布 depthprofile、足迹图 footprint、TPO tpo、流动性热力图 liquidity、清算热力图 liquidation、订单流图 orderflowchart、订单流摘要 flowsummary、订单流调试 orderflowdebug | **不适用** | 官方 widget 目录没有 DOM/Footprint/订单簿深度/逐笔成交类产品 |
| 持仓&订单 order、下单票 ticket、告警 alerts、交易日志 journal、热键中心 hotkeys | **不适用** | 官方目录无 broker 类 widget，执行相关能力是 KATANAview 自己的 Execution Gateway 语义 |
| TV终端 tvterminal | 已集成（另一产品线） | 用的是付费 Trading Terminal，不是本目录的免费 widget，无需也不应降级替换 |

### 量化类（T08/T09）

全部**不适用**：`backtest`、`viz`、`vbtstats`、`vbtsweep`、`vbtmonthly`、`vbtmaemfe`、
`stresstest`、`evidence`、`portanalytics`——回测/组合分析/统计类能力不属于 TradingView 公开
widget 覆盖范围。

## 4. 首波产品旅程建议（推荐，非已批准承诺）

按用户/任务给出的首波方向（公司详情、新闻/日历、市场总览与市场热力图、内联标签预览），结合
上表"直接可嵌入"和"改造成本最低的需要适配器"两类，给出四条具体旅程：

### J1 财经日历直接嵌入（成本最低，建议最先做）

- **旅程**：用户打开"财经日历"面板 → 看到官方 Economic Calendar widget（按国家/货币/重要性
  过滤）→ 不需要任何符号映射即可展示。
- **为什么优先**：本目录唯一"直接可嵌入 + 无符号依赖"的高置信匹配，教程链路（widget-formats
  →基础 embed）足够，不依赖未解决的口径矛盾项。
- **需要验证**（不是本任务范围，留给实现 Agent）：Web Component 版是否也存在（本次只确认了
  `type: iframe`）；容器高度、时区设置（`Asia/Shanghai`，参照 `tv-terminal.tsx` 现有约定）。

### J2 市场热力图直接嵌入

- **旅程**：用户打开"热力图"面板 → 按股票/ETF/加密三个 tab 切换官方 Stock/ETF/Crypto Heatmap
  → 不需要绑定自己的品种表。
- **风险**：需要与现有 `heatmap.tsx`（市值/成交量/成交额）的自研版本共存或并列——是新增一个
  数据源选项，还是替换，属于产品决策，本报告不代自行拍板。

### J3 品种详情卡片（Fundamental Data + Company Profile + Symbol Info）

- **旅程**：`financials`/`fundmetrics` 面板增加一个"来自 TradingView"的补充卡片区，用当前面板
  已解析出的品种代码，经符号映射（`AAPL→NASDAQ:AAPL`、`600519.SS→SSE:600519` 等，映射表见
  `katanaview-panels.json` 的 `symbol_universe_sample`）后传入 Fundamental Data / Company
  Profile / Symbol Info widget。
- **必须先确认**（阻断项）：A 股/北交所在 TradingView 的数据覆盖（未抓取 Available Markets
  页面）；`tvwidgetsymbol` 同步在 iframe 格式下需要宿主页处理查询参数，和 Web Component 的
  `tv-link-open` 是两套不同机制，不能混用同一套封装代码。

### J4 内联品种标签预览（Ticker Tag / Mini Chart）

- **旅程**：`watchlist`/`marketoverview`/`pokieticker` 面板逐行加一个 Ticker Tag（logo + 当日
  涨跌 + hover 迷你图），点击时通过已确认可用的 `tv-link-open` 拦截默认跳转、改为触发我们自己
  的 `onSelect`/联动组路由。
- **优势**：这是本目录里唯一同时具备"官方教程直接验证过 `tv-link-open`"+"UI 形态与现有行贴合"
  两个条件的候选，工程不确定性最低。
- **风险**：`tv-link-open` 只在 `tv-mini-chart`/`tv-ticker-tag` 两个 widget 上有官方示例验证，
  没有逐个 widget 复核；祖先容器 `overflow:hidden` 会裁掉 hover 弹层，需要检查现有行容器样式。

## 5. 关键限制清单（写实施票前必须知道）

1. **没有自定义数据源/行情 API**：官方原文确认 widget 只能显示 TradingView 自己的数据，
   没有办法喂自己的 mock/回放/实盘数据进去，也拿不到 widget 内部的实时报价数据流出来。任何
   "用 widget 展示我们自己数据"的想法在架构上不成立。
2. **股票数据延迟播出，外汇/加密实时**：这个规则不因 TradingView 付费账号而改变。
3. **符号格式不通用**：KATANAview 内部品种代码（`AAPL`、`0700.HK`、`600519.SS`、`EURUSD`、
   `XAUUSD`……）与 TradingView 的 `EXCHANGE:TICKER` 格式不一致，任何 quoteBound 面板要接
   widget 都需要一层符号映射适配器——这是"需要适配器"分类占比最高（17/25 个 widget 映射
   实例）的直接原因。
4. **两种格式的联动机制完全不同**：iframe 靠 `largeChartUrl` + 宿主页 `tvwidgetsymbol` 查询
   参数触发整页跳转；Web Component 靠 `tv-link-open` CustomEvent 在页面内拦截。**不要假设
   所有 widget 都支持事件式回调**——iframe 格式从架构上就没有这个能力。
5. **市场热力图 ≠ 订单簿流动性热力图**：官方 widget 目录完全不提供后者，`liquidity`/
   `liquidation` 两个面板域没有任何官方 widget 可用。
6. **归属/品牌移除不是自助开关**：faq/general 把两类移除请求都导向联系表单，不能假设免费。
7. **没有官方 broker widget**：经纪商执行能力在另一条受许可产品线（Trading Platform），公开
   widget 目录里不存在。

## 6. 未知项与后续边界（诚实记录，不外推）

- Available Markets（交易所覆盖清单）未抓取——A 股/北交所具体数据可用性需要单独核实，是 J3
  旅程的阻断项。
- `Company Profile`/`Technical Analysis` 的 iframe 备选格式是否真实存在（教程 vs 目录页矛盾）
  未解决。
- `tv-link-open` 除 `tv-mini-chart`/`tv-ticker-tag` 外未逐个 widget 验证。
- Legacy Ticker / Legacy Ticker Tape / Legacy Mini Chart（faq/general 提及但当前目录页未单独
  列出）是否仍可通过未公开链接的 iframe 脚本使用，未确认。
- 归属/品牌移除的具体政策（是否收费、是否需要企业合作）未公开，未核实。
- 本报告的"建议""首波旅程"均为待验证 hypothesis，不是已接受的产品承诺——按
  `docs/PRODUCTIZATION_READINESS.md` 的方法论，只有人类确认后才能写入 UX ledger 或进入
  OpenSpec change；另一位实现方 Agent 拥有实现所有权，本报告不代其决定范围或做实现。

## 7. 引用来源清单

| 用途 | URL | 抓取日期 |
| --- | --- | --- |
| Widget 总目录 | <https://www.tradingview.com/widget-docs/widgets/> | 2026-09-06 |
| 格式说明（iframe vs Web Component） | <https://www.tradingview.com/widget-docs/widget-formats/> | 2026-09-06 |
| Web Component 符号点击拦截 | <https://www.tradingview.com/widget-docs/tutorials/web-components/custom-links/> | 2026-09-06 |
| Web Component 主题/样式 | <https://www.tradingview.com/widget-docs/tutorials/web-components/styling-and-themes/> | 2026-09-06 |
| 数据限制 FAQ | <https://www.tradingview.com/widget-docs/faq/data/> | 2026-09-06 |
| 通用 FAQ（归属/品牌/日志） | <https://www.tradingview.com/widget-docs/faq/general/> | 2026-09-06 |
| 入门总览 | <https://www.tradingview.com/widget-docs/getting-started/> | 2026-09-06 |
| 教程索引 | <https://www.tradingview.com/widget-docs/tutorials/> | 2026-09-06 |
| iframe 符号导航机制 | <https://www.tradingview.com/widget-docs/tutorials/iframe/build-page/navigation/> | 2026-09-06 |
| iframe 动态符号（`tvwidgetsymbol` 支持列表） | <https://www.tradingview.com/widget-docs/tutorials/iframe/build-page/dynamic-symbols/> | 2026-09-06 |
| iframe 尺寸设置 | <https://www.tradingview.com/widget-docs/tutorials/iframe/set-widget-size/> | 2026-09-06 |
| Web Component 配置教程 | <https://www.tradingview.com/widget-docs/tutorials/web-components/configuring/> | 2026-09-06 |
| Web Component 布局/尺寸 | <https://www.tradingview.com/widget-docs/tutorials/web-components/layout-and-sizing/> | 2026-09-06 |
| 25 个具体 widget 各自目录页 | 见 `catalog.json` 每条 `doc_url` | 2026-09-06 |
