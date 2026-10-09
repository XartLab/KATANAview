# 0014 — 主序列定时间轴，加上的序列对到主序列的 K 线上

**状态：** 已采纳 · **来源：** 2026-10-09，用户确认（KatanaConsole #3、#143；Claude 查了参考后提出改掉 #3 原先的建议，
用户选了「按 TradingView 的做法」，见 KatanaConsole 的 `docs/decisions.md`）

## 背景

路线第 1 项（KatanaConsole #3）要一张图上放几个序列：对比品种、叠加另一个品种、以后左右两个价格轴。#3 原先建议照 lightweight-charts：
所有序列的时间点合并成一条时间轴，逻辑序号按合并后的时间点算。

引擎里按「主序列第几根」算的东西很多：指标、足迹、TPO、Order Flow、集群统计、极值标注、可画层的坐标都按主序列的序号。
非时间柱（0011）按序号认，几根可以同一时间开，没有时间格可以跟别的序列合并。

参考（2026-10-09 读）：

- **TradingView Charting Library**（文档 [Extending the time scale](https://www.tradingview.com/charting-library-docs/latest/custom_studies/Studies-Extending-The-Time-Scale/)）：
  「The tick marks on the time scale are defined by the times in the main series」；别的品种（比较、叠加）与指标的值对到主序列的
  时间上，「By default studies can only display data at a time point on the chart if the main series has a bar at that time point」。
  对不上的时间有两种做法：precise mapping（每根主序列 K 线最多对一次，多的丢掉）与 continuous mapping（不在主序列时间上的点挪到
  后面最近的那根）。「扩展时间轴」是可选的（`secondary_series_extend_time_scale`）。
- **lightweight-charts**：没有主序列，各序列的时间点合并成一条时间轴；价格轴 `priceScaleId` 左、右、自取（叠加轴）；
  百分比模式按每个序列可见的第一个值算（PriceScaleMode.Percentage：「according the first visible value」）。
- **Vela**：一张图只对应一个市场，多品种靠多张图。

## 决定

- **主序列定时间轴**，照 TradingView。逻辑序号就是主序列的序号，不变。加上的序列（`chart.addSeries`）对到主序列的 K 线上，
  主序列没有 K 线的时刻不显示。扩展时间轴不做。
- **对齐**：序列的一根落在开盘时间不晚于它的最后一根主序列 K 线里（K 线按开盘时间标，时间 t 的一根属于 t 及以前最近开的那根）；
  几根落进同一根时并成一根（开、高、低、收、量照合成 K 线的规矩）；早于主序列第一根的不显示，晚于最后一根的落在最后一根里。
  这是 TradingView 的 continuous mapping，只是挪到包含它的那根而不是后一根：同周期时一一对上，周期细的序列在周期粗的主序列上
  合成那一根，周期粗的序列在周期细的主序列上每隔几根一个点。主序列或序列的数据一变就整条重新对（一趟走完）。
- **数据接口**照 lightweight-charts 的 `ISeriesApi`：主序列与加上的序列同一套 `setData` / `prependData` / `update` / `bars`，
  主序列由 `chart.mainSeries()` 给，`chart` 上不再有这几个。
- **价格轴**照 lightweight-charts 的 `priceScaleId`：`'right'` 跟主序列共用主图价格轴，自动缩放一起算；别的 id 是叠加轴，
  不画坐标轴、自己缩放、上下各留 10%。左价格轴另做（KatanaConsole #144）。
- **百分比坐标**照 lightweight-charts：共用主图价格轴的序列按自己可见的第一个值算百分比。做法是把序列的值乘上「主序列基准 / 自己的
  基准」，换算到主序列的基准上，价格轴、自动缩放、刻度、最新值标签都按主序列的一套算，不另开一种坐标。

## 后果与取舍

- 主序列有空档（休市、断线）时，加上的序列在那段也看不到；主序列是 24 小时的加密货币、序列是有交易时段的股票时，股票休市的那段
  在图上是连过去的线。要的话以后照 TradingView 加「扩展时间轴」。
- 序列早于主序列第一根的部分看不到：主序列往左翻页时序列要跟着补（KatanaConsole #145）。
- 指标、足迹、TPO 等只按主序列算，不能挂在加上的序列上；要的话是另一件事。
- 每次数据变都整条重新对齐，O(主序列根数 + 序列根数)；几万根、实时每秒十来次更新时可以接受，慢了再改成只对最后几根。

## 不变量

- 逻辑序号 = 主序列的序号。时间轴、指标、可画层的坐标都按主序列，加序列不改变任何已有的序号。
- 加上的序列在第 i 根的值只来自落在主序列第 i 根里的那些 K 线（`alignBars`），不跨根补值。
- 百分比坐标下，同一个价格轴上的每个序列在它可见的第一个值处是 0%。
