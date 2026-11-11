# 界面术语表

界面里的中文名与英文名的对照与定稿清单：指标、图型、画图工具、面板、设置项，以及常用的交易词。给后面的批量改名和批量翻译（[ADR 0034](architecture/adr/README.md)）当统一输入。
来由与验收见 issue #1454；调研底稿是 2026-10-30 的 i18n 调研。

**状态：已定稿（用户 2026-10-31，#1486）。** 这张票只出表，不改代码里的名字；改名留到后面批量做。

## 1. 说明

### 1.1 放在这里的理由

[glossary.md](glossary.md) 与 [chart/GLOSSARY.md](../packages/chart/GLOSSARY.md) 是**概念**的词汇表：一个词一段话，定义它是什么、避免什么（[领域文档](agents/domain.md)）。
这里是**名字**的对照表：几百行「现名 / 建议名 / 英文原名 / 出处」，读法是查表和批量替换，不适合写进概念词汇表。所以新开 `docs/terms.md`，在 [glossary-map.md](glossary-map.md) 里挂一行。
两边的关系：概念上的区分（价格告警与磁带提醒不是一回事、面板不叫窗口）仍以词汇表为准；名字叫什么以这张表为准。

### 1.2 方向与规则

- 用户 2026-10-30 定：英文照专业软件的业内叫法（ATAS X、TradingView 的英文界面名）；中文术语表定稿后再批量翻译（issue #1454 正文引述）。
- 中文以 TradingView 中文版（cn.tradingview.com）与 ATAS 中文站（atas.net/cn）为准。两者都没有的，列为自译，标出来，不当成有出处。
- 两个参照不一致时，不替用户选，放进第 2 节。
- 有意不跟参照的地方（例如「成交量」不跟 TV 的「交易量」）写明理由，集中在争议 6。

### 1.3 列与记号

列：现名（中文）、建议名（中文）、英文原名、出处、理由、类。建议名写「保持」或「=」是核对后不改；写「待核对」是没有找到权威来源，**不是**我编了一个。

四类冲突（「类」列，一行可以同属两类）：

- **S 同一个东西几种叫法**：我们自己内部不一致。
- **R 跟参照不一致**：与 TV 中文版或 ATAS 中文站的叫法不同。
- **C 自造词**：参照里没有，是我们自译或自拟（音译、意译）。
- **D 一个词指两样东西**：同一个名字在界面里指不同的东西（或缩写撞车）。

没有冲突的行，类列为空。

### 1.4 出处缩写与读取日期

所有网页出处读取日期都是 **2026-10-30**，用 WebFetch 读。读不到的写「待核对」。

| 缩写 | 页面 |
|---|---|
| TV指 | cn.tradingview.com 内置指标文件夹（标题列表）https://cn.tradingview.com/support/folders/43000587405/ |
| TV绘 | cn.tradingview.com 绘图工具文件夹（标题列表）https://cn.tradingview.com/support/folders/43000547459/ |
| TV型 | cn.tradingview.com 图表类型页 https://cn.tradingview.com/support/solutions/43000703407/ |
| TV深 | cn.tradingview.com 市场深度（DOM）页 https://cn.tradingview.com/support/solutions/43000516459/ |
| TV码 | cn.tradingview.com「商品代码搜索」页 https://cn.tradingview.com/support/solutions/43000746682/（用来读「警报」「自选表」「商品代码」「绘图」） |
| TVen绘 | in.tradingview.com 英文 Drawing tools 页 https://in.tradingview.com/support/solutions/43000703396 |
| TVen型 | in.tradingview.com 英文 Chart types 文件夹 https://in.tradingview.com/support/folders/43000547460-i-d-like-to-learn-more-about-various-chart-types |
| ATAS站 | atas.net/cn/features/ 中文站功能页 https://atas.net/cn/features/ |
| ATAS流 | atas.net/cn/volume-analysis/order-flow/ https://atas.net/cn/volume-analysis/order-flow/ |
| ATAS指 | atas.net/trading-indicators/ https://atas.net/trading-indicators/ |
| ATAS帮 | help.atas.net 英文帮助中心目录 https://help.atas.net/en/support/solutions |
| ATAS研 | 仓库内 `design/katana-console/project/atas.md`：此前对 ATAS 官方 KB 的整理，今天**没有**逐条重读官方页，转述 |
| 代码 | 仓库当前 main（711000ae）的 `indicators.ts`、`drawings.ts`、`shared.ts`、`catalog.ts`、`packages/chart/src/studies/pine/catalog.ts` |

**没读到、不能当出处的：** www.tradingview.com 的英文页（会话的访问清单不放行；英文名里 TV 英文版的指标名取自代码 `en` 字段，没有在 TV 英文页逐条核对，标「待核对」）；TV 中文版里「提醒」「自选」「磁吸」「对象树」「数据窗口」等界面词（帮助中心页没出现，界面本身没进去看）；国内期货与加密圈的通行叫法（没有权威词表，凡靠印象的写「待核对」）；OpenMarket 英文页。
计数是 `src` 与 `packages/*/src` 下 ts / tsx（含测试）里 `grep -o` 的次数，只看量级。

## 2. 有争议的、要用户看的

每条：现状、参照怎么说、我的建议。**已定稿（用户 2026-10-31：全按建议，见 [decisions.md](decisions.md)）**；批量改名照下面的建议做。

### 争议 1：Footprint 叫「足迹」还是「成交量轨迹」

- 现状：图型菜单与设置按钮叫「成交量轨迹」（23 处）；快捷键表（「足迹内容」「足迹显示」）、设置里的「第二足迹」、指标分类「足迹与分布」叫「足迹」（109 处）；同一界面两个名字，用户会当成两种图。
- 参照：TV 中文版「成交量轨迹图」（TV型）；ATAS 中文站「Footprint 图表」，英文原样保留（ATAS站、ATAS流）。
- **建议：中文「足迹图」，英文 Footprint；「成交量轨迹」作搜索别名写进帮助。** 理由：我们的主底账是 ATAS，用户群是订单流交易者，国内这一圈说「足迹图」（没有权威来源，待核对）；TV 的译名只在 TV 里通行。要严格按参照走的话，次选是「Footprint 图表」（ATAS 中文站的写法），不选「成交量轨迹」。

### 争议 2：「智能磁带」还是 Smart Tape；面板名中英混排

- 现状：目录里「智能磁带」译了，Bid/Ask Tape、Heatmap 没译，「所有价格」译了；「磁带」86 处，「磁带提醒」是一类告警。
- 参照：ATAS 中文站对**模块名**多数保留英文（Smart DOM、Smart Tape、Watchlist、Trading Journal、Replay；只有「图表」「提醒（Alerts）」「市场回放 (Market Replay)」配了中文），对**概念**则翻（吸收、衰竭、失衡、热力图、订单簿）；TV 中文版没有对应的磁带面板。没有任何中文来源用「智能磁带」（ATAS站、ATAS流、TV深都没有）。
- **建议：沿用 ATAS 中文站的规则，模块名保留英文：Smart Tape、Bid/Ask Tape、All Prices，不叫「智能磁带」「所有价格」；Heatmap 面板叫「热力图」（ATAS 中文站自己配了这个词）；「磁带提醒」改「Smart Tape 提醒」；面板说明里写「逐笔成交」帮不认识的人。** 这样「智能磁带」这个自造词（C）退场。

### 争议 3：盘口 / 市场深度 / 订单簿 / DOM

- 现状：「盘口」386 处（指标名四条：盘口深度、盘口价位、盘口力量、盘口强度；分类「盘口」；设置「盘口交易」），「市场深度」46 处，「订单簿」30 处；AGENTS.md 里另叫「盘口梯」。
- 参照：TV 中文版「市场深度又称为DOM或订单簿」（TV深）；ATAS 中文站 DOM →「订单簿」，Smart DOM 保留英文（ATAS流、ATAS站）。「盘口」两边都没有。
- **建议：面板与 Depth of Market 一族叫「市场深度」，数据概念（L2、Order book）叫「订单簿」；「盘口」只保留给最优买卖价（买一 / 卖一）这个意思，不再用来译 DOM。** 指标「盘口深度」会与面板「市场深度」重名，改叫「图上市场深度」。代价：约 380 处文案，批量替换。

### 争议 4：Delta 怎么写

- 现状：「Delta」786 处，同时有「Delta 成交量差」「成交量差 Vol Δ」「CVD 累计成交量差」，「成交量差」只 4 处。
- 参照：TV 中文版「成交量增量」「累计交易量增量」（TV指）；ATAS 中文站保留英文 Delta、CVD（ATAS流）。
- **建议：保留「Delta」「CVD」（跟 ATAS），帮助里写「买卖成交量之差」；「成交量差」「成交量增量」作搜索别名，不再进名字；累计一律「累计」。** 不跟 TV：「成交量增量」读起来像 volume increase，不是买卖之差。

### 争议 5：震荡 / 振荡 / 摆动（Oscillator）

- 现状：名字里三个词都有（震荡 9、振荡 11、摆动 1，指标名里更多）。
- 参照：TV 中文版绝大多数用「震荡」（动量震荡指标、终极震荡指标、克林格震荡指标……），两条用「摆动」（蔡金摆动指标、非趋势价格摆动指标）（TV指）。
- **建议：全部统一「震荡」。** 其中蔡金、DPO 两条有意不跟 TV 的「摆动」。「振荡器」类（价格振荡器 PPO、价格动量振荡 PMO）一并改。

### 争议 6：有意不跟 TV 的几个词（TV 中文与国内通行名不同）

规则是以 TV 为准，下面几处我建议保持现名，需要用户点头：

