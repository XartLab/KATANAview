# 接口参考

全部从包的出口 `@katanaview/chart`（`src/index.ts`）引入。接口照 lightweight-charts 的 `IChartApi` 设计，名字与语义尽量一致。

## 坐标与单位

- **CSS 像素**：公开接口、选项、事件里的 x / y 都是 CSS 像素。可画层画的时候用设备像素（乘 `scope.dpr`），见 [可画层](primitives.md)。
- **逻辑序号**：第 i 根 K 线的中心在序号 i，占 [i − 0.5, i + 0.5)；可以带小数、小于 0、超出数据（右边的未来区域）。
- **x** 相对绘图区左边（价格轴在左边时是那一列的右边，照 lightweight-charts 的坐标相对窗格；左边没有价格轴时就是图表左边）；**y** 相对所在窗格的顶边。
  主图窗格的 id 是 `main`，副图的 id 是指标实例的 id 或序列选项 `pane` 指定的 id，两类 id 不得重复。宿主在图上摆 DOM 时，x 加上 `panes()` 里的 `left`，右边别伸进 `right` 那一列价格轴。
- **时间**：K 线的开盘时间，Unix 毫秒。柱按序号认，不按时间去重：非时间柱几根可以同一时间开（一张单扫出几根），是几根柱。

## 创建与数据

