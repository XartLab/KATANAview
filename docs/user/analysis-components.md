# 分析组件

分析组件是一块按行情现算的小界面：读数、表格、走势、分布，帮人直观地看懂数据。它用 [A2UI](https://github.com/a2ui-project/a2ui) 1.0 描述：
组件只说「画什么、数从哪个函数来」，我们用自己的 UI 件画，数由平台函数在本机算。为什么这样做见
[决策记录 0011](../architecture/adr/0011-analysis-components-are-a2ui.md)。

三条不变的规矩：

- **数只来自平台函数。** 组件里不写死数字；还没到时显示「—」，没连接、取不到时照实写原因（例如「上游超时，60 秒后重试」「2026-10-10 不是交易日」），不放样本数据。
- **没有下单。** 组件里的动作只有联动（换品种）与「问 Agent」。
- **不执行命令式代码。** 组件是 JSON，渲染端只认目录里的组件与函数；变换与图里的表达式是声明式的（Vega 表达式，只经解释器求值，函数按白名单放行，没有 `eval`），见[决策记录 0039](../architecture/adr/0039-analysis-grammar-vega-lite-subset.md)。

## 在面板里用

「+ 新面板 › 研究 › 分析组件」。工具条上从左到右：联动组、品种、工具（选哪一份），按自选算的工具还有自选列表，用到交易日、板块的工具还有交易日选择和当前板块（点 × 清掉）。

**换画法。** 同一份数据一键换着看：涨停池能在表格、分组列表、条形榜之间换，快讯能在消息流、时间线之间换。工具条上的「画法」（看板里是格头上、指到才出的同一个图标）点开是下拉，第一项是工具原来的画法、标「默认」；选了以后存在面板设置 `views`（`{ "工具编号": "组件名" }`）里，看板里存在那一格的布局里（`BoardTile.views`），都跟着工作区存档与模板走，选回默认就删掉这一项。只有工具里只有一个数据组件、它的数来自一次 `query` 的才出这个按钮；换了以后按数据集的字段角色自动绑属性（名称 ← 第一个 `label`，没有就 `key`；数值 ← 第一个 `value`，没有就第一个 `percent`；条形榜只认 `percent`；时间 ← `time`；类别 ← `category`），绑不上必填属性的画法不进候选；矩形树与贡献条要的是能相加的量（成交额、市值），字段角色分不出它与价格，所以暂不进候选。有意图（`intent`）的工具先列意图里的画法。Agent 给的定义（没有工具编号）不能换。

| 工具 | 看什么 |
|---|---|
| 收益与波动 | 联动品种的最新价、24 小时涨跌、区间涨跌、每根收益的波动、最大回撤，收盘价走势，每根收益的分布（大于 0 绿、小于 0 红，虚线是 0） |
| 自选的波动与回撤 | 自选列表里每个品种的最新价、区间涨跌、每根波动、最大回撤，按波动从大到小；点一行（或选中后按回车），同一联动组的面板换到那个品种 |
| 强弱象限 | 自选列表里每个品种一个点：横轴区间涨跌，纵轴每根波动；零线分强弱、波动中位数分高低，四个角写象限名，点旁边写品种名，联动组当前的品种描橙边；最上面一句话写谁领涨、谁波动最大（同一个品种就写「波动也最大」）；悬停看这个品种的全部数 |
| 收益分布：当前在哪 | 联动品种每根收益的分布（分 30 格，涨跌分色）；标出 0、均值左右一个标准差和最近收盘一根（还没收盘的那根不算）；最上面一句话写最近收盘一根的收益，和它高于近若干根里的百分之几，图下面是均值、σ、上涨占比；周期在工具里用下拉切，根数在设置里 |
| 经济日历 | 按日分组的经济事件：时间、国家/地区、重要度、前值、预期、公布值，四个下拉选起点、天数、国家、重要度；公布值比预期高写涨色、低写跌色。要本机服务的数据集 `macro.calendar`，不要行情，见[经济日历](economic-calendar.md)。「+ 新面板 › 研究 › 经济日历」直接加一个设好这个工具的分析组件 |
| 仓位计算器 | 账户权益、风险比例、入场价、止损价四个输入，算出仓位数量、风险金额、名义价值、止损距离和 1R / 2R / 3R 目标价（入场价高于止损价按做多，反之做空）；名义价值超过权益时出「杠杆」警示；一根价位条把止损、入场和三个目标价画在同一条轴上。不需要行情，输入的值跟着面板存，刷新后还在 |
| 市场全景 | A 股：上涨 / 平盘 / 下跌家数、涨停炸板跌停、封板率、最高板、两市成交额与十一档涨跌幅分布合成一条；金额写万 / 亿。没有来源的读数写「—」并带原因，不补；下面写数据时间。只有当天的。要 `cn.breadth`、`cn.sentiment` |
| 市场宽度 | A 股：九个主要指数、上面那条市场全景、情绪温度（0 到 100 的总分，标「规则评分 · 未历史校准」）与六个维度（指数、赚钱、资金、投机、抗跌、主线）。只有当天的。要数据集 `cn.indices`、`cn.breadth`、`cn.sentiment`，见 [A 股公开数据](ashare-public-data.md) |
| 涨跌分布（按日） | A 股：选一个交易日，看那天收盘后本机服务存下的涨跌家数、十一档分布、成交额、涨停跌停家数。没存过的日子写「这一天没有存档」，不补。要数据集 `cn.breadth`，存档见 [A 股公开数据](ashare-public-data.md#本机存档) |
| 涨停梯队 | A 股：涨停股按连板数分组，组头写「晋级 k/n」，没接上的（炸板、跌停、没涨停）放组尾；每行有板型标记、涨跌幅、首封时刻、封单额（亿 / 万，封单大于一亿标重）、开板次数、行业、状态（封板 / 炸板 / 跌停 / 没涨停）；上面是涨停 · 炸板 · 跌停的比例条与最高板、封板率、2 板以上只数、晋级率；能按状态筛，能选交易日。点一行联动品种。要 `cn.ladder`、`cn.sentiment` |
| 连板梯队 | A 股：同「涨停梯队」，只是不画最高板与封板率；报头（市场状态条）已有这两个数的看板（A 股盘面、盘前盘中盘后的盘中与盘后页等）用它，同一个数一屏只出现一次。晋级率几项留着 |
| 涨停池 | A 股：涨停、炸板、跌停、昨日涨停四个池子，一个下拉切；能选交易日，点一行联动品种。要 `cn.limitUp`、`cn.broken`、`cn.limitDown`、`cn.prevLimitUp` |
| 热门板块 | A 股：概念或行业板块按涨跌幅从高到低（前 200 个）：涨跌家数、领涨股、换手、总市值；点一行把板块名写进联动组的板块，表上面列出它的成分股（涨得多的 24 只，点一只联动品种）。只有当天的。要 `cn.boards`，成分要 `cn.themeMembers` |
| 盘中异动 | A 股：最近一个交易日的盘口异动（封涨停板、打开涨停板、火箭发射、高台跳水、大笔买入等 22 类），新的在上面，新来的一条短暂高亮；下拉按「涨跌停、拉升与新高、跳水与新低、大单」筛；只列最新 200 条，约 30 秒重取。要 `cn.changes` |
| 题材热点 | A 股：当天涨停按题材归并成卡，涨停多的在前；卡里是成员（首封早到晚、几天几板）与催化一句，悬停成员看涨停原因全文，点成员联动品种。要 `cn.themes`、`cn.limitUpReasons` |
| 最强题材 | A 股：上面题材卡（家数、最高板、成交额条，卡头「最高几板」写这个题材里最强的一轮：断过板的「几天几板」板数更多时写它，如「10天9板」），下面池子明细（今天封住的，加昨天涨停今天没接上的：炸板、跌停、没涨停）。明细默认按题材分组：一只票归它涨停原因里的第一个题材，组头写家数、最高板、成交额合计，别的题材组里也列出它（组尾另起一段淡显，写「另有 N 只主归其他题材」），组头的合计算组里全部的行，只看封板时跟题材卡上的成交额一致；点「按题材分组」药丸切成平铺。「几天几板」列与「连板」并列：这一轮从第一个涨停起的交易日数与其中的涨停数（中间断一天还算同一轮，停牌日不算，口径见 #3004），跟连板列一样的（连板的票）格子留空，只有断过板的（「5天4板」）与昨天涨停今天没接上的（「2天1板」）画出来，排序照旧按几天几板。点表头排序，各组在组里排；点题材卡脚或题材药丸只看这个题材，能按状态筛，点一行联动品种。要 `cn.themes`、`cn.limitUpReasons`、`cn.ladder` |
| 最新涨停 | A 股：涨停按封板的分钟排成一条时间线，每个时刻下挂个股小卡（几天几板、题材、成交额），悬停看涨停原因、板型、首封与最后封板、开板次数、封单额、换手。北交所没有涨停原因。要 `cn.limitUpReasons` |
| 龙虎榜 | A 股：某个交易日上榜的股票按净买入从大到小（买入额、卖出额、净买占成交、换手、上榜原因）；能选交易日，点一行联动品种。当天的榜 18:00 后才有。要 `cn.dragonTiger` |
| 龙虎榜席位 | A 股：联动组当前品种那一天的买入前五与卖出前五席位（买入额、卖出额、净额、上榜原因）。和「龙虎榜」放在同一个联动组里，点榜上一行这里就跟着换。要 `cn.dragonTigerSeats` |

看板「盘前盘中盘后」是一张看板、三页。

- **盘前**：今天看什么（涨停最多的题材和领头两只票的日 K）、竞价、隔夜外盘、昨天涨停的、公告提醒、今天的事件。
- **盘中**：全景与情绪、资金轮动、题材热点、连板回放、封板盘口、盘中异动、炸板回落、预测成交。
- **盘后**：收盘一览、板块强弱图、题材龙头、情绪走势、连板回放、龙虎榜、次日事件。

某个页签这天没有数时会划掉，先显示后面有数的。各页的格子互相独立。这张看板能整屏联动，见下面。首屏模板「题材涨停」是上面一条市场全景、中间题材卡、下面涨停时间线与连板梯队两个页签。

「盘前盘中盘后」的整屏联动：

- **点题材，整屏亮出它的票。** 报头下面一排题材，每个写名字、平均涨幅、涨停几只，涨停多的在前。点一下，三页里列股票的格子把这个题材的票排到前面，其余变暗跟在后面，一只都不去掉；格子里没有它的票时照常显示，并写明没有。大盘直播把提到它的快讯排前面。列题材、板块的格子把别的变暗，别的格子写一句「这格不分题材」。再点一下，或按 Esc，回到原样。点题材卡、资金流向、板块排行、钱往哪走、板块强弱图里的题材或板块，效果一样。
- **谁算这个题材，看题材条右边那句。** 腾讯的板块里有同名的，用它现在的成分，加上当天和前一个交易日涨停原因写了它的票，两边各几只都写出来。没有同名的，只按这两天的涨停原因认，所以只认得这两天涨停过的票。名字也不在涨停原因里，再按行业、最后按新浪板块的成分认。都认不出就什么都不变暗，并写明。
- **点股票，右边出股票栏。** 日 K、当天分时（叠一条指数）、封单、首封、开板次数、几板、涨停原因、同题材的其他票。点同题材的票就换成它。窗口宽时格子让出位置，窄时栏盖住右边一列格子，栏顶上写明，点「收起这一栏」就露出来。按 Esc 或点叉也能关掉，格子恢复原宽。
- **换日期、换页，选的题材都留着。** 换了日期，按那一天的数重新认票。

A 股工具里的金额（成交额、封单额、净流入）一律写万 / 亿（1 万亿以上写「1.10万亿」），不写 K / M / B；缺的值写「—」。

看板里「添加组件」的抽屉按类别分组（大盘与情绪、涨停与连板、题材与板块等），已在看板上的标「已在看板」；添加时按工具自己的默认格数落位，从上到下、从左到右找第一处放得下的空位，没有就排到最下面另起一行。

内置工具也直接列在「+ 新面板」目录里，选中就加一个设好工具的分析组件：通用的在「分析工具」组，A 股的七个在「A 股」组（只在 A 股与跨市场的工作区能选；别的市场里照样列着，置灰并写「组件不适用于当前市场」）。
工具条的工具菜单分「内置」和「我的」：内置工具能「复制为我的工具」；我的工具能改名、改周期与根数及数据模型里的参数、删除。
我的工具存在个人偏好里，跟账户走，不属于哪个工作区；删掉后用着它的面板停在「这份我的工具已经删了」，在工具条上换一份即可。

设置里能改周期（默认 1 小时）和根数（默认 200，20–2000）。工具要的数据没有时面板停在空态，写明缺什么：
要品种或自选列表的工具看有没有行情连接；用 `query` 取数据集的工具看有没有连接提供那个数据集（写出数据集的名字和提供它的连接）；
工具要的品种没选、自选列表是空的也一样。

右上角的「视图 / 原数」切换看数是怎么来的（[决策记录 0037](../architecture/adr/0037-workbench-is-a-host.md) 第 4 条「增强，不替换」）：
原数里每次取数一块，写函数与参数；取数据集的写数据集名、来源（备源写口径差）、数据时点与拿得到的时刻，下面是来源原样返回的表，
列头带原单位（百分数是 10，不是视图里的 0.1）。取不到写原因，不画空表；最后一节「读数从哪来」写每个读数绑的函数表达式。
切回视图，画面照旧，不重新取数。

## 在对话里让 Agent 做一个

在「OpenAlice › 会话」面板里直接说要什么，比如「做一个看联动品种涨跌和成交额的小面板」。

1. 每个新对话的第一句话后面，会自动附上一段格式说明（由目录生成，列出全部组件、属性和函数）。对话里只显示你自己写的那部分。
2. Agent 在回复里交一个语言标成 `a2ui` 的代码块，内容是一份定义（格式见下面「定义的格式」）。对话里把它画成一张工具卡：
   有几个组件，数来自哪些平台函数，哪些参数是 Agent 写的（品种、周期这类）。不合规的会列出原因，不给按钮。定义原文收在「定义」那一行里，点开才看得到。
3. 点「放到工作区」，对话面板右边会开一个分析组件面板，用的就是这份定义。定义存在这个面板的设置里，跟着工作区一起存，刷新以后还在。
   它的数照样由平台函数按联动组的品种现算。工具条上换成内置工具，这份定义就清掉了。

Agent 交的只是建议：不点就不会生效，组件里也没有下单动作。开发时可以连「模拟 Agent」，话里写「工具」两个字，它会按脚本交一份；写「散点」会交一个带 `Plot` 与 `transform` 的；写「来源」会回一段带来源脚注的话。
存成「我的工具」（改名、删、导出导入）还没做（#182）。
A 股看板里的早报、复盘总结、明日验证不是分析组件的定义，是 Agent 交的稿（代码块语言 `katana-brief`），见 [Agent 写稿](agent-briefs.md)。

## 定义的格式

一份定义是标题、A2UI 的组件清单与初始数据模型：

```json
{
  "title": "收益与波动",
  "components": [
    { "id": "root", "component": "Column", "children": ["px", "dist"] },
    { "id": "px", "component": "Readout", "label": "最新价", "size": "lg", "format": "price",
      "value": { "@call": "quote", "args": { "symbol": { "@path": "/symbol" }, "field": "last" } } },
    { "id": "dist", "component": "Histogram", "label": "每根收益的分布", "signed": true, "format": "percent",
      "values": { "@call": "returns", "args": { "values": { "@call": "closes", "args": { "symbol": { "@path": "/symbol" }, "interval": { "@path": "/interval" }, "count": { "@path": "/count" } } } } } }
  ]
}
```

- 组件平铺、按 `id` 引用，`id` 为 `root` 的是根。
- 属性可以写字面量、数据路径（`{ "@path": "/symbol" }`）或函数调用（`{ "@call": "…", "args": { … } }`），函数调用可以套函数调用。绑定的键带 `@`（A2UI 1.0 的写法）；不带 `@` 的旧写法 `{ "path": … }`、`{ "call": … }` 校验会拒绝，并说明要改成什么。
- 数据模型里放参数，不放数据。下面前四项由面板写，定义里写了也会被盖掉；`/params` 是输入控件的，定义只带默认值：

| 路径 | 内容 |
|---|---|
| `/symbol` | 面板所在联动组的品种（没选是空的） |
| `/watchlist` | 工具条上选的自选列表里的品种 |
| `/interval` | 设置里的周期（`M5`、`H1`、`D` 这样的写法） |
| `/count` | 设置里的根数 |
| `/params/<名字>` | 工具自己的输入控件的值：定义的 `dataModel.params` 给默认值，用户改了存进面板设置 |
| `/sector` | 联动组的板块（没选是空串）：在表里点一个题材时写进来，同组的分析组件一起换 |
| `/tradeDate` | 联动组的交易日（`YYYY-MM-DD`，没选是 `null`）：工具条上选；`query` 的 `date` 绑它（`{ "@path": "/tradeDate" }`），没选按数据集默认的最近一个交易日取 |

渲染之前先校验，不合规的整份不画、列出原因：目录外的组件、读数 / 表格 / 分组列表 / 分段条 / 进度条 / 走势 / 分布显示的数不是平台函数调用（写死或绑到数据模型）、筛选药丸的 `value` 没有绑到路径、没有根、引用了不存在的子组件、`id` 重复、`intent` 不是九类之一、`Sidebar` 的子组件不是两个、任何地方出现网址、超过 64 000 个字符或 200 个组件。

## 意图

定义可以加一个 `intent`（可选）说这个工具想表达什么，按它挑组件（[决策记录 0059](../architecture/adr/0059-layout-grammar-regions-emphasis-intent.md)）。
九类照 Financial Times 的 Visual Vocabulary，每类能画它的组件按推荐顺序：

| `intent` | 组件 |
|---|---|
| `ranking` 排名 | `BarList`、`Table` |
| `change` 随时间变化 | `Series`、`Sparkline`、`Plot` |
| `partToWhole` 占比 | `Treemap`、`SegmentBar` |
| `distribution` 分布 | `Histogram`、`Plot` |
| `deviation` 偏离 | `Waterfall`、`BarList`、`Plot` |
| `correlation` 相关 | `Plot` |
| `magnitude` 量级 | `BarList`、`Readout`、`Gauge` |
| `flow` 流向 | `Attribution`、`Waterfall` |
| `spatial` 空间 | 没有（目录里没有地图） |

意图是提示，不约束：定义里用别的组件不报错，只校验 `intent` 是这九个之一。内置工具里能明确说出意图的写了（排行榜、分时、涨跌分布、云图、强弱象限），说不清的不写。

## 组件

| 组件 | 属性 | 说明 |
|---|---|---|
| `Column` / `Row` | `children`、`gap`（`tight` / `normal` / `loose`） | 竖排 / 横排（放不下换行） |
| `Grid` | `children`、`min`（每格最小宽 px，默认 240）、`gap`（间距刻度名，如 `space-3`） | 等宽格：放得下几列就几列，一排卡片、一组指标 |
| `Sidebar` | `children`（恰好两个）、`side`（`start` / `end`，哪个是窄的）、`sideWidth`（px，默认 240）、`contentMin`（宽的那块最少占几成，默认 0.5）、`gap` | 一窄一宽并排，放不下上下叠 |
| `Text` | `text`、`variant`（`title` / `body` / `note`） | 小标题、正文、说明与出处 |
| `Headline` | `parts`、`cite`（可选） | 结论句：一句话放在工具最上面。`parts` 是一列，文字是句式，`{ "value": 平台函数的调用, "format": "percent" / "price" / "number" / "text", "tone": "auto" / "up" / "down" / "accent" }` 是算出来的数（`auto` 按正负上色，可再写 `digits`、`signed`）；值没到写「—」；`cite` 见下面「来源角标」 |
| `Readout` | `label`、`value`、`format`、`digits`、`signed`、`size`（`sm` / `lg`）、`cite`（可选）、`display`（`card` / `lcd`）、`note` | 读数；`lg` 只给最要紧的那个数；`lcd` 见下面「组件卡画法」 |
| `Table` | `columns`（可选；`key`、`label`、`format`、`digits`、`signed`、`map`、`unitKey`、`toneVs`、`channel`）、`rows`、`link`、`linkAs`、`sortBy`、`descending`、`absolute`、`limit`、`groupBy`、`empty` | 一个对象一行；给了 `link`（哪个字段）就能点行联动，`linkAs` 说 `link` 那个字段写进哪个通道（`symbol` 品种，默认；`sector` 板块；`tradeDate` 交易日）；列写了 `channel`（`sector` 或 `tradeDate`）的格子单独能点，点了把这一格的值写进那个通道，例如题材列写板块；`absolute` 按绝对值排。`rows` 绑 `query` 的结果时可以不写 `columns`，按字段说明出列（见下）。`groupBy` 是毫秒时间戳字段：行先按它排好，每到新的一天（显示时区）插一行日期。列的 `map` 把文字取值换成显示的字（`high` → 高），`unitKey` 把这一行的另一个字段接在数后面当单位，`toneVs` 让这一格跟这一行的另一个字段比（大涨色、小跌色）。`empty` 是没有行也没有原因时表身写的话 |
| `GroupedList` | 跟 `Table` 一样的列与行，加 `groupBy`、`groupLabel`、`progress`（`label`、`done`、`total`）、`mutedField`、`mutedValues`、`mutedLabel` | 分组列表，见下 |
| `FilterPills` | `label`、`value`（绑路径）、`options`（`label`、`value`），或 `rows` 加 `field`；`multiple` | 筛选药丸，见下 |
| `SegmentBar` | `label`、`rows`、`segments`（`label`、`field`、`tone`） | 分段条，见下 |
| `Gauge` | `label`、`value`、`min`（默认 0）、`max`（默认 1）、`format`、`digits`、`level`、`note`、`display`（`bar` / `meter` / `needle` / `sync`）、`warnAbove`、`dangerBelow`、`mark` | 进度条加一句解释，见下；仪表形态见「组件卡画法」 |
| `Sparkline` | `values`、`label`；画成瓦片再加 `display: "tile"`、`value`、`format`、`change`、`threshold`、`lowerIsBetter` | 一列数从旧到新，按头尾涨跌上色；瓦片见「组件卡画法」 |
| `Histogram` | `values`、`bins`（默认 30）、`signed`、`format`、`label`；或 `rows`、`buckets`（`label`、`field`、`tone`）、`summary` | 等宽分组，`signed` 时按正负上色并标出 0；给 `rows` 与 `buckets` 时画分好档的分布柱，见下 |
| `BarList` | `rows`、`nameField`、`valueField`、`detailed`、`upField`、`downField`、`membersField`、`members`、`link`、`sortBy`、`descending`、`limit` | 居中条列表，见下 |
| `Feed` | `rows`、`timeField`、`nameField`、`typeField`、`map`、`valueField`、`detailField`、`format`、`keyField`、`link`、`limit` | 时间流，见下 |
| `Series` | `label`、`rows`、`xField`、`series`（`field`、`label`、`kind`）、`format`、`regimes`（`field`、`label`、`states`） | 序列图，可带状态带，见下 |
| `Treemap` | `rows`、`nameField`、`sizes`、`colors`、`groups`（各是 `label`、`field`）、`limit`、`link` | 市场热图，见下 |
| `Waterfall` | `label`、`rows`、`start`（`label`、`field`）、`steps`、`end`、`format` | 瀑布，见下 |
| `Badge` | `text`、`tone`（`neutral` / `up` / `down` / `warn`）、`light` | 小牌子；意思写在字里，颜色只是辅助；`light` 见「组件卡画法」 |
| `Button` | `label`、`action` | `functionCall` 调本地函数（如 `link`），`event` 把一句话交给 Agent |
| `Plot` | `spec`、`data`、`params`（可选）、`label`（可选） | 图形语法视图，见下面「图、变换与输入控件」 |
| `NumberInput` | `label`、`value`、`min`、`max`、`step`、`unit` | 数字框；`value` 绑 `{ "@path": "/params/名字" }` |
| `Select` | `label`、`value`、`options`（`value` 与 `label`） | 下拉；`value` 绑 `{ "@path": "/params/名字" }` |

数字的写法（`format`）：`price` 价格（照大小给位数）、`percent` 百分比（值是小数，0.025 写成 +2.50%，默认带正负号并上色）、
`number` 一般数字（默认两位小数）、`compact` 紧凑（1.2K、3.4M）、`auto` 照大小挑（一百万以上紧凑写，以下按价格写）、
`time` 毫秒时间戳（按显示时区写成时分秒），`clock` 同上但只写时分。波动这类不分正负的数写 `"signed": false`。

**单元格的数据项。** 列可以写 `item`：`readout` 读数（默认）；`badge` 徽标，颜色按 `tones`（值 → `neutral` / `up` / `down` / `warn`）查；
`bar` 进度条，从 0 填到 `max`（默认 1）；`centerBar` 以 0 为中线的正负条（照 TradingView「板块表现」），正的往右、负的往左，长度按这一列绝对值最大的数。
条画在数的左边，数照样写出来。表格与分组列表都可以写 `filterField` 和 `filterValues`：只留那个字段的值在 `filterValues` 里的行，
`filterValues` 绑到筛选药丸写的路径，空的不筛。
表格与分组列表还可以写 `matchField` 和 `matchValue`：只留 `matchField` 的值等于 `matchValue` 的行，`matchValue` 绑 `{ "@path": "/sector" }` 就是「筛到联动组选的板块」，空串不筛；`matchEmpty` 是按它筛得一行不剩时表身写的话。

**分组列表（`GroupedList`）。** 照 TradingView 自选的分组标题行：按 `groupBy` 分组，组按值从大到小；标题行写「组名 · 个数」，
组名用 `groupLabel` 模板（`{value}` 换成分组的值，如 `"{value}板"`）；`progress` 在标题行右边写一个进度，取组里第一行的两个字段
（如「晋级 8/33」）。点标题行折叠。`mutedField` 是 `mutedValues` 里的值的行放到组尾、淡一些，前面一行小标题写 `mutedLabel`（如「没接上」）。

**筛选药丸（`FilterPills`）。** 一排圆角小按钮，选中的白底。`value` 必须绑到数据模型的一个路径（如 `{ "@path": "/status" }`，初值写在 `dataModel` 里），
别的组件的 `filterValues` 绑同一个路径就跟着筛。默认单选，再点一下选中的回到全部；`multiple` 多选。药丸可以写死在 `options` 里，
也可以从数据取（`rows` 加 `field`，每个不同的值一个，按出现次数从多到少）。

**分段条（`SegmentBar`）。** 照 TradingView「市场广度」：取 `rows` 的第一行，每段一个字段，按家数比例画一条横条，下面写「段名 家数 · 占比」。
取不到的段（字段缺、不是数）写「段名 —」，不当成 0，负数也写「—」、不算进占比；各段都是 0 或都取不到时不画条，只写原因或「—」。
看板边栏里地方小，不画条，标题后面一行写各段的「段名 家数 · 占比」。

**进度条（`Gauge`）。** 照 TradingView 的进度条和长桥的「情绪」：名字、数、档位词（`level`），一条从 `min` 到 `max` 的进度条，
下面一句 `note` 说明这个数怎么来的。取表里的一个数用平台函数 `field`。

**组件卡画法。** 几种组件可以换成控制台组件卡的样子（照 `design/katana-console/project/components` 的卡），不写就照旧：

- `Readout` 写 `"display": "lcd"`：读数窗，点阵小标签、LCD 数字，`note` 是数下面一行小字；没有数写「—」，取不到时原因写在小字里。
  `note` 只在读数窗里画，写在默认的读数卡上定义检查会报错。
- `Gauge` 写 `"display"`：`meter` 点阵条、`needle` 指针加 0/25/50/75/100 刻度（刻度是数在 `min` 到 `max` 之间的百分位，不是数本身）、
  `sync` 齿条加右边的大百分比（只给进度）。`warnAbove`（到了转琥珀）、`dangerBelow`（低于转红）只在这三种形态里画，
  `mark`（一根上限线）只在 `meter`、`sync` 里画（指针没有刻度线）；写在画不出它的形态上定义检查会报错，提示改写 `display` 或删掉。
  阈值没有默认数，由写定义的人给。
- `Sparkline` 写 `"display": "tile"`：KPI 瓦片，标签、`value` 的数（必写，来自平台函数）、迷你线、带正负号的 `change`（小数，0.012 是 1.2%）；
  `threshold` 画一条琥珀虚线，`lowerIsBetter` 让线用中性灰（回撤、延迟这类越低越好的数）。
  `value`、`format`、`change`、`threshold`、`lowerIsBetter` 只在瓦片里画，写在迷你线（不写 `display` 或写 `line`）上定义检查会报错。
- `Badge` 写 `light`：`{ "取值": "off" | "on" | "ok" | "warn" | "danger" }`，把文字的取值映成指示灯，没列的、取不到的都熄；灯旁边照样写字。
  写了 `light` 颜色由灯定，再写 `tone` 定义检查会报错。

停住的值（数据源这一次没更新，留着最后一次的数）在读数窗、进度条、仪表、瓦片里照最后一次的数画，下面写「停在 14:32 · 原因」，跟普通读数一样；
横排（`Row`）里的一排数停住时，这一行在这一排下面写一次，同一条不重复；A 股的市场全景条、情绪温度也写。
仪表停住时不按阈值转琥珀或红，换成停用的灰。

**分好档的分布柱（`Histogram` 的 `rows` 写法）。** 照长桥「涨跌分布」：取 `rows` 的第一行，每档一个字段，柱顶标家数、柱下写档名；
取不到的档柱顶写「—」、不画柱，不当成 0，负数也写「—」、不进汇总；各档都取不到或都是 0（盘前、休市）时不画柱，只写原因或「—」。
下面一行按颜色把各档的家数加起来（`summary`）：只认 `up`（涨）、`neutral`（平）、`down`（跌）三种颜色，每种写一项、名字自己定，
不管怎么写都按涨、平、跌的次序排（默认「上涨 · 平 · 下跌」）；给空的 `[]` 不写这一行。`tone` 写成 `warn`、或同一种颜色写了两项，
定义检查会报错：`warn` 的档照样画柱，只是不进汇总。`rows` 是 `query` 的结果时右上角写数据时间（`asOf`）。

**居中条列表（`BarList`）。** 照 TradingView「板块表现」：每行名称、以中线为零的正负条、涨跌幅，默认按涨跌幅从大到小。
`detailed` 是长桥「热门板块」的列表模式：再画一条涨跌家数比例条（`upField`、`downField`）和前几只成分股（`membersField`，一列 `{ name, changePercent }`）。

**时间流（`Feed`）。** 照长桥「市场异动」：一行时间、名字、异动类型、数值，新的在上面；之后新来的一条短暂高亮（按 `keyField` 认，不给按时刻加名字认）。
`map` 把类型的取值换成显示的字（异动类型的英文编号换成「火箭发射」，没列的原样写）；`detailField` 给每行加第二行灰字说明（复盘吧「最新涨停」那样，第二行是涨停原因）。

**序列图（`Series`）。** 按 `xField`（日子或毫秒时刻）画一条或几条同单位的线（`kind: "line"`）或柱（`"bar"`），只有一个纵轴；
不同单位分开画，不做双纵轴。最多 6 条，颜色用系列色。

`regimes` 在横轴下加一条状态带：`field` 是每一行里写当时所处状态的字段（如情绪档位），`states` 列出有哪些状态
（`value` 是字段的取值，`label` 是图例里的名字，`color` 是系列色 1 到 7，不写就按次序挑，跳过别的状态已经写明的色），最多 7 个；
`label` 是状态带的读屏名，默认「状态」。连着同一状态的几行并成一段，跟上面的点（有柱时跟柱）对齐；取值不在 `states` 里的行断开不画。
颜色是类别不是好坏，状态靠图例的名字认。例：

```json
"regimes": { "field": "level", "states": [{ "value": "cold", "label": "冰点" }, { "value": "hot", "label": "高潮" }] }
```

**市场热图（`Treemap`）。** 照 TradingView 股票市场热图：工具条上「大小来自」「颜色来自」「分组」三个下拉（选项由 `sizes`、`colors`、`groups` 给，
另有「一样大」「不分组」）；一格一只票，颜色按涨跌分七档，`limit` 是色例两端（默认 ±3%）；点板块名下钻到那个板块，「返回全部」回来；底部色例。
排布用 d3-hierarchy 的 squarify。跟订单簿的热力图不是一个东西。

**瀑布（`Waterfall`）。** 从起点（`start`）经若干加减（`steps`，正的加、负的减）到终点（`end`，数是起点加各项），取 `rows` 的第一行；
加的用涨色、减的用跌色，柱顶写数，柱下写名字。

**表格自动出列。** `Table` 不写 `columns`、`rows` 绑 `query` 的结果时，按数据集的字段说明出列：表头是字段的名字，有单位的带在括号里
（`Price (CNY)`）；百分比按 `percent` 写，名字里带 change 的（涨跌幅）带正负号并上色，换手、振幅这类不带；时间按 `time` 写；其余数按 `auto` 写。
取不到时表头照样在，表身一行写原因。

`BarList`、`Feed`、`Treemap` 也认 `link` 加 `linkAs`：板块列表点一行换板块，就写 `"link": "name", "linkAs": "sector"`。

**品种详情的上一只 / 下一只。** 联动品种的 `Table`、`GroupedList`、`Ladder`、`Feed`（`link` 是品种）把此刻屏幕上从上到下的顺序
（筛选、按组折叠、按板数分层之后；同一只出现几次只算第一次）报给同一联动组的「品种详情」：详情顶上写工具名与「第 n / N 只」，
按钮或 `[` `]` 在这张表里前后切，到头停住；几张表都有当前品种时跟最近点过的那张。表里联动组当前的那一行左边有一道强调线，
详情跟着这张表切换时它滚进视野。面板不在联动组里、表关掉或换了工具就不报。宿主接口在 `src/analysis/adapters/row-sequence.ts`（表格件）
与 `src/panels/kit/analysis-body/table-sequence.ts`（面板那边），顺序记在 `src/panels/kit/symbol/symbol-sequence.ts`。

## 来源角标

`Headline` 和 `Readout` 可以写 `"cite": true`：数旁边出一枚小药丸，写这个数取自哪个数据集（`Headline` 在句末，`Readout` 在数的下面）。
药丸前面的灯是绿的说明数据集由官方接口提供，琥珀色是非官方的（用的是备用来源时也是琥珀色）。点开能看到来源名、提供方、官方与否、
**数据时点**（数据描述的是哪一刻）和**可得时点**（什么时候拿得到）、字段列表；点「打开原表」，会在这个面板旁边开一个只含这张表的分析组件面板，
用的是产出这个数的那次取数的同一个数据集、同一份参数，可以自己核对。

- **角标和显示的数是同一次取数的。** 数据集定时刷新时，数换了，角标里的时点同时换成新的那一次，不会一个新一个旧。
- 值里有几个数据集（例如两个数据集的数一起算），角标写第一个的名字加 `+N`，点开列全部。
- 值要用 `field` 从 `query`（或经过 `transform`）取的表里取数才有来源可写；没有来源（数还没到、取不到）就不画角标。
- 只写 `true`，来源由平台填，Agent 没法写一个假的来源；`field` 自己带 `cite` 参数、在没有 `query` 的值上写 `cite` 都会被校验挡下。

对话里 Agent 的回复也可以带来源：句末写 `[^dataset:cn.limitUp]`（要是已连接的服务提供的数据集）或 `[^external:某财经早报]`（外部文字，只写标题与出处），
画成同样的角标；外部来源的药丸是琥珀底、前面一个「外」字，点开写明不是平台数据、没有核对过，也没有「打开原表」。连续写几个脚注合成一枚角标。
写错的数据集 id、标题里带网址的外部来源不画，在那段话下面写明原因。脚注不带时点和参数，「打开原表」按数据集的默认参数打开。
任何地方都不存、不开外部网址。角标说的是「数从哪来」，和「未核对」标记（人看过没有）是两件事。

## 图、变换与输入控件

试行（[决策记录 0039](../architecture/adr/0039-analysis-grammar-vega-lite-subset.md)，#1026，MVP 后复核）。语法用 [Vega-Lite](https://vega.github.io/vega-lite/)（BSD-3-Clause）的子集。

**`transform`** 把别的函数的输出变成一张新表。`input` 是 `query` 的表、`stats` 的行，或 `closes` 这样的一列数（转成 `{ i, value }` 行，`i` 从 0 起）；
`steps` 是 Vega-Lite 的 transform 数组，只许 `filter`、`calculate`、`aggregate`、`window`、`bin`、`timeUnit`、`fold`、`pivot`。
表达式写 Vega 表达式（`datum.列名`），只许数学、字符串、日期、格式函数和 `if`；不许读别的数据集（`data()`）、取时钟（`now()`）、调方法（`datum.x.toFixed()`）。
`params` 写 `{ "@path": "/params" }`，输入控件的值就能在表达式里按名字用（`datum.value * risk`）。

**`Plot`** 的 `spec` 是 Vega-Lite 规格：`data` 只写 `{ "name": "…" }`，名字在 Plot 的 `data` 属性里映射到平台函数的输出：

```json
{ "id": "plot", "component": "Plot",
  "spec": { "data": { "name": "rows" }, "mark": "point",
            "encoding": { "x": { "field": "change", "type": "quantitative" }, "y": { "field": "volatility", "type": "quantitative" } } },
  "data": { "rows": { "@call": "stats", "args": { "symbols": { "@path": "/watchlist" }, "interval": { "@path": "/interval" }, "count": { "@path": "/count" } } } } }
```

标记只许 `point`、`line`、`area`、`bar`、`rect`、`rule`、`tick`、`text`、`arc`、`boxplot`、`errorband`、`errorbar`；可以用 `layer`（最多 8 层）、`hconcat` / `vconcat` / `concat`、`facet`、`repeat`。
一律拒绝（整份不画，报错带 JSON Pointer 路径）：写死的数据（`data.values`、`data.url`、`data.sequence`、`datasets`）、`image` 标记、`href`、`usermeta`、`config`、`background`、选择（`selection`、`params` 里的 `select`）、绑到页面控件的参数（`params` 里的 `bind`）。
`params` 只许 `name`、`value`、`expr`；Plot 的 `params` 属性写 `{ "@path": "/params" }` 后，规格里同名的参数跟着输入控件变。每个数据输入最多 5 万行。图用 canvas 画，颜色取自主题（前景、背景、网格、强调色，分类色用系列色），换主题时重画；只画水平网格，标记没有整体不透明度。

**涨跌色与强调色**：主题里有一组具名色 `tone`，依次是 `up` 涨、`down` 跌、`accent` 强调（橙）、`muted` 弱化（次要灰），涨跌随市场的涨跌约定换。要让正的画成涨色、负的画成跌色，先在 `transform` 里算一列文字，再按它着色：

```json
{ "transform": [{ "calculate": "datum.change >= 0 ? 'up' : 'down'", "as": "side" }],
  "encoding": { "color": { "field": "side", "type": "nominal", "scale": { "domain": ["up", "down"], "range": "tone" }, "legend": null } } }
```

`domain` 按 `up`、`down`、`accent`、`muted` 的顺序写（只用涨跌两色时写前两个；要用 `accent` 或 `muted` 就四个写全），字段的值只能是这几个名字。不要在规格里写色值。

**悬停提示**：在编码里写 `tooltip`（数组，每项 `field`、`title`、`format`），鼠标移到标记上就显示这一行的这些字段，格式照 `format` 写（如 `"+.2%"`）。提示用控制台自己的样式，不是浏览器的 title。

**输入控件**（`NumberInput`、`Select`）的值写在数据模型的 `/params/<名字>`，默认值写在定义的 `dataModel.params` 里（定义只带默认值）。函数参数写 `{ "@path": "/params/名字" }`，
变换表达式按名字用，`Plot` 的 `params` 读整份 `/params`。用户改过的值存在面板的设置里（换工具时清掉），下次建工具时盖在默认值上。

## 函数

比例一律是小数。取数的函数跟着行情更新；还没取到、算不出来时值是空的；没连接、取不到时值里带原因，读数和表格照原样写出来，
计算函数（`returns`、`volatility` 这些）把原因原样往下传。

| 函数 | 参数 | 返回 |
|---|---|---|
| `quote` | `symbol`、`field`（`last` / `change24h` / `quoteVolume` / `openInterest` / `fundingRate`） | 实时行情的一项；`change24h` 是小数 |
| `closes` | `symbol`、`interval`、`count`（2–2000） | 最近 `count` 根 K 线的收盘价，旧在前 |
| `stats` | `symbols`（最多 100 个）、`interval`、`count`、`periodsPerYear`（可选） | 一行一个品种：`symbol`、`last`、`change`、`volatility`、`maxDrawdown`；取不到的品种不进表 |
| `query` | `dataset`（如 `cn.limitUp`）、`params`（可选，照数据集的参数写，如 `{ "date": "2026-10-22" }`） | 本机服务登记的数据集的一张表：`fields` 字段说明、`asOf` 数据描述的时刻、`availableAt` 拿得到的时刻、`source` 实际来源、`rows` 行。单位是 % 的列换成小数。定时刷新的数据集按它声明的秒数重取，只取一次的不重取；参数变了先中止旧请求再取 |
| `returns` | `values`、`kind`（`simple` / `log`） | 逐期收益 |
| `volatility` | `values`（收益）、`periodsPerYear`（可选） | 样本标准差；给了一年有几期就年化 |
| `maxDrawdown` | `values`（价格） | 从此前最高点跌下去最深的一次，负的小数 |
| `correlation` | `a`、`b` | 皮尔逊相关，按末尾对齐；比较两个品种时传收益 |
| `last` / `change` | `values` | 最后一个数 / 从第一个到最后一个的涨跌 |
| `transform` | `input`、`steps`、`params`（可选） | 表进表出的变换，见下面「图、变换与输入控件」；结果是 `{ fields, rows }` |
| `field` | `table`、`column`、`row`（可选，从 0 起，负数从末尾数，默认 0） | 从一张表里取一个值（数或文字），给 `Readout`、`Headline` 用 |
| `link` | `symbol`、`sector`、`tradeDate`（都可选） | 同一联动组换到这个品种、板块或交易日，给几个换几个；只在用户点了以后调 |

纯计算（收益、标准差、波动、回撤、相关、分组）不碰网络、时钟、存储，金样例在 `src/analysis/calc.vectors.json`。