| 我们的名字 | TV 中文版 | 建议 | 理由 |
|---|---|---|---|
| 成交量 | 交易量 | 保持 | 国内一律「成交量」；466 处已统一 |
| 持仓量 | 未平仓合约 | 保持 | 国内期货通行「持仓量」 |
| 指数平滑异同移动平均线（MACD） | 移动平均收敛/发散指标（MACD） | 保持（界面用「MACD」） | TV 的是直译，国内没人这么叫 |
| 平均真实波幅（ATR） | 真实波幅均值 | 保持 | 国内通行「平均真实波幅」 |
| 自动关键价位 | 自动关键水平 | 保持 | 「价位」全仓库统一（755 处） |
| 自选 | 自选表 | 保持 | 国内通行「自选」「自选股」 |
| 品种 | 商品（代码） | 保持 | 「商品」在国内指 commodity，会误导；见争议 9 |

### 争议 7：告警 / 提醒 / 警报（Alert）

- 现状：「告警」333 处（价格线），「提醒」117 处（磁带提醒），「预警」1 处；术语表现在把两者当两件事。
- 参照：ATAS 中文站「提醒（Alerts）」（ATAS站）；TV 中文版帮助页「警报」（TV码，那页没出现「提醒」）。我们的「告警」两边都没有。
- **建议：统一「提醒」，用修饰语区分：「价格提醒」（跟账户走的价格线）、「Smart Tape 提醒」（磁带上按量上色）。** 「警报」偏重，不跟 TV；「告警」是运维词，对交易者陌生。

### 争议 8：Pitchfork 家族叫「干草叉」还是「分叉线」

- 现状：干草叉、Schiff 干草叉（拉丁字母夹中文）、修正 Schiff 干草叉、内部干草叉、干草叉扇形。
- 参照：TV 中文版自己不统一：「分叉线」「内部分叉线」，但「希夫干草叉」「改良希夫干草叉」（TV绘）；Pitchfan 没译。
- **建议：整族统一「干草叉」（TV 的 4 条里 2 条已是），Schiff 改「希夫」，修正改「改良」；「分叉线」「安德鲁音叉」作别名；Pitchfan 保留英文。** 不照抄 TV 的混用。

### 争议 9：品种 / 合约 / 标的 / 商品

- 现状：「品种」1857 处，「标的」156 处，「合约」125 处，没有分工。
- 参照：TV 中文版「商品」「商品代码」（TV码、TV深）；ATAS 中文站「交易品种」。
- **建议：「品种」= Instrument（主词）；「合约」只指期货的具体到期合约；「标的」只用于期权等「标的资产」；「代码」只指 ticker；不用「商品」。**

### 争议 10：三个「K 线形态」

- 现状：绘图工具「K 线形态」（Bars pattern，复制一段走势投射到未来）、ATAS 指标「K 线形态」（Bars Pattern）、指标分类「K 线形态」（蜡烛形态：吞没、孕线……）。指标窗搜「K 线形态」会命中三类。
- 参照：TV 中文版把 Bars pattern 绘图叫「K线形态」（TV绘）；国内「K 线形态」通常指蜡烛形态。
- **建议：分类保持「K 线形态」；绘图改「K 线形态复制」；ATAS 指标保留英文「Bars Pattern」。** 第二点偏离 TV。

### 争议 11：Market Profile 的中文

- 现状：绘图工具「区间轮廓与 TPO」「动态 POC」「CVD 相关性」「ZigZag TPO 与轮廓」。
- 参照：ATAS 中文站 Market Profile 保留英文（ATAS站）；TV 中文版叫「时间价格机会(TPO)」「成交量分布图(SVP)」，是别的东西。「区间轮廓」是自拟。
- **建议：保留英文「Market Profile」，不造中文；指标「按时段成交量分布」改「成交量分布与 TPO」（原名丢了 TPO）。**

### 争议 12：工作区 / 工作空间 / 版面 / 布局

- 现状：「工作区」559 处，「布局」45 处，「版面」11 处。
- 参照：ATAS 中文站「图层与工作空间」（Layouts and Workspaces，ATAS站）；TV 中文版的「布局」没读到（待核对）。
- **建议：保持「工作区」（VS Code、Blender 的通行译法，ATAS 的「工作空间」是同一个意思）；「布局」= Layout；去掉「版面」。** 要完全跟 ATAS 中文站就改「工作空间」，559 处，不建议。

### 争议 13：仓位 / 持仓 / 头寸

- 现状：「持仓」583 处，「仓位」214 处，「头寸」3 处；「持仓量」指 Open Interest。
- 参照：TV 中文版「仓位」「未平仓位」（TV深）。
- **建议：名词一律「仓位」（Position）；「持仓量」只指 Open Interest；「头寸」不用。** 「持仓」作动词或口语在说明文字里可以留。代价：约 580 处，批量替换时要把「持仓量」排除。

## 3. 统计（2026-10-30）

- 表里逐条列出的行：286 行，其中有冲突的 175 行，核对后无冲突的 111 行（保持现名）。
- 另有 105 条（技术指标、订单流类指标、蜡烛形态里没有冲突或没有参照的）按类合并成一行文字列出，没有逐行展开。
- 四类冲突按出现次数计（一行可以同属两类）：同一个东西几种叫法 **S 58**，跟参照不一致 **R 119**，自造词 **C 22**，一个词指两样东西 **D 27**。
- 争议条目 13 条，见第 2 节。


## 4. 通用交易词与跨面板的词

| 现名（中文） | 建议名（中文） | 英文原名 | 出处 | 理由 | 类 |
|---|---|---|---|---|---|
| 品种（1857）/ 标的（156）/ 合约（125）/ 代码 | 界面主词「品种」= Instrument；「合约」只指期货的具体到期合约；「标的」只用于期权等「标的资产」；「代码」只指 ticker | Symbol（TradingView）/ Instrument（ATAS） | TV码；TV深；ATAS站「市场与交易品种」 | TV 中文版叫「商品」「商品代码」，国内「商品」= commodity，会误导，有意不跟（争议 9）；ATAS 中文站用「交易品种」 | D |
| 告警（333）/ 提醒（117）/ 预警（1） | 「提醒」（争议 7） | Alert / Alerts | TV码（读到「警报」，没读到「提醒」）；ATAS站「提醒（Alerts）」 | 三个中文参照不一致，我们的「告警」两边都没有；价格线与磁带上色现在是两个词，术语表已区分 | S R |
| 绘图（418）/ 画图（148）/ 绘制对象（4）/ 画图工具 | 「绘图」；工具条按钮「绘制对象」改「绘图」 | Drawing tools（TV）/ Drawing objects（ATAS） | TV绘「绘图工具」；TV码「绘图」；ATAS帮「Drawing objects」 | TV 中文只有「绘图」；顶栏按钮「绘制对象」是 ATAS 英文的直译，合成一个 | S |
| 成交量（466）/ 交易量（0） | 成交量 | Volume | TV指「交易量」「成交量增量」混用；ATAS站「成交量分析」 | 有意不跟 TV：国内一律「成交量」（争议 6）；全仓库已统一，不用改，只记下 | R |
| 蜡烛（85）/ K 线（756） | 「K 线」 | Candles / Candlestick | TV型「K线（蜡烛）图」 | 图型菜单叫「蜡烛」，其余界面叫「K 线」；见第 5 节 | S |
| 时间框架（20）/ 周期（767）/ 时间间隔（1） | 「周期」 | Timeframe（ATAS，TV 图表）/ Interval（TV） | ATAS帮「Chart Periods and Types」；TV 中文「时间间隔」待核对 | 「周期」是绝大多数；「收藏的时间框架」等 20 处并成「周期」。注意「时间周期」是绘图工具 Time Cycles 的名字，另一件事 | S D |
| 面板（1265）/ 窗口（574）/ 窗格（241） | 面板 = widget；窗格 = 图表里的 pane；窗口只指浏览器窗口与弹出的对话框 | Widget（TV）/ Module、Window（ATAS）/ Pane | TV 中文「窗格」（待核对）；ATAS站「模块与工具」「窗口」 | 现有术语表已规定「面板」避免「窗口」；这里把窗格也定下来 | D |
| 工作区（559）/ 版面（11）/ 布局（45） | 「工作区」「布局」，不用「版面」 | Workspace / Layout | ATAS站「图层与工作空间」；TV「布局」待核对 | ATAS 中文站把 Layouts 译「图层」、Workspace 译「工作空间」；跟不跟见争议 12 | S R |
| 仓位（214）/ 持仓（583）/ 头寸（3） | 见争议 13 | Position | TV深「仓位」「未平仓位」 |  | S |
| 持仓量（63）/ 未平仓（1） | 「持仓量」（有意不跟 TV 的「未平仓合约」） | Open Interest | TV指「未平仓合约」；「加密货币未平仓合约」 | 国内期货通行「持仓量」；见争议 6 | R |
| 订单（247）/ 委托（321）/ 挂单（243） | 「订单」= Order；「挂单」只指未成交的限价单；「委托」不再作名词用（保留在「成交与委托」列名里待议） | Order | TV深「订单」；ATAS 流「市价单」「限价单」 | 三个词都指 order，用户分不清；挂单（resting order）是真正不同的一件 | S D |
| 自选 / 自选列表（60） | 面板「自选」，对象「自选列表」，保持 | Watchlist | TV码「自选表」；ATAS站「Watchlist」 | TV 叫「自选表」，国内行情软件通行「自选股」「自选」；不跟 TV | R |
| 十字线（274）：光标与绘图同名 | 光标叫「十字光标」「圆点光标」「箭头光标」；绘图叫「十字线」「箭头」 | Cursors: Cross, Dot, Arrow；Drawing: Crossline, Arrow | TVen绘（光标与绘图两组）；TV绘「什么是十字线绘图工具？」 | 同一个名字在光标组与绘图组里是两件事（drawings.ts 光标组与线条组） | D |
| 累计（125）/ 累积（4） | 「累计」 | Cumulative | TV指「累计交易量增量」「累积成交量指数」 | TV 自己也混；我们统一「累计」；ADL「累积派发线」按它的国内通行名保留 | S |
| 振荡（11）/ 震荡（9）/ 摆动（1） | 见争议 5 | Oscillator | TV指（两种都有） |  | S |
| 集群（22）/ 簇（5） | 「簇」 | Cluster | ATAS 流「簇图」 | ATAS 中文站用「簇」；「集群统计」→「簇统计」 | S R |
| 失衡（66）：失衡比率 / 失衡比例 | 「失衡比率」（指标与设置同名） | Imbalance ratio | ATAS 流「Imbalance（失衡）」 | 指标叫「失衡比率」、设置项叫「失衡比例」 | S |
| 回放（1300）/ 复盘（111） | 「回放」= Replay；「复盘」= 事后回顾（日志里用），不混 | Replay / Market Replay；Review | ATAS站「市场回放 (Market Replay)」 | 两个词不同义，术语表记下即可 | D |
| 热力图 / Heatmap（111）/ 热力（144） | 「热力图」；分类名「热力」保持 | Heatmap | ATAS 流「Heatmap → 热力图」 | 面板菜单里是英文「Heatmap」，旁边别的面板是中文；见争议 2 | S R |
| 下单面板（目录）/ 交易面板（设置项） | 「交易面板」 | Trading Panel | ATAS站「Trading Panel」；ATAS帮「Trading panel for classical markets」 | 同一个东西两个名字 | S R |
| 日志 / 交易日志 | 「交易日志」 | Trading Journal | ATAS站「Trading Journal」 | 「日志」还指运行日志（Logs），目录里一个叫「日志」一个叫「交易日志」，没冲突但要区分 | D |

