# 数据源

数据源接口照 TradingView Charting Library 的 Datafeed：拉历史（向左翻页）+ 订阅实时 K 线；逐笔成交与盘口是可选的，形状照
Tardis.dev 的归一化数据（`trade`、`book_change`）与 TradingView 的 `DOMData`；成交前后的买一卖一照 ATAS 的 `CumulativeTrade`，
盘口历史照 OpenMarket 的订单簿热力图接口。图表包只认这个接口，不带任何交易所的实现；模拟市场的实现在 KatanaConsole 的
`@katanaview/market`。

所有时间都是 Unix 毫秒。

## 接口

```ts
type Adjust = 'none' | 'forward' | 'backward'

type BarsRequest = {
  symbol: string
  interval: string
  adjust?: Adjust       // 复权：不传 = none；forward 前复权、backward 后复权
  start?: number        // 只要开盘时间 ≥ start 的；不传 = 不限
  end?: number          // 只要开盘时间 ≤ end 的；不传 = 最新
  limit: number
  signal: AbortSignal
}

type TradesRequest = { symbol: string; start?: number; end?: number; limit: number; signal: AbortSignal }

type DepthHistoryRequest = {
  symbol: string
  start: number         // 第一本的时刻
  end: number           // 最后一本不晚于它（也不晚于现在）
  step: number          // 采样间隔，毫秒
  group?: number        // 价格桶（价格单位），不传 = 最小价位
  depth?: number        // 每侧从最优价所在的桶往外数几个桶，不传 = 数据源默认
  signal: AbortSignal
}

type VolumeAtPriceRequest = { symbol: string; start: number; end: number; group?: number; signal: AbortSignal }

type Datafeed = {
  getBars(request: BarsRequest): Promise<Bar[]>
  subscribeBars(request: { symbol: string; interval: string; adjust?: Adjust }, onBar: (bar: Bar) => void, onStatus?: FeedStatusListener, onResetCacheNeeded?: () => void): () => void
  // 下面几个可选：数据源没有逐笔、盘口或汇总就不提供
  getTrades?(request: TradesRequest): Promise<Trade[]>
  subscribeTrades?(request: { symbol: string }, onTrades: (trades: Trade[]) => void, onStatus?: FeedStatusListener): () => void
  getLiquidations?(request: TradesRequest): Promise<Liquidation[]>
  subscribeLiquidations?(request: { symbol: string }, onLiquidations: (liquidations: Liquidation[]) => void, onStatus?: FeedStatusListener): () => void
  subscribeDepth?(request: { symbol: string }, onDepth: (update: DepthUpdate) => void, onStatus?: FeedStatusListener): () => void
  getDepthHistory?(request: DepthHistoryRequest): Promise<DepthSnapshot[]>
  getVolumeAtPrice?(request: VolumeAtPriceRequest): Promise<PriceVolume[]>
}

type FeedStatusListener = (live: boolean, message?: string) => void
```

### K 线

- `getBars` 按时间升序返回开盘时间在 [`start`, `end`] 里最近的最多 `limit` 根；要听 `signal`，摘掉数据源时进行中的请求会被取消。
  返回空数组表示再往前没有了。按时间段取（回测）就同时给 `start` 和 `end`。
- `subscribeBars` 推实时 K 线（同一根的更新与新开的一根都走 `onBar`），返回取消订阅的函数；`onStatus` 报连接状态（断线、重连）。
  `onResetCacheNeeded` 是数据源补不全时叫图表整张重取的钩子（例：断线太久，超过数据源能续传的根数，图上会缺一段）：
  图表丢掉缓存，按已加载的根数（至少 `initial`）重新 `getBars` 最新的一段放进去，重取期间到的实时柱排着，取完补上；
  重取失败时图上原来的数据留着，状态里报错误文字。形状与语义照 TradingView 的 `onResetCacheNeededCallback`（触发 `resetData`）。
- `adjust`（复权）：数据源按比例口径算好复权后的价格下发（开高低收按同一个比例调，量不调），图表只认结果；
  `forward` 前复权是最新一根保持真实成交价、更早的往下调，`backward` 后复权是最早一根保持真实成交价、之后的往上调。
  不支持复权的数据源不提供这一项，调用方不该传 `none` 以外的值。`attachDatafeed` 的 `adjust` 选项原样带进两个请求。
