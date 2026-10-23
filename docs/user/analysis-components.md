# 分析组件

分析组件是一块按行情现算的小界面：读数、表格、走势、分布，帮人直观地看懂数据。它用 [A2UI](https://github.com/a2ui-project/a2ui) 1.0 描述：
组件只说「画什么、数从哪个函数来」，我们用自己的 UI 件画，数由平台函数在本机算。为什么这样做见
[决策记录 0011](../architecture/adr/0011-analysis-components-are-a2ui.md)。

三条不变的规矩：

- **数只来自平台函数。** 组件里不写死数字；还没到时显示「—」，没连接、取不到时照实写原因（例如「上游超时，60 秒后重试」「2026-10-10 不是交易日」），不放样本数据。
- **没有下单。** 组件里的动作只有联动（换品种）与「问 Agent」。
- **不执行代码。** 组件是 JSON，渲染端只认目录里的组件与函数。

## 在面板里用

「+ 新面板 › 研究 › 分析组件」。工具条上从左到右：联动组、品种、工具（选哪一份），按自选算的工具还有自选列表。

| 工具 | 看什么 |
|---|---|
| 收益与波动 | 联动品种的最新价、24 小时涨跌、区间涨跌、每根收益的波动、最大回撤，收盘价走势，每根收益的分布（大于 0 绿、小于 0 红，虚线是 0） |
| 自选的波动与回撤 | 自选列表里每个品种的最新价、区间涨跌、每根波动、最大回撤，按波动从大到小；点一行（或选中后按回车），同一联动组的面板换到那个品种 |

设置里能改周期（默认 1 小时）和根数（默认 200，20–2000）。工具要的数据没有时面板停在空态，写明缺什么：
要品种或自选列表的工具看有没有行情连接；用 `query` 取数据集的工具看有没有连接提供那个数据集（写出数据集的名字和提供它的连接）；
工具要的品种没选、自选列表是空的也一样。

## 在对话里让 Agent 做一个

在「OpenAlice › 会话」面板里直接说要什么，比如「做一个看联动品种涨跌和成交额的小面板」。

1. 每个新对话的第一句话后面，会自动附上一段格式说明（由目录生成，列出全部组件、属性和函数）。对话里只显示你自己写的那部分。
2. Agent 在回复里交一个语言标成 `a2ui` 的代码块，内容是一份定义（格式见下面「定义的格式」）。对话里把它画成一张工具卡：
   有几个组件，数来自哪些平台函数，哪些参数是 Agent 写的（品种、周期这类）。不合规的会列出原因，不给按钮。定义原文收在「定义」那一行里，点开才看得到。
3. 点「放到工作区」，对话面板右边会开一个分析组件面板，用的就是这份定义。定义存在这个面板的设置里，跟着工作区一起存，刷新以后还在。
   它的数照样由平台函数按联动组的品种现算。工具条上换成内置工具，这份定义就清掉了。

Agent 交的只是建议：不点就不会生效，组件里也没有下单动作。开发时可以连「模拟 Agent」，话里写「工具」两个字，它会按脚本交一份。
存成「我的工具」（改名、删、导出导入）还没做（#182）。

## 定义的格式

一份定义是标题、A2UI 的组件清单与初始数据模型：

```json
{
  "title": "收益与波动",
  "components": [
    { "id": "root", "component": "Column", "children": ["px", "dist"] },
    { "id": "px", "component": "Readout", "label": "最新价", "size": "lg", "format": "price",
      "value": { "call": "quote", "args": { "symbol": { "path": "/symbol" }, "field": "last" } } },
    { "id": "dist", "component": "Histogram", "label": "每根收益的分布", "signed": true, "format": "percent",
      "values": { "call": "returns", "args": { "values": { "call": "closes", "args": { "symbol": { "path": "/symbol" }, "interval": { "path": "/interval" }, "count": { "path": "/count" } } } } } }
  ]
}
```

- 组件平铺、按 `id` 引用，`id` 为 `root` 的是根。
- 属性可以写字面量、数据路径（`{ "path": "/symbol" }`）或函数调用（`{ "call": "…", "args": { … } }`），函数调用可以套函数调用。
- 数据模型里放参数，不放数据。下面几项由面板写，定义里写了也会被盖掉：

| 路径 | 内容 |
|---|---|
| `/symbol` | 面板所在联动组的品种（没选是空的） |
| `/watchlist` | 工具条上选的自选列表里的品种 |
| `/interval` | 设置里的周期（`M5`、`H1`、`D` 这样的写法） |
| `/count` | 设置里的根数 |

渲染之前先校验，不合规的整份不画、列出原因：目录外的组件、读数 / 表格 / 分组列表 / 分段条 / 进度条 / 走势 / 分布显示的数不是平台函数调用（写死或绑到数据模型）、筛选药丸的 `value` 没有绑到路径、没有根、引用了不存在的子组件、`id` 重复、任何地方出现网址、超过 64 000 个字符或 200 个组件。

## 组件

| 组件 | 属性 | 说明 |
|---|---|---|
| `Column` / `Row` | `children`、`gap`（`tight` / `normal` / `loose`） | 竖排 / 横排（放不下换行） |
| `Text` | `text`、`variant`（`title` / `body` / `note`） | 小标题、正文、说明与出处 |
| `Readout` | `label`、`value`、`format`、`digits`、`signed`、`size`（`sm` / `lg`） | 读数；`lg` 只给最要紧的那个数 |
| `Table` | `columns`（可选；`key`、`label`、`format`、`digits`、`signed`）、`rows`、`link`、`sortBy`、`descending`、`absolute`、`limit` | 一个对象一行；给了 `link`（哪个字段是品种）就能点行联动；`absolute` 按绝对值排。`rows` 绑 `query` 的结果时可以不写 `columns`，按字段说明出列（见下） |
| `GroupedList` | 跟 `Table` 一样的列与行，加 `groupBy`、`groupLabel`、`progress`（`label`、`done`、`total`）、`mutedField`、`mutedValues`、`mutedLabel` | 分组列表，见下 |
| `FilterPills` | `label`、`value`（绑路径）、`options`（`label`、`value`），或 `rows` 加 `field`；`multiple` | 筛选药丸，见下 |
| `SegmentBar` | `label`、`rows`、`segments`（`label`、`field`、`tone`） | 分段条，见下 |
| `Gauge` | `label`、`value`、`min`（默认 0）、`max`（默认 1）、`format`、`digits`、`level`、`note` | 进度条加一句解释，见下 |
| `Sparkline` | `values`、`label` | 一列数从旧到新，按头尾涨跌上色 |
| `Histogram` | `values`、`bins`（默认 30）、`signed`、`format`、`label`；或 `rows`、`buckets`（`label`、`field`、`tone`）、`summary` | 等宽分组，`signed` 时按正负上色并标出 0；给 `rows` 与 `buckets` 时画分好档的分布柱，见下 |
| `BarList` | `rows`、`nameField`、`valueField`、`detailed`、`upField`、`downField`、`membersField`、`members`、`link`、`sortBy`、`descending`、`limit` | 居中条列表，见下 |
| `Feed` | `rows`、`timeField`、`nameField`、`typeField`、`valueField`、`format`、`keyField`、`link`、`limit` | 时间流，见下 |
| `Series` | `label`、`rows`、`xField`、`series`（`field`、`label`、`kind`）、`format` | 序列图，见下 |
| `Treemap` | `rows`、`nameField`、`sizes`、`colors`、`groups`（各是 `label`、`field`）、`limit`、`link` | 市场热图，见下 |
| `Waterfall` | `label`、`rows`、`start`（`label`、`field`）、`steps`、`end`、`format` | 瀑布，见下 |
| `Badge` | `text`、`tone`（`neutral` / `up` / `down` / `warn`） | 小牌子；意思写在字里，颜色只是辅助 |
| `Button` | `label`、`action` | `functionCall` 调本地函数（如 `link`），`event` 把一句话交给 Agent |

数字的写法（`format`）：`price` 价格（照大小给位数）、`percent` 百分比（值是小数，0.025 写成 +2.50%，默认带正负号并上色）、
`number` 一般数字（默认两位小数）、`compact` 紧凑（1.2K、3.4M）、`auto` 照大小挑（一百万以上紧凑写，以下按价格写）、
`time` 毫秒时间戳（按显示时区写成时分秒）。波动这类不分正负的数写 `"signed": false`。

**单元格的数据项。** 列可以写 `item`：`readout` 读数（默认）；`badge` 徽标，颜色按 `tones`（值 → `neutral` / `up` / `down` / `warn`）查；
`bar` 进度条，从 0 填到 `max`（默认 1）；`centerBar` 以 0 为中线的正负条（照 TradingView「板块表现」），正的往右、负的往左，长度按这一列绝对值最大的数。
条画在数的左边，数照样写出来。表格与分组列表都可以写 `filterField` 和 `filterValues`：只留那个字段的值在 `filterValues` 里的行，
`filterValues` 绑到筛选药丸写的路径，空的不筛。

**分组列表（`GroupedList`）。** 照 TradingView 自选的分组标题行：按 `groupBy` 分组，组按值从大到小；标题行写「组名 · 个数」，
组名用 `groupLabel` 模板（`{value}` 换成分组的值，如 `"{value}板"`）；`progress` 在标题行右边写一个进度，取组里第一行的两个字段
（如「晋级 8/33」）。点标题行折叠。`mutedField` 是 `mutedValues` 里的值的行放到组尾、淡一些，前面一行小标题写 `mutedLabel`（如「没接上」）。

**筛选药丸（`FilterPills`）。** 一排圆角小按钮，选中的白底。`value` 必须绑到数据模型的一个路径（如 `{ "path": "/status" }`，初值写在 `dataModel` 里），
别的组件的 `filterValues` 绑同一个路径就跟着筛。默认单选，再点一下选中的回到全部；`multiple` 多选。药丸可以写死在 `options` 里，
也可以从数据取（`rows` 加 `field`，每个不同的值一个，按出现次数从多到少）。

**分段条（`SegmentBar`）。** 照 TradingView「市场广度」：取 `rows` 的第一行，每段一个字段，按家数比例画一条横条，下面写「段名 家数 · 占比」。

**进度条（`Gauge`）。** 照 TradingView 的进度条和长桥的「情绪」：名字、数、档位词（`level`），一条从 `min` 到 `max` 的进度条，
下面一句 `note` 说明这个数怎么来的。取表里的一个数用平台函数 `field`。

**分好档的分布柱（`Histogram` 的 `rows` 写法）。** 照长桥「涨跌分布」：取 `rows` 的第一行，每档一个字段，柱顶标家数、柱下写档名；
下面一行按颜色把各档加起来（`summary`，默认「下跌 · 平 · 上涨」）；`rows` 是 `query` 的结果时右上角写数据时间（`asOf`）。

**居中条列表（`BarList`）。** 照 TradingView「板块表现」：每行名称、以中线为零的正负条、涨跌幅，默认按涨跌幅从大到小。
`detailed` 是长桥「热门板块」的列表模式：再画一条涨跌家数比例条（`upField`、`downField`）和前几只成分股（`membersField`，一列 `{ name, changePercent }`）。

**时间流（`Feed`）。** 照长桥「市场异动」：一行时间、名字、异动类型、数值，新的在上面；之后新来的一条短暂高亮（按 `keyField` 认，不给按时刻加名字认）。

**序列图（`Series`）。** 按 `xField`（日子或毫秒时刻）画一条或几条同单位的线（`kind: "line"`）或柱（`"bar"`），只有一个纵轴；
不同单位分开画，不做双纵轴。最多 6 条，颜色用系列色。

**市场热图（`Treemap`）。** 照 TradingView 股票市场热图：工具条上「大小来自」「颜色来自」「分组」三个下拉（选项由 `sizes`、`colors`、`groups` 给，
另有「一样大」「不分组」）；一格一只票，颜色按涨跌分七档，`limit` 是色例两端（默认 ±3%）；点板块名下钻到那个板块，「返回全部」回来；底部色例。
排布用 d3-hierarchy 的 squarify。跟订单簿的热力图不是一个东西。

**瀑布（`Waterfall`）。** 从起点（`start`）经若干加减（`steps`，正的加、负的减）到终点（`end`，数是起点加各项），取 `rows` 的第一行；
加的用涨色、减的用跌色，柱顶写数，柱下写名字。

**表格自动出列。** `Table` 不写 `columns`、`rows` 绑 `query` 的结果时，按数据集的字段说明出列：表头是字段的名字，有单位的带在括号里
（`Price (CNY)`）；百分比按 `percent` 写，名字里带 change 的（涨跌幅）带正负号并上色，换手、振幅这类不带；时间按 `time` 写；其余数按 `auto` 写。
取不到时表头照样在，表身一行写原因。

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
| `field` | `values`（一列对象或 `query` 的结果）、`name`、`row`（从 0 起，默认 0） | 表里的一格；给 `Readout`、`Gauge` 显示表里的一个数 |
| `link` | `symbol` | 同一联动组的面板换到这个品种；只在用户点了以后调 |

纯计算（收益、标准差、波动、回撤、相关、分组）不碰网络、时钟、存储，金样例在 `src/analysis/calc.vectors.json`。