## 5. 图型

来源：`src/panels/chart/shared.ts`（`CHART_TYPES`、`BAR_TYPES`），对照 TV型 与 TVen型。

| 现名（中文） | 建议名（中文） | 英文原名 | 出处 | 理由 | 类 |
|---|---|---|---|---|---|
| 美国线 | 美国线图 | Bars | TV型「美国线图」 |  |  |
| 蜡烛 | K 线图 | Candles | TV型「K线（蜡烛）图」 | 图型叫「蜡烛」，别处叫「K 线」 | S R |
| 空心蜡烛 | 空心 K 线图 | Hollow candles | TV型「空心K线图」 |  | R |
| 成交量柱 | 成交量蜡烛图 | Volume candles | TV型「成交量蜡烛图」；TVen型「Understanding volume candle charts」 | 「成交量柱」也是成交量副图的柱，两样东西 | R D |
| 线 | 线形图 | Line | TV型「线形图」 |  | R |
| 带标记的线 | 带标记的线形图 | Line with markers | TV型 |  | R |
| 阶梯线 | 阶梯线图 | Step line | TV型 |  | R |
| 面积 | 面积图 | Area | TV型 |  | R |
| HLC 面积 | HLC 面积图 | HLC area | TV型 |  | R |
| 基线 | 基准线图 | Baseline | TV型「基准线图」 | 「基线」另指基准价位 | R D |
| 柱状 | 柱状图 | Columns | TV型「柱状图」 |  | R |
| 高低 | 高低图 | High-low | TV型「高低图」 | 「高 / 低」另指最高、最低价，见第 9 节 | R D |
| 成交量轨迹（图型菜单）/ 足迹（设置、快捷键、分类） | 见争议 1 | Volume footprint（TV）/ Footprint（ATAS） | TV型「成交量轨迹图」；ATAS 流「Footprint 图表」 | 同一界面三个名字 | S R |
| 时间价格机会（TPO） | = | TPO（Time Price Opportunity） | TV型「时间价格机会(TPO)图表」 |  |  |
| Order Flow | = | Order Flow | ATAS 流「Order Flow」「订单流」 | 图型、指标、分类三处同名，见 8.4 | D |
| Heikin Ashi | 平均 K 线图（Heikin Ashi） | Heikin Ashi | TV型「平均K线图」 | 现在保留英文，TV 中文有现成名 | R |
| 隐藏 | = | Hidden | ATAS 图型 Hidden（代码注释） |  |  |
| 范围图 / 砖形图 / 新价线图表 / 卡吉图 / 点数图 | = | Range / Renko / Line break / Kagi / Point & figure | TV型（同名） | shared.ts 的柱类型，已照 TV |  |
| Tick / Volume / Delta / Reversal（柱类型） | 待核对 | Tick / Volume / Delta / Reversal | shared.ts 注释：TV 页没有中文名 | 留英文可以，与 ATAS 一致；但「Volume」柱类型与指标「成交量」同名 | D |

## 6. 面板（`src/panels/catalog.ts`）

| 现名（中文） | 建议名（中文） | 英文原名 | 出处 | 理由 | 类 |
|---|---|---|---|---|---|
| 图表 | = | Chart | TV码「图表」；ATAS站「图表」 |  |  |
| 市场深度 | =（见争议 3） | Smart DOM（ATAS）/ DOM（TV: Depth of Market） | TV深「市场深度又称为DOM或订单簿」；ATAS站「Smart DOM」（保留英文） | AGENTS.md 里另叫「盘口梯」，是内部叫法，不进界面 | S |
| 智能磁带 | 见争议 2 | Smart Tape | ATAS站「Smart Tape」（保留英文）；TV 中文页没有对应词 | 没读到任何中文来源用「智能磁带」；「磁带」另指 tape alerts / 磁带提醒 | C |
| Bid/Ask Tape | 见争议 2 | Bid/Ask Tape | ATAS帮「Bid/Ask Tape」 | 目录里「智能磁带」译了、它没译 | S |
| 所有价格 | 待核对 | All Prices | ATAS帮「All Prices」；中文站未见 | 自译，ATAS 中文站没出现这个模块名 | C |
| Heatmap | 热力图 | Heatmap | ATAS 流「Heatmap → 热力图」 |  | S |
| 复制交易 | 待核对 | Copy Trading / Following Manager | ATAS站导航「Following Manager」 | ATAS 中文站保留英文 Following Manager | C |
| 账户 / 仓位 / 订单 / 交易 / 风险管理 | = | Accounts / Positions / Orders / Trades / Risk Management | TV深「仓位」「订单」；ATAS研「Risk Management Module」 |  |  |
| 交易日志 | = | Trading Journal | ATAS站「Trading Journal」 |  |  |
| 外部小组件 | 待核对 | External widget（TradingView widgets） | 代码 reference 字段 | TradingView 中文版叫「小部件」还是「小组件」没读到 |  |
| 自选 | =（见 4 节「自选」） | Watchlist | TV码「自选表」；ATAS站「Watchlist」 |  | R |
| 跑马灯 | 待核对 | Ticker Tape | TradingView Ticker Tape 小组件（代码 reference） | 中文「跑马灯 / 走马灯 / 行情滚动条」没读到权威来源 | C |
| 对象树 | 待核对 | Object Tree（TradingView）/ Objects（OpenMarket） | OpenMarket Panels › Objects（代码 reference） | TV 中文读不到该面板名；OpenMarket 英文是 Objects，TV 是 Object Tree | S |
| 新闻 / 脚本编辑器 | 新闻 =；脚本编辑器待核对 | News / Editor（OpenMarket）；Pine Editor（TV） | 代码 reference | 我们的「脚本」不是 Pine，名字叫「脚本编辑器」对；英文用 Script editor |  |
| 告警 | （争议 7） | Alerts | ATAS站「提醒（Alerts）」；TV码「警报」 |  | S R |
| 订单簿 Delta | 待核对 | Order book Delta / Orderbook Delta | OpenMarket Orderbook › Delta | 大小写不一致；「订单簿」与「盘口」见争议 3 | S |
| 成交与强平 | 成交与强平 = | Trades & Liquidations | TV指「强平 (Liquidations)」 |  |  |
| 成交量统计 / 流动性统计 / 市场统计 | = | Volume Stats / Liquidity Stats / Market Stats | OpenMarket；ATAS 流「流动性」 |  |  |
| 深度曲线 | 待核对 | Depth Chart | order-flow-screener Market Depth（代码 reference） | 「市场深度」是 DOM 面板（竖直的盘口梯），这个叫深度曲线，名字不撞 |  |
| 再平衡台 | 待核对 | Rebalance Desk（KATANA 自有） | — | KATANA 自有，无参照；英文用 Rebalance Desk |  |
| 回测 | 待核对 | Backtest / Strategy Tester | OpenMarket Strategy Tester；TV 中文「策略测试器」待核对 |  |  |
| 回放交易 | = | Replay Trading | TV Replay Trading；ATAS站「Market Replay (市场回放)」 |  |  |
| 筛选器 / 基本面 / 经济日历 | 筛选器、经济日历 =；基本面待核对 | Screener / Fundamentals / Economic Calendar | TV 筛选器、经济日历（代码 reference） |  |  |
| 风险看板 / 因子研究 / 运行中心 / 会话 / Agent 报告 / 决策队列 / 分析组件 | 保持（KATANA / OpenAlice 自有，无参照） | Risk Board / Factor Research / Run Center / Session / Agent Reports / Decision Queue / Analysis panel | — | 自有名词，不做参照；「分析组件」「工具」已在 glossary.md |  |

## 7. 画图工具（`src/panels/chart/drawings.ts`）

TV中文名按 TV绘 读到的标题原样抄，「绘图工具」「绘制工具」后缀省掉。