- `Bar`：`{ time, open, high, low, close, volume, buyVolume?, priceVolumes?, spreads?, orderSizes?, bigOrders?, maxDelta?, minDelta?, lastTime? }`，`time` 是开盘时间。
  `buyVolume` 是主动买入量，没有价位明细时 Delta、CVD 等指标用它算。后四项是逐笔建的柱才有的（见 [逐笔建柱](#逐笔建柱)）；
  `lastTime` 是最后一笔成交的时间（集群统计的 Duration、Volume/sec 用）。

### 逐笔成交

- `Trade`：`{ id, time, price, amount, side, before?, after? }`。`amount` 是成交量（基础币），`side` 是主动方（吃单方）：
  `buy` 是主动买、`sell` 是主动卖，数据源分不出时是 `unknown`。
- `getTrades` 按时间升序返回时间在 [`start`, `end`] 里最近的最多 `limit` 笔；规则同 `getBars`。
- `subscribeTrades` 按批推实时成交，批内升序，批与批之间不重不漏：从订阅那一刻起的成交都要推到，连上之前、断线重连之间的空档
  由数据源自己补上（跟盘口的断档一样）。用的一方先订实时、再取到「现在」为止的历史，两段按成交 id 去重就接得上。

#### 成交前后的买一卖一

- `before`、`after` 是成交前、成交后的买一卖一：`Quote = { bid, bidSize, ask, askSize }`，`bidSize`、`askSize` 是这两档的挂单量
  （单位同 `amount`）。照 ATAS `CumulativeTrade` 的 PreviousBid / PreviousAsk 与 NewBid / NewAsk。
- 由数据源在撮合顺序里算好、随成交一起下发。前端不拿盘口流去对：盘口与成交是两条流，各自成批推，对不准成交那一刻。
- 按撮合顺序，后一笔的 `before` 就是前一笔的 `after`。同一张主动单扫出的几笔（同一毫秒）盘口在整张单撮合完才变：
  前几笔的 `after` 与 `before` 相同，所以扫过卖一的那几笔价格高于 `before.ask`（扫过买一的低于 `before.bid`）。
- **给不了就不填。** 依赖它的列与配色（价差内 / 价差外、成交时的挂单量）显示为空，不猜。

### 强平

- `Liquidation`：`{ id, time, price, amount, side }`，照 Tardis.dev 归一化数据的 liquidation 与币安的 forceOrder 流。
  `side` 是强平单的方向：`sell` 是多头仓位被强平（强平单卖出），`buy` 是空头仓位被强平。`amount` 是数量（基础币）。
- `getLiquidations`、`subscribeLiquidations` 的规则同逐笔的 `getTrades`、`subscribeTrades`。只有永续、期货这类有杠杆的品种有；
  数据源没有强平就不提供，有但这个品种没有就返回空、不推。

### 盘口

- `DepthUpdate`：`{ time, snapshot, bids, asks }`，每档 `{ price, amount }`。
- **`amount` 是这一价位现在的总量，不是变化量；`0` 表示这一价位没了。**
- `snapshot: true` 是整本：先清空再填。`subscribeDepth` 订上后先推一次整本，之后推增量（只含变了的价位）。两侧都不保证顺序。
- 序号与断档由数据源负责：发现断档就重新取整本，再推一次 `snapshot: true`；收到整本的一方照常重置即可。

`OrderBook` 照这些规则维护一本盘口：

```ts
const book = new OrderBook()
const stop = datafeed.subscribeDepth?.({ symbol: 'BTCUSDT' }, (update) => book.apply(update))
book.bestBid()   // 最高买价；没有是 null
book.bestAsk()   // 最低卖价
book.bids        // Map：价格 → 量
```

收到整本之前的增量没有底，`apply` 会丢掉。价位按价格本身作键，同一数据源对同一价位要给出同样的数。

### 盘口历史

- `getDepthHistory` 返回 `DepthSnapshot[]`（`{ time, bids, asks }`），时间升序：从 `start` 起每 `step` 毫秒一本，不晚于 `end`，
  也不晚于现在。每本是那一刻的整本（不是增量），`bids` 从高到低、`asks` 从低到高，量是绝对量，空桶不给；数据源没有记录的时刻，
  那一本两侧都是空的。
- `group` 是价格桶（价格单位，照 OpenMarket 的 `blockSize`）：买盘往下归到桶的下沿、卖盘往上归到上沿，跟 DOM 合并档位一样。
  不传就按最小价位，不合并。
- `depth` 是每侧从最优价所在的桶往外数几个桶（照 OpenMarket 的 `maxDepth`，每个桶宽 `group`）；不传按数据源的默认
  （模拟市场是 400）。
- 热力图的历史、订单簿 Delta、流动性统计用它；实时部分仍走 `subscribeDepth`。

### 按价位汇总的成交

- `getVolumeAtPrice` 返回 `PriceVolume[]`（`{ price, volume, trades, buyVolume, sellVolume }`）：成交时间在 [`start`, `end`]
  里的逐笔按价格桶加起来，价格升序，只给有成交的桶。`price` 是桶的下沿，桶是 [`price`, `price + group`)；`group` 不传就按最小价位。
- `volume = buyVolume + sellVolume + 方向不明的量`：`side` 是 `unknown` 的成交算进 `volume` 与 `trades`，不进两边。
- 由数据源算：一周、一个月的逐笔太多，不拉到前端再加；也不拿 K 线去凑。

## 接到图上

```ts
const feed = attachDatafeed(chart, datafeed, {
  symbol: 'BTCUSDT',
  interval: '1m',
  initial: 500,     // 第一次拉多少根，默认 500
  page: 500,        // 往左每页多少根，默认 500
  onStatus: (status) => { /* 显示加载中 / 实时 / 出错 */ },
})
```

`status` 是 `{ state, live, loadingHistory, exhausted, message?, historyError? }`：

- `state`：`loading` / `ready` / `empty` / `error`。
- `live`：实时订阅是否连着。
- `loadingHistory`：正在往左补一页；`exhausted`：再往前没有了（往左补一页回了空）。第一次拉到的不满 `initial` 根也不直接算到头，
  看到左边时再补一页，回空才算。
- `historyError`：往左补的这一页出错了（数据源抛了错）的原因；不算到头，再往左拖会重试，下一页取到就清掉。

可见范围离左边 40 根以内时自动补下一页；补进来的部分淡入，视图不动。`feed.detach()` 取消订阅并取消进行中的请求。

`feed.loadUntil(time, { maxBars? })` 往左补到指定时刻（转到某个日期、看一段更早的区间用）：一页 1000 根，一页页往前拉，直到最早一根不晚于 `time`、
数据源没有更早的，或图上有 `maxBars` 根（默认十万）；拉到的攒着一次放进去，视图不动，补的时候 `loadingHistory` 为真。返回：

- `'covered'`：最早一根不晚于 `time`。
- `'exhausted'`：数据源没有更早的了（`status.exhausted` 同时为真）；数据还没到、没有数据时也是它。
- `'capped'`：补到了 `maxBars` 还没到 `time`。

请求不带 `start`，只带 `end` 与 `limit`：`time` 落在休市的空档里时，要把空档前的最后一根也拉到。已经在翻页的，等它做完再补；拉取出错时先把已拉到的放进去，再抛错。

加上的序列（对比、叠加的品种，`chart.addSeries`）用同一个函数接，多给一个 `series`：

```ts
const eth = chart.addSeries('line', { color: '#4fa3ff' })
const compare = attachDatafeed(chart, datafeed, { symbol: 'ETHUSDT', interval: '1m', series: eth })
```

- 先拉最新的 `initial` 根、订实时，然后往左补到主序列最早那一根：按 `start` = 主序列最早那一根、`end` = 自己最早一根之前，
  一页一页补，补到盖住它，或者那段时间数据源没有了。
- 不看可见范围：主序列往左翻了页（根数变了）就再看一次，跟着补到同一段时间。那段时间数据源没有的，主序列不再往左翻就不再问。
- 状态报在它自己的 `onStatus` 里；它出错不影响主序列。

## 买一卖一

`attachBidAsk(chart, datafeed, { symbol })` 订阅 `subscribeDepth`，用一本订单簿（`OrderBook`）接住整本与增量，每次把最优买价、卖价交给 `chart.setBidAsk`；
线与标签画不画看选项 `bidAsk`（默认关），关着时宿主不必订阅。

- 买一卖一是「当下」的状态，不是历史：盘口断线（`onStatus(false)`）时摘掉图上的价、丢掉旧的整本，重连后数据源先推整本，整本到了再画，之前的增量没有底不画。
- 某一侧没有挂单就只画另一侧；两侧都没有（或数据源没有 `subscribeDepth`）什么也不画，不拿成交价、现价去凑。
- `detach()` 退订并摘掉图上的价。

```ts
const quote = attachBidAsk(chart, datafeed, { symbol: 'BTCUSDT' })
chart.applyOptions({ bidAsk: 'both' })
quote.detach()
```

## 逐笔建柱

`tradeBars(rule, tickSize)` 把逐笔建成柱：时间柱、ATAS 的六种非时间柱、TradingView 的三种价格型柱（Line break、Kagi、Point & figure），以及 Order Flow 的一笔一根。每根柱同时累出价位明细与柱内 Delta 的高低，
足迹、集群统计、成交量分布、Delta 一类指标都从这里取数，几处的数字才对得上。纯计算，主线程、Worker 都能用。

```ts
const builder = tradeBars({ type: 'renko', ticks: 10 }, 0.1)
const from = builder.push(trades)   // 这批改到的第一根柱的序号
builder.bars                         // 建出的柱，最后一根可能还在形成
builder.progress()                   // 正在形成的那根还差多少收柱：{ unit: 'ticks', left: 3 }
```

`progress()` 照 ATAS 开源的 Bar Timer：Tick 差几笔（`trades`）、Volume 差多少量（`volume`）、Delta 的绝对值差多少（`delta`）；
Range、Renko 差几个最小价位（`ticks`，往上、往下收柱里近的那个）；Line break、Kagi、Point & figure 差几个最小价位换线（换列）；Reversal 过了 Probe 之后差几个最小价位回撤到收柱，没过 Probe
时不知道。没有正在形成的柱（刚收完、还没有新成交）、时间柱与一笔一根时是 `null`。

| `rule` | 收柱（柱的定义照 ATAS 的图表周期） |
|---|---|
| `{ type: 'time', ms }` | 按周期对齐开盘时间：桶从每个 UTC 日 0 点起算，周期不整除一天时当天最后一根截短，次日重新起算。 |
| `{ type: 'tick', trades }` | 每 N 笔成交一根。 |
| `{ type: 'volume', volume }` | 量攒到 N 收；一笔成交不拆开，柱的量可能略超 N。 |
| `{ type: 'delta', delta }` | 柱内 Delta（主动买量减主动卖量）的绝对值到 N 收。 |
| `{ type: 'range', ticks }` | 最高最低之差到 N 个最小价位收；跳空、放进来会超过 N 的那笔开下一根。 |
| `{ type: 'renko', ticks }` | 砖高 N 个最小价位，顺着走一块砖、反转两块砖，带影线；砖的开收是砖的边，从 N 的整数倍起算。一笔跳过几块砖时，其余几块是没有成交的空砖。 |
| `{ type: 'reversal', probe, value }` | 从开盘往一个方向走出 Probe 个最小价位之后，从那个方向的极值回撤 Value 个最小价位收。 |
| `{ type: 'lineBreak', lines, ms }` | 新价线（照 TradingView）：每 `ms` 毫秒一根时间柱，它的收盘价高过前 `lines` 根线的最高才画新的上涨线、低于它们的最低才画新的下跌线，否则这根时间柱里的成交归当前那根；新线从上一根实体的边起（上涨从顶、下跌从底）。还没收的那根时间柱按它现在的收盘价画一根暂定的线（TradingView 的 Projection 柱），价格变了线跟着变。没有格子大小，所以不能直接取每一笔成交价（一天会有两万多根线）。图型 `lineBreak`。 |
| `{ type: 'kagi', ticks }` | 卡吉图（照 TradingView）：成交价顺着走就延长当前这条线，回头 `ticks` 个最小价位换方向，新线从上一条的极值起。每条线带 `yang`（末端是阳线还是阴线）与可选的 `turn`（中途换粗细的价位）：往上超过前一个肩（上一条上涨线的顶）变阳、往下跌破前一个腰变阴，第一条按方向定。图型 `kagi`。 |
| `{ type: 'pointFigure', ticks, reversal }` | 点数图（照 TradingView）：格子 `ticks` 个最小价位高、对齐在整数倍上，顺着走一格加一格，反向走 `reversal` 格换列，新列从旧列顶（底）往里缩一格起。一列一根柱，`high − low` 是整数格，`box` 是一格的价格高度。图型 `pointFigure`。 |
| `{ type: 'trades', merge }` | 一笔一根（图型 `orderFlow` 用）；`merge` 时同一毫秒、同一方向连着的几笔合成一根（跟磁带一样，方向不明的不合），下一笔合不进来时收。 |

- 收柱的那一笔算在这根柱里，下一笔开新柱；价格型柱（Line break、Kagi、Point & figure）反过来，换线的那一笔开新的一根。Kagi、Point & figure 的来源是
  每一笔的成交价（TradingView 的 Source 默认 Close，它们的格子大小定了线的粗细），Line break 的来源是时间柱的收盘价。第一根线出来之前的成交攒着、
  算进第一根；一天里没出第一根线的成交不进任何柱。几根柱可以同一毫秒开，接到图上用主序列的 `update(bar, 'append' | 'replace')`。
- `priceVolumes` 是这根柱每个价位的成交：`PriceVolume` 的五个数（价位、成交量、笔数、主动买量、主动卖量）一行一行平铺在一个
  `Float64Array` 里，价格升序，第 i 行从 `i × PRICE_VOLUME.stride` 起；`priceVolumeRows` 把它展开成对象。一天的柱有几十万行，
  存成对象太占内存、跨线程传要拷几百毫秒，平铺的能整块转走。`maxDelta`、`minDelta` 是柱内 Delta 每一笔之后的最高与最低；
  `lastTime` 是这根柱最后一笔成交的时间（时间柱的 `time` 是这一段的开头，`lastTime` 是段里最后那一笔）。
- `spreads` 是这根柱里按成交前的买一卖一（`Trade.before`）分的段（照 ATAS Spread Volumes）：每段四个数（买一、卖一、打在买一上的主动卖量、
  打在卖一上的主动买量）平铺在一个 `Float64Array` 里，按成交先后排，第 i 段从 `i × SPREAD.stride` 起；买一或卖一一变就开新段，每根柱从新段开始。
  没带 `before` 的、方向不明的、价格在买一卖一中间的成交不算；一段都没有时没有这一项。
- `orderSizes`、`bigOrders` 是这根柱里的主动单：同一毫秒、同一方向连着的成交合成一笔（一张市价单吃掉几档会拆成几笔成交），方向不明的不算。
  `orderSizes` 是大小分布，每段三个数（大小、主动买几笔、主动卖几笔），大小升序，第 i 段从 `i × ORDER_SIZE.stride` 起；
  `bigOrders` 是这根柱最大的 200 笔，每笔五个数（时间、均价、大小、1 买 / -1 卖、几笔成交），第 i 笔从 `i × BIG_ORDER.stride` 起。
  一笔单跨过收柱时整笔记在它开始的那根（换哪种柱，单的大小都一样），所以 `push` 返回的序号可能是一根已经收完的柱：那根只有这两项变，
  用 `update(bar, 'replace', back)` 换掉它。Line break 暂定的线又不成立时柱会比上一次少，先用 `pop(count)` 拿掉多出来的。
- **每个 UTC 日开头断开**（照 NinjaTrader 的 Break at EOD）：前一天最后那根到日末就收，Renko 的砖重新起算。一天的柱只取决于这一天的成交，
  所以多加载几天、往左补历史、实时接着算，同一天的柱都一样。
- 价格换成第几个最小价位的整数来算，没有浮点误差；方向不明的成交算进量与笔数，不进主动买卖，不动 Delta。
- `push` 要按时间升序、接着上一批给；比上一笔早的跳过。一次加完与一批一批地加，建出的柱一样。
- `trim(keep)` 只留最后 `keep` 根，之后照常接着建（一笔一根时实时一直往下建，丢掉早的）。

## 写一个数据源

- 只做数据：不在数据源里改图、不画东西。
- 拿不到数据就报错或返回空，**不要退回样本数据**。产品里不放样本 K 线。
- 同一段时间的 K 线、逐笔、盘口要彼此对得上：一根 K 线的开高低收与量等于这段时间里的成交合起来；任意时刻盘口的买一卖一
  等于最近一笔成交的 `after`；盘口历史的每一本等于那一刻的整本；按价位汇总等于把那段时间的逐笔加起来。
- 测试里用录下的真实行情（标明来源与录制时间）或确定性的模拟市场，不要临时编造数据。