| 接口 | 说明 |
|---|---|
| `createChart(container, options?)` | 挂到容器上，返回 `ChartApi`。 |
| `mainSeries()` | 主序列（`SeriesDataApi`），数据从这里给，见下表。时间轴按主序列排（照 TradingView），指标、足迹、TPO、Order Flow 都按它算。 |
| `applyOptions(patch)` / `options()` | 改选项 / 读选项，见 [选项](options.md)。 |
| `screenshot()` | 主层 + 上层合成的一张画布。 |
| `remove()` | 摘掉图、停掉所有监听与动画。 |
| `element` | 图的根元素。 |
| `attachDatafeed(chart, feed, options)` | 给主序列接数据源；`options.series` 给了就接到那个加上的序列上，往左补到主序列最早那一根。见 [数据源](datafeed.md#接到图上)。返回 `{ detach(), loadUntil(time, options?) }`，后者往左补历史到指定时刻。 |

序列的数据（`SeriesDataApi`，照 lightweight-charts 的 `ISeriesApi`）：

| 接口 | 说明 |
|---|---|
| `setData(bars)` | 整份替换（换品种、换周期）；视图复位，自动缩放直接到位。 |
| `prependData(bars)` | 往左补历史，返回实际补了几根；视图不动。 |
| `update(bar, kind?, back?)` | 实时更新：不给 `kind` 时按时间认（同一时间改最后一根，更晚的新开一根）；非时间柱几根可以同一时间开，给 `'append'`（新开一根）或 `'replace'`（改最后一根）。比最后一根早的忽略。第三个参数 `back`（默认 0）配 `'replace'` 用：改倒数第 `back + 1` 根，时间要跟原来那根一样。 |
| `pop(count)` | 拿掉最右边 `count` 根：Line break 暂定的那根线又不成立时用；拿光了等于清空。 |
| `bars()` | 当前的 K 线（原始数据，不是平均 K 换算后的）。 |

## 加序列

对比、叠加的品种（照 lightweight-charts 的 `addSeries`）。时间轴由主序列定（照 TradingView）：序列的 K 线对到主序列的 K 线上，
落在主序列同一根里的几根并成一根，早于主序列第一根的不显示，主序列没有 K 线的时刻不显示。见
[决策记录 0014](../architecture/adr/0014-main-series-owns-time-scale.md)。

| 接口 | 说明 |
|---|---|
| `addSeries(type, options?)` | 加一个序列，返回 `SeriesApi`。`type`：`line`、`area`、`candles`、`bars`（`ADDED_SERIES_TYPES`）。默认画在主图上、主序列之上；`options.pane` 可指定独立副图，同一格里的序列按加的先后画。选项见 [选项](options.md#加上的序列)。 |

`SeriesApi` 有上面那四个数据接口，外加：

| 接口 | 说明 |
|---|---|
| `applyOptions(patch)` / `options()` | 改选项 / 读选项。 |
| `barAt(index)` | 主序列第 `index` 根那里这个序列的 K 线（对齐后的，几根并成的那根；原价，不是百分比）；没对上是 `null`。图例读十字线那一根用。 |
| `remove()` | 从图上拿掉；拿掉以后句柄再调不做事。 |

- 窗格：`pane` 默认 `null`（空字符串或 `'main'` 也算主图）；其他 id 新开副图，同 id 的序列共用一格，最后一个序列移走或移除时这格收掉。序列的 `applyOptions({ pane: id })` 可换格。副图共用主图时间轴，用自己的常规价格轴独立缩放，忽略 `priceScaleId` 及主图的百分比 / 以 100 为基准坐标；可拖高度、折叠与最大化，不能上下换位。
- 主图价格轴：`priceScaleId` 的 `'left'` / `'right'` 指的是边，不是哪条轴。跟主价格轴（`priceScale.side`，默认 `'right'`）同一边的，
  跟主序列共用主图价格轴，自动缩放一起算，价格轴上标出最新值（序列的颜色）；另一边的放在副价格轴上：有序列放在上面时那一边才画一列
  价格轴（照 TradingView 把序列移到另一侧刻度），常规坐标、自己缩放，上下边距跟主图价格轴一样，有刻度与最新值标签，
  能拖、能滚轮拉伸，双击回自动。主价格轴换了边，谁共用主轴、谁在副轴跟着换。给别的 id 是叠加轴：
  不画坐标轴、自己缩放、上下各留 10%，几个序列给同一个 id 就共用。一边只有一列价格轴，不像 TradingView 一边能叠好几条。
- 比较：主图价格轴设成百分比坐标（`priceScale.mode: 'percent'`）或以 100 为基准的坐标（`'indexed'`）时，共用主图价格轴的序列按自己可见的第一个值
  换算，跟主序列从同一个起点（0% 或 100）起比涨跌（照 TradingView 的「比较」）。`priceScale.mainOnly` 开着时共用主图价格轴的序列不算进自动缩放。
- 线、面积跨过没对上的那几根直接连过去；蜡烛、美国线没对上的那根不画。

## 视图

| 接口 | 说明 |
|---|---|
| `scrollBars(n)` | 视图往右（未来方向）挪 n 根，负数往左看历史。 |
| `zoom(factor)` | 缩放（大于 1 放大），以最新一根为锚平滑过去。 |
| `scrollToRealtime()` | 平滑滚回最新一根。 |
| `resetView()` | 间距、右侧留白、各格自动缩放全部复位（导航按钮的「重置图表视图」就是它）；锁着价格与 K 线比例的，主图重新贴合一次再按新的比例锁上。 |
| `resetTimeScale()` | 只重置时间坐标：间距、右侧留白补间回默认，价格轴不动（双击时间轴就是它；控制台时间轴右键菜单的「重置时间坐标」用它）。 |
| `fitContent()` | 把全部数据放进视野。 |
| `setAutoScale(on)` | 主图价格轴自动缩放开关；开的时候锁着价格与 K 线比例的，重新贴合一次再按新的比例锁上（锁不会被解开）。 |
| `autoScale()` / `subscribeAutoScale(listener)` | 主图价格轴现在是不是自动缩放；开 / 关变了发一次 `listener(on)`（最多每帧一次，挂上后第一帧不发）：拖价格轴、竖直拖图、滚轮拉伸价格轴、`setVisiblePriceRange` 转手动；双击价格轴、`resetView()`、`setAutoScale(true)` 回自动；`applyOptions` 改 `priceScale.autoScale` 也发。宿主拿自己存的值比一下就知道是不是自己引起的，不一样才去改自己的设置。 |
| `visibleLogicalRange()` / `setVisibleLogicalRange({ from, to })` | 左右边缘的逻辑序号；没有数据时读到 null。 |
| `holdVisibleRange()` | 把现在的可见逻辑范围钉住：之后图变宽变窄（宿主在旁边开关一栏），首根末根不变、改的是柱宽。返回放开它的函数。 |
| `visibleTimeRange()` / `setVisibleTimeRange({ from, to })` | 第一根、最后一根可见 K 线的开盘时间。 |
| `subscribeVisibleRange(listener)` | 可见的整根序号范围与总根数（`{ from, to, count }`），数据源翻页用。边缘挪了不到一根也发（拖动、缩放时每帧一次），宿主据此跟到停下的那一刻。 |

## 坐标换算

| 接口 | 说明 |
|---|---|
| `priceToCoordinate(price, pane?)` / `coordinateToPrice(y, pane?)` | 价格 ↔ 窗格里的 y；`pane` 默认 `main`，没有这格返回 null。 |
| `logicalToCoordinate(logical)` / `coordinateToLogical(x)` | 逻辑序号 ↔ x。 |
| `timeToCoordinate(time)` / `coordinateToTime(x)` | 开盘时间 ↔ x；时间要正好是某根的开盘时间，x 处要有 K 线，否则 null。 |

## 事件

| 接口 | 事件 |
|---|---|
| `subscribeCrosshair(listener)` | 十字线所在那根、窗格、那格价格轴上的值；光标离开时全为 null（图例回到最新一根）。`external` 为真是宿主用 `setCrosshair` 摆的那条，不是光标。光标没动、价格轴变了（惯性滑动、自动缩放）时，那格的价格变了也再发一次。开了 `crosshair.snap` 时，光标在主图里报的 `price`、`y` 是吸附后的（横线画在哪就报哪）；最新一根的开高低收变了、吸到的价跟着变，也再发一次。 |
| `setCrosshair({ time, price })` / `setCrosshair(null)` | 宿主摆一条十字线：`time` 是某一根的开盘时间（竖线），`price` 不为 null 时再画价格横线（在主图里才画）；null 摘掉；没有这一根就不画。摆上去就是这张图现在的十字线，光标在图上也让位；指针在这张图上一动（移动、拖、滚轮、动到坐标轴上）就摘掉它，不会等光标走了再露出来。滚动、缩放、补历史、数据更新不摘：它按时间记，仍对着原来那根柱，事件里的序号跟着变。摆一条、摘一条的用法照 lightweight-charts 的 `setCrosshairPosition` / `clearCrosshairPosition`，指针优先的规则是我们自己定的。 |
| `subscribeClick(listener)` / `subscribeDblClick(listener)` / `subscribeMiddleClick(listener)` | `{ x, y, logical, index, time, bar, pane, price, hovered, ctrl }`；`hovered` 是命中的可画层给的 id，`ctrl` 是按没按着 Ctrl（mac 上 Cmd 也算）。拖过 3px 的松手不算单击；坐标轴上不发。`subscribeMiddleClick` 是鼠标中键点一下（图表不因中键平移、不开浏览器的自动滚动），宿主用它做「中键删画图」这类事。 |
| `setNow(source)` | 这张图的「现在」：十字线时间标签下面那行小字（「5 天 8 小时前」）和最新价标签的倒计时拿它当基准。`source` 是返回毫秒 epoch 的函数（每帧调用一次，要便宜）；省略或 `null` 是墙上时间。回放时宿主给回放时刻，不然回放里写的是离真实时钟多久 |
| `subscribePanes(listener)` / `panes()` | 各窗格的位置 `{ id, top, height, left, right, collapsed, maximized, up, down }`，给宿主摆图例。`left` 是绘图区左边离图表左边多远（左边那列价格轴的宽，左边没有价格轴是 0），`right` 是右边那列价格轴的宽（没有是 0），图例写在两者之间；`collapsed` 是这格收成了细条（高 `COLLAPSED_HEIGHT`，28px），`maximized` 是这格被最大化了。`up` / `down` 是能否上移 / 下移一格：指标副图按头尾位置给值，主图和序列副图都为 `false`。 |
| `subscribePaneChanges(listener)` | 在图上点窗格按钮（或调 `movePane`）改了窗格时收到 `PaneChange`：`{ type: 'move', id, over }` 是副图 `id` 跟相邻的 `over` 换了位，`{ type: 'layout', layout }` 是新的折叠与最大化。宿主据此存下来；它自己 `setStudies`、`setPaneLayout` 放进来的不发。 |
| `regionAt(x, y)` | 图表里一个点（CSS 像素，x 相对图表左边、y 相对图表顶边）落在哪：`{ kind: 'plot' \| 'time' \| 'separator' \| 'corner' }`，或价格轴 `{ kind: 'price', side, pane, secondary }`（哪一边、哪一格；`secondary` 为真是副价格轴）。收成细条的格上没有价格轴，算 `corner`。宿主按它决定价格轴上右键弹什么菜单。 |

每个 `subscribe…` 都返回取消订阅的函数。

## 指标

| 接口 | 说明 |
|---|---|
| `setStudies(specs)` | 整份替换图上的指标 `{ id, type, inputs?, visible?, def? }`；参数没变的不重算；注册表里没有的 `type` 忽略。`def` 是宿主自己给的指标（`StudyDef`，不在注册表里，例如用户的指标脚本）：给了就用它，`def.id` 变了就重算。 |
| `refreshStudies()` | 宿主给的指标（带 `def` 的）在别处异步算完了：让它们下次画的时候重算一次（`compute` 同步交出算好的结果）。注册表里的指标不受影响。 |
| `studyReadout(index)` | 某一根上各指标的读数（图例用），`index` 为 null 读最新一根；每项还带那一根的 HUD 读数卡 `hud`（见下面的指标输出）。 |
| `studyData()` | 图上看得见的指标（`visible: false` 的不算）每条线在每根 K 线上的原值，给导出数据用：每个指标 `{ id, pane, precision, plots: [{ key, title, values }] }`，`values` 按主序列的 K 线序号对齐（长度等于 K 线数），没有值是 null；平移过的线（一目均衡表的迟行线、先行带）跟图例读数一样，对到它显示的那根上。不做图例副图上的 K / M / B 缩写；`precision` 是图例写这个指标的小数位。 |
| `subscribeStudyInputs(listener)` | 在图上直接改了指标参数（拖表格副图的行名排序）时收到 `{ id, inputs }`：宿主把 `inputs` 并进 `id` 那个指标的参数，再 `setStudies`。引擎不自己改参数。 |
| `paneLayout()` / `setPaneLayout({ collapsed, maximized })` | 副图的折叠与最大化（照 TradingView 的窗格按钮），按副图的 id（指标实例 id 或序列的 `pane`）。`collapsed` 的格收成 28px 的细条：不画内容、刻度、价格标签、十字线，价格轴与它两边的分隔线不再响应，宿主的图例还能贴在细条上；`maximized` 的格占满，其余格（含主图）都收成细条，还原后各格自己的折叠还在。主图自己不能折叠。id 不认识的先留着，指标或序列的副图建出来就生效。`setPaneLayout` 不发 `subscribePaneChanges`，放进来的跟图上一样时什么也不变（宿主可以每次渲染都把存着的整份放进来）。 |
| `movePane(id, delta)` | 指标副图上移（-1）/ 下移（1）一格，跟点按钮一样；已经在头 / 尾、主图或序列副图都不移动。副图的顺序就是 `setStudies` 里副图指标的先后，宿主存下 `PaneChange` 的 `move` 后下次 `setStudies` 照这个顺序给。 |
| `STUDIES` / `studyDef(id)` / `resolveInputs(def, inputs)` / `computeStudy(def, bars, inputs)` | 指标注册表与计算。 |

内置 36 个：SMA、EMA、布林带、VWAP（按日、周、月重置，换周期时线和带子断开，可带标准差带）、一目均衡表、抛物线 SAR、RSI、MACD、随机指标 KD、CCI、MFI、OBV、ADL、
ADX、成交量、成交量异动、多空力量平衡，订单流的 Delta、CVD、Bid Ask、买卖量差柱、每笔成交量、堆叠失衡、未完成拍卖、衰竭、失衡比率、最大价位、
成交速度、日内累计成交量、集群统计，以及成交量分布（可见范围、按时段）；照 TradingView 的标准枢轴点（`pivots`，六种算法）、高低点枢轴（`pivots-high-low`）、
之字转向（`zigzag`）、缺口（`gaps`）。计算用 MIT 的 `@ixjb94/indicators`，
它没有或算法跟 TradingView 不一致的自己写；订单流那几个照 ATAS 开源的源码（`AtasPlatform/Indicators`）。

参数有五种：整数 / 小数（`int` / `float`，带范围）、来源（`source`）、开关（`bool`）、选项（`enum`，`options` 是 `[值, 名字]`），
以及表格行的先后（`order`，逗号分开的行键；在图上拖行名改，宿主的参数窗不用列它）。参数上 `legend: false` 表示图例上不写它的值
（照 Pine 的 `display.status_line`；样式、过滤、会话这类显示设置）。
定义上 `needs: 'trades'`（或按参数返回 `'trades'` 的函数，用 `needsTrades(def, inputs)` 判断）的指标要从逐笔建的柱（主动买卖、价位明细、柱内 Delta 的高低、`lastTime`），宿主据此把时间柱也改从逐笔建；
柱上既没有价位明细也没有 `buyVolume` 时画线的指标不出图，读数里报 `missing: 'trades'`。`table: true` 的指标画成表格，图例放进主图的图例。

指标的输出：线（`line`、`step`）、柱（`histogram` 从 0 画、`columns` 窄柱）、圆点（`circles`）、蜡烛与美国线（`candles`、`bars`，
开高低在 `ohlc`、收在 `values`，照主图的蜡烛画法；某根给了 `colors` 时整根用它，否则按收 ≥ 开用涨跌色），以及两线之间的填色、
水平线与区间。线给了 `colors` 时每一段按终点那根的颜色画。`marks` 是画在主图上的标注（不管指标在哪一格）：水平线
（`lines`，从第 `from` 根画到第 `to` 根，`to` 是 null 画到右边；给了 `text` 时字用线色写在线上方，`textSide` 定贴着起点还是终点）、贴着右边的水平线（`edges`，从图的右边往左画 `length` 像素，
线上可以写字与量，`axis` 时价格轴上标价）、价位格子（`cells`，涂在足迹的格子底色之上、数字之下，只在画成足迹时画，`side` 只涂左半或右半）、
数框（`boxes`，实色的一格，可往上下挪几行、中间写字，什么图型都画）、区间框（`rects`，从第 `from` 根到第 `to` 根、价格 `top` 到 `bottom` 的矩形，
`to` 是 null 画到右边，`below` 时画在 K 线下面，可填色 `fill`、描边 `border`（`borderWidth`、`dashed`）、框里写字 `text`（`textAlign` 左中右，放不下不写））、
线段（`segments`，两个（序号, 价格）点之间的直线，`width` 线宽、`dashed` 虚线，`extend: 'right'` 延伸到图的右边）、固定像素的格（`slots`，从最后一根柱往左按格宽排，位置只按先后、不对应时间，一档不够高时撑到最小高，中间写按成交量缩写的数；照 ATAS Spread Volumes）、点（`dots`，可往上下挪几个像素）、成交量分布（`profiles`，
一个框里按行画横条，见下）、K 线涂色（`barColors`，照 ATAS 的 PaintBars）。

`hud` 是 HUD 读数卡（照 OpenMarket wrun 的 `render.hud`、Pine 的 `table.new(position.top_right, …)`），按 K 线下标给，每根一张
`{ anchor, title?, tiles }` 或 null：`anchor` 是贴在主图哪个角（`top-left` / `top-right` / `bottom-left` / `bottom-right`），
`tiles` 每格 `{ label, text, color? }`，`text` 由指标排好，`color` 只给意思（`up` / `down` 涨跌、`accent` 关注、`warn` 警告、`neutral`），
宿主照自己的配色画。引擎不画卡：`studyReadout(index)` 的每项带 `hud`（那一根的卡，跟图例读同一根；没有卡或指标 `visible: false` 是 null），
宿主用 DOM 画（KatanaConsole 画在图例层，同一个角的几张按指标的先后排）。

指标的参数（`inputs`）有整数、小数（`int`、`float`，带上下限）、价格来源（`source`）、开关（`bool`）、选项（`enum`）、颜色（`color`，十六进制，照 Pine 的 `input.color`，不合规的按默认，图例上不写）和表格行的先后（`order`）；`resolveInputs` 按定义补默认值、夹到范围里。

`compute(bars, inputs, env)` 的 `env.tick` 是图表的最小价位（`footprint.tickSize`，没给按价格精度）；按一档一档走的指标（衰竭、
失衡比率、最大价位、成交量分布）用它，`computeStudy` 不给时是 0，按相邻的价位算。定义上 `range: 'visible'` 的指标按看得见的柱算：
`env.visible` 是看得见的第一根、最后一根的序号，平移缩放后可见范围变了引擎就重算（别的指标不跟着重算，`env.visible` 是 null）。
引擎还给 `env.colors`（图表的涨跌色 `colors.up` / `colors.down`，跟着宿主的红涨绿跌设置走）、`env.intervalMs` 与 `env.dayBars`（同选项）、
`env.market`（选项 `market`）和 `env.now`（图表的「现在」，`setNow` 给了时钟就用它）；这几样变了引擎重算，定义上 `clock: 'minute'` 的指标
每过一分钟也重算一次（量比的盘中折算）：图上有这类指标时引擎按图表时钟的整分自己排定时器，不靠新行情、操作或倒计时，重算后经 `subscribeStudyClock` 通知宿主重读 `studyReadout`。`computeStudy` 单独调时它们可以不给。指标要在某一根的读数旁写一句说明时给 `notes`（按根，
`{ key, text, values }`），`studyReadout` 的 `note` 是换成当前语言（`study.<id>.text.<key>`）后的字；定义里的 `notes` 列出会给的键与英文默认。

**振幅**（`amplitude`，A 股，口径同 tick-stock-panel）：每根（最高 − 最低）÷ 上一根收盘 × 100%（读数与轴带「%」，`StudyDef.unit`），柱按收 ≥ 开用涨跌色；`market.priceLimitPercent`
有值时在 2 × 涨跌幅处画一条虚线（跌停到涨停）。**量比**（`volume-ratio`）：这一根的量 ÷ 前 `length`（默认 5）根的均量，只在日 K 上算
（别的周期不出图、读数写说明）；最后一根是今天且在盘中时按 `market.tradingSessions` 的已交易分钟折算到全天，读数在值后写已过几分钟。
**成交量**（`volume`）有两条均线（`ma` 默认 20、`ma2` 默认关）。
**涨跌停标记**（`limit-board`，A 股，口径同 tick-stock-panel 的 `compute_limit_signals`）：只在日 K 上标，别的周期读数写说明。
逐根按 `market.priceLimits` 取那天的涨跌幅，涨跌停价 = 上一根收盘 ×（1 ± 涨跌幅）在整数价位上四舍五入（离前收不足一个价位按一个价位），
判定价 = 涨跌停价 ∓ 半个价位：收盘 ≥ 涨停判定价是涨停，≤ 跌停判定价是跌停；最高够到涨停判定价而收盘没到是炸板，最低够到跌停判定价而收盘在它上面是翘板；
收在涨停而最低到过跌停是地天板，收在跌停而最高到过涨停是天地板。连板数按 K 线根数数（停牌缺日不断板），收在涨停（含地天板）才续。
上一根就是前收：不复权的 K 线上除权除息日可能判错。
输出主图的形状标注（`marks.shapes` 的 `label`：涨的贴在高点之上、跌的贴在低点之下，颜色取 `env.colors` 的涨跌色），悬停写第几板与涨跌停价、判定价，读数写这一根算什么、第几板。
形状标注的字与说明带 `localized` 时，宿主的 `labels` 给了对应 id 就换成当前语言。参数 `downSide`（标跌停一侧）、`opened`（标炸板与翘板）默认开。
`limitDays(bars, market)` 是同一套判定的纯函数（逐根 `{ percent, up, down, kind, ups, downs }`）。

**Delta**（`delta`，照 ATAS Delta.cs）：默认蜡烛，开 0、收为这根的 Delta、高低为柱内 Delta 的最高最低；还有高低柱（多两组灰柱）、
柱状、美国线；可以取绝对值（负的也往上画、用跌色），按 K 线方向、Delta 正负、最小 |Delta| 过滤（过滤掉的记 0），
背离（K 线涨 Delta 跌或反过来）涂橙色，影线长过阈值时在影线中段画吸收块。**CVD**（`cvd`，照 CumulativeDelta.cs）：默认蜡烛，
每根开在上一根的收，会话开始时清零（可自定整点或不清零）；柱状、线两种样式按正负上色。**Bid Ask**（`bid-ask`）：主动买往上、
主动卖往下两组柱。**买卖量差柱**（`ask-bid-volume-difference`，照 AskBidBars.cs）：开 0 的 Delta 蜡烛。**每笔成交量**
（`volume-per-trade`）：成交量 ÷ 笔数。主动买卖按价位明细加（方向不明的不算），没有价位明细时用 `buyVolume`。Delta 还能在主图上标背离点
（K 线外 10px）。

主图标注一类（照 StackedImbalance.cs、UnfinishedAuction.cs、Exhaustion.cs，只算收完的柱，衰竭也算正在形成的那根）：
**堆叠失衡**（`stacked-imbalance`）有成交的价位从低到高两两斜着比，连着 3 档以上超过 300% 就在那几档各画一条线（默认往右 10 根，
可改成画到被价格碰到）；**未完成拍卖**（`unfinished-auction`）最低 / 最高那一档两边都有成交时，从那根画线直到被碰到，起点与碰到的那档
涂格子；**衰竭**（`exhaustion`）从最高价往下（主动买）或最低价往上（主动卖）连着 5 档一档比一档大时，画小块、涂格子。
**失衡比率**（`imbalance-ratio`，照 ImbalanceRatio.cs，也算正在形成的那根）从最高价往下一档一档斜着比，一边超过另一边 4 倍就涂那一档
（半透明的买卖色；没有成交的空档不算），再在 Delta ≥ 0 的柱最低价下两档、Delta < 0 的柱最高价上两档放一个数框，写「买方失衡几档 x
卖方失衡几档」。**最大价位**（`maximum-levels`，照 MaxLevels.cs）把今天（或昨天、本周、上周、本月、上月、全部，按 UTC，周从周一起）的柱
按价位加起来，找成交量（或主动卖、主动买、正负 Delta、笔数）最大的那一档，在图的右边画一条 300px 的蓝线、价格轴上标价、线上写时间段。

**成交量分布**：**可见范围成交量分布**（`volume-profile-visible`，照 TradingView 的 Visible Range Volume Profile）把看得见的柱合成
一个分布，画在图的右边；**按时段成交量分布**（`volume-profile-tpo`，照 ATAS Volume profile 的 Profile 模式、TradingView 的
Session Volume Profile）每个时段（默认 UTC 日，也可以 1 分钟到 6 小时、周、月，日、周可以从别的整点开始）一个分布，从时段开始那根往右画；
**自动锚定成交量分布**（`volume-profile-auto-anchored`，照 TradingView 的 Auto Anchored Volume Profile）从锚点那根到最新一根一个分布，
锚点是最近 20 根（可改）里最高价最高、最低价最低或成交量最大的那根，或最近一个日、周、月、季、年、十年、百年的开始（Auto 按图的周期挑）。
都按价位明细加（跟足迹、集群统计同一份数），默认 24 行（也可以每行几个最小价位），每行买卖两段（也可以总量、Delta、笔数），
最长的行占框宽 30%；价值区 70% 照 ATAS 的算法（从 POC 起每次比上下各一行，加大的那边），价值区里的行颜色深；POC 画一条横贯框的红线，
价值区上下沿可以画线，这几条线可以画到图的右边；勾上「画动态 POC」「画动态价值区」时，每个分布从第一根到最后一根画阶梯线，
是每根收完时那一截的 POC（红）与价值区上下沿（蓝），分布与分布之间不连。颜色照 TradingView：买蓝、卖黄。分布画在成交量与 K 线下面。

**成交速度**（`speed-of-tape`，照 SpeedOfTape.cs）：副图柱状，每根往回加 15 秒内开始的柱的笔数（或成交量、主动买、主动卖、Delta），
碰到够 15 秒的那根按比例折成 15 秒的量；过滤线是这个数 × 1.5 的 10 根均线（也可以设成固定值）。快过过滤线的柱涂黄，主图上那根 K 线
也涂黄，并在柱中价往右画 10 根的信号线（按 Delta 正负用涨跌色）。

**动态价位通道**（`dynamic-levels-channel`，照 DynamicLevelsChannel.cs）：主图叠加。每根柱用它之前最近 40 根（不含它自己）的价位明细，
一个最小价位一行并成分布，取 POC，再从 POC 往两边扩出 70% 成交量的价值区（每次比上下各 3 行，加大的那边，一样大加上面）。VAH、VAL 画线并在
两线之间填色，POC 画青线。计算方式：成交量（POC 是量最大的行）、正 Delta、负 Delta、Delta 绝对值（POC 按各行主动买减主动卖挑，价值区仍按成交量扩）。
前 40 根、窗口里没有价位明细的柱不出值；Delta 模式下没有符合的行时那一根也空着。没做告警、信号箭头和按天数限制显示。

**K 线形态**（`bars-pattern`，照 BarsPattern.cs）：开着的条件全满足的柱，在主图上涂色（默认蓝，参数 `color`）；什么也没开时每根都涂。
每个数值条件是一对参数：`<名>On` 开关加 `<名>` 的值。成交量（`minVolume` / `maxVolume`）、比前 N 根的量之和 / 均线大（`moreThanSum` / `moreThanSma`，严格大于，
前面不够 N 根不满足）、主动买（`minBuy` / `maxBuy`）、主动卖（`minSell` / `maxSell`）、Delta（`minDelta` / `maxDelta`）、笔数（`minTrades` / `maxTrades`）、
整根高度（`minHeight` / `maxHeight`）、实体高度（`minBody` / `maxBody`）、较长影线高度（`minWick` / `maxWick`），上下限含边界；高度按图表的最小价位数
（`footprint.tickSize`，没给按价格精度）算。`direction`（`off` / `bull` / `bear` / `dodge`）选阳线、阴线、十字；`location`（`off` / `upper` / `lower` / `body`）要求
最大量价位在上影线、下影线或实体里（并列取最低一档，要价位明细）。柱上缺这项数据（没有主动买卖、没有价位明细）时，开了对应条件的柱不满足，不编数。
输出只有 `marks.barColors`。没做按金额给的量与 Delta 阈值、告警。

**K 线量过滤**（`bars-volume-filter`，照 BarVolumeFilter.cs）：主图指标，不画线，只给 K 线涂色。按一根柱的成交量（也可以是笔数、Delta、
主动买、主动卖）比下限与上限（含边界，下限默认关、上限默认开且是 100），都满足的柱涂成过滤色（默认橙色）；柱上没有这个量（没价位明细没有笔数、
没有主动买入量没有 Delta、买、卖）的那根不涂。可再限定一天里的时间段（UTC，开始 ≤ 结束时是 [开始, 结束)，开始晚于结束时跨午夜）。
照 ATAS 的涂色，后挂的指标盖前面的。

**日内累计成交量**（`cumulative-daily-volume`，照 CumulativeDailyVolume.cs）：副图，当天从 0 开始累加到这一根的成交量，UTC 零点清零重算，值为 0 的柱不画。默认蓝色柱状（ATAS 的样子），参数可改成线、换颜色。

**Delta 强度**（`delta-strength`，照 DeltaStrength.cs）：主图上画点，看这根柱收盘时的 Delta 离柱内 Delta 的极值有多近。Delta 为正时，落在
柱内最高 Delta 的 [最小值%, 最大值%]（默认 90%–98%）里，在最低价下方画涨色点；Delta 为负时，落在柱内最低 Delta 的同一区间里，在最高价上方画跌色点。
正、负两边各有一个 K 线方向过滤（任意 / 看涨 / 看跌）。Delta 恰好为 0 且最小值为 0 时在最低价下方画灰点。要逐笔建的柱，没有柱内 Delta 高低的柱不画。

**吸收**（`absorption`，判据自拟，ATAS 帮助页的设置没加载出来）：按柱判，三条同时满足才打点——成交量 ≥ 前 20 根均量的 2 倍、
|Delta| ÷ 成交量 ≥ 0.4、主动那边的价格推进（Delta 为正看收 − 开，为负看开 − 收）≤ 前 20 根均振幅的 0.6 倍（默认值按 BTCUSDT 1 分钟一整周的真实行情校准，约 2–5% 的柱命中，#1136）。主动买被吸收在最高价上方
打跌色点，主动卖被吸收在最低价下方打涨色点。柱上没有主动买卖时不出点；不按价位找具体哪一档。
**自适应大单**（`adaptive-big-trades`，照 ATAS Big Trades Adaptive 的用法）：每笔主动单跟这根柱开始之前 `hours`（默认 24）小时里的全部主动单比，
排进最大的 `topPercent`%（默认 0.1%）就在成交价画气泡；悬停写多大、排前百分之几、现在多大起算大单。拿来比的不到 1000 笔时不画。要逐笔建的柱（`Bar.bigOrders`）。

**大小单 CVD**（`cvd-pro-multi`，照 ATAS CVD Pro (Multi) 的用法）：小、中、大三档主动单各自的累计净买量，三条线加起来是全部的累计 Delta。
一笔单跨几根柱时整笔算在它开始的那根。中间有柱没有 `orderSizes`、或自动界限之前不到 1000 笔时线断开，之后从 0 重新累计，说明写从什么时候起。
默认最大的 1% 是大单、最小的 80% 是小单（跟之前 24 小时比）；`largeFrom`、`smallBelow` 填了数就用固定界限。

**找大单**（`cluster-search`，照 ATAS Cluster Search 的用法）：在每根柱的价位里找满足全部条件的，足迹图上框住那一格，别的图上画圆。
条件有成交量（排前百分之几、至少、至多）、买卖差、买卖比、笔数、哪边多、在柱的哪里；0 = 不看这一条。按排名找时，之前不到 300 格的柱不标；买卖相等或方向全不明的格子画灰色，不算哪边占优。`rowTicks` 是几个最小价位并成一格，0 = 自动。

**大单**（`big-trades`，照 ATAS Big Trades）：在主图上把量在最小量与最大量之间的成交画成气泡，画在成交价、柱的中线上，买方涨色、卖方跌色，
直径从 12px 到 40px 随量的平方根变，里面写量（放不下不写）。图表包的柱上没有单笔成交，只有每根柱每个价位的成交，所以「一笔」是一根柱里一个价位
上的一边：算法 `separate`（分开）把每个价位的主动买、主动卖各算一个，`cumulative`（合并）把每个价位的买卖合在一起算一个、颜色看哪边多（相等不画）。
最小量 0 是自动：全部候选平均量的 5 倍。输出是 `StudyOutput.marks.bubbles`（`{ index, price, color, size, value?, shift? }`，`size` 是直径 CSS 像素；分开算法下同一价位的卖、买气泡 `shift` 为 -1 / 1，圆心往左 / 右挪半个直径，各占 K 线一边）。
还没做 Auto Filter、Zones、时间过滤、告警。

以下四个主图指标参考 [OpenMarket Cookbook](https://openmarket.xyz/wrun/cookbook/overview)。

- **趋势 K 线**（`trend-candles`）用收盘价与快慢 EMA（`fast`、`slow`，默认 9、18）比较。高于两线用涨色，低于两线用跌色，其余用琥珀色。进入涨、跌状态时在柱外打点，右上角显示当前状态持续根数。同一根上后加的非空颜色优先，隐藏后恢复前一层。
- **时段框**（`session-color`）按开盘时间归入亚洲、伦敦和纽约，左闭右开。`asiaStart/End`、`londonStart/End`、`nyStart/End` 分别用 UTC 标准时的小时数，默认 0–6、8–16.5、14.5–21。伦敦和纽约各自在夏令时提前一小时。结束早于开始时跨午夜。日线及以上不画。
- **供需区**（`supply-demand-zones`）按摆动高低点与实体边缘画区，左右根数 `left`、`right` 默认各 8。右侧收完才从确认根开始画。收盘严格越过摆动高低点时停止延伸并淡化。价格轴标出现价上方最近的供给高点和下方最近的需求低点。
- **整点量热**（`volume-heat-hours`）只在小于 1 小时的时间柱上画。按开盘所属 UTC 小时累计成交量，除以前 24 个完整小时的平均成交量。达到 `threshold`（默认 2 倍）时标倍数。缺量或均量为零时，图例说明原因。

**成交量异动**（`volume-spike`，照 OpenMarket wrun 示例库的 Volume spike detector）：每根的成交量对它之前的 N 根（默认 20，不含这根自己）
算 z-score（(量 − 均量) ÷ 标准差，标准差按总体算）；前面不够 N 根、或前 N 根的量全一样时没有值。z 到阈值（默认 2.5）的根在主图 K 线上方
（或下方）打一个圆点、写 z（如 `3.2σ`）；副图画 z 柱，过阈值的柱用橙色，阈值画一条虚线；副图柱可以关掉（副图留着，只剩主图标记）。
**VSA WSD 柱**（`vsa-wsd`，照 VsaWsd.cs）：副图三组柱，单位是最小价位：高低差（蓝）、上影（绿）、下影（红，往零线下画）；一条高低差的 EMA 线
（`period`，默认 100，金色实线）。高低差比上一根小的柱，在高低差柱顶画点：收盘高于上一根的开盘画绿点，低于画红点，其余画灰点；第一根不画点。

**集群统计**（`cluster-statistics`，照 ATAS Cluster Statistics）：图下一张表，每根柱一列，16 行可选（Ask、Bid、Delta、Delta/Volume、
Session Delta、Session Delta/Volume、Max.Delta、Min.Delta、Delta Change、Volume、Volume/sec、Session Volume、Trades、Height、Time、
Duration），默认开 Delta、Session Delta、Volume。会话值在每个 UTC 日开头清零，也可以改成自定的整点（UTC）或不清零。
格子按值的大小上色，到这一行最大值的六成就是满色；最大值按全部柱或只按看得见的柱。一列到 30px 才写数，写不下时指着看。
在左边的行名上按住拖能改行的先后（存在参数 `rowOrder`，排过的在前，没排过的接在后面按默认顺序）。
它输出的是 `StudyOutput.table`（`{ rows, scale, align, headers, order? }`，每行 `{ key, title, values, weights, tones, max, format }`），
画法见 [渲染](../architecture/rendering.md#表格副图照-atas-cluster-statistics)。

## 关键价位

给品种详情的价位块、价位提醒这类宿主用的纯函数，不依赖图；同一份算法也是指标 `key-levels`（关键价位组）画线的来源。算法改写自 TSP 的 `levels.py`（MIT），出处与不同之处见 `src/studies/key-levels.ts` 文件头。

| 接口 | 说明 |
|---|---|
| `computeKeyLevels(bars, options?)` | 返回 `KeyLevels`：11 组价位，键是 `KEY_LEVEL_GROUPS` 里的组名（`sr` 成交密集区、`pivot` 枢轴点、`extreme` 前高前低、`boll` 布林带、`keltner_s` / `keltner_m` / `keltner_l` 三档 Keltner、`atr_stop` ATR 波动通道、`gap` 缺口、`fib` 斐波那契、`round` 整数关口），值是 `KeyLevel[]`，没有的组是空数组；空的 `bars` 每组都空。 |
| `nearbyLevels(levels, price, perSide?, precision?)` | 现价两侧最近的价位：所有价位按离 `price` 从近到远排，取整到 `precision` 位后价相同的只留最近排到的一条（同距离留传进来时靠前的）；高于 `price` 的取 `perSide` 条（默认 3）、低于的取 `perSide` 条，分别放进 `{ above, below }`，每条多带 `distance`（`(价位 / 现价 − 1) × 100`，高于现价为正）。等于现价的不算哪一侧；`price` 不是正数两侧都空。`levels` 可以是应用自己加了组的 `KeyLevel` 子类型（只要有 `value`）。 |
| `KEY_LEVEL_GROUPS` | 11 个组名，次序同 TSP。 |

约定：

- **`bars` 必须是日 K，按时间升序**：窗口（成交密集区至少 20 根、前高前低 60 / 250 根、缺口回看 120 根、斐波那契 120 根）都按根数算，别的周期的价位没有意义；根数不够的组少给或不给。基准是最后一根（收盘、枢轴点的高低收）。
- **`options.turnover`**：每根日 K 的换手率，**百分数**（`1.23` 表示 1.23%，不是 0.0123），跟 `bars` 一一对应；缺的、不是数的按 0。不给时成交密集区不衰减，纯累加。
- **`options.precision`**：价位取几位小数，默认 2；ETF 这类最小价位 0.001 的传 3。取整是银行家舍入（平局取偶数，同 Python 的 `round`），负数按绝对值取整后再带回符号。
- **`KeyLevel`**：`{ group, id, label, value, side, strength, rank? }`。`id` 是稳定的种类码（界面按它取各语言的名字），`label` 是英文名；`side` 相对最后一根收盘，高于收盘 0.1% 是 `resistance`、低于 0.1% 是 `support`、之间是 `neutral`；`strength` 是 `strong` / `medium` / `weak`；`rank` 只有枢轴点有（0 = P，1 = R1 / S1，2 = R2 / S2，3 = R3 / S3）。
- 涨跌停价不在这里：它要品种的涨跌幅规则与昨收，图表包不知道，由应用自己加（`nearbyLevels` 接受应用加的组）。

## 可画层与价格线

| 接口 | 说明 |
|---|---|
| `attachPrimitive(primitive)` | 挂一个可画层，返回摘掉它的函数。见 [可画层](primitives.md)。 |
| `createPriceLine({ price, color, lineWidth?, lineStyle?, lineVisible?, axisLabelVisible?, title?, pane?, id?, draggable?, tag?, body?, bodyColor?, closable? })` | 加一条价格线，返回 `{ applyOptions, options, subscribeDrag, remove }`。线型 `solid` / `dashed` / `dotted`；给了 `id` 的线上下 4px 内能命中；再开 `draggable` 能拖着改价，`subscribeDrag` 收拖动的每一步（`start` / `move` / `end` / `cancel`）。`tag` 在线上画标签条（`title`、`body`、`closable` 的 ✕），`draggable: 'out'` 是线不动、只报拖到的价，见 [可画层](primitives.md#价格线)。 |
| `setFillMarkers(markers)` | 成交箭头（TradingView 回放交易图上成交标记的取法，具体画法待核对，见 primitives/fill-markers.ts 的出处注释）：整份替换。每个标记 `{ id, time, price, side, text }`：买入向上的箭头画在这根 K 线最低价下方、卖出向下的画在最高价上方（留几像素空隙，不压在 K 线上），`text` 写在箭头外侧（如 `开多 1`、`平空 0.5`），空就只画箭头；画在开盘时间不晚于 `time` 的最后一根 K 线上，不在可见范围的不画；同一根同一侧的几笔，箭头连文字一层一层往外叠。自动缩放会按可见成交预留最多三层的空间，移除标记时恢复原边距。手动缩放、锁定比例或只按主图价格缩放时不调整。买用 `colors.fillBuy`（默认蓝）、卖用 `colors.fillSell`（默认红），照 TradingView 的 Executions，跟涨跌色脱钩。给空数组摘掉全部。 |
| `fillMarkerIds(id)` | 去掉命中结果的 `fill:` 前缀后传入标记编号。按绘制顺序返回该箭头实际合并的标记编号。单个箭头只返回自身，不在当前画面时返回空数组。同一根柱上方向相反的箭头各自独立。 |
| `setTimescaleMarks(marks, group?)` | 时间轴标记：整份替换。画在主图最下面、时间轴正上方一条 18px 的带里，不挂在 K 线上下（位置照 TradingView 的财报图标与时间轴标记，2026-11-27 读自其帮助页与 Charting Library 文档）。每个标记 `{ id, time, color, shape, size, text, ring?, ringColor?, hollow?, tooltip }`：`time` 毫秒，落在开盘时间不晚于它的最后一根上（按周期把日期换成那一根的时间、周线月线合并都由宿主做）；`color` 是 CSS 颜色字符串（画布读不了 CSS 变量，token 由宿主解析好再传）；`shape` 是 `circle`（`square` 留给公告）；`size` 是直径，夹在 6 到 16 CSS 像素之间；`text` 写在里面（一到两位数，「99+」由宿主写）；`ring` 为真外面再描一圈 1px 的环（颜色 `ringColor`，不给用 `color`）；`hollow` 画空心（描边是 `color`）；`tooltip` 是悬停时的说明牌：纯文本（可换行），或一行一项，每行是一串 `{ text, color?, tabular? }`（`color` 是这段字的 CSS 颜色，不给用牌的字色；`tabular` 让这段里的数字每个占同样宽），空的不出牌。命中给 `mark:time:${id}`（`hitInfo` 返回 `{ tooltip, value: null, time }`，`tooltip` 拼成纯文本，也可以用包出口的 `tooltipText(tooltip)` 自己拼），单击走 `subscribeClick` 的 `hovered`。不在可见范围的不画；`id` 或 `time` 不合法的丢掉；给空数组摘掉全部。标记还可带 `count`（代表几件事，不给算 1）。给了 `group`（`{ color, textColor, edge, size, font, pad, air, tooltip(members) }`，尺寸 CSS 像素、颜色 CSS 字符串）时，相邻标记的中心离得比「最宽的一项 + `air`」近就并成一簇（照 TradingView 挤不下时并成带数字的气泡）：画一个胶囊气泡写 `count` 合计（100 及以上「99+」），背后错开 2px 描一道 `edge` 色的边，气泡外沿再描 1px 的图背景色（跟背后的量柱分开）；气泡宽按等宽数字量（每个数字占 0–9 里最宽的那个），合计从 11 变成 18 气泡宽窄不变；分簇按这一帧的柱距算，平移不变，放大或图变宽自己拆开；命中给 `mark:time-group:` 加成员 id（用包出口的 `timescaleGroupIds(hit)` 拆成 id 数组），悬停牌取 `group.tooltip(成员)`。命中重叠处取中心离指针最近的那一个。悬停牌躲开盖在图上的导航按钮组、「回到最新」与宿主的图例（`legendBox`），不被它们盖住；窗格窄到一行放不下时折行（优先在「 · 」后断，带 `tabular` 的数字段不拆、不跟它前面的字分开，续行缩进），牌不出窗格。 |
| `setTradeLinks(links)` | 一笔交易的连线：整份替换。每条 `{ id, fromTime, fromPrice, toTime, toPrice, profit, focus? }`：从进场到出场画一条虚线（在箭头下面），`profit` 为真用涨色 `colors.up`、否则用跌色 `colors.down`。给了 `focus: { title, body, exit }` 的是被聚焦的一笔：进出场之间多画一个淡色矩形（横向进场到出场所在的 K 线、两头各多半根柱宽，纵向进场价到出场价，赚淡涨色、亏淡跌色，透明度 0.14），出场点右侧画一块标签条（样式同价格线的标签条：`title` 是名字块，`body` 是第二段字，字色随赚亏；`exit` 是出场那笔成交的方向，出场是买（平空）标签条在出场价上方、卖（平多）在下方，躲开出场箭头的字；右边放不下翻到左侧），不给 `focus` 就只有虚线。跟成交箭头分开给：箭头是一次成交，连线是一笔交易（进场到出场）。给空数组摘掉全部。 |
| `drawingLayer({ onChange, onToolDone, timeZone, onSelect?, onTextEdit?, onTableEdit? })` | 绘图层（照 TradingView 的画图工具，86 种，出厂样式；手势照 lightweight-charts-drawing 的 `DrawingManager`）：用 `attachPrimitive` 挂上，把主图上的单击交给 `click`、双击交给 `doubleClick`（窗格内坐标，来自 `subscribeClick` / `subscribeDblClick`），`setTool(kind, sticky?, { glyph? })` 拿起工具。落点时有预览；折线、路径双击（或再点最后一个顶点）结束，点回折线第一个顶点封闭；画笔、荧光笔按住拖着画（层的命中测试给 `drag`，所以按住不会平移图表）。锚点一按就能拖，悬停显示锚点，选中后能整体拖；Shift / Ctrl（Cmd）层自己听窗口按键（`setModifiers` 可由宿主给）：Shift 落点和拖锚点按工具约束（45°、正方形、江恩步长），整体拖锁水平 / 竖直；Ctrl 整体拖单个图形留一份复制；Shift 或 Ctrl 点选加选 / 减选，Ctrl（Cmd）在空白处按住拖出框选框、松手把锚点外框跟框相交的图形加进选中（照 TradingView），多选整组拖、`removeSelected()` 批量删（锁定的留下）。`setMagnet('off' \| 'weak' \| 'strong', radius?)`：Shift 在落了第一个点之后临时关，Ctrl 反转；`radius` 是弱磁吸的范围（屏幕像素，默认 50，不合法的回到默认）。`setSnapToIndicators(on)`：磁吸时也吸主图上叠加的指标（均线、布林带轨等的线、阶梯、圆点）在那根 K 线的值，默认关，磁吸关着时不起作用，十字线不变；副图里的指标、隐藏的指标和空值不算。`setInterval('30' \| '1D' …)` 按每个图形的周期可见性显示。`cancel()` 是 Esc（先撤落了一半的点，再放下工具，再取消选中），`setHidden` / `setLocked` 是隐藏 / 锁定全部，`setEraser(on)` 是橡皮擦（单击删掉点到的最上面那个绘图，锁定的不删、指针是 not-allowed；不能选中、拖动，双击不开编辑；空白处不拦，平移照旧；拿着工具时让位给落点；橡皮擦指针由选项 `crosshair.mode: 'eraser'` 给，宿主一起设），`hideLevelAt(point)` 去掉斐波那契回撤 / 趋势斐波那契扩展在那个点上的一档（宿主接 Ctrl / Cmd + 中键），`setDrawingHidden(id, …)` / `setDrawingLocked(id, …)` 管单个。`drawings()` / `setDrawings()` 读出和放回全部图形，`add` / `update` / `remove` 改单个，`parseDrawings(json)` 检查存档。文字类图形落点或双击时调 `onTextEdit(drawing, 位置, created)`（created 是刚落下的新图形还是双击已有的），宿主开编辑框，写回用 `setText(id, text)`；表格点一格调 `onTableEdit(drawing, 格, 框)`，写回用 `setTableCellText`，换格 `openTableCell(id, 格)`，关框 `endTableEdit()`，`tableState()` / `tableOp(id, op)` 读状态和增删行列；`addImage({ name, width, height })` 放图片（文件经 `cacheImage` / `setImageReader` 给引擎）；`toggleAnchored(id)` 锚定（只对文字、图钉、表格有效；哪些种类能锚定用 `isAnchorable(kind)` 判断）。`reversePosition(drawing, pip)` 把多头仓位换成空头（反过来也行），目标与止损对调，别的种类返回 null。`select(id \| ids \| null)` / `selection()` 读写选中。命中测试的 id 以 `DRAWING_HIT`（`drawing:`）开头。 |
| `hitAt(x, y)` | 图表里 (x, y)（坐标同 `regionAt`）处命中的可画层的 id（标签条的 ✕ 是 `id:close`）；不在绘图区或没命中是 `null`。宿主的右键菜单据此认出点的是哪条线。 |

## 买一、卖一

选项 `bidAsk` 决定画不画（线、价格轴标签各自能开，见 [选项](options.md)），价格从下面这里给。

| 接口 | 说明 |
|---|---|
| `setBidAsk(quote)` | 给当下的最优买卖价 `{ bid, ask }`（都是正数或 `null`）。某一侧是 `null` 就不画那一侧，整个 `null`（断线、没有盘口）两条都不画——不拿现价顶。价没变不重画。 |
| `bidAsk()` | 图上现在持有的买一、卖一；没有时 `null`。 |
| `attachBidAsk(chart, feed, { symbol })` | 订阅数据源的实时盘口（`subscribeDepth`），每次把最优买卖价交给 `setBidAsk`；断线时摘掉、重连的整本到了再画。数据源没有盘口就什么也不画。返回 `{ detach() }`，`detach` 退订并摘掉价。见 [数据源](datafeed.md#买一卖一)。 |

## 盘口热力

主出口给数据与配色（纯计算，主线程、Worker 都能用）；GPU 部分在第二个出口 `@katanaview/chart/gpu`（用了 three.js）。

| 接口 | 说明 |
|---|---|
| `new HeatGrid(columnMs, maxSpans)` | 时间 × 价位的挂单量。`write(column, levels, bid, ask, center, merge?)` 写一列（档 → 量，只记 `center` 上下各 128 档；`merge` 为真时每档取较大的），`percentiles(c0, c1, l0, l1, ranks)` 算可见区域的百分位，`quote(column)` 取买一卖一。列号 = 时间 ÷ `columnMs`。`blank(column)` 写一列空的：已有瓦片里这一列回到没写过，记成写过，不建新瓦片；整列换写（`merge` 为假）之前先调它，才能清掉上一次落在别的瓦片里的那部分。`amount(column, level)` 取某列某档的量，`has(column)` 问写过没有。它会给这一段所有已有瓦片的版本号加一，GPU 那边这些瓦片要重传。 |
| `heatColor(value, lower, upper, stops)` / `heatPosition` / `paletteColor` / `heatLut` | 挂单量 → 色板位置 → 颜色；`heatLut` 生成 GPU 用的 256 档颜色表。 |
| `new GpuStage(onReady, onError)`（`/gpu`） | 唯一的渲染器（画在一块不显示的画布上）：`draw(layer, target, width, height, ratio)` 画一层并拷进 `target`（2D 上下文）左上角那块，没初始化好返回 `false`。 |
| `new HeatmapLayer()`（`/gpu`） | 热力图层：`setPalette(lut)`，每帧 `update(scene)`，返回是不是还在动（宿主下一帧接着画）（画面大小、可见的时间与档位、上下限、格子、最新一列的延伸、线与网格的矩形、气泡、颜色、时钟 `clock`；给了 `camera` 就画成 3D 地形、气泡浮在地形上；3D 另外画 `paths`（贴着地形顶面走的线，给时间与档）与 `now`（「现在」那一刻的竖直平面））。 |
| `HeatCamera` / `placeCamera(camera, view, width, height)` / `groundProjector(view, width, height)` / `TERRAIN_HEIGHT`（`/gpu`） | 3D 的镜头（偏航、俯角、离目标多远、地面上的目标点）；`placeCamera` 按它摆好 three.js 的透视相机；`groundProjector` 用同一个镜头把场景里的点投到画面上（`project(x, y, z)`，镜头后面给 null）与镜头的位置（`eye`），宿主在文字层摆刻度用；地形最高是画面高度的几成。 |

## 其他导出

`heikinAshi`、`inferPrecision`、`formatValue`、`formatCrosshairTime`、`formatBarTime`（`(time, { timeZone, intervalMs, dayBars? })`：一根柱的时间，写法跟十字线下面的时间标签一样，日线只写日期、不到一分钟的周期与非时间柱带秒）、`barTimeParts`（同样的参数，返回 `{ date, clock }`：同一段时间拆成日期和时刻两截，日线没有时刻，想把两截分行写的宿主用）、`TimeMarks`（时间轴挑刻度的算法，跟图表自己的时间轴同一套：`sync(points, timeZone)` 给一串 `{ time }`，`ticks(from, to, distance)` 返回第 from 到 to 个点里、相邻至少隔 distance 个点的刻度 `TimeTick { index, time, label }`，级别高的（年、月、日、整点）先放；宿主自己画时间轴时用）、`DEFAULT_OPTIONS`、`DEFAULT_COLORS`、`SERIES_TYPES`、
`ADDED_SERIES_TYPES`、`DEFAULT_SERIES_OPTIONS`、`SOURCES`、
`OrderBook`（按数据源的盘口更新维护一本盘口，见 [数据源](datafeed.md#盘口)）、`tradeBars`（逐笔建柱，见
[数据源](datafeed.md#逐笔建柱)）、`PRICE_VOLUME` 与 `priceVolumeRows`（读柱的价位明细）、`SPREAD`（读柱的价差分段），以及全部公开类型（`Bar`、`ChartOptions`、`ChartApi`、
`SeriesApi`、`SeriesDataApi`、`SeriesOptions`、`AddedSeriesType`、`ChartPrimitive`、`Datafeed`、`Trade`、`Quote`、`DepthUpdate`、`DepthSnapshot`、`PriceVolume`、`PriceVolumes`、`Spreads`、`TradeBarRule`、`UpdateKind` 等）。