| 现名（中文） | 建议名（中文） | 英文原名 | 出处 | 理由 | 类 |
|---|---|---|---|---|---|
| 趋势线 | 保持 | Trendline | TV绘「趋势线」；TVen绘 | 与 TV 一致 |  |
| 射线 | 保持 | Ray | TV绘「射线（Ray）」；TVen绘 | 与 TV 一致 |  |
| 信息线 | 保持 | Info line | TV绘「信息线绘图工具」；TVen绘 | 与 TV 一致 |  |
| 延长线 | 保持 | Extended line | TV绘「延长线」；TVen绘 | 与 TV 一致 |  |
| 趋势角 | 保持 | Trend angle | TV绘「趋势角绘图工具」；TVen绘 | 与 TV 一致 |  |
| 水平线 / 水平射线 / 垂直线 | 保持 | Horizontal line / Horizontal ray / Vertical line | TV绘「水平线 / 水平射线 / 垂直线」；TVen绘 | 与 TV 一致 |  |
| 十字线（绘图） | 保持 | Crossline | TV绘「什么是十字线绘图工具？」；TVen绘 | 光标组里同名，见第 4 节 | D |
| 通道 | 平行通道 | Parallel channel | TV绘「平行通道」；TVen绘 | 只叫「通道」，与斐波那契通道、不相交通道并列时不清楚 | R |
| 回归趋势 | 保持 | Regression trend | TV绘「回归趋势」；TVen绘 | 与 TV 一致 |  |
| 平顶 / 平底 | 保持 | Flat top/bottom | TV绘「平顶/平底绘图工具」；TVen绘 | 与 TV 一致 |  |
| 不相交通道 | 不连续通道 | Disjoint channel | TV绘「不连续通道绘图工具」；TVen绘 | 与 TV 一致 | R |
| 干草叉 | 见争议 8 | Classic pitchfork（TVen） | TV绘「分叉线」；TVen绘 | TV 中文自己也不统一 | S R |
| Schiff 干草叉 | 希夫干草叉 | Schiff pitchfork | TV绘「希夫干草叉」；TVen绘 | 拉丁字母夹中文 | R C |
| 修正 Schiff 干草叉 | 改良希夫干草叉 | Modified Schiff pitchfork | TV绘「改良希夫干草叉绘图工具」；TVen绘 | 与 TV 一致 | R C |
| 内部干草叉 | 见争议 8 | Inside pitchfork | TV绘「内部分叉线」；TVen绘 | 与 TV 一致 | R |
| 干草叉扇形 | Pitchfan（见争议 8） | Pitchfan | TV绘「Pitchfan drawing tool（TV 未译）」；TVen绘 | 「干草叉扇形」是自拟 | C |
| 斐波那契回撤 | 斐波那契回撤（TV 标题有错字） | Fibonacci retracement | TV绘「斐波拉契回撤」；TVen绘 | TV 页标题「斐波拉契」是 TV 的错字，不跟 |  |
| 斐波那契扩展 | 斐波那契趋势扩展 | Trend-based fib extension | TV绘「斐波那契趋势扩展(Trend-Based Fib Extension)」；TVen绘 | 与 TV 一致 | R |
| 斐波那契通道 / 楔形 / 速度阻力弧 | 保持 | Fib channel / Fib wedge / Fib speed resistance arcs | TV绘「斐波那契通道 / 斐波那契楔形 / 斐波那契速度阻力弧」；TVen绘 | 与 TV 一致 |  |
| 斐波那契时间周期 | 斐波那契时区 | Fib time zone | TV绘「斐波那契时区」；TVen绘 | 「时间周期」又是 Time Cycles 的名字 | R |
| 斐波那契扇形 | 斐波那契速度阻力扇 | Fib speed resistance fan | TV绘「斐波那契速度阻力扇」；TVen绘 | 与 TV 一致 | R |
| 趋势斐波那契时间 | 斐波那契趋势时间 | Trend-based fib time | TV绘「斐波那契趋势时间」；TVen绘 | 词序 | R |
| 斐波那契圆 | 斐波那契圈 | Fib circles | TV绘「斐波那契圈」；TVen绘 | 与 TV 一致 | R |
| 斐波那契螺旋 | 斐波那契螺旋线 | Fib spiral | TV绘「斐波那契螺旋线」；TVen绘 | 与 TV 一致 | R |
| 江恩箱 | 保持 | Gann box | TV绘「江恩箱」；TVen绘 | 与 TV 一致 |  |
| 固定江恩方格 | 固定江恩正方 | Gann square fixed | TV绘「固定江恩正方绘图工具」；TVen绘 | 与 TV 一致 | R |
| 江恩方格 | 江恩正方 | Gann square | TV绘「江恩正方」；TVen绘 | 与 TV 一致 | R |
| 江恩扇形 | 江恩角度线 | Gann fan | TV绘「江恩角度线」；TVen绘 | 与 TV 一致 | R |
| XABCD 形态 / ABCD 形态 / 头肩形态 | 保持 | XABCD pattern / ABCD pattern / Head and shoulders pattern | TV绘「XABCD形态 / ABCD形态 / 头肩形态」；TVen绘 | 与 TV 一致 |  |
| Cypher 形态 | Cypher（赛福）谐波形态 | Cypher pattern | TV绘「赛福谐波形态绘制工具」；TVen绘 | TV 译名生僻，两个都写 | R C |
| 三角形态 | 保持 | Triangle pattern | TV绘「三角形（TV 里和三角形图形同名）」；TVen绘 | TV 把形态和图形都叫「三角形」，我们分开是对的 |  |
| 三驱动形态 | 三驱形态 | Three drives pattern | TV绘「三驱形态」；TVen绘 | 与 TV 一致 | R |
| 艾略特波浪 / 修正浪 / 三角浪 / 双重组合浪 / 三重组合浪 | 待核对 | Elliott waves patterns | TV绘「待核对（TV 中文文件夹里没有）」；TVen绘 | 与 TV 一致 |  |
| 循环线 / 时间周期 / 正弦线 | 保持 | Cyclic lines / Time cycles / Sine line | TV绘「循环线 / 时间周期绘图工具 / 正弦线绘图工具」；TVen绘 | 与 TV 一致 |  |
| 多头仓位 / 空头仓位 | 保持 | Long and short position tools | TV绘「多头仓位 / 空头仓位」；TVen绘 | 与 TV 一致 |  |
| 仓位预测 | 待核对 | Position forecast | TV绘「待核对（TV 有「预测(Forecast)」）」；TVen绘 | 与 TV 一致 |  |
| K 线形态（绘图） | K 线形态复制（见争议 10） | Bars pattern | TV绘「K线形态」；TVen绘 | 与 ATAS 指标 Bars Pattern、指标分类「K 线形态」三个同名 | D |
| Ghost feed | 模拟 K 线 | Ghost feed | TV绘「模拟K线：用于研究图表的绘图工具」；TVen绘 | TV 有中文名，我们留了英文 | R |
| 扇区 | 待核对 | Sector | TV绘「待核对」；TVen绘 | 与 TV 一致 | C |
| 固定范围成交量分布 / 锚定成交量分布 | 固定范围成交量分布图 / 锚定成交量分布图 | Fixed range volume profile / Anchored volume profile | TV绘「固定范围成交量分布图 / 锚定成交量分布图」；TVen绘 | 缺「图」 | R |
| 区间轮廓与 TPO / 动态 POC / CVD 相关性 / ZigZag TPO 与轮廓 | 见争议 11 | Market profile and TPO / Dynamic POC / CVD correlation / ZigZag TPO and Profile（ATAS 研） | TV绘「（ATAS 对象，TV 无）」；TVen绘 | ATAS 中文站 Market Profile 保留英文；「区间轮廓」是自拟 | C |
| 画笔 | 保持 | Brush | TV绘「Brush drawing tool（TV 未译）」；TVen绘 | 与 TV 一致 |  |
| 荧光笔 | 高亮 | Highlighter | TV绘「高亮绘图工具」；TVen绘 | 与 TV 一致 | R |
| 箭头标记 | 保持 | Arrow marker | TV绘「箭头标记」；TVen绘 | TV 里「箭头标记」同时是 Arrow marker 与 Arrow marks 的名字 |  |
| 箭头（绘图） | 保持 | Arrow | TV绘「箭头(Arrow)」；TVen绘 | 光标组同名，见第 4 节 | D |
| 矩形 / 旋转矩形 / 路径 / 圆 / 椭圆 / 折线 / 三角形 / 曲线 / 双曲线 | 保持 | Rectangle / Rotated rectangle / Path / Circle / Ellipse / Polyline / Triangle / Curve / Double curve | TV绘「矩形（Rectangle）/ 旋转矩形 / 路径 / 圆（Circle）/ 椭圆 / 折线 / 三角形 / 曲线和双曲线」；TVen绘 | 与 TV 一致 |  |
| 弧 | 弧形 | Arc | TV绘「弧形(Arc)」；TVen绘 | 与 TV 一致 | R |
| 文本 / 图钉 / 表格 / 评论 / 价格标签 | 保持 | Text / Pin / Table / Comment / Price label | TV绘「文本(Text) / 图钉绘图工具 / 表格（Table）/ 评论（Comment）/ 价格标签」；TVen绘 | 与 TV 一致 |  |
| 便签 | 注释 | Note | TV绘「注释（Note）」；TVen绘 | 与 TV 一致 | R C |
| 价格便签 | 价格注释 | Price note | TV绘「价格注释绘图工具」；TVen绘 | 与 TV 一致 | R C |
| 标注气泡 | 标注 | Callout | TV绘「标注（Callout）」；TVen绘 | 与 TV 一致 | R C |
| 路标 | 指示牌 | Signpost | TV绘「指示牌绘制工具」；TVen绘 | 与 TV 一致 | R C |
| 旗帜标记 | 旗标 | Flag mark | TV绘「旗标(Flag Mark)」；TVen绘 | 与 TV 一致 | R |
| 价格范围 / 日期范围 | 保持 | Price range / Date range | TV绘「价格范围 / 日期范围」；TVen绘 | 与 TV 一致 |  |
| 测量（工具）与 测量（组名） | 工具「测量」，组名「测量与标尺」 | Measure / Measurers | TV绘「（TV 英文 Measure）」；TVen绘 | 与 TV 一致 | D |
| 标尺 | 待核对 | Ruler（ATAS） | TV绘「待核对」；TVen绘 | TV 无 Ruler，ATAS 有 |  |

