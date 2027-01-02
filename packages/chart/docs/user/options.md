# 选项

`createChart(container, options)` 与 `applyOptions(patch)` 都收部分选项；嵌套的对象（`localization`、`colors`、`priceScale`、`timeScale`、
`crosshair`、`volume`、`lastPrice`、`buttons`、`footprint`、`tpo`、`orderFlow`）按字段合并。默认值照 OpenMarket（`DEFAULT_OPTIONS`）。

| 选项 | 默认 | 说明 |
|---|---|---|
| `localization` | `{ locale: 'en-US', labels: null }` | 文字的语言（形状照 lightweight-charts 的 `localization.locale`，2026-10-30 读自其 `LocalizationOptions` 文档）。**`locale`** 是 BCP-47 标签：时间轴的月份、几号、星期，十字线上的星期与「多久之前」都交给 `Intl` 按它写，包里不带这些词。**`labels`** 是 `(id: ChartLabelId \| StudyLabelId, values?: Record<string, string \| number>) => string \| undefined`：其余图表自己写的字（高低价、买一卖一、昨收的价格轴标签，窗格按钮、导航按钮、「回到最新」的名字与提示，指标的输入标签、下拉选项、线名、图例短名）按 id 向宿主要，返回 `undefined` 用包内默认的英文（TradingView 的原名：High、Low、Bid、Ask、Prev Close；指标的文字默认也是英文）。`ChartLabelId` 是点分名的字符串联合，从包出口导出，全部 id 与默认值见 `DEFAULT_LABELS`；`StudyLabelId` 是 `study.<指标 id>.…`：输入标签 `study.<id>.input.<键>`、下拉选项 `study.<id>.input.<键>.option.<值>`、线名 `study.<id>.plot.<线的键>`（名字里随参数变的值，如顾比均线组的「短期 3」，作为第二个参数 `{ n: 3 }` 交给回调，宿主文字里用 `{n}` 占位；包里写好的英文名已经填好）、图例短名 `study.<id>.short`。指标定义（`StudyDef`）里的输入标签、短名和线名是英文默认；宿主取参数窗的文字用 `studyInputList(labels, def)`，图例短名用 `studyShortName(labels, def)`，线名用 `studyPlotTitle(labels, def.id, plot)`（图例读数与导出数据里的线名包自己已经按 `labels` 换好）。包不依赖任何国际化库，翻译由宿主做；用 `applyOptions({ localization })` 换语言，图重画、按钮名当场改写。想要中文就传 `{ locale: 'zh-CN', labels }`。 |
| `seriesType` | `'candles'` | 21 种图型：`candles`、`hollow`、`heikinAshi`、`bars`、`volumeBars`、`columns`、`histogram`（从零线起的柱：收盘价是柱的值，正的涨色往上、负的跌色往下，价格轴一定含 0；类目轴用，见 `timeFormatter`）、`highLow`、`line`、`lineMarkers`、`step`、`hlcArea`、`area`、`baseline`、`footprint`（足迹，见下）、`tpo`（TPO，见下）、`orderFlow`（Order Flow，见下）、`lineBreak` / `kagi` / `pointFigure`（价格型柱，见下）、`hidden`（隐藏：不画主图的价格，指标、成交量柱、现价标签照画，价格轴仍按 K 线的高低缩放）。换图型时旧画面交叉淡出。 |
| `colors` | 见下 | 背景、文字、网格、坐标轴、十字线、涨跌（实体 / 边框 / 影线）、线类图、成交量、买一卖一（`bid` `#3c86d8` / `ask` `#e85a12`，订单流里买方、卖方的颜色）的颜色。另有几个只管一处的：`fillBuy` / `fillSell`（成交箭头的买、卖色，默认蓝 `#3c86d8` / 红 `#ff5a5a`，照 TradingView 的 Executions，跟涨跌色脱钩）；`axisText`（价格轴、时间轴的刻度字，照 TradingView 的 Scales text）默认 `null` 跟 `text`，`paneSeparator`（窗格分隔线，照 Pane separators）默认 `null` 跟 `axisLine`，`watermark`（水印字）；`sessionBreak`（时段分隔线，默认半透明蓝）；`prevClose`（昨收线与标签）；`highLow`（最高 / 最低的线与标签，高低一个色，默认 `null` 最高用 `up`、最低用 `down`）；`lineSeries`（线类图的线、面积与最新点脉冲，照 ATAS 的 Line Chart 的 Color）默认 `null` 跟 `line`（`line` 还是足迹 / TPO 的 POC 描框色，不随它变）；`lastPrice`（现价线与现价标签）默认 `null` 跟最新一根的涨跌色；`crosshairAxisLabel` / `crosshairAxisLabelText`（十字线在价格轴与时间轴上的标签的底色与字色，照 ATAS 的 Crosshair 的 Background、Text）默认 `null` 跟 `crosshairLabel` / `crosshairLabelText`（那一对还是极值标注、动量箭头、表格共用的）。`backgroundEnd`（背景渐变的下端，照 TradingView 的 Canvas › Background；默认 `null` 纯色，给了就从 `background` 自上而下渐变到它）；`axisBackground`（价格轴、时间轴的底色，照 ATAS 的 Axis 的 Background）默认 `null` 跟背景（渐变时跟着渐变）；`baselineUp` / `baselineDown`（基线图零线以上 / 以下的线与面积）默认 `null` 各跟 `up` / `down`；`doji`（美国线开收相等那根的颜色，照 ATAS 的 Bars 的 Doji）默认 `null` 跟 `up`。十字线、网格、分隔线、水印的透明度写在颜色里（`rgba(…)`）。 |
| `precision` | `null` | 价格小数位；`null` 从数据推断。 |
| `priceFormatter` | `null` | 价格轴上价格的写法，一个 `(price) => string`（形状照 lightweight-charts 的 `localization.priceFormatter`）：价格轴刻度、十字线的价格标签、现价标签、可画层经 `scope.format` 写的价格都用它，所以币种位数、千分位由宿主定（例：`(v) => v.toLocaleString('en-US', { minimumFractionDigits: 2 })`）。`null` 按 `precision` 写、不带千分位。只管主图价格轴的常规与对数坐标；百分比与以 100 为基准是相对坐标，副图指标的轴按指标精度写。 |
| `timeFormatter` | `null` | 时间轴上时间的写法，一个 `(time) => string`（形状照 lightweight-charts 的 `localization.timeFormatter` 与 `timeScale.tickMarkFormatter`）：时间刻度文字与十字线的时间标签都用它。给了它就是**类目横轴**（按品种、按星期这类横轴不是时间的柱图）：宿主把类目按次序编号当 `Bar.time`（0、1、2……），用它把编号写成类目名，图型用 `histogram`，十字线 `snap` 开着时价格轴上的标签就是悬停那根柱的值（配合 `priceFormatter`）；十字线时间标签下面「多久之前」那一行不画。`null` 按时间写。刻度的疏密仍按间距自动挑，贴合全部类目用 `fitContent()`。 |
| `priceScale.mode` | `'normal'` | `normal` / `log` / `percent`（以第一根可见收盘为 0%）/ `indexed`（以 100 为基准：第一根可见收盘记为 100，之后是 100 加相对它的涨跌百分比，标签写成 104.32 这样的普通数）。 |
| `priceScale.inverted` | `false` | 价格轴反转。 |
| `priceScale.autoScale` | `true` | 自动缩放；拖价格轴会转成手动，双击价格轴回自动。 |
| `priceScale.marginTop` / `marginBottom` | `0.05` / `0.05` | 自动缩放时上下留的比例。 |
| `priceScale.side` | `'right'` | 主价格轴在哪一边（`right` / `left`）。序列的 `priceScaleId` 指的是边：跟它同一边的共用主价格轴，另一边的是副价格轴。 |
| `priceScale.lockRatio` | `false` | 锁定价格与 K 线比例：缩放时间轴时价格范围按每根 K 线的宽度反比伸缩、中心不动，图形的纵横比不变；锁定时不再自动缩放，竖直拖图只平移，拖价格轴拉伸改的就是被锁的比例，双击价格轴、`resetView()` 重新贴合再锁。 |
| `priceScale.mainOnly` | `false` | 只按主图缩放：主图价格轴的范围只看主序列的 K 线，不算进主图指标、共用主价格轴的序列和可画层给的范围。 |
| `priceScale.centerOn` | `null` | 自动缩放围绕这个价对称：价格轴上下离它一样远，它在轴正中（可见范围偏在一侧时取离它更远的那边）。`null` 照可见范围的最高最低贴合。只在常规坐标下起作用，只管主图价格轴，手动缩放后不起作用、回到自动再对称。 |
| `timeScale.barSpacing` | `8` | 每根的间距（CSS 像素）。 |
| `timeScale.minBarSpacing` / `maxBarSpacing` | `0.5` / `60` | 缩放的上下限。 |
| `timeScale.rightOffset` | `5` | 最新一根右边空几根。 |
| `crosshair.mode` | `'normal'` | 光标的样子（照 TradingView 的 Cursors）：`normal` 十字线，鼠标指针也是十字；`dot` 一个圆点（鼠标指针换成点，颜色取十字线价格标签的底与字），不画十字线；`hidden` 不画十字线，指针是系统箭头；`eraser` 不画十字线，指针是橡皮擦（配绘图层的 `setEraser`）。拖图时指针是抓手，坐标轴上照旧；改了选项，鼠标停着不动也马上换。十字线事件（图例读数）在每种下都照常发。 |
| `crosshair.snap` | `'off'` | 十字线吸附（照 TradingView 的 Magnet）：`off` 横线跟着指针；`weak` 指针离这根柱的开高低收之一不到 10px 才吸过去；`strong` 一律吸到离指针最近的一个（按像素算，对数、百分比轴上也对）。只在 `mode: 'normal'`、指针在主图时有效；画着开高低收的图型吸这四个价，高低柱吸高低，线与面积类图型只吸收盘价。吸附后画的横线、价格标签和十字线事件里的 `price`、`y` 都是吸附后的；宿主用 `setCrosshair` 摆的不吸。 |
| `crosshair.width` / `crosshair.style` | `1` / `'dashed'` | 十字线的线宽（CSS 像素，照 TradingView 取 1–4，按设备像素取整）与线型：`solid` / `dashed`（4 + 4）/ `dotted`（1 + 2），间隔都按线宽放大。颜色是 `colors.crosshair`。 |
| `grid` | `'none'` | `both` / `horizontal` / `vertical` / `none`。颜色与透明度是 `colors.grid`（`rgba(…)`，默认 4.5% 的白）。 |
| `gridStyle` | `'solid'` | 网格的线型（照 ATAS 的 Grid Style）：`solid` / `dashed`（2 + 3）/ `dotted`（1 + 2）。 |
| `gridStep` / `gridBars` | `null` / `null` | 主图网格的自定步长（照 ATAS 的 Custom Step）：`gridStep` 是横线隔多少价格（一屏超过 200 条当没给），`gridBars` 是竖线隔多少根 K 线（8.0.15 起竖网格按 K 线数）；`null` 按刻度自动。副图一直按刻度。 |
| `axisBorders` | `true` | 价格轴、时间轴旁边的线（照 ATAS 的 Draw Borders）；关了只留底色与刻度字，窗格分隔线不受影响。 |
| `lineOpacity` | `1` | 线类图的线、标记、面积的不透明度 0–1（照 TradingView 线类图的透明度）；面积渐变顶端的 28% 再乘它。 |
| `candleDirection` | `'openClose'` | 涨跌怎么判（照 ATAS 的 Candle Direction Mode）：`openClose` 收盘不低于开盘算涨；`prevClose` 收盘不低于上一根收盘算涨（第一根用开盘）。蜡烛、美国线、高低柱、成交量柱和现价色按它；空心蜡烛本来就按上一根收盘。只管主序列，对比品种与指标的蜡烛不受影响。 |
| `ohlcBars` | `{ width: null, openTick: true, closeTick: true }` | 美国线（照 ATAS 的 Bar Width、Show Open/Close）：`width` 线宽（CSS 像素，`null` 是默认细线），`openTick` / `closeTick` 开盘、收盘短横各自的开关。只管主序列。 |
| `baselinePrice` | `null` | 基线图的基准价（涨色、跌色的分界线）：宿主给。`null` 是基准固定在窗格正中；给了就按价格轴画在这个价上，随价格轴平移缩放，落在窗格外时夹在边上。 |
| `lineWidth` | `2` | 线类图（`line`、`lineMarkers`、`step`、`area` 的线）的线宽，CSS 像素，按缩放放大；`lineMarkers` 的标记不小于线宽。颜色是 `colors.lineSeries`。基线图、HLC 面积的线不受它管。 |
| `volume.visible` / `volume.height` | `true` / `0.2` | 主图底部的成交量，占主图高的比例。 |
| `lastPrice.line` / `lastPrice.label` | `true` / `'both'` | 现价线与价格轴上的现价标签（`off` / `label` / `line` / `both`）。 |
| `lastPrice.lineStyle` | `'dashed'` | 现价线的线型（照 ATAS 的 Current Price 的 Dash Style）：`solid` / `dashed`（2 + 3）/ `dotted`（1 + 2），1px。颜色是 `colors.lastPrice`，同时也是价格轴上现价标签的底色。 |
| `lastPrice.format` | `'scale'` | 现价标签的数字（名字照 TradingView 的「根据坐标值 / 价格和百分比值」）：`scale` 跟价格轴（百分比轴写百分比）；`priceAndPercent` 第一行写价格、第二行写百分比（可见范围第一根收盘到现价的涨跌，价格轴是什么坐标都一样），价格轴按百分比行加宽。 |
| `lastPrice.name` | `null` | 非空时现价标签前多写这个名字（例：品种名）；由宿主给。现价标签关着（`label` 是 `off` / `line`）时，给了名字就在现价那一行画一块只写名字的标签（颜色、位置同现价标签，没有价格和倒计时），价格轴按名字放宽。 |
| `lastPrice.countdown` | `true` | 现价标签下的本根倒计时（要给 `intervalMs`；日内周期不整除一天时，当天最后一根按到 UTC 日末算，见 `barEndTime`）。关着时 `note` 也不写。 |
| `lastPrice.note` | `null` | 现价标签的第二行由宿主给，给了就写它、不写倒计时（例：非时间柱还差几笔收柱，`tradeBars` 的 `progress()`）。价格轴按它加宽，数字变短时不缩。 |
| `lastPrice.pulse` | `true` | 线类图最新一点的呼吸脉冲。 |
| `lastPrice.momentum` | `true` | 最新价跳过可见范围 1% 时最新一根右侧的动量箭头。 |
| `prevClose` | `'off'` | 昨收的价格轴标签与横线（`off` / `label` / `line` / `both`），标题「昨收」。昨收按 UTC 0:00 切：日内周期取该日 0:00 之前最后一根的收盘，1 天周期取上一根，三天以上的周期没有。颜色是 `colors.prevClose`。 |
| `sessionBreaks` | `false` | 日内图每个 UTC 日界一条竖线（主图和副图都画；日线及以上不画）。颜色是 `colors.sessionBreak`。 |
| `maxima` | `'basic'` | 极值标注：`off` / `basic`（可见范围最高最低）/ `advanced`（波段高低点与涨跌幅）。 |
| `legendBox` | `null` | 宿主盖在图上的图例占的矩形 `{ left, top, width, height }`（相对图表左上角，CSS 像素，含左价格轴的宽）。极值标注压到它就整个挪到它的下面；图例是宿主的 DOM，引擎看不到，宿主量好告诉它。 |
| `highLow` | `'off'` | 可见范围最高 / 最低价的价格轴标签与横线（`off` / `label` / `line` / `both`）。 |
| `studyLabels` | `{ name: false, value: true }` | 指标在价格轴上的标签（照 TradingView 的「指标和财务数据」）：`value` 是各条线最新一根的值，`name` 是指标短名（几条线的指标后面跟这条线的名字，如「MACD 柱」）；都开时名字写在值标签的左边，只开 `name` 是一块只写名字的标签（价格轴按名字放宽），都关就一块都没有。 |
| `bidAsk` | `'off'` | 买一、卖一的横线与价格轴标签（照 TradingView 的 Bid and Ask lines / labels；`off` / `label` / `line` / `both`，线与标签各自能开）。价格从 `chart.setBidAsk` 来（或 `attachBidAsk` 接盘口），没有价（或那一侧没有）就不画，不拿现价顶。 |
| `watermark` | `null` | 品种水印（照 TradingView 的 Watermark）：主图正中、最底层写一行字，颜色是 `colors.watermark`。文字由宿主给（例：`'BTCUSDT, 5m'`），引擎不知道品种；`null` 或空字符串不画。48px、600 粗，写不下就缩小，见[渲染](../architecture/rendering.md#画布外观)。 |
| `intervalMs` | `null` | 周期毫秒，算倒计时用；1 秒周期时实时 K 线做补间。`null` 是没有固定周期（非时间柱）：不显示倒计时，十字线的时间带秒。 |
| `dayBars` | `false` | 柱是日线以上的周期。日、周这些定长周期给了 `intervalMs`（≥ 一天）就知道，不用再给；月线、年线没有定长，`intervalMs` 是 `null`，要靠它说明，不然会被当成非时间柱。`true` 时：时间轴与十字线只写日期、不跟 `timeZone`（柱的时间戳是交易日的 UTC 0 点），不画时段分隔线，没有昨收。 |
| `market` | `null` | 品种的交易规则，给指标用：`priceLimitPercent`（涨跌幅百分数，`null` 不设）、`timeZone`（交易所的 IANA 时区）、`tradingSessions`（算已交易分钟的几段，交易所当地 `'HH:MM'`）。振幅的跌停到涨停参考线与量比的盘中折算读它。涨跌停标记还读 `tickSize`（最小价位，涨跌停价按它取整、判定容差是它的一半，不给按 0.01）与 `priceLimits`（涨跌幅按日期生效的沿革：按 `from` 升序的 `{ from, percent }`，每段管到下一段之前，第一段 `from` 是 `null`；不给按 `priceLimitPercent` 全程一样）。引擎不知道品种，由宿主从自己的规则算好给。`null` 是没有这些规则（加密货币等）。 |
| `buttons.navigation` | `'hover'` | 图下方居中的导航按钮（缩小、放大、向左滚、向右滚、重置视图；照 TradingView 的 Canvas › Buttons）：`always` 一直显示、`hover` 指针在图上才出现、`hidden` 不在 DOM 里。放大缩小一次 1.25 倍，滚一次滚可见宽度的四分之一。按住加减或左右键持续缩放或平移，松开即停。重置仅响应单击。 |
| `buttons.pane` | `'hover'` | 每个副图右上角的窗格按钮（折叠 / 展开、最大化 / 还原，指标副图还可上移、下移）：`always`、`hover`（只出现指针所在那一格的）、`hidden`。主图没有窗格按钮。折叠与最大化的接口见 [接口参考](api-reference.md#指标)。 |
| `timeFormat` | `{ dateFormat: 'yyyy-mm-dd', weekday: true, hours: '24' }` | 时间怎么写：`dateFormat` 是 `DATE_FORMAT_IDS` 里的 18 种之一（照 TradingView 的 Date format 下拉：`q-yy` Q3 '97、`q-yyyy`、`d-mon-yy` 29 9月 '97、`mon-yy`、`mon-d-yyyy` 9月 29, 1997、`mon-yyyy`、`mon-d`、`d-mon`、`yyyy-mm-dd`、`yy-mm-dd`、`yy/mm/dd`、`yyyy/mm/dd`、`dd-mm-yyyy`、`dd-mm-yy`、`dd/mm/yy`、`dd/mm/yyyy`、`mm/dd/yy`、`mm/dd/yyyy`；季度和只有月份的写法不写几号），`weekday` 管十字线与数据窗口的时间带不带星期（写在日期前面，如 `周四 2026-10-15 14:30`），`hours` 是 `'24'` 或 `'12'`（时间轴刻度也按它）。 |
| `timeZone` | `'local'` | 时间刻度与十字线时间：`local` / `utc`。 |
| `font` | `11px "Inter Variable", Inter, …` | 坐标轴与标签的字体；网页字体载完会重画并重算坐标轴宽度。 |

## 加上的序列

`addSeries(type, options)` 与序列的 `applyOptions(patch)` 收部分选项（`SeriesOptions`，默认 `DEFAULT_SERIES_OPTIONS`）。

| 选项 | 默认 | 说明 |
|---|---|---|
| `color` | `'#4fa3ff'` | 线、面积的颜色，也是价格轴上最新值标签的底色。 |
| `up` / `down` | `null` / `null` | 蜡烛、美国线的涨跌色；`null` 用图的涨跌色。标签按最后一根的涨跌上色。 |
| `pane` | `null` | `null`、空字符串或 `'main'` 画在主图；其他 id 在主图下面新开副图，同 id 的序列共用一格，id 不得与指标实例 id 重复。共用时间轴，副图用自己的常规价格轴独立缩放，忽略 `priceScaleId` 和主图的百分比 / 以 100 为基准坐标；可拖高度、折叠、最大化，不能上下换位。最后一个序列移走或移除时收掉这格。 |
| `priceScaleId` | `'right'` | 只用于主图上的序列；`'left'` / `'right'` 是边：跟主价格轴（`priceScale.side`）同一边的共用主图价格轴，另一边的是副价格轴（有序列放上去才画，自己缩放）；别的 id 是叠加轴（不画坐标轴、自己缩放、上下各留 10%）。 |
| `lastValueVisible` | `true` | 在序列所在窗格的价格轴上标出最新值。主图的叠加轴上不标。 |
| `visible` | `true` | 关了不画、不算进自动缩放、不标最新值，数据照收。 |
| `precision` | `null` | 价格小数位；`null` 从数据推断。 |

## 足迹（`footprint`）

图型选 `footprint` 时每根柱画成按价位排的格子（照 ATAS 的 Footprint 设置，Full Row）。柱要带价位明细（`priceVolumes`，
逐笔建柱 `tradeBars` 给的），没有的那根画成蜡烛。足迹要宽柱：宿主一般把 `timeScale.maxBarSpacing` 放到几百。

| 选项 | 默认 | 说明 |
|---|---|---|
| `footprint.content` | `'bidAsk'` | 每格写什么（ATAS 的十种 Content）：`bidAsk`（以柱中线为界左写主动卖、右写主动买）、`centeredBidAsk`（中间加 ×）、`bidAskSlash`（中间加 /）、`volume`、`trades`、`volumeTrades`、`volumeDelta`（左右各一个）、`delta`（靠右）、`centeredDelta`（居中）、`none`。 |
| `footprint.mode` | `'fullRow'` | 显示方式（ATAS 的七种 Mode）：`fullRow` 整格铺满；`bidAskProfile` 从中线往左画主动卖、往右画主动买；`volumeProfile` / `tradesProfile` / `deltaProfile` 从左边画按成交量、笔数、\|Delta\| 的长条；`bidAskLadder` 左右两列各按自己那边上色；`posNegDelta` 正 Delta 往右、负的往左。长短按这根里的最大值。 |
| `footprint.colors` | `'delta'` | 配色（ATAS 的九种 Color scheme）：`delta`（按符号分涨跌色、深浅按 \|Delta\|）、`solid`、`volumeProportion`、`tradesProportion`（中性色、深浅按量、笔数）、`bidAskProportion`（按占优那边上色）、`heatVolume` / `heatTrades` / `heatDelta`（热力色板）、`none`（不铺；长条类照画）。按这根里的最大值归一。 |
| `footprint.additional` | `null` | 叠加第二足迹（ATAS 的 Additional Footprint）：`{ content, mode, colors }`，同一根柱上再画一层，画在第一层上面。 |
| `footprint.rows` | `null` | 几个最小价位并一行；`null` 自动：一行至少 `rowHeight` 像素，挑 1、2、5、10…（照 ATAS 的 Scale · Auto）。 |
| `footprint.rowHeight` | `16` | 自动行高时一行至少多高（CSS 像素）。 |
| `footprint.tickSize` | `null` | 最小价位；`null` 按价格精度（10 的负精度次方）。最小价位不是精度最后一位的品种（精度 2、最小价位 0.25）要给。 |
| `footprint.imbalance` | 150%，其余 0 / 忽略零值 / 不加粗 | 失衡，斜对比（照 ATAS）：一行的主动买 ≥ 比例 × 低一行的主动卖是买方失衡，一行的主动卖 ≥ 比例 × 高一行的主动买是卖方失衡；`{ ratio, minVolume, minDiff, ignoreZero, bold }`，`null` 不标。失衡的数用涨跌色写。 |
| `footprint.poc` | `true` | 成交最多的那一行描框（并列都描）。 |
| `footprint.valueArea` | `0.7` | 价值区占比：从 POC 往两边扩到七成，在柱左边画一道竖条；`null` 不画。 |
| `footprint.borders` | `false` | 每格描边。 |
| `footprint.textWidth` | `56` | 柱间距到多少才写数字（ATAS 的 Width to Show Text），不到只留色块。 |
| `footprint.candleWidth` | `16` | 柱间距小于它整张图画蜡烛（ATAS 的 Auto Transform Candles to Clusters）。 |

## TPO（`tpo`）

图型选 `tpo` 时每个时段画一个 TPO 轮廓（照 TradingView 的 TPO 图型）：一根柱一块、一块一个字母（A–Z 再 a–z，时间柱按时间从时段开始数），
字母写在那根柱的高低之间的每一行上；只用 K 线的高低。块长就是周期，经典 TPO 用 30 分钟柱。最小价位跟足迹一样（`footprint.tickSize`）。
POC 与价值区照 ATAS 的 TPO 算法（见 [渲染](../architecture/rendering.md#tpo)）。

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `tpo.period` | `'day'` | 一个轮廓多长：`day`（UTC 日）、`week`（从周一起）、`month`（从 1 号起）。 |
| `tpo.sessionStart` | `0` | 日、周从几点开始（UTC 整点）。 |
| `tpo.rows` | `null` | 几个最小价位并一行；`null` 自动：一行至少 `rowHeight` 像素，挑 1、2、5、10…。 |
| `tpo.rowHeight` | `14` | 自动行高时一行至少多高（CSS 像素）。 |
| `tpo.valueArea` | `0.7` | 价值区占比，按 TPO 数算；价值区外的字母淡一些。 |
| `tpo.initialBalance` | `2` | 初始平衡是开头几块，在轮廓左边画一道竖线；`0` 不画。 |
| `tpo.display` | `'letters'` | `letters` 写字母（列不到 8px 或行不到 9px 时画色块），`blocks` 画色块。 |
| `tpo.split` | `false` | 每块写在它自己那根柱上（TradingView 的 Split by blocks）；默认合并成轮廓，从时段开始一个挨一个往右排。 |

## Order Flow（`orderFlow`）

图型选 `orderFlow` 时一根柱是一笔成交（照 ATAS 开源的 Order Flow Indicator）：柱要用一笔一根的规则建（`tradeBars({ type: 'trades', merge })`），
在每笔的第一个成交价上画一个点，量到门槛的画成写着量的大圆，颜色按方向（主动买涨色、主动卖跌色），一条线按先后把各笔的价连起来。

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `orderFlow.shape` | `'circles'` | `circles` 圆，`rectangles` 方块。 |
| `orderFlow.minVolume` | `0` | 量到多少画成大圆、写上量；`0` 自动：看得见的这些笔平均量的 5 倍（跟磁带的大单一样）。 |
| `orderFlow.size` | `10` | 大圆比量的字宽出多少（CSS 像素）。 |
| `orderFlow.small` | `true` | 不到门槛的画成半径 2px 的小点；`false` 不画。 |
| `orderFlow.line` | `true` | 把各笔的价连成一条线。 |

## 价格型柱（`lineBreak`、`kagi`、`pointFigure`）

三种只看价格不看时间的图型（照 TradingView），柱要用对应的规则从逐笔建（`tradeBars({ type: 'lineBreak' | 'kagi' | 'pointFigure', … })`，见[数据源](datafeed.md#逐笔建柱)），
一根柱就是一块、一条线、一列。没有专属的选项，颜色用 `colors.up` / `colors.down`（Line break 的方块还用 `upBorder` / `downBorder`）。

- `lineBreak`：方块，从开价到收价、不带影线，一块紧挨一块；上涨线涨色、下跌线跌色。
- `kagi`：竖线沿价格画，换方向处接一条水平线；按阴阳分粗细：阳线粗 3px、涨色，阴线细 1px、跌色；往上超过前一个肩变阳、往下跌破前一个腰变阴，从突破的价位起换（一条线中途可以换），不按方向分。`Bar.yang` 是线末端的阴阳，`Bar.turn` 是中途换粗细的价位。
- `pointFigure`：涨的列每格一个 X（涨色），跌的列每格一个 O（跌色）；一格高 `bar.box`，字母取格高与柱距里小的当大小。
  格子矮到画不出字母（不到 3px）时整列画成一条竖线；窗格外的格不画。

## 默认颜色

背景 `#141311`，文字 `#b8b0a0`，涨 `#5bd36b`，跌 `#ff5a5a`，线类图 `#ff6a1f`，十字线标签底 `#2b2823`、字 `#ede6d6`，
成交量涨跌色为涨跌色的 35% 透明度，网格与轴线是 5% / 8% 白，水印是文字色（`#ede6d6`）的 10%。完整列表见 `DEFAULT_COLORS`。

性能数字、帧率、计时一律不画到图上。