## 8. 指标

指标目录有两个来源：`indicators.ts` 手写的 ATAS / OpenMarket 名（风格「缩写 + 中文」）与 TV 来源的 Pine 目录（风格「中文 + 缩写」）。Pine 目录里 15 个与手写目录同 id 的条目被过滤掉（`packages/chart/src/studies/pine/index.ts` 的 `OURS`），界面显示的是手写那个名字；这 15 条的 Pine 名字在 8.2 里标出，改名时一并统一。

### 8.1 命名规则建议

**命名规则建议（定下来后批量改名用）：** 中文名用「TV 中文名 + 空格 + 缩写」，如「相对强弱指数 RSI」；括注用不到。ATAS 独有、中文站没有对应名的指标，中文自译，英文原名始终作搜索别名（现状已是）。

### 8.2 TV 来源的指标（Pine 目录）

| 现名（中文） | 建议名（中文） | 英文原名 | 出处 | 理由 | 类 |
|---|---|---|---|---|---|
| 平均日波幅 | 平均日范围 ADR | Average Day Range (ADR) | TV指「平均日范围 (ADR) 指标」 | 与 TV 一致 | R |
| 平均趋向指数 ADX〔界面不显示〕 | 保持 | Average Directional Index (ADX) | TV指「平均趋向指数(ADX)」 | 与 TV 一致 |  |
| 阿诺德·勒古移动平均线 ALMA | Arnaud Legoux 移动平均线 ALMA | Arnaud Legoux Moving Average (ALMA) | TV指「Arnaud Legoux移动平均线」 | 「阿诺德·勒古」是自拟音译，TV 保留拉丁字母，搜不到 | R C |
| 阿隆指标 Aroon | 保持 | Aroon | TV指「阿隆指标」 | 与 TV 一致 |  |
| 阿隆震荡指标 Aroon Osc | 保持 | Aroon Oscillator | TV指「Aroon震荡指标」 | TV 自己两条里一条译「阿隆」一条没译；我们统一用「阿隆」，保持 |  |
| 平均真实波幅 ATR | =（有意不跟 TV） | Average True Range (ATR) | TV指「真实波幅均值(ATR)」 | TV 的「真实波幅均值」国内少见；见争议 6 | R |
| 自动关键价位 | =（有意不跟 TV） | Auto Key Levels | TV指「自动关键水平」 | 「价位」全仓库统一用，见争议 6 | R |
| 自动趋势检测 | 待核对 | Auto Trend Detector | TV指 无此条 | TV 中文文件夹里没有对应条目（有「自动趋势线」）；英文名 Auto Trend Detector 来自代码，TV 英文页未核对 |  |
| 动量震荡指标 AO | 保持 | Awesome Oscillator | TV指「动量震荡指标(AO)」 | 与 TV 一致 |  |
| 布林带 BB〔界面不显示〕 | 保持 | Bollinger Bands (BB) | TV指「布林带(BB)」 | 与 TV 一致 |  |
| 布林带宽度 BBW | 保持 | Bollinger BandWidth | TV指「布林带宽度(BBW)」 | 与 TV 一致 |  |
| 布林带 %B | 保持 | Bollinger Bands %B | TV指「布林带%b (%b)」 | 只差大小写：TV 写 %b，我们写 %B（指标原名是 %B），保持 |  |
| 布林带趋势 BBT | BBTrend 布林带趋势 | BBTrend | TV指「BBTrend」 | TV 保留英文 BBTrend；「布林带趋势」是我们的译法，括注在后 | C |
| 布林 K 线 BB Bars | Bollinger Bars 布林 K 线 | Bollinger Bars | TV指「Bollinger Bars」 | 同上，TV 保留英文 | C |
| 均势指标 BOP〔界面不显示〕 | 保持 | Balance of Power (BOP) | TV指「均势指标 (BOP)」 | 界面显示的是 indicators.ts 的「多空力量平衡」（见 8.3），这一条不显示 |  |
| 牛熊力度 BBP | 牛熊力量 | Bull Bear Power | TV指「牛熊力量」 | 与 TV 一致 | R |
| 顺势指标 CCI〔界面不显示〕 | 保持 | Commodity Channel Index (CCI) | TV指「顺势指标（CCI）」 | 界面显示 indicators.ts 的「CCI 顺势指标」（见 8.3） |  |
| 蔡金资金流量 CMF | 保持 | Chaikin Money Flow | TV指「蔡金资金流量(CMF)」 | 与 TV 一致 |  |
| 蔡金震荡指标 Chaikin | =（统一「震荡」，见争议 5） | Chaikin Oscillator | TV指「蔡金摆动指标」 | TV 此条用「摆动」，我们统一用「震荡」 | R |
| 钱德克劳止损 CKS | Chande Kroll 止损 CKS | Chande Kroll Stop | TV指「Chande Kroll止损」 | 「钱德克劳」是自拟音译，TV 保留拉丁字母 | R C |
| 钱德动量摆动指标 CMO | 钱德动量震荡指标 CMO | Chande Momentum Oscillator | TV指「钱德动量震荡指标 (CMO)」 | TV 用「震荡」，我们写成「摆动」 | R |
| 震荡区 ChopZ | 待核对 | Chop Zone | TV指 无此条 | TV 中文文件夹没有 Chop Zone；「震荡区」与「震荡指数」都带「震荡」，易混 |  |
| 震荡指数 CHOP | 波动指数 CHOP | Choppiness Index | TV指「波动指数(CHOP)」 | TV 叫「波动指数」；「震荡」在我们这里已指 Oscillator（见争议 5） | R D |
| 康纳斯 RSI CRSI | 康纳相对强弱指数 CRSI | Connors RSI | TV指「康纳相对强弱指数(CRSI)」 | 与 TV 一致 | R |
| 科波克曲线 Coppock | 估波曲线 Coppock | Coppock Curve | TV指「估波曲线」 | 与 TV 一致 | R |
| 累积成交量差 CVD〔界面不显示〕 | 界面显示的是 indicators.ts 的「CVD 累计成交量差」，统一「累计」 | Cumulative Volume Delta | TV指「累计交易量增量」 | pine 写「累积」，indicators.ts 写「累计」（累计 125 处、累积 4 处）；此条不显示，改名时一并改 | S |
| 双指数移动平均线 DEMA | 保持 | Double EMA (DEMA) | TV指「双指数移动平均线 (EMA)」 | TV 自己的标题缩写写成 EMA，应为 DEMA；我们的缩写是对的 |  |
| 动向指标 DMI | 趋向指标 DMI | Directional Movement Index | TV指「趋向指标(Directional Movement, DMI)」 | TV 叫「趋向指标」，且「ADX 趋向指标」「平均趋向指数 ADX」「动向指标」三个名字并存 | R |
| 唐奇安通道 DC | 保持 | Donchian Channels (DC) | TV指「唐奇安通道(Donchian Channels, DC)」 | 与 TV 一致 |  |
| 去趋势价格振荡指标 DPO | 非趋势价格震荡指标 DPO（统一「震荡」，见争议 5） | Detrended Price Oscillator | TV指「非趋势价格摆动指标(Detrended Price Oscillator, DPO)」 | 「去趋势」「非趋势」；TV 用「摆动」，我们统一用「震荡」 | R S |
| 简易波动指标 EOM | 保持 | Ease of Movement | TV指「简易波动指标(Ease of Movement, EOM)」 | 与 TV 一致 |  |
| 艾达强力指数 EFI | 艾达尔强力指数 EFI | Elder Force Index | TV指「艾达尔强力指数(Elder's Force Index, EFI)」 | 少了「尔」 | R |
| 指数移动平均线 EMA〔界面不显示〕 | 保持 | Exponential Moving Average (EMA) | TV指「指数移动平均线」 | 界面显示「EMA 指数均线」（见 8.3） |  |
| 包络线 Env | 保持 | Envelope | TV指「包络线(Envelope, ENV)」 | 与 TV 一致 |  |
| 费舍尔变换 Fisher | 费雪变换 Fisher | Fisher Transform | TV指「费雪变换 (Fisher Transform)」 | 与 TV 一致 | R |
| 历史波动率 HV | 保持 | Historical Volatility | TV指「历史波动率」 | 与 TV 一致 |  |
| 赫尔移动平均线 HMA | 保持 | Hull Moving Average (HMA) | TV指「赫尔移动平均线 (HMA)」 | 与 TV 一致 |  |
| 一目均衡表〔界面不显示〕 | 保持 | Ichimoku Cloud | TV指「一目均衡表」 | 与 TV 一致 |  |
| 肯特纳通道 KC | 保持 | Keltner Channels (KC) | TV指「肯特纳通道(Keltner Channels, KC)」 | 与 TV 一致 |  |
| 克林格成交量震荡指标 KVO | 克林格震荡指标 KVO | Klinger Oscillator | TV指「克林格震荡指标」 | 与 TV 一致 | R |
| 确定性趋势指标 KST | Know Sure Thing KST | Know Sure Thing (KST) | TV指「KNOW SURE THING (KST)」 | 「确定性趋势指标」是自拟意译；TV 保留英文；国内也有叫「确然指标」，待核对 | R C |
| 最小二乘移动平均线 LSMA（线性回归曲线） | 保持 | Least Squares Moving Average (LSMA) · Linear Regression Curve | TV指「最小二乘移动平均线」 | TV 另有「线性回归」一条，与 8.3 的「线性回归通道」要分开 |  |
| 均线交叉 MAC | 移动平均线交叉 MAC | MA Cross | TV指「移动平均线交叉」 | 与 indicators.ts 的「价格穿均线」「双均线交叉」并存；TV 有「移动平均线交叉」「移动平均双线交叉」两条 | R S |
| 均线带 MA Ribbon | 移动平均线纽带 | Moving Average Ribbon | TV指「移动平均线纽带」 | 「均线」「移动平均线」混用，统一「移动平均线」 | R |
| 指数平滑异同移动平均线 MACD〔界面不显示〕 | =（有意不跟 TV） | MACD | TV指「移动平均收敛/发散指标（MACD）」 | 见争议 6；界面显示 indicators.ts 的「MACD」 | R |
| 质量指数 MI | 保持 | Mass Index | TV指「质量指数」 | 与 TV 一致 |  |
| 麦克吉尼动态 MD | 麦吉利动态指标 MD | McGinley Dynamic | TV指「麦吉利动态指标」 | 与 TV 一致 | R |
| 中位数 MED | 保持 | Median | TV指「中位数」 | 与 TV 一致 |  |
| 资金流量指标 MFI〔界面不显示〕 | 资金流量指数 MFI | Money Flow Index | TV指「资金流量指数 (MFI)」 | 「指标 / 指数」二选一；indicators.ts 的「MFI 资金流量」不显示后缀 | R S |
| 动量 Mom | 保持 | Momentum | TV指「动量 (Momentum)」 | 与 TV 一致 |  |
| 月相 Moon | 保持 | Moon Phases | TV指「月相 (Moon Phases)」 | 与 TV 一致 |  |
| 净成交量 Net Vol | =（有意不跟 TV） | Net Volume | TV指「净交易量」 | 「成交量」全仓库统一，见争议 6 | R |
| 负成交量指标 NVI | 负成交量指数 NVI | Negative Volume Index (NVI) | TV指「负成交量指数（NVI）」 | 与 TV 一致 | R |
| 能量潮 OBV〔界面不显示〕 | 能量潮指标 OBV | On Balance Volume (OBV) | TV指「能量潮指标 (OBV)」 | 界面显示 indicators.ts 的「OBV 能量潮」 | R |
| 抛物线转向 SAR〔界面不显示〕 | 抛物线 SAR | Parabolic SAR | TV指「抛物线 SAR (SAR)」 | 界面显示 indicators.ts 的「抛物线 SAR」；两处写法不同 | R S |
| 价格振荡器 PPO | 百分比价格震荡指标 PPO | Price Oscillator (PPO) | TV指「百分比价格震荡指标（PPO）」 | 缺了「百分比」，容易跟 PMO「价格动量振荡」混 | R |
| 正成交量指标 PVI | 正成交量指数 PVI | Positive Volume Index (PVI) | TV指「正成交量指数（PVI）」 | 与 TV 一致 | R |
| 价量趋势 PVT | 保持 | Price Volume Trend | TV指「价量趋势 (PVT)」 | 与 TV 一致 |  |
| 等级相关指数 RCI | 保持 | Rank Correlation Index (RCI) | TV指「等级相关指数（RCI）」 | 与 TV 一致 |  |
| RCI 带 RCIR | 保持 | RCI Ribbon | TV指「RCI Ribbon」 | TV 保留英文，我们译「带」，可以 |  |
| 相对波动率指数 RVol | 相对波动率指数 RVI | Relative Volatility Index | TV指「相对波动率指数」 | TV 缩写 RVI，但 RVI 又是「相对活力指数」；我们用 RVol 避开，保持，写进术语表 | D |
| 同期相对成交量 RelVol | 保持 | Relative Volume at Time | TV指「某一时间上的相对交易量」 | TV 译法拗口，我们的更清楚；保持 |  |
| 平滑移动平均线 RMA | 平滑移动平均线 RMA | Smoothed Moving Average (RMA) | TV指「平滑移动平均线」 | 与 SMMA 同名，只差缩写：TV 里 RMA、SMMA 是同一个 | D |
| 变动率 ROC | 变化率 ROC | Rate of Change (ROC) | TV指「变化率 (ROC)」 | 与 TV 一致 | R |
| 相对强弱指数 RSI〔界面不显示〕 | 保持 | Relative Strength Index (RSI) | TV指「相对强弱指数 (RSI)」 | 界面显示 indicators.ts 的「RSI 相对强弱」（见 8.3） |  |
| 相对活力指数 RVI | 保持 | Relative Vigor Index | TV指「相对活力指数」 | 与 TV 一致 |  |
| 简单移动平均线 SMA〔界面不显示〕 | 保持 | Simple Moving Average (SMA) | TV指「简单移动平均线」 | 界面显示「SMA 均线」 |  |
| 遍历 SMI 指标 SMII | SMI 遍历指标 | SMI Ergodic Indicator | TV指「SMI遍历指标」 | 与 TV 一致 | R |
| 遍历 SMI 振荡器 SMIO | SMI 遍历震荡指标 | SMI Ergodic Oscillator | TV指「SMI遍历震荡指标」 | 与 TV 一致 | R |
| 平滑移动平均线 SMMA | 合并或改名 | Smoothed Moving Average | TV指「平滑移动平均线」 | 见上 | D |
| 标准差 StDev | 待核对 | Standard Deviation | TV指 无此条 | TV 中文文件夹没有这一条 |  |
| 随机指标 Stoch〔界面不显示〕 | 随机指标 STOCH | Stochastic | TV指「随机指标 (STOCH)」 | 界面显示 indicators.ts 的「随机指标 KD」；KD、Stoch、STOCH 三种缩写 | R S |
| 随机相对强弱指数 StochRSI | 保持 | Stochastic RSI | TV指「随机相对强弱指数 (STOCH RSI)」 | 与 TV 一致 |  |
| 超级趋势 | 保持 | Supertrend | TV指「超级趋势」 | 与 TV 一致 |  |
| 三重指数移动平均线 TEMA | 保持 | Triple EMA (TEMA) | TV指「三重EMA」 | TV 的标题是「三重EMA」，我们的更完整 |  |
| 趋势强度指数 TrStr | 保持 | Trend Strength Index | TV指「趋势强度指数」 | 与 TV 一致 |  |
| 三重指数平滑 TRIX | 三重指数平滑平均线 TRIX | TRIX | TV指「三重指数平滑平均线(TRIX)」 | 与 TV 一致 | R |
| 真实强度指数 TSI | 真实强弱指数 TSI | True Strength Index | TV指「真实强弱指数」 | 与 TV 一致 | R |
| 时间加权平均价 TWAP | 时间加权平均价格 TWAP | Time Weighted Average Price (TWAP) | TV指「时间加权平均价格」 | 与 TV 一致 | R |
| 溃疡指数 UI | 保持 | Ulcer Index (UI) | TV指「溃疡指数」 | 与 TV 一致 |  |
| 终极震荡指标 UO | 保持 | Ultimate Oscillator | TV指「终极震荡指标(Ultimate Oscillator, UO)」 | 与 TV 一致 |  |
| 涨跌成交量 Up/Dn Vol | 上涨/下跌成交量 Up/Dn Vol | Up/Down Volume | TV指「上涨/下跌交易量」 | 按「成交量」统一，其余跟 TV | R |
| 波动率止损 VStop | 保持 | Volatility Stop | TV指「波动率止损」 | 与 TV 一致 |  |
| 成交量差 Vol Δ | 待争议 4（Delta 怎么写） | Volume Delta | TV指「成交量增量」 | 与 indicators.ts 的「Delta 成交量差」「成交量差 Vol Δ」并存 | S R |
| 成交量震荡指标 VO（成交量百分比振荡 PVO） | 成交量震荡指标 VO / PVO（统一「震荡」） | Volume Oscillator · Percentage Volume Oscillator (PVO) | TV指「百分比成交量震荡指标（PVO）」 | 一条里塞了两个指标名，括号里的「振荡」与前面的「震荡」不一致 | S |
| 涡旋指标 VI | 旋涡指标 VI | Vortex Indicator | TV指「旋涡指标 (VI)」 | 国内「涡旋」「旋涡」两种都有人用，待核对；按 TV | R |
| 成交量加权平均价 VWAP | 保持 | Volume Weighted Average Price (VWAP) | TV指「成交量加权平均价（VWAP）」 | 与 TV 一致 |  |
| 成交量加权移动平均线 VWMA | 保持 | Volume Weighted Moving Average (VWMA) | TV指「成交量加权移动平均线 (VWMA)」 | 与 TV 一致 |  |
| 威廉姆斯鳄鱼 Alligator | 威廉姆斯鳄鱼线 Alligator | Williams Alligator | TV指「威廉姆斯鳄鱼线」 | 与 TV 一致 | R |
| 威廉分形 Fractals | 威廉姆斯分形 Fractals | Williams Fractals | TV指「威廉姆斯分形」 | 「威廉 / 威廉斯 / 威廉姆斯」三种写法，统一「威廉姆斯」 | R S |
| 威廉指标 %R | 保持 | Williams %R | TV指「威廉指标（Williams%R）」 | 「威廉指标」是 TV 自己的写法（没带「姆斯」），保持 |  |
| 加权移动平均线 WMA | 保持 | Weighted Moving Average (WMA) | TV指「加权移动平均线」 | 与 TV 一致 |  |
| 伍迪 CCI WCCI | 保持 | Woodies CCI | TV指「伍迪CCI」 | 与 TV 一致 |  |
| 之字转向 ZigZag〔界面不显示〕 | 保持 | Zig Zag | TV指「Zig Zag」 | TV 保留英文；「之字转向」国内通行（待核对），保持 |  |

### 8.3 技术指标（`indicators.ts` 手写部分，有冲突或要核对的）

| 现名（中文） | 建议名（中文） | 英文原名 | 出处 | 理由 | 类 |
|---|---|---|---|---|---|
| RSI 相对强弱 | 相对强弱指数 RSI | RSI · Relative Strength Index | TV指「相对强弱指数 (RSI)」 | pine 里是「相对强弱指数 RSI」，界面显示的是这一条；后缀风格统一为「中文 + 缩写」 | S R |
| 布林带 | = | Bollinger Bands | TV指「布林带(BB)」 |  |  |
| MACD | =（有意不跟 TV） | MACD | TV指「移动平均收敛/发散指标（MACD）」 | 见争议 6 | R |
| EMA 指数均线 | 指数移动平均线 EMA | EMA · Exponential Moving Average | TV指「指数移动平均线」 | 同 RSI：界面显示这一条，pine 的名字不显示 | S R |
| SMA 均线 | 简单移动平均线 SMA | SMA · Simple Moving Average | TV指「简单移动平均线」 | 同 RSI；另外「均线」「移动平均线」混用 | S R |
| 价格穿均线 | = | MovingAvg Cross | TV指「移动平均线交叉」 | 「穿」「交叉」 |  |
| 双均线交叉 | 移动平均双线交叉 | MovingAvg2Line Cross | TV指「移动平均双线交叉」 | TV 有现成名；与 pine 的「均线交叉 MAC」要分开 | R S |
| 一目均衡表 | = | Ichimoku | TV指「一目均衡表」 |  |  |
| 随机指标 KD | 随机指标 STOCH | Stochastic | TV指「随机指标 (STOCH)」 | KD、Stoch、STOCH 三种缩写；KD / KDJ 是国内别名，放搜索词 | S R |
| 快速 KD | 快速随机指标（KD 作别名） | KD - Fast | — | 同「随机指标 KD」 | S |
| 慢速 KD | 慢速随机指标（KD 作别名） | KD - Slow | — | 同「随机指标 KD」 | S |
| KDJ | =（国内指标，不是 TV / ATAS 的） | KDJ | — |  |  |
| 随机动量指数 SMI | 同上，合并或改名 | Stochastic Momentum Index | TV指同上 | 同上 | D |
| CCI 顺势指标 | 顺势指标 CCI | CCI · Commodity Channel Index | TV指「顺势指标（CCI）」 | 同 RSI：界面显示这一条，pine 的名字不显示 | S R |
| MFI 资金流量 | 资金流量指数 MFI | MFI · Money Flow Index | TV指「资金流量指数 (MFI)」 | 同 RSI：界面显示这一条，pine 的名字不显示 | S R |
| OBV 能量潮 | 能量潮指标 OBV | OBV · On Balance Volume | TV指「能量潮指标 (OBV)」 | 同 RSI：界面显示这一条，pine 的名字不显示 | S R |
| ADL 累积派发线 | 累积/派发线 A/D（缩写不用 ADL） | ADL · Accumulation/Distribution Line | TV指「腾落指标（ADL）」＝Advance/Decline Line | 缩写 ADL 在 TV 指 Advance/Decline，我们指 Accumulation/Distribution：一个缩写两样东西 | D |
| ADX 趋向指标 | 平均趋向指数 ADX | ADX · Average Directional Index | TV指「平均趋向指数(ADX)」 | 同 RSI：界面显示这一条，pine 的名字不显示 | S R |
| 自适应均线 AMA | 待核对 | Adaptive Moving Average | — | 与「考夫曼自适应均线 KAMA」是否同类要在帮助里说清 |  |
| 考夫曼自适应均线 KAMA | Kaufman 自适应移动平均线 KAMA | Kaufman's Adaptive Moving Average (KAMA) | TV指「Kaufman自适应移动平均线（KAMA）」 | 「考夫曼」是自拟音译，TV 保留拉丁字母 | R C |
| 随机动量指数 SMI（含 EMA 线） | 随机动量指数 SMI | Stochastic Momentum Index (SMI) | TV指「随机动量指数(SMI)」 | 与 stochastic-momentum 两条同名，只差括号，列表里分不出 | D |
| 吊灯止损 | = | Chandelier Exit | TV指「吊灯止损」 |  |  |
| 价格动量振荡 PMO | 价格动量震荡指标 PMO | Price Momentum Oscillator (PMO) | TV指「价格动量震荡指标（PMO）」 | 「振荡」→「震荡」（争议 5） | R |
| 线性回归通道 | 线性回归 | Linear Regression | TV指「线性回归」 | 现名多了「通道」；且 pine 里的 LSMA 副名叫「线性回归曲线」 | R D |
| 比尔威廉斯均线 BWMA | 待核对（威廉姆斯） | Bill Williams Moving Average | TV指「威廉姆斯分形」「威廉姆斯鳄鱼线」 | 「比尔威廉斯」vs「威廉姆斯」vs「威廉」 | S R |
| 顾比均线组 GMMA | 待核对 | Guppy Multiple Moving Average | TV指 无此条 | 「顾比均线组」vs 国内「顾比复合移动平均线」，没有权威来源 |  |
| 自动斐波那契扩展 | 自动斐波那契趋势扩展 | Auto Fib Extension | TV指「自动斐波那契扩展」；TV绘「斐波那契趋势扩展」 | TV 自己两处不一样 | R |
| 自动关键价位 | =（有意不跟 TV，见争议 6） | Auto Key Levels | TV指「自动关键水平」 |  | R |
| 可见区均价 | 可见平均价格 | Visible Average Price | TV指「可见平均价格」 |  | R |
| 抛物线 SAR | 抛物线 SAR | Parabolic SAR | TV指「抛物线 SAR (SAR)」 | pine 写「抛物线转向」 | S |
| 标准枢轴点 | 标准枢轴点 = | Pivot Points Standard · Pivots | TV指「标准枢轴点」 |  |  |
| 高低点枢轴 | 枢轴点高低 | Pivot Points High Low | TV指「枢轴点高低」 | 词序 | R |
| 之字转向 ZigZag | = | Zig Zag | TV指「Zig Zag」（保留英文） |  |  |
| TD 序列 | 待核对 | TD Sequential | TV指 无此条 | 国内常叫「神奇九转」，没读到来源 |  |
| 整数关口 | = | Round Numbers | — |  |  |
| FVG 公允价值缺口 | = | FVG · Fair Value Gap | — | ICT 概念，TV / ATAS 中文均无；ATAS指「Fair Value Gaps」 |  |

其余技术指标（23 条）：TV 中文指标文件夹和 ATAS 中文站都没有对应中文名可对，保持现名，英文原名在括号里，无冲突：

RSI 背离（RSI Divergence Indicator）、双随机（Double Stochastic）、布氏双随机（Double Stochastic - Bressert）、迪纳波利优选随机（Preferred Stochastic - DiNapoli）、百分位随机（Stochastic - Percentile）、自适应 RSI 均线（Adaptive RSI Moving Average）、分块均线（Block Moving Average）、移动中位数（Moving Median）、跳零简单均线（Simple Moving Average - Skip Zeros）、正弦加权均线（Sine-Wave Weighted Moving Average）、T3 均线（T3）、三角均线 TMA（Triangular Moving Average）、零滞后 EMA（Zero Lag Exponential Moving Average）、自动斐波那契回撤（Auto Fib Retracement）、均线通道（Moving Average Channel）、汉明窗均线（Moving Average Hamming）、多重均线（Moving Average Multiple）、成交量气泡（Volume Bubbles）、K 线统计（Bar Statistics）、ZigZag pro（ZigZag pro）、时段着色（Session Color）、日线价位（Daily Lines）、缺口（Gaps）

### 8.4 ATAS / OpenMarket 订单流类指标

英文原名取自代码 `en` 字段，其来源是 `design/katana-console/project/atas.md` 对 ATAS 帮助中心 KB 的整理（ATAS研）；今天直接读到的 ATAS 官方页只有 ATAS指、ATAS帮、ATAS流、ATAS站，逐篇核对 46 篇文章标题的工作没有做，标「待核对」。ATAS 中文站只给了「吸收」「衰竭」「失衡」「热力图」「订单簿」「簇图」这几个中文词，其余都保留英文，所以这一类的中文是我们自译，没有参照可对。

| 现名（中文） | 建议名（中文） | 英文原名 | 出处 | 理由 | 类 |
|---|---|---|---|---|---|
| 多空力量平衡 | 均势指标 BOP | Balance of Power | TV指「均势指标 (BOP)」 | 同一个指标：pine 写「均势指标」（不显示），这里写「多空力量平衡」 | S R |
| CVD 累计成交量差 | 见争议 4 | Cumulative Volume Delta | TV指「累计交易量增量」；ATAS 流保留「CVD」 | 写法见争议 4；「累计」vs pine 的「累积」 | S R |
| Delta 成交量差 | 见争议 4 | Delta | TV指「成交量增量」；ATAS 流「Delta」（英文） |  | S R |
| 成交量 | = | Volume | TV指「交易量」 | 有意不跟 TV（争议 6） | R |
| 量程比 | 待核对 | Volume Bar Range Ratio | — | 「量程比」是自拟缩写，读不出是什么比 | C |
| 集群统计 | 簇统计 | Cluster Statistics | ATAS 流「簇（cluster）」「簇图」 | 「集群」→「簇」 | R |
| 失衡比率 | 失衡比率 | Imbalance Ratio | ATAS 流「Imbalance（失衡）」 | 与设置项「失衡比例」统一 | S |
| 按时段成交量分布 | 成交量分布与 TPO | Volume profile & TPO | TV型「成交量分布图(SVP)」「时间价格机会(TPO)」 | 现名「按时段成交量分布」丢了 TPO，与英文 Volume profile & TPO 对不上 | C |
| 自动锚定成交量分布 | 自动锚定成交量分布图 | Auto Anchored Volume Profile | TV绘「锚定成交量分布图」 | 缺「图」，同绘图工具 | R |
| 可见范围成交量分布 | 可见范围成交量分布图 | Visible Range Volume Profile | TV绘（同族条目） | 同上 | R |
| K 线形态 | Bars Pattern（保留英文，见争议 10） | Bars Pattern | ATAS 指标 Bars Pattern | 三个「K 线形态」同名 | D |
| 持仓量 | = | Open Interest | TV指「未平仓合约」 | 有意不跟 TV（争议 6） | R |
| 订单流 | 订单流指标 | Order Flow Indicator | ATAS 流「Order Flow」「订单流」 | 分类、指标、图型三处同叫「订单流 / Order Flow」 | D |
| 盘口深度 | 见争议 3 | Depth Of Market | ATAS 流「DOM → 订单簿」；TV深「市场深度」 | 盘口 / 市场深度 / 订单簿 | S R |
| 盘口价位 | 见争议 3 | DOM levels | 同上 | 同上 | S R |
| 盘口力量 | 见争议 3 | DOM Power | 同上 | 同上 | S R |
| 盘口强度 | 见争议 3 | DOM Strength | 同上 | 同上 | S R |

无冲突（Delta 与量，13 条）：买卖量差柱（Ask/Bid Volume Difference Bars）、主买主卖量（Bid Ask）、日内累计成交量（Cumulative Daily Volume）、CVD pro 市场力量（CVD pro / Market Power）、CVD pro 多品种（CVD pro (multi) / Multi Market Powers）、Delta 强度（Delta Strength）、Delta 反转（Delta Turnaround）、价差成交量（Spread Volumes Indicator）、图上成交量（Volume On The Chart）、每笔成交量（Volume Per Trade）、成交量异动（Volume spike detector）、VSA 优选成交量（VSA Better Volume）、VSA WSD 柱（VSA – WSD Histogram）

无冲突（足迹与分布，8 条）：动态价位（Dynamic Levels）、动态价位通道（Dynamic Levels Channel）、衰竭（Exhaustion）、初始平衡 IB（Initial Balance）、最大量价位（Maximum Levels）、堆叠失衡（Stacked Imbalance）、未完成拍卖（Unfinished Auction）、VWAP / TWAP（VWAP/TWAP）

无冲突（订单流，10 条）：吸收（Absorption）、自适应大单（Adaptive Big Trades）、K 线量过滤（Bar's volume filter）、大单（Big Trades）、突破回踩信号（Breakout and Retest Signals）、持仓量分析（OI Analyzer）、能量持仓量（On Balance Open Interest）、订单块（Order Block）、成交速度（Speed of Tape）、逐笔形态（Tape Patterns）

无冲突（盘口，0 条）：

无冲突（热力，6 条）：CVD 热力（CVD (heatmap)）、市场压力热力（Market Pressure）、价格变动热力（Price Change）、OHLC+ 热力（OHLC Plus）、价值区热力（Value Area）、VWAP 热力（VWAP (heatmap)）

### 8.5 K 线形态（Pine 目录里的蜡烛形态，45 条）

名字沿用日本蜡烛图的国内通行译名（吞没、孕线、启明星、黄昏之星、三只乌鸦、红三兵等）。TV 中文版帮助中心没有读到这些形态的中文标题页，ATAS 中文站没有，**全部标「待核对」**，不改。英文名见括号。

看跌弃婴（Abandoned Baby - Bearish）、看涨弃婴（Abandoned Baby - Bullish）、乌云盖顶（Dark Cloud Cover - Bearish）、十字星（Doji）、看跌十字星（Doji Star - Bearish）、看涨十字星（Doji Star - Bullish）、向下跳空并列阴线（Downside Tasuki Gap - Bearish）、蜻蜓十字（Dragonfly Doji - Bullish）、看跌吞没（Engulfing - Bearish）、看涨吞没（Engulfing - Bullish）、黄昏十字星（Evening Doji Star - Bearish）、黄昏之星（Evening Star - Bearish）、下降三法（Falling Three Methods - Bearish）、向下跳空缺口（Falling Window - Bearish）、墓碑十字（Gravestone Doji - Bearish）、锤子线（Hammer - Bullish）、上吊线（Hanging Man - Bearish）、看跌孕线（Harami - Bearish）、看涨孕线（Harami - Bullish）、看跌孕十字（Harami Cross - Bearish）、看涨孕十字（Harami Cross - Bullish）、倒锤子线（Inverted Hammer - Bullish）、看跌反冲形态（Kicking - Bearish）、看涨反冲形态（Kicking - Bullish）、长下影线（Long Lower Shadow - Bullish）、长上影线（Long Upper Shadow - Bearish）、光头光脚阴线（Marubozu Black - Bearish）、光头光脚阳线（Marubozu White - Bullish）、早晨十字星（Morning Doji Star - Bullish）、启明星（Morning Star - Bullish）、颈上线（On Neck - Bearish）、刺透形态（Piercing - Bullish）、上升三法（Rising Three Methods - Bullish）、向上跳空缺口（Rising Window - Bullish）、射击之星（Shooting Star - Bearish）、黑色纺锤线（Spinning Top Black）、白色纺锤线（Spinning Top White）、三只乌鸦（Three Black Crows - Bearish）、红三兵（Three White Soldiers - Bullish）、看跌三星（Tri-Star - Bearish）、看涨三星（Tri-Star - Bullish）、镊子底（Tweezer Bottom - Bullish）、镊子顶（Tweezer Top - Bearish）、向上跳空并列阳线（Upside Tasuki Gap - Bullish）、全部 K 线形态（All Candlestick Patterns）

## 9. 设置项与图表上的词

| 现名（中文） | 建议名（中文） | 英文原名 | 出处 | 理由 | 类 |
|---|---|---|---|---|---|
| 成交量轨迹设置（按钮、菜单） | 见争议 1 | Footprint settings | 代码 spec.tsx 1064 行 | 按钮叫「成交量轨迹设置」，里面的字段叫「第二足迹」「足迹内容」 | S |
| 叠加第二足迹 / 第二足迹 · 内容 / 显示方式 / 配色 | 见争议 1 | Additional Footprint（ATAS） | ATAS研「Additional Footprint（双足迹）」 |  | S |
| 簇边框 / 高亮最大簇（POC） | =（簇） | Cluster border / Maximum level highlighting | ATAS 流「簇」 |  |  |
| 价值区 / 价值区（70%） | = | Value Area | ATAS研「Value Area」；ATAS 流未出现 |  |  |
| 初始平衡（开头几块） | = | Initial Balance | ATAS研 |  |  |
| 失衡比例 / 失衡最小差值 / 失衡最小成交量 / 失衡高亮 | 失衡比率… | Imbalance rate / Min difference / Volume filter | ATAS研「Bid/Ask Imbalance（Rate % 默认 150、Volume Filter、Min Difference、Ignore Zero）」 | 「比例」与指标「失衡比率」 | S |
| 价位合并 | 待核对 | Price level grouping / Ticks per level | ATAS帮（Scale function） |  |  |
| K 线倒计时 / 倒计时 | = | Bar timer / Candle countdown | ATAS研「Bar Timer / Candle countdown」 | 两处一个叫「K 线倒计时」一个叫「倒计时」 | S |
| 现价线（37）/ 最新价（209） | 「最新价」= 数；「现价线」= 图上那条线 | Last price / Current price line | ATAS研「Current Price」 | 两个词分工清楚，记下 | D |
| 数据窗口 | = | Data Window | TV 英文 Data Window；中文读不到 | 待核对 |  |
| 窗格 / 窗格内边距 / 窗格按钮 / 最大化的窗格 | = | Pane | TV 中文「窗格」待核对 |  |  |
| 价格轴 / 链接价格轴 / 价格轴位置 | = | Price scale / Link Price Axis | ATAS研「Link Price Axis」 | TV 英文是 Price scale，ATAS 是 Price Axis；中文都叫轴 |  |
| 对数 / 百分比 / 以 100 为基准 / 常规 | = | Logarithmic / Percentage / Indexed to 100 / Regular | TV 英文刻度模式 |  |  |
| 磁吸 / 磁吸范围 | 待核对 | Magnet / Strong magnet / Weak magnet | TVen绘「Magnets (Strong magnet, Weak magnet)」 | TV 中文叫法没读到 |  |
| 保持绘图模式 / 锁定全部绘图 / 隐藏绘图 | = | Keep drawing / Lock all drawings / Hide | TVen绘「Keep drawing, Lock all drawings, Hide options」 |  |  |
| 复权 | = | Adjust for splits / Adjustments | — | A 股专用词，无参照 |  |
| 时间框架（收藏的时间框架） | 周期 | Timeframe | — | 见第 4 节 | S |
| 绘制对象（顶栏按钮标题） | 绘图 | Drawings | — | 见第 4 节 | S |
| 图表模板 / 指标模板 | 待核对 | Chart template / Indicator template | — | TV 中文「图表模板」待核对；ATAS 的 Template 是面板模板 |  |
| 反手按钮 / 加号按钮 / 盘口交易 / 持仓盈亏显示 / 止盈止损盈亏显示 | 待核对 | Reverse button / Plus button / DOM trading / PnL display | ATAS研 Smart DOM；Chart Trader | 「盘口交易」是 Trading from DOM 的意译，盘口见争议 3 |  |


